// "Shipping Board" — every package on its way, opened from a row of the
// sidebar's Packages card. Each package shows who it's from (or its label),
// what it is, the carrier and the last four digits of its tracking number,
// when it shipped, when it should arrive and its latest status, then whether
// its two sources work: the carrier's tracking API and the email inbox it
// came from (a check, an X, or a ? while the carrier doesn't know the number
// yet; the reason is in the tooltip). The package
// it was opened from is marked and scrolled to. Click a date to show that day
// on the calendar.
//
// Anchored beside the card like the day and shift popovers (glass-pop, tail,
// pop-in, Escape closes), so it opens to the right of the sidebar.

import { useEffect, useLayoutEffect, useRef, useState, type CSSProperties, type ReactNode } from "react";
import { Package } from "lucide-react";
import type { Palette } from "../theme";
import { computePopoverPos, tailStyleFor, type PopoverPos } from "../lib/popoverPos";
import { useModalMotion } from "../lib/modalMotion";
import { subscribeInboxLinks, type InboxLink } from "../lib/emailInboxes";
import { CheckCircleIcon, QuestionIcon, XSquareIcon } from "./ui/status-glyphs";
import {
  apiState, arrivalText, calendarDay, maskTracking, packageName, STATUS_TEXT, type PackageStatus, type TrackedPackage,
} from "../lib/packages";

interface Props {
  householdId: string;
  packages: ReadonlyArray<TrackedPackage>;
  /** The package it was opened from: marked and scrolled to. */
  focusId: string | null;
  /** The Packages card; the board sits beside it. */
  anchor: DOMRect | null;
  today: string;
  palette: Palette;
  onSelectDate: (date: string) => void;
  onClose: () => void;
}

const WIDTH = 440;

/** Green, red and yellow, as asked for these marks: the one place the board
 *  uses red and yellow. Each is a shade that reads on Paper and on Ink. */
const OK = "text-accent-foreground";
const BAD = "text-[#DC2626] dark:text-[#F87171]";
const WAIT = "text-[#B7791F] dark:text-[#FACC15]";

/** "API ✓" / "Email ✗": a word and its mark, the reason in the tooltip. */
function Source({ label, mark, why }: { label: string; mark: "ok" | "bad" | "wait" | "none"; why: string }) {
  const icon: ReactNode =
    mark === "ok" ? <CheckCircleIcon size={13} className={OK} />
      : mark === "bad" ? <XSquareIcon size={13} className={BAD} />
      : mark === "wait" ? <QuestionIcon size={13} className={WAIT} />
      : <span className="text-muted-foreground">–</span>;
  return (
    <span className="inline-flex items-center gap-1" title={why} aria-label={`${label}: ${why}`}>
      <span aria-hidden="true">{label}</span>
      <span aria-hidden="true" className="inline-flex">{icon}</span>
    </span>
  );
}

/** "Mon, Dec 14" for a YYYY-MM-DD day. */
function day(iso: string): string {
  const [y, m, d] = iso.split("-").map(Number);
  return new Date(Date.UTC(y, m - 1, d)).toLocaleDateString("en-US", { weekday: "short", month: "short", day: "numeric", timeZone: "UTC" });
}

/** The day a millisecond time falls on, here, as YYYY-MM-DD. */
function localDay(ms: number): string {
  const d = new Date(ms);
  return `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, "0")}-${String(d.getDate()).padStart(2, "0")}`;
}

/** Status pill colours: Teal while it moves, Clay when something is wrong, muted once it's done. */
function pillClass(s: PackageStatus): string {
  if (s === "exception") return "bg-[color-mix(in_srgb,#8A4B38_14%,transparent)] text-[#8A4B38] dark:text-[#D78F77]";
  if (s === "delivered") return "bg-foreground/5 text-muted-foreground";
  return "bg-accent text-accent-foreground";
}

