// "Cancel shift" dialog: asks why (called in, called off, traded), with an
// optional note. The shift stays on the calendar, marked cancelled; nothing is
// deleted (lib/writeShift.ts cancelShift).

import { useState } from "react";
import type { Palette, ThemeTokens } from "../theme";
import { compactTime, type HouseholdState } from "../state";
import { CANCEL_REASONS, MONTHS_LONG, WEEKDAYS_3, type CancelReason, type Shift } from "../data";
import { cancelShift } from "../lib/writeShift";
import { BRAND_FONT } from "./BrandMark";
import { useModalMotion } from "../lib/modalMotion";

export interface CancelShiftTarget {
  date: string;
  shift: Shift;
}

interface Props {
  target: CancelShiftTarget;
  onClose: () => void;
  palette: Palette;
  t: ThemeTokens;
  householdId: string | null;
  state: HouseholdState | null;
}

export function CancelShiftModal({ target, onClose, palette, t, householdId, state }: Props) {
  const mm = useModalMotion(true, onClose);
  const [reason, setReason] = useState<CancelReason | null>(null);
  const [note, setNote] = useState("");
  const [busy, setBusy] = useState(false);
  const [err, setErr] = useState<string | null>(null);

  const { date, shift } = target;
  const who = shift.who === "K" ? "K" : "G";
  const name = who === "G" ? state?.selfName || "Me" : state?.partner?.name || "Partner";
  const st = state?.shiftTypes?.find((x) => x.id === shift.shiftTypeId);
  const [y, m, d] = date.split("-").map(Number);
  const dayLabel = `${WEEKDAYS_3[new Date(y, m - 1, d).getDay()]}, ${MONTHS_LONG[m - 1]} ${d}`;
  const hours = st ? `${compactTime(st.start)} – ${compactTime(st.end)}` : shift.label;

  const onSubmit = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!householdId) { setErr("No household linked."); return; }
    if (!reason) { setErr("Pick a reason."); return; }
    if (!shift.shiftTypeId) { setErr("This shift can't be cancelled."); return; }
    setErr(null);
    setBusy(true);
    try {
      await cancelShift(householdId, { date, who, shiftTypeId: shift.shiftTypeId, reason, note });
      onClose();
    } catch (e) {
      setErr(e instanceof Error ? e.message : "Couldn't cancel the shift.");
      setBusy(false);
    }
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
        aria-label="Cancel shift"
        style={{
          ...mm.panel,
          position: "fixed",
          top: "50%",
          left: "50%",
          transform: "translate(-50%, -50%)",
          width: "min(360px, calc(100vw - 32px))",
          background: t.bgElev,
          color: t.text,
          borderRadius: 16,
          padding: "18px 20px 16px",
          boxShadow: "0 24px 60px rgba(0,0,0,0.4)",
          zIndex: 1101,
        }}
      >
        <div style={{ fontFamily: BRAND_FONT, fontSize: 17, fontWeight: 600, letterSpacing: "-0.02em" }}>Cancel shift</div>
        <div style={{ fontSize: 12, color: t.text2, marginTop: 3 }}>
          {name} · {dayLabel} · {hours}
        </div>

        <form onSubmit={onSubmit} style={{ display: "flex", flexDirection: "column", gap: 12, marginTop: 14 }}>
          <fieldset style={{ border: 0, margin: 0, padding: 0 }}>
            <legend style={labelStyle(t)}>Reason</legend>
            <div role="radiogroup" style={{ display: "flex", gap: 6, marginTop: 6 }}>
              {CANCEL_REASONS.map((r) => {
                const on = reason === r.id;
                return (
                  <button
                    key={r.id}
                    type="button"
                    role="radio"
                    aria-checked={on}
                    onClick={() => { setReason(r.id); setErr(null); }}
                    style={{
                      flex: 1,
                      padding: "8px 6px",
                      borderRadius: 8,
                      border: `1px solid ${on ? palette.G : t.sep}`,
                      background: on ? t.tealTint : "transparent",
                      color: on ? t.tealText : t.text,
                      font: "inherit",
                      fontSize: 13,
                      fontWeight: 600,
                      cursor: "pointer",
                    }}
                  >
                    {r.label}
                  </button>
                );
              })}
            </div>
          </fieldset>

          <label style={{ display: "flex", flexDirection: "column", gap: 5 }}>
            <span style={labelStyle(t)}>Note (optional)</span>
            <input
              type="text"
              value={note}
              onChange={(e) => setNote(e.target.value)}
              placeholder={reason === "traded" ? "Traded with…" : "Anything to add"}
              style={{
                padding: "8px 11px",
                background: t.bg,
                border: `0.5px solid ${t.sep}`,
                borderRadius: 8,
                color: t.text,
                fontSize: 13,
                fontFamily: "inherit",
                outline: "none",
                colorScheme: t.scheme === "dark" ? "dark" : "light",
              }}
            />
          </label>

          <div style={{ fontSize: 11.5, color: t.text3, lineHeight: 1.45 }}>
            The shift stays on the calendar, marked cancelled. It no longer counts as worked. You can restore it from the same menu.
          </div>
          {err && <div style={{ fontSize: 12, color: t.clayText }}>{err}</div>}

          <div style={{ display: "flex", gap: 8, justifyContent: "flex-end" }}>
            <button type="button" onClick={onClose} disabled={busy} style={btn(t, false)}>Keep shift</button>
            <button type="submit" disabled={busy || !reason} style={btn(t, true, busy || !reason)}>
              {busy ? "Saving…" : "Cancel shift"}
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
    // Clay fill: cancelling is the cautionary action (white text passes on Clay).
    background: primary ? "#8A4B38" : "transparent",
    color: primary ? "#fff" : t.text,
    fontSize: 13,
    fontWeight: 600,
    fontFamily: "inherit",
    cursor: disabled ? "not-allowed" : "pointer",
    opacity: disabled ? 0.5 : 1,
  };
}
