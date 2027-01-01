// wallState — read-only dashboard endpoint for the wall-mounted Pi display.
//
// Architecture:
//   - Plain HTTPS endpoint (not callable). The wall page is a vanilla
//     HTML file on a Raspberry Pi running Chromium kiosk; it has no
//     Firebase SDK, no auth — just `fetch()`.
//   - Auth is by long random token. Token doc lives at
//     `wallTokens/{token}` and maps to a householdId. Members create
//     tokens from the Mac Settings UI; revoking flips `revoked: true`.
//   - Returns a trimmed snapshot of household state — only what the
//     wall renders. Cuts payload size and prevents accidental leakage
//     of stale fields if we add new private data later.
//   - Rate-limited via in-memory cache: 1 fresh read per token per 15s.
//     Multiple wall page loads (or Pi flaky refresh) cost ~zero.

import { onRequest } from "firebase-functions/v2/https";
import { getFirestore } from "firebase-admin/firestore";
import { logger } from "firebase-functions";
import { readHouseholdState } from "./householdState";
import { buildShiftMap, expandCustomTemplateTypes } from "./shared/state";
import { toWallCommute, type CommuteSource, type WallCommute } from "./shared/wallCommute";

interface WallTokenDoc {
  householdId: string;
  createdAt: number;
  createdBy: string;
  label?: string;
  revoked?: boolean;
}

// ───────────────── Trimmed payload shape sent to wall.html ──────────────

interface WallPayload {
  generatedAt: number;            // ms epoch — wall uses this to detect stale loads
  household: {
    name: string;
    selfName: string;             // "Gage"
    partnerName: string;          // "Kaylene"
  };
  today: string;                  // YYYY-MM-DD (Pi sets its own clock; this is server's view)
  shiftTypes: Array<{
    id: string; name: string; start: string; end: string;
    crossesMidnight?: boolean;
    sleepHours?: number;            // needed client-side for the fatigue heatmap
  }>;
  // Expanded shifts: today − 3 weeks (so the fatigue heatmap has lookback)
  // through today + 7 days. Keyed by ISO date.
  shifts: Record<string, Array<{
    who: "G" | "K";
    shiftTypeId: string;
    label: string;
  }>>;
  // Confirmed/pending coverage requests in the forward window.
  coverage: Array<{
    date: string;
    startTime: string;
    endTime: string;
    status: "pending" | "confirmed" | "declined" | "issue";
    arriveBy?: string;
  }>;
  // Events in the forward window.
  events: Array<{
    id: string;
    date: string;
    startTime?: string;
    endTime?: string;
    title: string;
    who: "G" | "K" | "Daisy" | "family";
  }>;
  // Family photo URLs for the wall's scene rotation. Stored in Firebase
  // Storage; URLs are persistent download URLs written into the
  // households/{hid}/wallPhotos/{id} subcollection by the Mac upload UI.
  photos: string[];
  // Special occasions today that drive the hero line's friendly flair —
  // paydays (auto-computed from state.paydays), plus birthdays /
  // anniversaries / holidays (user-populated via state.occasions). The
  // wall page reads these in priority order; the first match drives the
  // visual flair (color shift, optional confetti animation, etc.)
  occasions: Array<{
    date: string;
    label: string;
    type: "payday" | "birthday" | "anniversary" | "holiday";
  }>;
  // Wall message board — the single most recent unexpired note posted from
  // the iOS app by any household member. Null when nothing is current, which
  // is how the wall knows to fall back to its resting state.
  message: {
    text: string;
    senderName: string;
    createdAt: number;          // ms epoch
    expiresAt: number | null;   // ms epoch; null = stays until replaced
  } | null;
  // Next self (Gage) payday, for the wall's countdown card. Null when no
  // payday rule is configured.
  nextPayday: { date: string } | null;
  // Latest WV MetroNews headline for the wall's news card. Null on fetch
  // failure — the card hides itself.
  news: { title: string; image: string; source: string; time: string } | null;
  // The commute results from yesterday on (checkCommutes writes them). The
  // wall shows when to leave and arrive, then estimates the drive home.
  // Yesterday's is kept for a night shift that ends this morning.
  commutes: WallCommute[];
}

