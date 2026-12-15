// "Packages" — the sidebar card of packages on their way, found in email.
//
// Fed live from households/{hid}/packages (lib/packages.ts). Each row shows the
// package's name (its label, else what the email called it), the carrier and
// the last four digits of the tracking number, and when it comes. A click on
// a row (or on the box icon in the header) opens the Shipping Board
// (ShippingBoard.tsx); a double click on the name gives it a label; the cross
// hides it. Under the header, "Updated Dec 14, 8:00 PM" is when the last scan
// ran (meta/packageScan). The refresh button runs the scan now: it spins
// while it runs, then shows a check for a moment. Styled like the "Found in
// email" card above it.

import { useEffect, useId, useRef, useState } from "react";
import { createPortal } from "react-dom";
import { Check, ChevronDown, Package, RefreshCw, X } from "lucide-react";
import { Tooltip, TooltipContent, TooltipTrigger } from "@/components/ui/tooltip";
import { subscribeMailDays, subscribePackageScan, updatedText, type MailDay, type PackageScanMeta } from "../lib/mail";
import { NumberCircleIcon, NumberSquareIcon } from "./ui/status-glyphs";
import { motion, useReducedMotion } from "motion/react";
import type { Palette } from "../theme";
import {
  activePackages, arrivalText, checkPackagesNow, hidePackage, maskTracking, MAX_LABEL, packageName,
  setPackageLabel, type TrackedPackage,
} from "../lib/packages";
import { AgentDisclosure } from "./ui/todo-list-utils/agent-disclosure";
import { SPRING_SWAP } from "./ui/todo-list-utils/ease";
import { ModalPresence } from "../lib/modalMotion";
import { ShippingBoard } from "./ShippingBoard";

interface Props {
  householdId: string;
  packages: ReadonlyArray<TrackedPackage>;
  today: string;
  palette: Palette;
  onSelectDate: (date: string) => void;
}

const MAX_HEIGHT = 260;
/** How long the check shows after a refresh finishes. */
const DONE_MS = 2500;

/** How long a click on a name waits to see if it's a double click (which edits the label). */
const DOUBLE_MS = 240;

