// Sync published (webcal/https) iCalendar feeds into the household's shared
// events. Runs server-side because browsers can't fetch iCloud feeds (no CORS).
//
// The feeds are the household's "ICS Data" list (Mac: Admin Console →
// Integrations → ICS Data), stored in households/{hid}/icsFeeds/{feedId}:
// { name, url, who, kind, createdAt, lastSyncAt?, lastCount?, lastError? }.
// A feed URL is a bearer token, so those docs are admin-only in the rules and
// never copied into state/main.
//
// The first feed was the MyChart "Health" calendar, kept in the Firebase secret
// HEALTH_CAL_URL. For the one household named in HEALTH_CAL_HOUSEHOLD (set per
// project in functions/.env.<project>) the first sync copies it into
// icsFeeds/health once (meta/icsSync.healthSeeded), so it shows in the list
// and can be edited or removed there. Only that household gets the secret:
// otherwise anyone signed in could have the appointments copied into theirs.
//
// Every imported event carries `icsFeed` (the feed id) and `icsUid` (the VEVENT
// UID), so a re-sync updates in place, drops cancelled future events, and never
// duplicates. An "appointments" feed also sets `healthId` (the UID), which the
// apps show in the Appointments section. Events from before the icsFeed tag
// (healthId only) belong to the "health" feed.

import { onCall, HttpsError } from "firebase-functions/v2/https";
import { defineSecret, defineString } from "firebase-functions/params";
import { FieldValue, getFirestore } from "firebase-admin/firestore";
import { logger } from "firebase-functions";
import { editHouseholdState, readHouseholdState } from "./householdState";

const HEALTH_CAL_URL = defineSecret("HEALTH_CAL_URL");
const HEALTH_CAL_HOUSEHOLD = defineString("HEALTH_CAL_HOUSEHOLD", {
  description: "The one household the health calendar feed belongs to ('none' to disable).",
});

interface IcsEvent { uid: string; summary: string; start: string; end: string | null; location: string; }

function unescapeIcs(s: string): string {
  return s.replace(/\\n/gi, " ").replace(/\\,/g, ",").replace(/\\;/g, ";").replace(/\\\\/g, "\\").trim();
}

// Feed text arrives ALL CAPS; render it Title Case (first letter of each word),
// but keep short acronyms (TTE, APRN, CNP, MRI, …) in caps. Common short words
// are title-cased, not treated as acronyms.
const TITLE_STOP = new Set([
  "a", "an", "the", "and", "or", "of", "to", "in", "on", "at", "for", "from",
  "with", "per", "via", "up", "out", "new", "old", "pre", "post", "non", "by",
]);
function titleCase(s: string): string {
  return s.split(/(\s+)/).map((w) => {
    if (!/\S/.test(w)) return w;                       // whitespace run
    const letters = w.replace(/[^A-Za-z]/g, "");
    if (letters.length >= 2 && letters.length <= 4 &&
        letters === letters.toUpperCase() && !TITLE_STOP.has(letters.toLowerCase())) {
      return w;                                        // keep acronym as-is
    }
    return w.charAt(0).toUpperCase() + w.slice(1).toLowerCase();
  }).join("");
}

// MyChart summaries read "APPT TYPE with Provider Name, CREDENTIALS". Split the
// provider off into its own subtitle row; the "with …" clause is only treated
// as a provider when it carries a comma (so "MRI with contrast" stays a title).
function splitAppt(summary: string): { title: string; provider: string } {
  const m = /^(.*?)\s+with\s+(.+)$/i.exec(summary);
  if (m && m[1].trim() && /,/.test(m[2])) {
    return { title: titleCase(m[1].trim()), provider: titleCase(m[2].trim()) };
  }
  return { title: titleCase(summary), provider: "" };
}