// ───────────────── WV MetroNews headline (refreshed hourly, Firestore-backed) ─────────────────
let NEWS_CACHE: { at: number; val: WallPayload["news"] } | null = null;
async function fetchTopNews(): Promise<WallPayload["news"]> {
  if (NEWS_CACHE && Date.now() - NEWS_CACHE.at < 60 * 60_000) return NEWS_CACHE.val;
  // Keep the previous headline if this fetch fails, so a blip doesn't blank
  // the card. Bump the timestamp regardless so a slow feed isn't retried on
  // every 30s poll.
  let val: WallPayload["news"] = NEWS_CACHE ? NEWS_CACHE.val : null;
  try {
    // Hard 12s cap — the WV MetroNews feed reliably takes ~9s, so anything
    // tighter aborts every time and the news card stays blank. This only runs
    // when the hourly cache is stale (one slow poll per hour); the wall's own
    // getWallState fetch has no short timeout, so a ~9s response is fine.
    const ac = new AbortController();
    const to = setTimeout(() => ac.abort(), 12000);
    let resp: Response;
    try { resp = await fetch("https://wvmetronews.com/feed/", { redirect: "follow", signal: ac.signal }); }
    finally { clearTimeout(to); }
    if (resp.ok) {
      const xml = await resp.text();
      const item = xml.split(/<item[ >]/i)[1] || "";
      const pick = (re: RegExp) => { const m = re.exec(item); return m ? m[1] : ""; };
      const decode = (s: string) => s
        .replace(/<!\[CDATA\[([\s\S]*?)\]\]>/g, "$1")
        .replace(/&#8217;|&#039;|&#39;|&apos;/g, "’").replace(/&#8216;/g, "‘")
        .replace(/&#8220;/g, "“").replace(/&#8221;/g, "”")
        .replace(/&#8211;/g, "–").replace(/&#8212;/g, "—")
        .replace(/&quot;/g, "\"").replace(/&amp;/g, "&").replace(/&lt;/g, "<").replace(/&gt;/g, ">")
        .replace(/<[^>]+>/g, "").trim();
      const title = decode(pick(/<title>([\s\S]*?)<\/title>/i));
      let image = "";
      const mm = /<media:(?:content|thumbnail)[^>]*url="([^"]+)"/i.exec(item) || /<enclosure[^>]*url="([^"]+)"/i.exec(item);
      if (mm) image = mm[1]!;
      else { const ce = /<content:encoded>([\s\S]*?)<\/content:encoded>/i.exec(item); if (ce) { const im = /<img[^>]*src="([^"]+)"/i.exec(ce[1]!); if (im) image = im[1]!; } }
      // WV MetroNews serves resized thumbnails (…-300x169.jpg); drop the size
      // suffix to get the full-res original for the wall's large news photo.
      if (image) image = image.replace(/-\d+x\d+(\.[a-zA-Z]+)$/, "$1");
      let time = "";
      const pd = pick(/<pubDate>([\s\S]*?)<\/pubDate>/i);
      if (pd) { const dt = new Date(pd.trim()); if (!isNaN(dt.getTime())) time = new Intl.DateTimeFormat("en-US", { timeZone: "America/New_York", hour: "numeric", minute: "2-digit" }).format(dt).toLowerCase(); }
      if (title) val = { title: title.slice(0, 140), image, source: "WV MetroNews", time };
    }
  } catch (e) { logger.warn("news fetch failed", { error: String(e) }); }
  // Persist the good headline to Firestore (and restore from it on failure) so
  // the card survives cold starts and feed outages — the in-memory cache is
  // per-instance and is empty on every cold start, and the WV MetroNews feed
  // is intermittently slow (>12s) and hides the card when the live fetch fails.
  try {
    const doc = getFirestore().collection("meta").doc("wallNews");
    if (val && val.title) {
      await doc.set({ ...val, at: Date.now() });
    } else {
      const snap = await doc.get();
      const d = snap.exists ? (snap.data() as { title?: string; image?: string; source?: string; time?: string; at?: number }) : null;
      if (d && d.title && typeof d.at === "number" && Date.now() - d.at < 24 * 3600_000) {
        val = { title: d.title, image: d.image ?? "", source: d.source ?? "WV MetroNews", time: d.time ?? "" };
      }
    }
  } catch (e) { logger.warn("news persist/restore failed", { error: String(e) }); }
  // Cache a real headline for the full hour; if we still have nothing, age the
  // cache so the live feed is retried in ~5 min instead of being stuck for an
  // hour during an outage.
  const now = Date.now();
  NEWS_CACHE = { at: (val && val.title) ? now : now - 55 * 60_000, val };
  return val;
}

// ───────────────── Helpers ──────────────────────────────────────────────

function todayIso(): string {
  // Cloud Functions run in UTC; format the wall clock's local date
  // (Charleston, WV = Eastern). en-CA formats as YYYY-MM-DD natively.
  return new Intl.DateTimeFormat("en-CA", { timeZone: "America/New_York" }).format(new Date());
}

function addDays(iso: string, n: number): string {
  const [y, m, d] = iso.split("-").map(Number);
  const dt = new Date(y!, (m! - 1), d!);
  dt.setDate(dt.getDate() + n);
  return `${dt.getFullYear()}-${String(dt.getMonth() + 1).padStart(2, "0")}-${String(dt.getDate()).padStart(2, "0")}`;
}

// Detect whether a payday falls on a specific date, given an anchor and
// frequency. Walk from anchor in `step` increments and check exact match.
function isPaydayOn(anchor: string | undefined, freq: "weekly" | "biweekly" | undefined, target: string): boolean {
  if (!anchor || !freq) return false;
  const step = freq === "weekly" ? 7 : 14;
  // Compute day delta from anchor to target.
  const [ay, am, ad] = anchor.split("-").map(Number);
  const [ty, tm, td] = target.split("-").map(Number);
  const aDt = new Date(ay!, am! - 1, ad!);
  const tDt = new Date(ty!, tm! - 1, td!);
  const diff = Math.round((tDt.getTime() - aDt.getTime()) / 86400000);
  if (diff < 0) return false;
  return diff % step === 0;
}

// ───────────────── Rate-limit cache ─────────────────────────────────────
// Keyed by token. Survives across warm invocations of the same instance.
// Cold start drops the cache, which is fine — Pi will just get a fresh
// read once and re-cache.

interface CacheEntry { payload: WallPayload; expiresAt: number; }
const CACHE = new Map<string, CacheEntry>();
const CACHE_TTL_MS = 15_000;

// ───────────────── Endpoint ─────────────────────────────────────────────

export const getWallState = onRequest(
  { cors: true, maxInstances: 3 },
  async (req, res) => {
    const token = (req.query.t as string | undefined) ?? (req.body?.token as string | undefined);
    if (!token || typeof token !== "string" || token.length < 16) {
      res.status(400).json({ error: "missing or malformed token" });
      return;
    }

    // Serve from cache if fresh.
    const cached = CACHE.get(token);
    if (cached && cached.expiresAt > Date.now()) {
      res.set("Cache-Control", "no-store");
      res.status(200).json(cached.payload);
      return;
    }

    const db = getFirestore();

    // Resolve token → householdId.
    const tokenSnap = await db.collection("wallTokens").doc(token).get();
    if (!tokenSnap.exists) {
      res.status(404).json({ error: "unknown token" });
      return;
    }
    const tokenData = tokenSnap.data() as WallTokenDoc;
    if (tokenData.revoked) {
      res.status(403).json({ error: "token revoked" });
      return;
    }
    const householdId = tokenData.householdId;

    // Load household doc for names.
    const hhSnap = await db.collection("households").doc(householdId).get();
    if (!hhSnap.exists) {
      res.status(404).json({ error: "household not found" });
      return;
    }
    const hhData = hhSnap.data() ?? {};
    const memberNames: Record<string, string> = hhData.memberNames ?? {};

    // Load state.
    const loaded = await readHouseholdState(householdId);
    if (!loaded) {
      res.status(404).json({ error: "state not initialized" });
      return;
    }
    const view = expandCustomTemplateTypes(loaded);
    const state = view as unknown as Record<string, unknown>;

    // ── Build trimmed payload ─────────────────────────────────────────
    const today = todayIso();
    // Dynamic Dashboard scene shows a 14-day grid (2 weeks × 7), so we
    // need shifts/events out 13 days from today (inclusive).
    const windowEnd = addDays(today, 13);
    // The wall page renders a 6-week fatigue heatmap, which needs shifts
    // back 5 weeks plus a couple extra days of lookback for the per-day
    // "previous shift" scan. 6 weeks = 42 days; we go back ~45 days.
    const fatigueLookbackDays = 45;
    const windowStart = addDays(today, -fatigueLookbackDays);

    const shiftTypes: WallPayload["shiftTypes"] = (state.shiftTypes as WallPayload["shiftTypes"] ?? []).map((s) => ({
      id: s.id, name: s.name, start: s.start, end: s.end,
      crossesMidnight: s.crossesMidnight,
      sleepHours: s.sleepHours,
    }));
    const partner = state.partner as { name?: string } | undefined;

    // The same builder the Mac calendar and the commute check use, so weekly
    // templates, one-off days and cancelled shifts read the same everywhere.
    //
    // A shift is attributed to the calendar date it's scheduled on; an
    // overnight one is not carried into the next day. Doing so made the wall
    // read "both working today" on mornings when one person was home
    // recovering. wall.html works out the "recovering until" state itself.
    const typeName = new Map(shiftTypes.map((t) => [t.id, t.name]));
    const shifts: WallPayload["shifts"] = {};
    for (const [date, list] of Object.entries(buildShiftMap(view, windowStart, windowEnd))) {
      const day = list.flatMap((s) =>
        (s.who === "G" || s.who === "K") && s.shiftTypeId
          ? [{ who: s.who, shiftTypeId: s.shiftTypeId, label: typeName.get(s.shiftTypeId) ?? s.label }]
          : []);
      if (day.length > 0) shifts[date] = day;
    }

    // Coverage window.
    const coverageAll = (state.coverageRequests as Array<{
      date: string; startTime: string; endTime: string;
      status: WallPayload["coverage"][number]["status"];
      arriveBy?: string;
    }> | undefined) ?? [];
    const coverage = coverageAll
      .filter((c) => c.date >= today && c.date <= windowEnd)
      .map((c) => ({
        date: c.date, startTime: c.startTime, endTime: c.endTime,
        status: c.status, arriveBy: c.arriveBy,
      }));

    // Events window — life events (state.events) for the footer strip. Reach
    // out a full month so upcoming events populate even when they're weeks off.
    const eventsWindowEnd = addDays(today, 30);
    const eventsAll = (state.events as Array<WallPayload["events"][number]> | undefined) ?? [];
    const events = eventsAll
      .filter((e) => e.date >= today && e.date <= eventsWindowEnd)
      .map((e) => ({
        id: e.id, date: e.date, startTime: e.startTime, endTime: e.endTime,
        title: e.title, who: e.who,
      }));

    // Occasions for today + the next 7 days. Two sources merged:
    //   1. Paydays computed from state.paydays (per-person anchor + freq)
    //   2. state.occasions — user-populated array of { date, label, type }
    // The wall page reads occasions for the visible week to drive flair;
    // it specifically highlights ones whose date === today.
    const paydaysCfg = state.paydays as {
      G?: { anchor: string; freq: "weekly" | "biweekly" };
      K?: { anchor: string; freq: "weekly" | "biweekly" };
    } | undefined;
    const userOccasions = (state.occasions as Array<{ date: string; label: string; type?: WallPayload["occasions"][number]["type"]; annual?: boolean }> | undefined) ?? [];
    const occasions: WallPayload["occasions"] = [];
    for (let i = 0; i <= 7; i++) {
      const date = addDays(today, i);
      // Paydays
      if (isPaydayOn(paydaysCfg?.G?.anchor, paydaysCfg?.G?.freq, date)) {
        occasions.push({ date, label: `${selfNamePreview()}'s payday`, type: "payday" });
      }
      if (isPaydayOn(paydaysCfg?.K?.anchor, paydaysCfg?.K?.freq, date)) {
        occasions.push({ date, label: `${partnerNamePreview()}'s payday`, type: "payday" });
      }
      // User-defined birthdays / holidays / anniversaries.
      // Annual occasions ignore the year — match on MM-DD only.
      const mmDd = date.slice(5);              // "12-25"
      for (const o of userOccasions) {
        const isMatch = o.annual
          ? o.date.slice(5) === mmDd
          : o.date === date;
        if (isMatch) {
          occasions.push({
            date,
            label: o.label,
            type: o.type ?? "holiday",
          });
        }
      }
    }
    // Light helper closures so we have names available before the
    // self/partner resolution block below. Defined as local function refs
    // bound at call-time via a tiny wrapper.
    function selfNamePreview(): string {
      if (typeof state.selfName === "string") return state.selfName;
      const ns = Object.values(memberNames);
      return ns[0] ?? "Gage";
    }
    function partnerNamePreview(): string {
      if (typeof partner?.name === "string") return partner.name;
      const ns = Object.values(memberNames);
      return ns[1] ?? "Kaylene";
    }

    // Family photos for the scene-rotation slideshow.
    // Photos are uploaded to Firebase Storage by the Mac UI; a Firestore
    // doc at households/{hid}/wallPhotos/{photoId} stores { url, order? }.
    // We pull all of them here and pass the URLs straight through.
    const photoSnap = await db.collection("households").doc(householdId)
      .collection("wallPhotos").orderBy("createdAt", "desc").limit(50).get();
    const photos: string[] = photoSnap.docs
      .map((d) => String(d.data().url ?? ""))
      .filter((u) => u.length > 0);

    // Wall message board — most recent unexpired note.
    // We pull a small window rather than just the newest doc: the newest may
    // have expired, in which case the board should fall back to the most
    // recent note that is still current instead of going blank.
    //
    // Note the interaction with CACHE_TTL_MS — a message can linger on the
    // wall for up to 15s past its expiry before the next uncached read drops
    // it. Not worth invalidating the cache over for a family notice board.
    const nowMs = Date.now();
    const msgSnap = await db.collection("households").doc(householdId)
      .collection("wallMessages").orderBy("createdAt", "desc").limit(10).get();
    let message: WallPayload["message"] = null;
    for (const d of msgSnap.docs) {
      const m = d.data() ?? {};
      const text = String(m.text ?? "").trim();
      if (!text) continue;
      const expiresAt = typeof m.expiresAt === "number" ? m.expiresAt : null;
      if (expiresAt !== null && expiresAt <= nowMs) continue;
      // createdAt is a server Timestamp; tolerate a raw number too in case a
      // client ever writes one directly.
      const createdAt = typeof m.createdAt?.toMillis === "function"
        ? m.createdAt.toMillis()
        : (typeof m.createdAt === "number" ? m.createdAt : 0);
      message = {
        text: text.slice(0, 280),
        senderName: String(m.senderName ?? "").slice(0, 40),
        createdAt,
        expiresAt,
      };
      break;
    }

    // Resolve self/partner names from members.
    // Convention: self = household admin, partner = the other adult.
    let selfName = "Gage";
    let partnerName = "Kaylene";
    if (Object.keys(memberNames).length >= 2) {
      const names = Object.values(memberNames);
      selfName = names[0] ?? selfName;
      partnerName = names[1] ?? partnerName;
    }
    // Prefer state.selfName / state.partner.name if present.
    if (typeof state.selfName === "string") selfName = state.selfName;
    if (typeof partner?.name === "string") partnerName = partner.name;

    // Next self (Gage) payday for the countdown card.
    let nextPayday: WallPayload["nextPayday"] = null;
    const pdRule: { anchor?: string; freq?: "weekly" | "biweekly" } | null =
      ((state.paydays as Record<string, { anchor?: string; freq?: "weekly" | "biweekly" }> | undefined)?.G) ?? null;
    if (pdRule && typeof pdRule.anchor === "string") {
      for (let i = 0; i <= 45; i++) {
        const d = addDays(today, i);
        if (isPaydayOn(pdRule.anchor, pdRule.freq, d)) { nextPayday = { date: d }; break; }
      }
    }
    const news = await fetchTopNews();

    const commuteSnap = await db.collection("households").doc(householdId)
      .collection("commute").where("date", ">=", addDays(today, -1)).get();
    const commutes = commuteSnap.docs.map((d) => toWallCommute(d.data() as CommuteSource));

    const payload: WallPayload = {
      generatedAt: Date.now(),
      household: { name: hhData.name ?? "Home", selfName, partnerName },
      today,
      shiftTypes,
      shifts,
      coverage,
      events,
      photos,
      occasions,
      message,
      nextPayday,
      news,
      commutes,
    };

    CACHE.set(token, { payload, expiresAt: Date.now() + CACHE_TTL_MS });

    res.set("Cache-Control", "no-store");
    res.status(200).json(payload);
    logger.info("wallState served", { householdId, token: token.slice(0, 6) + "…" });
  },
);
