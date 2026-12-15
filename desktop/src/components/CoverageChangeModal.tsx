// "Request Shift Modification" dialog for a coverage shift (right-click a
// coverage chip in the Coverage view). Asks the caregiver to move her hours
// to new times and says why. Nothing changes on the calendar until she
// approves on her phone; she approves or denies with a note
// (functions/src/caregiverLogic.ts `resolveChange`).

import { useState } from "react";
import type { ThemeTokens } from "../theme";
import { compactTime, type CoverageRequest } from "../state";
import { MONTHS_LONG, WEEKDAYS_3 } from "../data";
import { requestCoverageChange } from "../lib/writeCoverageRequest";
import { BRAND_FONT } from "./BrandMark";
import { useModalMotion } from "../lib/modalMotion";

const TEAL = "#0F6E64";

interface Props {
  request: CoverageRequest;
  caregiverName: string;
  onClose: () => void;
  t: ThemeTokens;
  householdId: string | null;
}

export function CoverageChangeModal({ request, caregiverName, onClose, t, householdId }: Props) {
  const mm = useModalMotion(true, onClose);
  const pending = request.proposedChange;
  const [startT, setStartT] = useState(pending?.startTime ?? request.startTime);
  const [endT, setEndT] = useState(pending?.endTime ?? request.endTime);
  const [note, setNote] = useState("");
  const [busy, setBusy] = useState(false);
  const [err, setErr] = useState<string | null>(null);

  const [y, m, d] = request.date.split("-").map(Number);
  const dayLabel = `${WEEKDAYS_3[new Date(y, m - 1, d).getDay()]}, ${MONTHS_LONG[m - 1]} ${d}`;
  const hours = (s: string, e: string) => `${compactTime(s)} – ${compactTime(e)}`;
  // An end at or before the start runs past midnight (a night shift).
  const endsNextDay = endT <= startT;
  const unchanged = startT === request.startTime && endT === request.endTime;
  const statusText =
    request.status === "confirmed" ? `${caregiverName} agreed to these hours.`
      : request.status === "pending" ? `${caregiverName} hasn't answered this day yet.`
        : `${caregiverName} turned this day down. If she approves new hours, the day is hers.`;
  const lastAnswer = request.changeResponse;

  const onSubmit = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!householdId) { setErr("No household linked."); return; }
    if (startT === endT) { setErr("Starts and ends can't be the same."); return; }
    if (unchanged) { setErr("Pick times that differ from the current ones."); return; }
    if (!note.trim()) { setErr("Say why the times need to change."); return; }
    setErr(null);
    setBusy(true);
    try {
      await requestCoverageChange(householdId, request.id, { startTime: startT, endTime: endT, endsNextDay, note });
      onClose();
    } catch (e) {
      setErr(e instanceof Error ? e.message : "Couldn't send the request.");
      setBusy(false);
    }
  };

  const input: React.CSSProperties = {
    padding: "8px 11px",
    background: t.bg,
    border: `0.5px solid ${t.sep}`,
    borderRadius: 8,
    color: t.text,
    fontSize: 13,
    fontFamily: "inherit",
    outline: "none",
    colorScheme: t.scheme === "dark" ? "dark" : "light",
  };

  return (
    <>
      <div
        onClick={onClose}
        style={{ ...mm.backdrop, position: "fixed", inset: 0, background: "rgba(0,0,0,0.5)", zIndex: 1100 }}
      />
      <div
        role="dialog"
        aria-modal="true"
        aria-label="Request shift modification"
        style={{
          ...mm.panel,
          position: "fixed",
          top: "50%",
          left: "50%",
          transform: "translate(-50%, -50%)",
          width: "min(400px, calc(100vw - 32px))",
          background: t.bgElev,
          color: t.text,
          borderRadius: 16,
          padding: "18px 20px 16px",
          boxShadow: "0 24px 60px rgba(0,0,0,0.4)",
          zIndex: 1101,
        }}
      >
        <div style={{ fontFamily: BRAND_FONT, fontSize: 17, fontWeight: 600, letterSpacing: "-0.02em" }}>Request shift modification</div>
        <div style={{ fontSize: 12, color: t.text2, marginTop: 3 }}>
          {caregiverName} · {dayLabel} · now {hours(request.startTime, request.endTime)}
        </div>
        <div style={{ fontSize: 12, color: t.text3, marginTop: 6, lineHeight: 1.45 }}>{statusText}</div>

        {pending && (
          <div style={{ marginTop: 10, padding: "8px 10px", borderRadius: 8, background: t.tealTint, color: t.tealText, fontSize: 12, lineHeight: 1.45 }}>
            Already asked for {hours(pending.startTime, pending.endTime)}{pending.note ? `: “${pending.note}”` : ""}. Sending again replaces that ask.
          </div>
        )}
        {!pending && lastAnswer && (
          <div style={{ marginTop: 10, padding: "8px 10px", borderRadius: 8, background: lastAnswer.approved ? t.tealTint : t.clayTint, color: lastAnswer.approved ? t.tealText : t.clayText, fontSize: 12, lineHeight: 1.45 }}>
            Last ask: {caregiverName} {lastAnswer.approved ? "approved" : "denied"} {hours(lastAnswer.startTime, lastAnswer.endTime)}{lastAnswer.note ? `: “${lastAnswer.note}”` : "."}
          </div>
        )}

        <form onSubmit={onSubmit} style={{ display: "flex", flexDirection: "column", gap: 12, marginTop: 14 }}>
          <div style={{ display: "flex", gap: 10 }}>
            <label style={{ flex: 1, display: "flex", flexDirection: "column", gap: 5 }}>
              <span style={labelStyle(t)}>New start</span>
              <input type="time" value={startT} onChange={(e) => setStartT(e.target.value)} required style={input} />
            </label>
            <label style={{ flex: 1, display: "flex", flexDirection: "column", gap: 5 }}>
              <span style={labelStyle(t)}>New end{endsNextDay ? " (next day)" : ""}</span>
              <input type="time" value={endT} onChange={(e) => setEndT(e.target.value)} required style={input} />
            </label>
          </div>

          <label style={{ display: "flex", flexDirection: "column", gap: 5 }}>
            <span style={labelStyle(t)}>Reason</span>
            <textarea
              value={note}
              onChange={(e) => setNote(e.target.value)}
              placeholder="Why the times need to change"
              rows={3}
              maxLength={1000}
              style={{ ...input, resize: "vertical", lineHeight: 1.45 }}
            />
          </label>

          <div style={{ fontSize: 11.5, color: t.text3, lineHeight: 1.45 }}>
            {caregiverName} gets a notification. The current hours stay until she approves. She can approve or deny with a note.
          </div>
          {err && <div style={{ fontSize: 12, color: t.clayText }}>{err}</div>}

          <div style={{ display: "flex", gap: 8, justifyContent: "flex-end" }}>
            <button type="button" onClick={onClose} disabled={busy} style={btn(t, false)}>Cancel</button>
            <button type="submit" disabled={busy} style={btn(t, true, busy)}>
              {busy ? "Sending…" : "Send request"}
            </button>
          </div>
        </form>
      </div>
    </>
  );
}

function labelStyle(t: ThemeTokens): React.CSSProperties {
  return { fontSize: 10.5, fontWeight: 700, color: t.text3, letterSpacing: "0.08em", textTransform: "uppercase", padding: 0 };
}

function btn(t: ThemeTokens, primary: boolean, disabled = false): React.CSSProperties {
  return {
    padding: "8px 14px",
    borderRadius: 8,
    border: primary ? 0 : `0.5px solid ${t.sep}`,
    background: primary ? TEAL : "transparent",
    color: primary ? "#fff" : t.text,
    fontSize: 13,
    fontWeight: 600,
    fontFamily: "inherit",
    cursor: disabled ? "not-allowed" : "pointer",
    opacity: disabled ? 0.5 : 1,
  };
}
