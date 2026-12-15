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
import { Info, Mail, Package, X } from "lucide-react";
import { AnimatePresence, motion, useReducedMotion } from "motion/react";
import type { Palette } from "../theme";
import { computePopoverPos, tailStyleFor, type PopoverPos } from "../lib/popoverPos";
import { useModalMotion } from "../lib/modalMotion";
import { subscribeInboxLinks, type InboxLink } from "../lib/emailInboxes";
import { subscribeMailDays, updatedText, type MailDay, type PackageScanMeta } from "../lib/mail";
import { CheckCircleIcon, NumberCircleIcon, NumberSquareIcon, QuestionIcon, XSquareIcon } from "./ui/status-glyphs";
import {
  apiState, arrivalText, calendarDay, maskTracking, packageName, STATUS_TEXT, type PackageStatus, type TrackedPackage,
} from "../lib/packages";

interface Props {
  householdId: string;
  /** The last package scan, for the info panel (households/{hid}/meta/packageScan). */
  scan: PackageScanMeta;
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

type Mark = "ok" | "bad" | "wait" | "none";

/** Green, red and yellow, as asked for these marks: the one place the board
 *  uses red and yellow. Each is a shade that reads on Paper and on Ink. */
const OK = "text-accent-foreground";
const BAD = "text-[#DC2626] dark:text-[#F87171]";
const WAIT = "text-[#B7791F] dark:text-[#FACC15]";

/** A mark alone, for the info panel. */
function StatusMark({ mark }: { mark: Mark }) {
  if (mark === "ok") return <CheckCircleIcon aria-label="Working" size={13} className={`shrink-0 ${OK}`} />;
  if (mark === "bad") return <XSquareIcon aria-label="Not working" size={13} className={`shrink-0 ${BAD}`} />;
  if (mark === "wait") return <QuestionIcon aria-label="Not known yet" size={13} className={`shrink-0 ${WAIT}`} />;
  return <span aria-hidden="true" className="inline-block w-[13px] shrink-0 text-center text-muted-foreground">–</span>;
}

/** "API ✓" / "Email ✗": a word and its mark, the reason in the tooltip. */
function Source({ label, mark, why }: { label: string; mark: Mark; why: string }) {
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

const CARRIERS = [["usps", "USPS"], ["ups", "UPS"], ["fedex", "FedEx"]] as const;

/** One carrier's last run, as a mark and a line. */
function carrierRow(c: { checked: number; failed: number; skipped?: string; lastError?: string } | undefined): { mark: Mark; text: string; why?: string } {
  if (!c) return { mark: "none", text: "Nothing to check" };
  if (c.skipped) return { mark: "bad", text: c.skipped === "no key" || /key/.test(c.skipped) ? "No API key set" : c.skipped };
  if (c.failed) {
    const err = c.lastError ?? "failed";
    const waiting = /doesn't know|no entry|not found/i.test(err);
    if (waiting) return { mark: "wait", text: c.failed === 1 ? "Tracking ID not yet recognized" : `${c.failed} tracking IDs not yet recognized`, why: err };
    return { mark: "bad", text: `${c.checked ? `${c.checked} answered, ` : ""}${c.failed} failed · ${err}` };
  }
  return c.checked ? { mark: "ok", text: `${c.checked} answered` } : { mark: "none", text: "Nothing to check" };
}

/** "Today" / "Yesterday" / "Sat, Dec 12". */
function mailDayName(iso: string, today: string): string {
  if (iso === today) return "Today";
  const [y, m, d] = today.split("-").map(Number);
  const yest = new Date(Date.UTC(y, m - 1, d - 1)).toISOString().slice(0, 10);
  return iso === yest ? "Yesterday" : day(iso);
}

const pieces = (n: number) => `${n} piece${n === 1 ? "" : "s"} of mail`;

/** Today's mail, from the USPS Informed Delivery digest (the phone's Mail & packages sheet, on the Mac). */
function MailView({ days, today }: { days: MailDay[] | null; today: string }) {
  if (!days) return <p className="m-0 px-4 pb-4 text-[13px] text-muted-foreground">Loading…</p>;
  const m = days.find((d) => d.date <= today);
  if (!m) {
    return (
      <p className="m-0 px-4 pb-4 text-[13px] leading-[18px] text-muted-foreground">
        No USPS mail digest read yet. The scan reads it each morning at 7 from the "Nucleus Package Review" label in Gmail or the "Nucleus Package Track" folder in iCloud.
      </p>
    );
  }
  const from = m.from ?? [];
  const scanned = m.scanned ?? [];
  // One list: the senders USPS named, then those Claude read off the envelope images.
  const senders = [...from, ...scanned];
  const unnamed = Math.max(0, (m.count ?? 0) - from.length - scanned.length);
  const earlier = days.filter((d) => d.date < m.date).slice(0, 6);
  return (
    <div className="scrollbar-hide max-h-[min(460px,70vh)] overflow-y-auto px-4 pb-3">
      <div className="flex items-baseline gap-2">
        <span className="font-[family-name:var(--font-display)] text-[28px] font-semibold leading-none tabular-nums">{m.count ?? 0}</span>
        <span className="text-xs text-muted-foreground">{m.count === 1 ? "piece of mail" : "pieces of mail"} · {mailDayName(m.date, today)}</span>
      </div>
      {senders.length > 0 && (
        <ul className="m-0 mt-2.5 list-none space-y-0.5 p-0">
          {senders.map((f, i) => (
            <li key={`${f}-${i}`} className="flex items-center gap-2.5 rounded-lg py-1 text-[13px] text-foreground/90">
              <Mail aria-hidden="true" className="size-3.5 shrink-0 text-muted-foreground" />
              <span className="min-w-0 flex-1 truncate">{f}</span>
            </li>
          ))}
        </ul>
      )}
      {unnamed > 0 && (
        <p className="m-0 mt-2 text-xs leading-4 text-muted-foreground">
          {unnamed === m.count ? "No sender names for this mail." : `${unnamed} more without a sender name.`} Images are in the digest email.
        </p>
      )}
      {earlier.length > 0 && (
        <>
          <h3 className="m-0 mt-3.5 mb-1 text-[11px] font-medium uppercase tracking-wide text-muted-foreground">Earlier</h3>
          <dl className="m-0 grid grid-cols-[6.5rem_minmax(0,1fr)] gap-x-3 gap-y-0.5 text-xs tabular-nums">
            {earlier.map((d) => (
              <div key={d.date} className="contents">
                <dt className="text-muted-foreground">{mailDayName(d.date, today)}</dt>
                <dd className="m-0 text-foreground/90">{d.count ? pieces(d.count) : "No mail"}</dd>
              </div>
            ))}
          </dl>
        </>
      )}
    </div>
  );
}

export function ShippingBoard({ householdId, scan, packages, focusId, anchor, today, palette, onSelectDate, onClose }: Props) {
  const cardRef = useRef<HTMLDivElement>(null);
  const focusRef = useRef<HTMLLIElement>(null);
  const [pos, setPos] = useState<PopoverPos | null>(() => (anchor ? computePopoverPos(anchor, WIDTH, 360) : null));
  const mm = useModalMotion(true, onClose);
  const [links, setLinks] = useState<InboxLink[] | null>(null);
  useEffect(() => subscribeInboxLinks(householdId, setLinks), [householdId]);
  const [mailDays, setMailDays] = useState<MailDay[] | null>(null);
  useEffect(() => subscribeMailDays(householdId, setMailDays), [householdId]);
  const mailToday = mailDays?.find((d) => d.date === today);
  const [view, setView] = useState<"packages" | "mail">("packages");
  const [info, setInfo] = useState(false);
  const reduce = useReducedMotion() ?? false;
  const infoRef = useRef<HTMLDivElement>(null);
  const infoBtnRef = useRef<HTMLButtonElement>(null);
  // While the status popover is open, Escape and a click elsewhere close it, not the board.
  useEffect(() => {
    if (!info) return;
    const onKey = (e: KeyboardEvent) => {
      if (e.key !== "Escape") return;
      e.preventDefault();
      e.stopImmediatePropagation();
      setInfo(false);
      infoBtnRef.current?.focus();
    };
    const onDown = (e: PointerEvent) => {
      const t = e.target as Node;
      if (infoRef.current?.contains(t) || infoBtnRef.current?.contains(t)) return;
      setInfo(false);
    };
    window.addEventListener("keydown", onKey, true);
    window.addEventListener("pointerdown", onDown, true);
    return () => { window.removeEventListener("keydown", onKey, true); window.removeEventListener("pointerdown", onDown, true); };
  }, [info]);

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

  const carriers = scan.lastRun?.carriers ?? {};
  const issues =
    packages.some((p) => { const a = apiMark(p).mark; return a === "bad" || a === "wait" || emailMark(p).mark === "bad"; })
    || CARRIERS.some(([k]) => { const m = carrierRow(carriers[k]).mark; return m === "bad" || m === "wait"; })
    || !!links?.some((l) => l.status !== "active");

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
          <header className="flex items-center gap-2.5 pl-4 pr-2.5 pt-3 pb-2">
            <Package aria-hidden="true" className="size-4 text-muted-foreground" />
            <h2 className="m-0 font-[family-name:var(--font-display)] text-[15px] font-semibold tracking-[-0.02em]">Shipping Board</h2>
            <span className="flex-1" />
            {issues && (
              <button
                ref={infoBtnRef}
                type="button"
                aria-haspopup="dialog"
                aria-expanded={info}
                aria-controls="shipping-board-info"
                onClick={() => setInfo(!info)}
                aria-label={info ? "Hide API and email status" : "Show API and email status"}
                title="API and email status"
                className={`grid size-7 place-items-center rounded-lg outline-none transition-colors hover:bg-foreground/5 focus-visible:ring-2 focus-visible:ring-ring ${info ? "bg-foreground/5 text-foreground" : WAIT}`}
              >
                <Info aria-hidden="true" className="size-4" />
              </button>
            )}
            <button
              type="button"
              onClick={onClose}
              aria-label="Close the Shipping Board"
              title="Close"
              className="grid size-7 place-items-center rounded-lg text-muted-foreground outline-none transition-colors hover:bg-foreground/5 hover:text-foreground focus-visible:ring-2 focus-visible:ring-ring"
            >
              <X aria-hidden="true" className="size-4" />
            </button>
          </header>

          <div role="tablist" aria-label="Show" className="mx-4 mb-2 grid grid-cols-2 rounded-lg p-0.5" style={{ background: "var(--glass-cell)" }}>
            {([["packages", "Packages"], ["mail", "Today's mail"]] as const).map(([id, label]) => {
              // The counts ride on the tabs: packages in a square, today's pieces of mail in a circle.
              const n = id === "packages" ? packages.length : mailToday?.count;
              const what = id === "packages" ? `${n} package${n === 1 ? "" : "s"} on the way` : `${n} piece${n === 1 ? "" : "s"} of mail today`;
              return (
              <button
                key={id}
                type="button"
                role="tab"
                aria-selected={view === id}
                onClick={() => setView(id)}
                aria-label={n !== undefined ? `${label}, ${what}` : label}
                className={`flex h-6 items-center justify-center gap-1.5 rounded-md text-xs font-medium outline-none transition-colors focus-visible:ring-2 focus-visible:ring-ring ${view === id ? "bg-background text-foreground shadow-sm" : "text-muted-foreground hover:text-foreground"}`}
              >
                {label}
                {n !== undefined && (id === "packages"
                  ? <NumberSquareIcon aria-hidden="true" size={15} value={n} />
                  : <NumberCircleIcon aria-hidden="true" size={15} value={n} />)}
              </button>
              );
            })}
          </div>


          {view === "mail" ? <MailView days={mailDays} today={today} /> : packages.length ? (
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
        {/* The status popover drops from the info button, over the board (outside the card, so it isn't clipped). */}
        <AnimatePresence>
          {info && (
            <motion.div
              ref={infoRef}
              role="dialog"
              aria-label="API and email status"
              initial={reduce ? { opacity: 0 } : { opacity: 0, y: -10, scale: 0.96 }}
              animate={reduce ? { opacity: 1 } : { opacity: 1, y: 0, scale: 1 }}
              exit={reduce ? { opacity: 0 } : { opacity: 0, y: -8, scale: 0.97 }}
              transition={reduce ? { duration: 0.12 } : { type: "spring", stiffness: 520, damping: 34, mass: 0.7 }}
              onClick={(e) => e.stopPropagation()}
              className="glass-pop absolute right-2 top-[46px] z-10 w-[min(360px,calc(100%-16px))] origin-top-right rounded-xl border border-border/70 bg-popover text-popover-foreground shadow-2xl"
            >
              <span aria-hidden="true" className="absolute -top-[6px] right-[42px] size-3 rotate-45 rounded-[2px] border-l border-t border-border/70 bg-popover" />
              <section id="shipping-board-info" aria-label="API and email status" className="px-3 py-2.5 text-xs">
                <h3 className="m-0 mb-1 text-[11px] font-medium uppercase tracking-wide text-muted-foreground">Carrier APIs</h3>
                <dl className="m-0 grid grid-cols-[4.5rem_minmax(0,1fr)] gap-x-3 gap-y-0.5">
                  {CARRIERS.map(([k, name]) => {
                    const r = carrierRow(carriers[k]);
                    return (
                      <div key={k} className="contents">
                        <dt className="text-muted-foreground">{name}</dt>
                        <dd className="m-0 flex min-w-0 items-center gap-1.5 text-foreground/90">
                          <StatusMark mark={r.mark} />
                          <span className="truncate" title={r.why ?? r.text}>{r.text}</span>
                        </dd>
                      </div>
                    );
                  })}
                </dl>
                <h3 className="m-0 mt-2.5 mb-1 text-[11px] font-medium uppercase tracking-wide text-muted-foreground">Email</h3>
                {links?.length ? (
                  <dl className="m-0 grid grid-cols-[4.5rem_minmax(0,1fr)] gap-x-3 gap-y-0.5">
                    {links.map((l) => (
                      <div key={l.id} className="contents">
                        <dt className="text-muted-foreground">{l.provider === "icloud" ? "iCloud" : "Gmail"}</dt>
                        <dd className="m-0 flex min-w-0 items-center gap-1.5 text-foreground/90">
                          <StatusMark mark={l.status === "active" ? "ok" : "bad"} />
                          <span className="truncate" title={l.lastError ?? l.email}>
                            {l.email}{l.status === "active" ? "" : " · needs reconnecting"}
                          </span>
                        </dd>
                      </div>
                    ))}
                  </dl>
                ) : (
                  <p className="m-0 text-muted-foreground">{links ? "No inbox linked. Link one in Integrations." : "Checking…"}</p>
                )}
                {scan.lastRun?.at && <p className="m-0 mt-2 text-[11px] text-muted-foreground">Last scan: {updatedText(scan.lastRun.at).replace(/^Updated /, "")}</p>}
              </section>
            </motion.div>
          )}
        </AnimatePresence>
      </div>
    </div>
  );
}
