// ICS Data — surfaced inside FamilyConsole, under Email inboxes.
//
// The calendar feeds (.ics / webcal links) Nucleus imports events from. The
// first is the health calendar (copied in from the server's secret on the first
// sync). Each feed says whose events they are, and whether they show as
// appointments (the green APPT rows) or as ordinary life events.
// Self-contained: FamilyConsole needs one import and one tag.

import { useEffect, useRef, useState } from "react";
import type { Palette, ThemeTokens } from "../theme";
import { useHouseholdLook } from "../lib/householdLook";
import {
  addIcsFeed, maskFeedUrl, removeIcsFeed, subscribeIcsFeeds, syncIcsFeeds, updateIcsFeed,
  type FeedKind, type FeedWho, type IcsFeed,
} from "../lib/icsFeeds";

interface Props {
  householdId: string | null;
  t: ThemeTokens;
  palette: Palette;
}

interface Draft { id: string | null; name: string; url: string; who: FeedWho; kind: FeedKind }

const when = (ms: number) =>
  new Date(ms).toLocaleString("en-US", { weekday: "short", month: "short", day: "numeric", hour: "numeric", minute: "2-digit" });
const plural = (n: number, one: string, many = `${one}s`) => `${n} ${n === 1 ? one : many}`;

export function IcsFeedsSection({ householdId, t, palette }: Props) {
  const look = useHouseholdLook();
  const [feeds, setFeeds] = useState<IcsFeed[] | null>(null);
  const [denied, setDenied] = useState(false);
  const [busy, setBusy] = useState<string | null>(null);
  const [err, setErr] = useState<string | null>(null);
  const [note, setNote] = useState<string | null>(null);
  const [draft, setDraft] = useState<Draft | null>(null);
  const [shown, setShown] = useState<string | null>(null);   // the feed whose full link is on screen
  const autoSynced = useRef(false);

  useEffect(() => {
    if (!householdId) return;
    return subscribeIcsFeeds(householdId, setFeeds, (e) => {
      if ((e as { code?: string }).code === "permission-denied") setDenied(true);
    });
  }, [householdId]);

  const run = async (key: string, fn: () => Promise<void>) => {
    setErr(null); setNote(null); setBusy(key);
    try { await fn(); }
    catch (e) { setErr(e instanceof Error ? e.message : "Something went wrong."); }
    finally { setBusy(null); }
  };

  const sync = (key = "sync") => run(key, async () => {
    if (!householdId) return;
    const r = await syncIcsFeeds(householdId);
    const failed = r.feeds.filter((f) => f.error);
    if (r.feeds.length === 0) { setNote("No calendar links yet."); return; }
    const bits = [
      `Synced ${plural(r.feeds.length - failed.length, "calendar")}`,
      r.added ? `added ${plural(r.added, "event")}` : "nothing new",
      ...(r.updated ? [`${r.updated} already on the calendar`] : []),
      ...(failed.length ? [`${failed.map((f) => f.name).join(", ")} couldn't be read`] : []),
    ];
    setNote(`${bits.join("; ")}.`);
  });

  // With no feeds listed yet, one sync copies the health calendar in from the server.
  useEffect(() => {
    if (feeds && feeds.length === 0 && !denied && householdId && !autoSynced.current) {
      autoSynced.current = true;
      void sync("first");
    }
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [feeds, denied, householdId]);

  const whoLabel = (w: FeedWho) =>
    w === "G" ? look.names.G : w === "K" ? look.names.K : w === "Daisy" ? "Daisy" : "Family";
  const whoChoices: FeedWho[] = look.hasPartner ? ["G", "K", "Daisy", "family"] : ["G", "family"];

  const save = () => run("save", async () => {
    if (!householdId || !draft) return;
    const f = { name: draft.name, url: draft.url, who: draft.who, kind: draft.kind };
    let id = draft.id;
    if (id) await updateIcsFeed(householdId, id, f);
    else id = await addIcsFeed(householdId, f);
    setDraft(null);
    const r = await syncIcsFeeds(householdId);
    const mine = r.feeds.find((x) => x.id === id);
    setNote(mine?.error
      ? `Saved, but the link couldn't be read: ${mine.error}`
      : `Saved and synced${mine ? `: ${plural(mine.count, "event")} from today on` : ""}.`);
  });

  const remove = (f: IcsFeed) => {
    if (!window.confirm(`Remove ${f.name}?\n\nIts events from today on come off the calendar. Past ones stay.`)) return;
    void run(`off-${f.id}`, async () => {
      if (!householdId) return;
      await removeIcsFeed(householdId, f.id);
      await syncIcsFeeds(householdId);
      setNote(`${f.name} is removed.`);
    });
  };

  const btn = (accent?: boolean, danger?: boolean): React.CSSProperties => ({
    padding: "6px 12px", borderRadius: 7, fontFamily: "inherit", fontSize: 12, fontWeight: 600, letterSpacing: "-0.01em",
    whiteSpace: "nowrap", cursor: busy ? "default" : "pointer", opacity: busy ? 0.55 : 1,
    border: `0.5px solid ${accent ? palette.G : danger ? "rgba(138,75,56,0.45)" : t.sep}`,
    background: accent ? palette.G : "transparent",
    color: accent ? "#fff" : danger ? t.clayText : t.text,
  });
  const small = { fontSize: 11, color: t.text3, lineHeight: 1.5 } as const;
  const field: React.CSSProperties = {
    padding: "6px 8px", borderRadius: 6, border: `0.5px solid ${t.sep}`, background: t.bg, color: t.text,
    fontFamily: "inherit", fontSize: 12, minWidth: 0,
  };
  const mono: React.CSSProperties = {
    fontSize: 11, fontFamily: "var(--font-mono, ui-monospace, 'SF Mono', Menlo, monospace)", color: t.text2,
    wordBreak: "break-all", userSelect: "all",
  };

  if (denied) {
    return <div style={{ fontSize: 13, color: t.text2, lineHeight: 1.5 }}>Only the household's admin can see and change the calendar links.</div>;
  }

  return (
    <div style={{ display: "flex", flexDirection: "column", gap: 12 }}>
      {feeds === null || busy === "first" ? (
        <div style={{ fontSize: 13, color: t.text2 }}>Loading…</div>
      ) : feeds.length === 0 ? (
        <div style={{ fontSize: 13, color: t.text2, lineHeight: 1.5 }}>
          No calendar links yet. Add an .ics or webcal link and Nucleus copies its events onto the calendar.
        </div>
      ) : (
        <div style={{ display: "flex", flexDirection: "column", gap: 8 }}>
          {feeds.map((f) => (
            <div key={f.id} style={{ display: "flex", flexDirection: "column", gap: 6, padding: "8px 10px", borderRadius: 8, border: `0.5px solid ${t.sep}`, background: t.bg }}>
              <div style={{ display: "flex", alignItems: "center", gap: 10 }}>
                <span style={{ width: 8, height: 8, borderRadius: 999, flexShrink: 0, background: f.lastError ? "#8A4B38" : "#0F6E64" }} />
                <div style={{ flex: 1, minWidth: 0 }}>
                  <div style={{ fontSize: 13, fontWeight: 600, color: t.text, overflow: "hidden", textOverflow: "ellipsis", whiteSpace: "nowrap" }}>{f.name}</div>
                  <div style={{ ...small, color: f.lastError ? t.clayText : t.text3 }}>
                    {whoLabel(f.who)} · {f.kind === "appointments" ? "appointments" : "events"}
                    {f.lastError
                      ? ` · ${f.lastError}`
                      : f.lastSyncAt ? ` · synced ${when(f.lastSyncAt)}, ${plural(f.lastCount ?? 0, "event")} ahead` : " · not synced yet"}
                  </div>
                </div>
                <button type="button" disabled={!!busy} style={btn()}
                  onClick={() => { setErr(null); setNote(null); setDraft({ id: f.id, name: f.name, url: f.url, who: f.who, kind: f.kind }); }}>
                  Edit
                </button>
                <button type="button" disabled={!!busy} onClick={() => remove(f)} style={btn(false, true)}>Remove</button>
              </div>
              <div style={{ display: "flex", alignItems: "center", gap: 6 }}>
                <div style={{ ...mono, flex: 1 }}>{shown === f.id ? f.url : maskFeedUrl(f.url)}</div>
                <button type="button" style={{ ...btn(), padding: "3px 8px", fontSize: 11 }}
                  onClick={() => setShown(shown === f.id ? null : f.id)}>{shown === f.id ? "Hide" : "Show link"}</button>
                <button type="button" style={{ ...btn(), padding: "3px 8px", fontSize: 11 }}
                  onClick={async () => { try { await navigator.clipboard.writeText(f.url); setNote(`${f.name} link copied.`); } catch { setShown(f.id); } }}>
                  Copy
                </button>
              </div>
            </div>
          ))}
        </div>
      )}

      {!draft && (
        <div style={{ display: "flex", flexWrap: "wrap", gap: 6 }}>
          <button type="button" disabled={!!busy || !householdId} style={btn(feeds?.length === 0)}
            onClick={() => { setErr(null); setNote(null); setDraft({ id: null, name: "", url: "", who: "family", kind: "events" }); }}>
            Add calendar link
          </button>
          {!!feeds?.length && (
            <button type="button" disabled={!!busy} onClick={() => void sync()} style={{ ...btn(), marginLeft: "auto" }}>
              {busy === "sync" ? "Syncing…" : "Sync now"}
            </button>
          )}
        </div>
      )}

      {draft && (
        <form
          onSubmit={(e) => { e.preventDefault(); void save(); }}
          style={{ display: "flex", flexDirection: "column", gap: 8, padding: 10, borderRadius: 8, border: `0.5px solid ${t.sep}`, background: t.bg }}
        >
          <div style={{ display: "flex", flexWrap: "wrap", gap: 6 }}>
            <input
              type="text" required autoFocus placeholder="Name, e.g. School calendar" aria-label="Name" maxLength={80}
              value={draft.name} onChange={(e) => setDraft({ ...draft, name: e.target.value })}
              style={{ ...field, flex: "1 1 150px" }}
            />
            <input
              type="text" required placeholder="webcal://… or https://….ics" aria-label="Calendar link"
              value={draft.url} onChange={(e) => setDraft({ ...draft, url: e.target.value })}
              autoComplete="off" spellCheck={false} style={{ ...field, flex: "2 1 220px" }}
            />
          </div>
          <div style={{ display: "flex", flexWrap: "wrap", alignItems: "center", gap: 6 }}>
            <span style={{ ...small, color: t.text2 }}>Whose:</span>
            {whoChoices.map((w) => (
              <button key={w} type="button" disabled={!!busy} aria-pressed={draft.who === w}
                onClick={() => setDraft({ ...draft, who: w })} style={{ ...btn(draft.who === w), padding: "4px 10px" }}>
                {whoLabel(w)}
              </button>
            ))}
          </div>
          <label style={{ display: "flex", alignItems: "center", gap: 6, fontSize: 12, color: t.text2, cursor: "pointer" }}>
            <input type="checkbox" checked={draft.kind === "appointments"}
              onChange={(e) => setDraft({ ...draft, kind: e.target.checked ? "appointments" : "events" })} />
            Show as appointments (for a MyChart or other health calendar)
          </label>
          <div style={{ display: "flex", alignItems: "center", gap: 6 }}>
            <span style={{ flex: 1 }} />
            <button type="button" disabled={!!busy} onClick={() => setDraft(null)} style={btn()}>Cancel</button>
            <button type="submit" disabled={!!busy} style={btn(true)}>{busy === "save" ? "Saving…" : draft.id ? "Save" : "Add"}</button>
          </div>
        </form>
      )}

      {(note || err) && (
        <div style={{ fontSize: 12, color: err ? t.clayText : t.text2, lineHeight: 1.5 }}>{err ?? note}</div>
      )}

      <div style={small}>
        Nucleus reads each link when {look.names.G} opens the phone app, and when you press Sync now. It copies events from
        today to about 13 months out. Edits you make to an imported event are replaced on the next sync. A link is a password to
        that calendar, so only the admin can see it here. Repeating events show only their first date.
      </div>
    </div>
  );
}
