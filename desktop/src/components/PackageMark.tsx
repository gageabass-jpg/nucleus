// The package mark in a month cell: a box, and when more than one package is
// due that day, the count as a small Teal badge on the box's corner (so it
// can't be read as the cell's item count, which sits right after it). Hover lists them. It's a span, not a button,
// because the cell is already one; the sidebar's Packages card is where a
// package is labelled.

import { Package } from "lucide-react";
import { Tooltip, TooltipContent, TooltipTrigger } from "@/components/ui/tooltip";
import { arrivalText, maskTracking, packageName, type TrackedPackage } from "../lib/packages";

export function PackageMark({ packages, today, color }: { packages: ReadonlyArray<TrackedPackage>; today: string; color: string }) {
  const n = packages.length;
  const delivered = packages.every((p) => p.status === "delivered");
  const label = n === 1
    ? `${packageName(packages[0])}: ${arrivalText(packages[0], today).toLowerCase()}`
    : `${n} packages${delivered ? " delivered" : " due"}`;
  return (
    <Tooltip>
      <TooltipTrigger asChild>
        <span
          role="img"
          aria-label={label}
          className="relative flex items-center"
          style={{ color, opacity: delivered ? 0.6 : 1, marginRight: n > 1 ? 5 : 0 }}
        >
          <Package size={13} strokeWidth={2.2} aria-hidden="true" />
          {n > 1 && (
            <span
              aria-hidden="true"
              style={{
                position: "absolute", top: -5, right: -6,
                minWidth: 11, height: 11, padding: "0 2px", borderRadius: 999,
                background: "var(--primary)", color: "#fff",
                fontSize: 8, fontWeight: 700, lineHeight: "11px", textAlign: "center",
                fontVariantNumeric: "tabular-nums",
                boxShadow: "0 0 0 1.5px var(--glass-cell, transparent)",
              }}
            >
              {n > 9 ? "9+" : n}
            </span>
          )}
        </span>
      </TooltipTrigger>
      <TooltipContent side="top" size="sm">
        <div style={{ display: "flex", flexDirection: "column", gap: 3 }}>
          {packages.map((p) => (
            <div key={p.id}>
              <div style={{ fontWeight: 600 }}>{packageName(p)}</div>
              <div style={{ opacity: 0.75 }}>{p.carrier} {maskTracking(p.tracking)} · {arrivalText(p, today)}</div>
            </div>
          ))}
        </div>
      </TooltipContent>
    </Tooltip>
  );
}
