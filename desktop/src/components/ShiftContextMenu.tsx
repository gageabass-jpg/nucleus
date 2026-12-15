// Right-click menu for a shift chip or day-card row: Edit, Cancel, Delete for
// a shift that is on; Restore and Delete for one already cancelled. Opens at
// the pointer and closes on any click outside, Escape, scroll or resize.
//
// Portalled to <body>: the chips sit inside glass panels whose backdrop-filter
// would otherwise hold a position: fixed child to the panel.

import { useEffect, useLayoutEffect, useRef, useState } from "react";
import { createPortal } from "react-dom";
import type { ThemeTokens } from "../theme";
import type { Shift } from "../data";
import { useModalMotion } from "../lib/modalMotion";

export interface ShiftMenuTarget {
  date: string;
  shift: Shift;
  x: number;
  y: number;
}

export type ShiftMenuAction = "edit" | "cancel" | "restore" | "delete";

interface Props {
  target: ShiftMenuTarget;
  t: ThemeTokens;
  onAction: (action: ShiftMenuAction) => void;
  onClose: () => void;
}

export function ShiftContextMenu({ target, t, onAction, onClose }: Props) {
  const mm = useModalMotion(true, onClose);
  const ref = useRef<HTMLDivElement>(null);
  const [pos, setPos] = useState({ left: target.x, top: target.y });
  const cancelled = !!target.shift.cancelled;
  const recurring = target.shift.source?.kind === "template" || target.shift.source?.kind === "alt-weekend";

  const items: Array<{ id: ShiftMenuAction; label: string; danger?: boolean }> = cancelled
    ? [
        { id: "restore", label: "Restore shift" },
        { id: "delete", label: recurring ? "Mark day off" : "Delete", danger: true },
      ]
    : [
        { id: "edit", label: "Edit…" },
        { id: "cancel", label: "Cancel shift…" },
        { id: "delete", label: recurring ? "Mark day off" : "Delete", danger: true },
      ];

  // Keep the menu on screen: flip left/up when it would run off an edge.
  useLayoutEffect(() => {
    const el = ref.current;
    if (!el) return;
    const r = el.getBoundingClientRect();
    const pad = 8;
    let left = target.x;
    let top = target.y;
    if (left + r.width > window.innerWidth - pad) left = Math.max(pad, target.x - r.width);
    if (top + r.height > window.innerHeight - pad) top = Math.max(pad, target.y - r.height);
    setPos({ left, top });
    // Focus the first item so arrow keys and Enter work at once.
    el.querySelector<HTMLButtonElement>("button")?.focus();
  }, [target.x, target.y]);

  useEffect(() => {
    const onDown = (e: MouseEvent) => {
      if (ref.current && !ref.current.contains(e.target as Node)) onClose();
    };
    const close = () => onClose();
    window.addEventListener("mousedown", onDown, true);
    window.addEventListener("scroll", close, true);
    window.addEventListener("resize", close);
    window.addEventListener("blur", close);
    return () => {
      window.removeEventListener("mousedown", onDown, true);
      window.removeEventListener("scroll", close, true);
      window.removeEventListener("resize", close);
      window.removeEventListener("blur", close);
    };
  }, [onClose]);

  const onKeyDown = (e: React.KeyboardEvent) => {
    if (e.key !== "ArrowDown" && e.key !== "ArrowUp") return;
    e.preventDefault();
    const buttons = Array.from(ref.current?.querySelectorAll<HTMLButtonElement>("button") ?? []);
    const i = buttons.indexOf(document.activeElement as HTMLButtonElement);
    const next = e.key === "ArrowDown" ? (i + 1) % buttons.length : (i - 1 + buttons.length) % buttons.length;
    buttons[next]?.focus();
  };

  return createPortal(
    <div
      ref={ref}
      role="menu"
      aria-label="Shift actions"
      className="glass-tip"
      onKeyDown={onKeyDown}
      onContextMenu={(e) => e.preventDefault()}
      style={{
        ...mm.popover,
        position: "fixed",
        left: pos.left,
        top: pos.top,
        zIndex: 1200,
        minWidth: 168,
        padding: 4,
        borderRadius: 10,
        border: "1px solid var(--glass-line)",
        display: "flex",
        flexDirection: "column",
        fontSize: 13,
      }}
    >
      {items.map((it, i) => (
        <div key={it.id}>
          {it.danger && i > 0 && <div style={{ height: 1, background: t.sep, margin: "4px 6px" }} />}
          <button
            type="button"
            role="menuitem"
            onClick={() => onAction(it.id)}
            className="shift-menu-item"
            style={{
              display: "block",
              width: "100%",
              textAlign: "left",
              padding: "6px 10px",
              border: 0,
              borderRadius: 6,
              background: "transparent",
              color: it.danger ? t.clayText : t.text,
              font: "inherit",
              fontWeight: 500,
              cursor: "pointer",
            }}
          >
            {it.label}
          </button>
        </div>
      ))}
    </div>,
    document.body,
  );
}