export function ShippingBoard({ householdId, packages, focusId, anchor, today, palette, onSelectDate, onClose }: Props) {
  const cardRef = useRef<HTMLDivElement>(null);
  const focusRef = useRef<HTMLLIElement>(null);
  const [pos, setPos] = useState<PopoverPos | null>(() => (anchor ? computePopoverPos(anchor, WIDTH, 360) : null));
  const mm = useModalMotion(true, onClose);
  const [links, setLinks] = useState<InboxLink[] | null>(null);
  useEffect(() => subscribeInboxLinks(householdId, setLinks), [householdId]);

  /** The inbox side: the package owner's linked inboxes (any, when no owner is known). */
  const emailMark = (p: TrackedPackage): { mark: "ok" | "bad" | "none"; why: string } => {
    if (!links) return { mark: "none", why: "Checking inboxes…" };
    const mine = links.filter((l) => !p.owner || l.ownerCode === p.owner);
    if (!mine.length) return { mark: "bad", why: "No inbox linked for this person" };
    const broken = mine.filter((l) => l.status !== "active");
    if (broken.length === mine.length) return { mark: "bad", why: "Inbox needs reconnecting in Integrations" };
    return { mark: "ok", why: broken.length ? "Reading email (another inbox needs reconnecting)" : "Reading email" };
  };
  const apiMark = (p: TrackedPackage): { mark: "ok" | "bad" | "wait" | "none"; why: string } => {
    const s = apiState(p);
    const err = p.checkError ?? p.uspsError;
    if (s === "none") return { mark: "none", why: `${p.carrier} has no tracking API in Nucleus` };
    if (s === "ok") return { mark: "ok", why: `${p.carrier} tracking answered` };
    if (s === "failed") return { mark: "bad", why: err ?? "Carrier check failed" };
    return { mark: "wait", why: err ?? `${p.carrier} hasn't been asked yet` };
  };

  useLayoutEffect(() => {
    if (!anchor) return;
    const card = cardRef.current;
    if (card) setPos(computePopoverPos(anchor, card.offsetWidth, card.offsetHeight));
  }, [anchor, packages.length]);

  useEffect(() => {
    focusRef.current?.scrollIntoView({ block: "nearest" });
  }, [focusId]);

  const anchored = !!anchor && !!pos;
  const width = `min(${WIDTH}px, calc(100vw - 32px))`;
  const wrapperStyle: CSSProperties = anchored
    ? { position: "fixed", left: pos!.left, top: pos!.top, width, overflow: "visible", zIndex: 1001 }
    : { position: "fixed", top: "50%", left: "50%", transform: "translate(-50%, -50%)", width, overflow: "visible", zIndex: 1001 };
  const popIn: CSSProperties = {
    ...mm.popover,
    transformOrigin: anchored && pos ? `${pos.side === "right" ? "left" : "right"} ${pos.tailTop}px` : "center",
  };
  const ownerColor = (p: TrackedPackage) =>
    p.owner === "G" ? palette.G : p.owner === "K" ? palette.K : "var(--muted-foreground)";

  return (
    <div onClick={onClose} style={{ ...mm.backdrop, position: "fixed", inset: 0, zIndex: 1000 }}>
      <div data-motion="" style={{ ...wrapperStyle, ...popIn }} onClick={(e) => e.stopPropagation()}>
        {anchored && pos && <div aria-hidden="true" style={tailStyleFor(pos, "var(--glass-fill-strong)")} />}
        <div
          ref={cardRef}
          role="dialog"
          aria-label="Shipping Board"
          className="glass-pop relative overflow-hidden rounded-2xl border border-border/70 bg-popover text-popover-foreground shadow-2xl"
        >
          <header className="flex items-center gap-2.5 px-4 pt-3.5 pb-2.5">
            <Package aria-hidden="true" className="size-4 text-muted-foreground" />
            <h2 className="m-0 flex-1 font-[family-name:var(--font-display)] text-[15px] font-semibold tracking-[-0.02em]">Shipping Board</h2>
            <span className="text-xs tabular-nums text-muted-foreground">{packages.length}</span>
          </header>

          {packages.length ? (
            <ul className="scrollbar-hide m-0 max-h-[min(460px,70vh)] list-none space-y-1 overflow-y-auto px-2 pb-2">
              {packages.map((p) => {
                const due = calendarDay(p);
                const name = packageName(p);
                const what = p.item && p.item !== name ? p.item : p.label && p.merchant ? p.merchant : "";
                const focused = p.id === focusId;
                return (
                  <li
                    key={p.id}
                    ref={focused ? focusRef : undefined}
                    aria-current={focused ? "true" : undefined}
                    className={`rounded-xl px-2.5 py-2 ${focused ? "bg-foreground/[0.06] ring-1 ring-border" : ""}`}
                  >
                    <div className="flex items-start gap-2.5">
                      <span aria-hidden="true" className="mt-1 h-3.5 w-[3px] shrink-0 rounded-sm" style={{ background: ownerColor(p) }} />
                      <div className="min-w-0 flex-1">
                        <div className="flex items-baseline gap-2">
                          <span className="min-w-0 flex-1 truncate text-[13px] font-medium text-foreground">{name}</span>
                          <span className={`shrink-0 rounded-full px-2 py-px text-[11px] font-medium ${pillClass(p.status)}`}>
                            {STATUS_TEXT[p.status]}
                          </span>
                        </div>
                        {what && <div className="truncate text-xs text-muted-foreground">{what}</div>}
                        <dl className="m-0 mt-1.5 grid grid-cols-[4.5rem_minmax(0,1fr)] gap-x-3 gap-y-0.5 text-xs tabular-nums">
                          <dt className="text-muted-foreground">Carrier</dt>
                          <dd className="m-0 text-foreground/90">{p.carrier} {maskTracking(p.tracking)}</dd>
                          <dt className="text-muted-foreground">Shipped</dt>
                          <dd className="m-0 text-foreground/90">
                            {p.shippedOn ? day(p.shippedOn) : <span className="text-muted-foreground">Not given · found {day(localDay(p.firstSeenAt))}</span>}
                          </dd>
                          <dt className="text-muted-foreground">{p.status === "delivered" ? "Delivered" : "Estimated"}</dt>
                          <dd className="m-0">
                            {due ? (
                              <button
                                type="button"
                                onClick={() => { onSelectDate(due); onClose(); }}
                                title="Show this day on the calendar"
                                className="block rounded-md p-0 text-left text-foreground/90 underline-offset-2 outline-none hover:underline focus-visible:ring-2 focus-visible:ring-ring"
                              >
                                {day(due)}
                              </button>
                            ) : (
                              <span className="text-muted-foreground">No date yet</span>
                            )}
                          </dd>
                          <dt className="text-muted-foreground">Status</dt>
                          <dd className="m-0 truncate text-left text-foreground/90" title={p.statusLine}>{p.statusLine || arrivalText(p, today)}</dd>
                          <dd className="col-start-2 m-0 mt-0.5 flex items-center gap-3 text-[11px] text-muted-foreground">
                            <Source label="API" {...apiMark(p)} />
                            <Source label="Email" {...emailMark(p)} />
                          </dd>
                        </dl>
                      </div>
                    </div>
                  </li>
                );
              })}
            </ul>
          ) : (
            <p className="m-0 px-4 pb-4 text-[13px] text-muted-foreground">Nothing on its way.</p>
          )}
        </div>
      </div>
    </div>
  );
}
