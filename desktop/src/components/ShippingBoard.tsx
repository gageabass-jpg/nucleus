// "Shipping Board" — every package on its way (and those delivered in the last
// two days) in one table: who sent it or its label, the carrier and the last
// four digits of the tracking number, the day it shipped, the day it is due,
// and where it is now. Opened from a package row in the sidebar's Packages
// card (PackagesMenu). Read-only: labels are still edited in the card.

import { createPortal } from "react-dom";
import { X } from "lucide-react";
import type { Palette } from "../theme";
import { useModalMotion } from "../lib/modalMotion";
import {
  activePackages, arrivalText, calendarDay, maskTracking, packageName, shortDay, STATUS_WORDS, type TrackedPackage,
} from "../lib/packages";

interface Props {
  open: boolean;
  onClose: () => void;
  packages: ReadonlyArray<TrackedPackage>;
  today: string;
  palette: Palette;
  onSelectDate: (date: string) => void;
}

/** The ship day an email gave, else the day Nucleus first saw the package. */
function shippedCell(p: TrackedPackage): { text: string; muted: boolean; title?: string } {
  if (p.shippedOn) return { text: shortDay(p.shippedOn), muted: false };
  const seen = new Date(p.firstSeenAt);
  const iso = `${seen.getFullYear()}-${String(seen.getMonth() + 1).padStart(2, "0")}-${String(seen.getDate()).padStart(2, "0")}`;
  return { text: `Found ${shortDay(iso).replace(/^\w+, /, "")}`, muted: true, title: "No ship date in the email. This is the day Nucleus first saw it." };
}

/** Tone of the status pill: delivered and out are good news, a problem is Clay. */
function statusTone(p: TrackedPackage): string {
  if (p.status === "exception") return "bg-[color-mix(in_srgb,#8A4B38_18%,transparent)] text-[#B8735E] dark:text-[#D78F77]";
  if (p.status === "delivered" || p.status === "out") return "bg-accent text-accent-foreground";
  return "bg-foreground/5 text-foreground/80";
}

export function ShippingBoard({ open, onClose, packages, today, palette, onSelectDate }: Props) {
  const mm = useModalMotion(open, onClose);
  if (!open) return null;
  const list = activePackages(packages, today);
  const ownerColor = (p: TrackedPackage) =>
    p.owner === "G" ? palette.G : p.owner === "K" ? palette.K : "var(--muted-foreground)";

  return createPortal(
    <div
      onClick={onClose}
      style={{ ...mm.backdrop, position: "fixed", inset: 0, zIndex: 1000, background: "rgba(0,0,0,0.45)", display: "flex", alignItems: "center", justifyContent: "center", padding: 24 }}
    >
      <div
        role="dialog"
        aria-modal="true"
        aria-labelledby="shipping-board-title"
        onClick={(e) => e.stopPropagation()}
        style={{ ...mm.panel, width: 840, maxWidth: "100%", maxHeight: "80vh" }}
        className="flex flex-col overflow-hidden rounded-2xl border border-border bg-popover text-popover-foreground shadow-2xl"
      >
        <div className="flex items-center gap-3 border-b border-border px-5 py-4">
          <h2 id="shipping-board-title" className="m-0 flex-1 font-[family-name:var(--font-display,inherit)] text-[17px] font-semibold tracking-[-0.01em]">
            Shipping Board
          </h2>
          <span className="text-xs tabular-nums text-muted-foreground">{list.length} package{list.length === 1 ? "" : "s"}</span>
          <button
            type="button"
            onClick={onClose}
            aria-label="Close"
            className="grid size-7 place-items-center rounded-lg text-muted-foreground outline-none hover:bg-foreground/5 hover:text-foreground focus-visible:ring-2 focus-visible:ring-ring"
          >
            <X className="size-4" />
          </button>
        </div>

        {list.length ? (
          <div className="overflow-auto">
            <table className="w-full border-collapse text-left text-[13px]">
              <thead>
                <tr className="text-xs text-muted-foreground">
                  <th scope="col" className="py-2 pl-5 pr-3 font-medium">Package</th>
                  <th scope="col" className="px-3 py-2 font-medium">Carrier</th>
                  <th scope="col" className="px-3 py-2 font-medium">Shipped</th>
                  <th scope="col" className="px-3 py-2 font-medium">Est. delivery</th>
                  <th scope="col" className="py-2 pl-3 pr-5 font-medium">Status</th>
                </tr>
              </thead>
              <tbody>
                {list.map((p) => {
                  const shipped = shippedCell(p);
                  const day = calendarDay(p);
                  // The name is the label when there is one; then say who sent it underneath.
                  const sender = p.label ? p.merchant ?? "" : "";
                  const detail = p.statusLine && p.statusLine.toLowerCase() !== STATUS_WORDS[p.status].toLowerCase() ? p.statusLine : "";
                  return (
                    <tr key={p.id} className="border-t border-border/70 align-top">
                      <td className="py-2.5 pl-5 pr-3">
                        <div className="flex items-start gap-2.5">
                          <span aria-hidden="true" className="mt-[3px] h-3.5 w-[3px] shrink-0 rounded-sm" style={{ background: ownerColor(p) }} />
                          <div className="min-w-0">
                            <div className="max-w-[220px] truncate font-medium text-foreground">{packageName(p)}</div>
                            {sender && <div className="max-w-[220px] truncate text-xs text-muted-foreground">From {sender}</div>}
                          </div>
                        </div>
                      </td>
                      <td className="whitespace-nowrap px-3 py-2.5 tabular-nums">
                        {p.carrier}
                        <span className="text-muted-foreground"> {maskTracking(p.tracking)}</span>
                      </td>
                      <td className={`whitespace-nowrap px-3 py-2.5 ${shipped.muted ? "text-muted-foreground" : ""}`} title={shipped.title}>
                        {shipped.text}
                      </td>
                      <td className="whitespace-nowrap px-3 py-2.5">
                        {day ? (
                          <button
                            type="button"
                            onClick={() => { onSelectDate(day); onClose(); }}
                            title="Show this day on the calendar"
                            className="rounded-md text-left outline-none hover:underline focus-visible:ring-2 focus-visible:ring-ring"
                          >
                            {p.status === "delivered" ? arrivalText(p, today) : shortDay(day)}
                          </button>
                        ) : (
                          <span className="text-muted-foreground">No date yet</span>
                        )}
                      </td>
                      <td className="py-2.5 pl-3 pr-5">
                        <span className={`-ml-2 -my-0.5 inline-block whitespace-nowrap rounded-full px-2 py-0.5 text-xs font-medium ${statusTone(p)}`}>
                          {STATUS_WORDS[p.status]}
                        </span>
                        {detail && <div className="mt-1 line-clamp-2 max-w-[170px] text-xs leading-4 text-muted-foreground" title={detail}>{detail}</div>}
                      </td>
                    </tr>
                  );
                })}
              </tbody>
            </table>
          </div>
        ) : (
          <p className="m-0 px-5 py-6 text-[13px] text-muted-foreground">
            Nothing on its way. Each morning at 7 Nucleus reads your linked inboxes for shipping emails.
          </p>
        )}
      </div>
    </div>,
    document.body,
  );
}