/** Unfold continuation lines, then pull each VEVENT's UID/SUMMARY/DTSTART/DTEND. */
function parseVevents(ics: string): IcsEvent[] {
  const unfolded = ics.replace(/\r\n[ \t]/g, "").replace(/\n[ \t]/g, "");
  const out: IcsEvent[] = [];
  let cur: Partial<IcsEvent> | null = null;
  for (const line of unfolded.split(/\r\n|\n|\r/)) {
    if (line === "BEGIN:VEVENT") { cur = {}; continue; }
    if (line === "END:VEVENT") {
      if (cur && cur.uid && cur.start) {
        out.push({ uid: cur.uid, summary: cur.summary || "Appointment", start: cur.start, end: cur.end ?? null, location: cur.location ?? "" });
      }
      cur = null; continue;
    }
    if (!cur) continue;
    const idx = line.indexOf(":");
    if (idx < 0) continue;
    const key = line.slice(0, idx).split(";")[0];   // strip params (TZID, VALUE, …)
    const val = line.slice(idx + 1);
    if (key === "UID") cur.uid = val.trim();
    else if (key === "SUMMARY") cur.summary = unescapeIcs(val);
    else if (key === "DTSTART") cur.start = val.trim();
    else if (key === "DTEND") cur.end = val.trim();
    else if (key === "LOCATION") cur.location = unescapeIcs(val);
  }
  return out;
}

/** iCal datetime → { date, time } in the family's timezone.
 *  Handles VALUE=DATE (all-day), UTC "…Z", and floating/TZID wall-clock. */
function toLocal(val: string, tz: string): { date: string; time: string | null } | null {
  const m = /^(\d{4})(\d{2})(\d{2})(?:T(\d{2})(\d{2})(\d{2})?(Z)?)?$/.exec(val);
  if (!m) return null;
  const [, y, mo, d, hh, mi, ss, z] = m;
  if (hh === undefined) return { date: `${y}-${mo}-${d}`, time: null };
  if (z) {
    const dt = new Date(Date.UTC(+y, +mo - 1, +d, +hh, +mi, +(ss || 0)));
    const parts = new Intl.DateTimeFormat("en-CA", {
      timeZone: tz, year: "numeric", month: "2-digit", day: "2-digit",
      hour: "2-digit", minute: "2-digit", hour12: false,
    }).formatToParts(dt);
    const g = (t: string) => parts.find((p) => p.type === t)?.value ?? "00";
    let hr = g("hour"); if (hr === "24") hr = "00";
    return { date: `${g("year")}-${g("month")}-${g("day")}`, time: `${hr}:${g("minute")}` };
  }
  return { date: `${y}-${mo}-${d}`, time: `${hh}:${mi}` };   // floating / TZID → wall clock
}

function localDateStr(d: Date, tz: string): string {
  return new Intl.DateTimeFormat("en-CA", { timeZone: tz, year: "numeric", month: "2-digit", day: "2-digit" }).format(d);
}

interface EventRec {
  id: string; date: string; title: string; who: string;
  healthId?: string; icsFeed?: string; icsUid?: string;
  startTime?: string; endTime?: string; notes?: string;
}

type FeedWho = "G" | "K" | "Daisy" | "family";
interface Feed { id: string; name: string; url: string; who: FeedWho; kind: "appointments" | "events" }

const HEALTH_FEED_ID = "health";
const WHO = new Set<FeedWho>(["G", "K", "Daisy", "family"]);
const MAX_FEED_BYTES = 5 * 1024 * 1024;
const HORIZON_DAYS = 400;   // a little over a year

/** The feed an imported event came from, or null for an event typed in by hand. */
function feedOf(e: EventRec): string | null {
  if (e.icsFeed) return e.icsFeed;
  return e.healthId ? HEALTH_FEED_ID : null;
}

