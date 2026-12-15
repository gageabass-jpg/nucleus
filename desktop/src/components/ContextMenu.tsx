// A small right-click menu: opens at the pointer and closes on any click
// outside, Escape, scroll or resize. Used for shift chips (ShiftContextMenu)
// and coverage chips (App.tsx).
//
// Portalled to <body>: the chips sit inside glass panels whose backdrop-filter
// would otherwise hold a position: fixed child to the panel.

import { useEffect, useLayoutEffect, useRef, useState } from "react";
import { createPortal } from "react-dom";
import type { ThemeTokens } from "../theme";
import { useModalMotion } from "../lib/modalMotion";

export interface ContextMenuItem<A extends string> {
  id: A;
  label: string;
  /** Red, with a rule above it. */
  danger?: boolean;
}

interface Props<A extends string> {
  x: number;
  y: number;
  /** Screen-reader name for the menu. */
  label: string;
  items: ContextMenuItem<A>[];
  t: ThemeTokens;
  onAction: (action: A) => void;
  onClose: () => void;
}

export function ContextMenu<A extends string>({ x, y, label, items, t, onAction, onClose }: Props<A>) {
  const mm = useModalMotion(true, onClose);
  const ref = useRef<HTMLDivElement>(null);
  const [pos, setPos] = useState({ left: x, top: y });

  // Keep the menu on screen: flip left/up when it would run off an edge.
  useLayoutEffect(() => {
    const el = ref.current;
    if (!el) return;
    const r = el.getBoundingClientRect();
    const pad = 8;
    let left = x;
    let top = y;
    if (left + r.width > window.innerWidth - pad) left = Math.max(pad, x - r.width);
    if (top + r.height > window.innerHeight - pad) top = Math.max(pad, y - r.height);
    setPos({ left, top });
    // Focus the first item so arrow keys and Enter work at once.
    el.querySelector<HTMLButtonElement>("button")?.focus();
  }, [x, y]);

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
      aria-label={label}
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