export function PackagesMenu({ householdId, packages, today, palette, onSelectDate }: Props) {
  const reduce = useReducedMotion() ?? false;
  const baseId = useId();
  const list = activePackages(packages, today);
  const [userOpen, setUserOpen] = useState<boolean | null>(null);
  const open = userOpen ?? list.length > 0;
  const [editing, setEditing] = useState<string | null>(null);
  const [draft, setDraft] = useState("");
  const [checking, setChecking] = useState(false);
  const [note, setNote] = useState<string | null>(null);
  const [done, setDone] = useState(false);
  const [board, setBoard] = useState<{ focusId: string; anchor: DOMRect | null } | null>(null);
  const cardRef = useRef<HTMLElement>(null);
  const [scan, setScan] = useState<PackageScanMeta>({});
  useEffect(() => subscribePackageScan(householdId, setScan), [householdId]);
  const [mailDays, setMailDays] = useState<MailDay[]>([]);
  useEffect(() => subscribeMailDays(householdId, setMailDays), [householdId]);
  const mailToday = mailDays.find((d) => d.date === today);
  const clickTimer = useRef<number | undefined>(undefined);
  useEffect(() => () => window.clearTimeout(clickTimer.current), []);

  const openBoard = (focusId: string) =>
    setBoard({ focusId, anchor: cardRef.current?.getBoundingClientRect() ?? null });
  /** One click opens the board; a second click within DOUBLE_MS edits the label instead. */
  const nameClick = (p: TrackedPackage) => {
    window.clearTimeout(clickTimer.current);
    clickTimer.current = window.setTimeout(() => openBoard(p.id), DOUBLE_MS);
  };
  const nameDoubleClick = (p: TrackedPackage) => {
    window.clearTimeout(clickTimer.current);
    setDraft(p.label ?? "");
    setEditing(p.id);
  };

  useEffect(() => {
    if (!done) return;
    const id = window.setTimeout(() => setDone(false), DONE_MS);
    return () => window.clearTimeout(id);
  }, [done]);

  const save = async (p: TrackedPackage) => {
    setEditing(null);
    if (draft.trim() === (p.label ?? "")) return;
    try { await setPackageLabel(householdId, p.id, draft); } catch { setNote("Couldn't save the label. Try again."); }
  };

  const checkNow = async () => {
    setChecking(true);
    setDone(false);
    setNote(null);
    try {
      const r = await checkPackagesNow();
      if (!r.inboxes) setNote("No linked inboxes. Link one in Integrations.");
      setUserOpen(true);
      setDone(true);
    } catch (e) {
      setNote(e instanceof Error ? e.message : "The check failed.");
    } finally {
      setChecking(false);
    }
  };

  const ownerColor = (p: TrackedPackage) =>
    p.owner === "G" ? palette.G : p.owner === "K" ? palette.K : "var(--muted-foreground)";

  return (
    <section ref={cardRef} aria-label="Packages" className="glass-card w-full overflow-hidden rounded-2xl border border-border/70">
      <div className="flex h-11 items-center gap-1 pr-2">
        <Tooltip>
          <TooltipTrigger asChild>
            <button
              type="button"
              aria-haspopup="dialog"
              aria-label="Open Shipping Board"
              onClick={() => openBoard(list[0]?.id ?? "")}
              className="ml-2.5 grid size-6 shrink-0 place-items-center rounded-md text-muted-foreground outline-none transition-colors hover:bg-foreground/5 hover:text-foreground focus-visible:ring-2 focus-visible:ring-ring"
            >
              <Package aria-hidden="true" className="size-4" />
            </button>
          </TooltipTrigger>
          <TooltipContent side="top" size="sm">Open Shipping Board</TooltipContent>
        </Tooltip>
        <button
          id={`${baseId}-trigger`}
          type="button"
          aria-expanded={open}
          aria-controls={`${baseId}-content`}
          onClick={() => setUserOpen(!open)}
          className="group flex h-11 min-w-0 flex-1 items-center gap-2.5 rounded-2xl pl-1 text-left outline-none focus-visible:ring-2 focus-visible:ring-ring"
        >
          <h3 className="m-0 min-w-0 flex-1 truncate text-[13px] font-medium text-foreground/90">Packages</h3>
          <span
            className="flex shrink-0 items-center gap-1 text-muted-foreground"
            aria-label={`${list.length} package${list.length === 1 ? "" : "s"} on the way${mailToday ? `, ${mailToday.count} piece${mailToday.count === 1 ? "" : "s"} of mail today` : ""}`}
          >
            <span title={`${list.length} package${list.length === 1 ? "" : "s"} on the way`} className="inline-flex">
              <NumberSquareIcon aria-hidden="true" size={17} value={list.length} />
            </span>
            {mailToday && (
              <span title={`${mailToday.count} piece${mailToday.count === 1 ? "" : "s"} of mail today`} className="inline-flex">
                <NumberCircleIcon aria-hidden="true" size={17} value={mailToday.count} />
              </span>
            )}
          </span>
          <motion.span
            aria-hidden="true"
            animate={{ rotate: open ? 180 : 0 }}
            transition={reduce ? { duration: 0 } : SPRING_SWAP}
            className="text-muted-foreground/50 transition-colors group-hover:text-muted-foreground"
          >
            <ChevronDown className="size-3.5" />
          </motion.span>
        </button>
        <button
          type="button"
          onClick={checkNow}
          disabled={checking}
          aria-label={checking ? "Checking for packages" : done ? "Packages are up to date" : "Check email and carriers for packages now"}
          title={done ? "Up to date" : "Check email, USPS, UPS and FedEx now"}
          className="grid size-7 shrink-0 place-items-center rounded-lg text-muted-foreground outline-none transition-colors hover:bg-foreground/5 hover:text-foreground focus-visible:ring-2 focus-visible:ring-ring disabled:cursor-default"
        >
          {done ? (
            <Check aria-hidden="true" strokeWidth={2.5} className="size-4 text-accent-foreground" />
          ) : (
            <RefreshCw aria-hidden="true" className={`size-3.5 ${checking && !reduce ? "animate-spin" : ""}`} />
          )}
        </button>
      </div>

      <AgentDisclosure id={`${baseId}-content`} role="region" aria-labelledby={`${baseId}-trigger`} open={open}>
        <div className="scrollbar-hide overflow-y-auto px-2 pb-2" style={{ maxHeight: MAX_HEIGHT }}>
          {(note || scan.lastRun?.at) && !checking && (
            <p role="status" className="m-0 px-1.5 pb-1.5 text-xs leading-4 tabular-nums text-muted-foreground">
              {note ?? updatedText(scan.lastRun!.at)}
            </p>
          )}
          {list.length ? (
            <ul className="m-0 list-none space-y-0.5 p-0">
              {list.map((p) => {
                return (
                  <li key={p.id} className="group/row flex items-start gap-2.5 rounded-xl px-1.5 py-1 hover:bg-foreground/5">
                    <span aria-hidden="true" className="mt-[3px] h-3.5 w-[3px] shrink-0 rounded-sm" style={{ background: ownerColor(p) }} />
                    <div className="min-w-0 flex-1">
                      {editing === p.id ? (
                        <input
                          autoFocus
                          value={draft}
                          maxLength={MAX_LABEL}
                          placeholder={packageName({ ...p, label: undefined })}
                          aria-label="Label for this package"
                          onChange={(e) => setDraft(e.target.value)}
                          onBlur={() => save(p)}
                          onKeyDown={(e) => {
                            if (e.key === "Enter") (e.target as HTMLInputElement).blur();
                            if (e.key === "Escape") setEditing(null);
                          }}
                          className="h-[18px] w-full rounded-md border border-border bg-background/60 px-1 text-[13px] leading-[18px] text-foreground outline-none focus-visible:ring-2 focus-visible:ring-ring"
                        />
                      ) : (
                        <button
                          type="button"
                          aria-haspopup="dialog"
                          onClick={(e) => (e.detail === 0 ? openBoard(p.id) : nameClick(p))}
                          onDoubleClick={() => nameDoubleClick(p)}
                          onKeyDown={(e) => { if (e.key === "F2") { e.preventDefault(); nameDoubleClick(p); } }}
                          title={`Open the Shipping Board · double-click to ${p.label ? "change the label" : "add a label"}`}
                          className="block w-full truncate rounded-md text-left text-[13px] leading-[18px] text-foreground/90 outline-none focus-visible:ring-2 focus-visible:ring-ring"
                        >
                          {packageName(p)}
                        </button>
                      )}
                      <button
                        type="button"
                        aria-haspopup="dialog"
                        onClick={() => openBoard(p.id)}
                        title="Open the Shipping Board"
                        className="block w-full truncate rounded-md text-left text-xs tabular-nums text-muted-foreground outline-none hover:text-foreground focus-visible:ring-2 focus-visible:ring-ring"
                      >
                        {p.carrier} {maskTracking(p.tracking)} · {arrivalText(p, today)}
                      </button>
                    </div>
                    <button
                      type="button"
                      onClick={() => hidePackage(householdId, p.id).catch(() => setNote("Couldn't hide it. Try again."))}
                      aria-label={`Hide ${packageName(p)}`}
                      title="Hide"
                      className="mt-px grid size-5 shrink-0 place-items-center rounded-md text-muted-foreground opacity-0 outline-none transition-opacity hover:text-foreground focus-visible:opacity-100 focus-visible:ring-2 focus-visible:ring-ring group-hover/row:opacity-100"
                    >
                      <X className="size-3" />
                    </button>
                  </li>
                );
              })}
            </ul>
          ) : (
            <p className="m-0 px-1.5 py-2 text-[13px] leading-[18px] text-muted-foreground">
              Nothing on its way. Each morning at 7 Nucleus reads your linked inboxes for shipping emails.
            </p>
          )}
        </div>
      </AgentDisclosure>
      {/* On <body>: the card's backdrop-filter would otherwise hold the fixed board inside it. */}
      {createPortal(<ModalPresence open={!!board}>
        {board && (
          <ShippingBoard
            householdId={householdId}
            scan={scan}
            packages={list}
            focusId={board.focusId}
            anchor={board.anchor}
            today={today}
            palette={palette}
            onSelectDate={onSelectDate}
            onClose={() => setBoard(null)}
          />
        )}
      </ModalPresence>, document.body)}
    </section>
  );
}