/** webcal:// → https://, and only https to a public host name. */
export function feedUrl(raw: string): string | null {
  let u: URL;
  try { u = new URL(String(raw || "").trim().replace(/^webcals?:\/\//i, "https://")); } catch { return null; }
  if (u.protocol !== "https:") return null;
  const host = u.hostname.toLowerCase();
  if (!host.includes(".") || host === "localhost" || host.endsWith(".internal") || host.endsWith(".local")) return null;
  if (/^[\d.]+$/.test(host) || host.startsWith("[")) return null;   // no IP literals
  return u.toString();
}

async function fetchFeed(url: string): Promise<string> {
  const safe = feedUrl(url);
  if (!safe) throw new Error("Not an https or webcal link.");
  const resp = await fetch(safe, { redirect: "follow", signal: AbortSignal.timeout(20_000) });
  if (!resp.ok) throw new Error(`The calendar answered HTTP ${resp.status}.`);
  const text = await resp.text();
  if (text.length > MAX_FEED_BYTES) throw new Error("The calendar file is too big (over 5 MB).");
  if (!text.includes("BEGIN:VCALENDAR")) throw new Error("That link doesn't return an .ics calendar.");
  return text;
}

/** Copy the HEALTH_CAL_URL secret into icsFeeds/health, once, for its one household. */
async function seedHealthFeed(householdId: string): Promise<void> {
  if (householdId !== HEALTH_CAL_HOUSEHOLD.value()) return;
  const url = HEALTH_CAL_URL.value();
  if (!url) return;
  const db = getFirestore();
  const hh = db.collection("households").doc(householdId);
  await db.runTransaction(async (tx) => {
    const meta = await tx.get(hh.collection("meta").doc("icsSync"));
    if (meta.data()?.healthSeeded) return;
    const feed = await tx.get(hh.collection("icsFeeds").doc(HEALTH_FEED_ID));
    if (!feed.exists) {
      tx.set(feed.ref, { name: "Health calendar", url, who: "G", kind: "appointments", createdAt: Date.now() });
    }
    tx.set(meta.ref, { healthSeeded: true }, { merge: true });
  });
}

export const syncHealthCalendar = onCall(
  { secrets: [HEALTH_CAL_URL], timeoutSeconds: 120 },
  async (req) => {
    if (!req.auth) throw new HttpsError("unauthenticated", "Sign in required.");
    const householdId = String((req.data as { householdId?: string } | undefined)?.householdId || "");
    const tz = String((req.data as { tz?: string } | undefined)?.tz || "America/New_York");
    if (!householdId) throw new HttpsError("invalid-argument", "householdId required.");
    const db = getFirestore();
    const hhRef = db.collection("households").doc(householdId);
    const hh = await hhRef.get();
    if (hh.data()?.roles?.[req.auth.uid] !== "admin") {
      throw new HttpsError("permission-denied", "Only the household's admin can sync calendar feeds.");
    }

    await seedHealthFeed(householdId);

    const feeds: Feed[] = (await hhRef.collection("icsFeeds").get()).docs.map((d) => {
      const x = d.data();
      return {
        id: d.id,
        name: String(x.name || "Calendar"),
        url: String(x.url || ""),
        who: WHO.has(x.who) ? x.who : "family",
        kind: x.kind === "appointments" ? "appointments" : "events",
      } as Feed;
    });
    const feedIds = new Set(feeds.map((f) => f.id));

    // Fetch every feed. One that fails keeps its events as they are.
    const fetched = await Promise.all(feeds.map(async (f) => {
      try { return { feed: f, events: parseVevents(await fetchFeed(f.url)), error: null as string | null }; }
      catch (e) {
        logger.warn("ics feed fetch failed", { householdId, feedId: f.id, error: String(e) });
        return { feed: f, events: null, error: e instanceof Error ? e.message : String(e) };
      }
    }));
    const ok = new Map(fetched.filter((r) => r.events).map((r) => [r.feed.id, r]));

    const now = new Date();
    const todayLocal = localDateStr(now, tz);
    // How far ahead to import. It was 180 days, which hid appointments booked
    // more than six months out (in December, anything after early June).
    const horizonLocal = localDateStr(new Date(now.getTime() + HORIZON_DAYS * 86400000), tz);

    if (!(await readHouseholdState(householdId))) throw new HttpsError("not-found", "No schedule doc.");

    // Worked out from the events as they are at the moment of saving, so an
    // event added meanwhile is kept.
    const counts = new Map<string, number>();
    const { added, updated } = await editHouseholdState(householdId, (fresh) => {
      const existing: EventRec[] = Array.isArray(fresh.events) ? (fresh.events as unknown as EventRec[]) : [];

      const idByKey = new Map<string, string>();
      for (const e of existing) {
        const f = e && feedOf(e);
        const uid = e && (e.icsUid || e.healthId);
        if (f && uid) idByKey.set(`${f}|${uid}`, e.id);
      }

      // Keep hand-made events, every past imported event (history a feed may
      // drop), and the future events of a feed that couldn't be fetched. The
      // future events of a fetched feed are rebuilt below; those of a removed
      // feed go.
      const next: EventRec[] = existing.filter((e) => {
        const f = e && feedOf(e);
        if (!f) return true;
        if (e.date && e.date < todayLocal) return true;
        return feedIds.has(f) && !ok.has(f);
      });

      let added = 0, updated = 0;
      for (const { feed, events } of ok.values()) {
        let n = 0;
        const seen = new Set<string>();
        for (const ev of events!) {
          const s = toLocal(ev.start, tz);
          if (!s) continue;
          if (s.date < todayLocal || s.date > horizonLocal) continue;
          const e = ev.end ? toLocal(ev.end, tz) : null;
          // A UID can repeat (a changed instance of a repeating event):
          // the second and later ones are told apart by their date.
          const uid = seen.has(ev.uid) ? `${ev.uid}#${s.date}` : ev.uid;
          seen.add(uid);
          const key = `${feed.id}|${uid}`;
          const prior = idByKey.get(key);
          const rec: EventRec = {
            id: prior || `ev_${Date.now().toString(36)}_${Math.random().toString(36).slice(2, 6)}`,
            date: s.date, title: "", who: feed.who, icsFeed: feed.id, icsUid: uid,
          };
          if (feed.kind === "appointments") {
            // MyChart-style: ALL CAPS summary with the provider after "with".
            // The LOCATION is the clinic address, which the day card omits.
            const { title, provider } = splitAppt(ev.summary || "Appointment");
            rec.title = title || "Appointment";
            rec.healthId = uid;
            if (provider) rec.notes = provider;
          } else {
            rec.title = (ev.summary || "").trim() || "Event";
            if (ev.location) rec.notes = ev.location;
          }
          if (s.time) rec.startTime = s.time;
          if (e && e.time && e.date === s.date) rec.endTime = e.time;
          if (prior) updated++; else added++;
          n++;
          next.push(rec);
        }
        counts.set(feed.id, n);
      }

      return { result: { added, updated }, next: { ...fresh, events: next as unknown as typeof fresh.events } };
    });

    // Record how each feed went, for the list on the Mac.
    const batch = db.batch();
    const at = Date.now();
    for (const r of fetched) {
      const ref = hhRef.collection("icsFeeds").doc(r.feed.id);
      batch.set(ref, r.events
        ? { lastSyncAt: at, lastCount: counts.get(r.feed.id) ?? 0, lastError: FieldValue.delete() }
        : { lastErrorAt: at, lastError: r.error }, { merge: true });
    }
    batch.set(hhRef.collection("meta").doc("icsSync"), { lastRun: at }, { merge: true });
    await batch.commit();

    logger.info("ics feeds synced", { householdId, feeds: feeds.length, failed: feeds.length - ok.size, added, updated });
    return {
      ok: true, added, updated,
      feeds: fetched.map((r) => ({ id: r.feed.id, name: r.feed.name, count: counts.get(r.feed.id) ?? 0, error: r.error })),
    };
  },
);
