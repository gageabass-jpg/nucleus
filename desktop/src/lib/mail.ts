// Today's mail from USPS Informed Delivery: households/{hid}/mail/{YYYY-MM-DD},
// one doc per digest day ({count, from[], missingImages, packagesToday}),
// written only by the package scan (functions/src/packages.ts, parsed by
// shared/mailDigest.ts). Admin and partner may read it (firestore.rules).
// The phone shows the same days in its Mail & packages sheet.

import { collection, doc, onSnapshot, type Unsubscribe } from "firebase/firestore";
import { db } from "../firebase";
import type { MailDay as SharedMailDay } from "../../../shared/mailDigest";
import type { TrackSource } from "../../../shared/packages";

/** A digest day; `scanned` (optional, added by the envelope-reading scan) are
 *  senders Claude read off the envelope images where USPS named none. */
export type MailDay = SharedMailDay & { scanned?: string[] };

/** Every kept day of mail, newest first, live. */
export function subscribeMailDays(householdId: string, onChange: (days: MailDay[]) => void): Unsubscribe {
  return onSnapshot(
    collection(db, "households", householdId, "mail"),
    (snap) => onChange(snap.docs.map((d) => ({ ...(d.data() as MailDay), date: d.id })).sort((a, b) => b.date.localeCompare(a.date))),
    () => onChange([]),
  );
}

/** What the last package scan did (households/{hid}/meta/packageScan). */
export interface PackageScanMeta {
  lastRun?: {
    at: number;
    trigger?: string;
    carriers?: Partial<Record<TrackSource, { checked: number; failed: number; skipped?: string; lastError?: string }>>;
  };
}

/** The last package scan, live. */
export function subscribePackageScan(householdId: string, onChange: (meta: PackageScanMeta) => void): Unsubscribe {
  return onSnapshot(
    doc(db, "households", householdId, "meta", "packageScan"),
    (snap) => onChange((snap.data() as PackageScanMeta | undefined) ?? {}),
    () => onChange({}),
  );
}

/** "Dec 14, 8:00 PM". */
export function updatedText(ms: number): string {
  const d = new Date(ms);
  const date = d.toLocaleDateString("en-US", { month: "short", day: "numeric" });
  const time = d.toLocaleTimeString("en-US", { hour: "numeric", minute: "2-digit" });
  return `Updated ${date}, ${time}`;
}
