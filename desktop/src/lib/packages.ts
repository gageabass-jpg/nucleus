// Packages found in email (households/{hid}/packages/{tracking}).
//
// The package scan functions (functions/src/packages.ts) write each package's
// tracking number, carrier, status and expected date from the linked inboxes
// and the USPS tracking API. The app reads them, puts each on the calendar on
// the day it is due, and may change only a package's label and hidden flag.

import { useEffect, useMemo, useState } from "react";
import { collection, deleteField, doc, onSnapshot, updateDoc, type Unsubscribe } from "firebase/firestore";
import { getFunctions, httpsCallable } from "firebase/functions";
import { app, db } from "../firebase";
import { cleanLabel, packagesByDay, type TrackSource, type TrackedPackage } from "../../../shared/packages";

export * from "../../../shared/packages";

export interface CarrierRun { checked: number; failed: number; skipped?: string }

export interface PackageScanResult {
  inboxes: number;
  scanned: number;
  /** USPS digests with the "Nucleus Package Review" label, read in full. */
  labelled?: number;
  found: number;
  added: number;
  usps: CarrierRun;
  /** Every carrier; missing from functions deployed before UPS and FedEx. */
  carriers?: Partial<Record<TrackSource, CarrierRun>>;
  failed: Array<{ email: string; needsReconnect: boolean }>;
}

/** The household's packages, live. */
export function subscribePackages(householdId: string, onChange: (pkgs: TrackedPackage[]) => void): Unsubscribe {
  return onSnapshot(
    collection(db, "households", householdId, "packages"),
    (snap) => onChange(snap.docs.map((d) => ({ ...(d.data() as TrackedPackage), id: d.id }))),
    () => onChange([]),
  );
}

/** The packages and the same list by calendar day, live. */
export function usePackages(householdId: string | null): { packages: TrackedPackage[]; byDay: Map<string, TrackedPackage[]> } {
  const [live, setLive] = useState<{ hid: string; pkgs: TrackedPackage[] } | null>(null);
  useEffect(() => {
    if (!householdId) return;
    return subscribePackages(householdId, (pkgs) => setLive({ hid: householdId, pkgs }));
  }, [householdId]);
  // Only the signed-in household's: nothing shows from one just left.
  const packages = useMemo(() => (live && live.hid === householdId ? live.pkgs : []), [live, householdId]);
  const byDay = useMemo(() => packagesByDay(packages), [packages]);
  return { packages, byDay };
}

/** Give a package a label; an empty one goes back to what the email called it. */
export async function setPackageLabel(householdId: string, id: string, label: string): Promise<void> {
  const clean = cleanLabel(label);
  await updateDoc(doc(db, "households", householdId, "packages", id), { label: clean || deleteField() });
}

/** Take a package off the calendar and the list. The scan leaves it hidden. */
export async function hidePackage(householdId: string, id: string): Promise<void> {
  await updateDoc(doc(db, "households", householdId, "packages", id), { hidden: true });
}

const callScan = httpsCallable<Record<string, never>, PackageScanResult>(
  getFunctions(app, "us-central1"), "scanPackagesNow", { timeout: 300_000 });

/** Read the inboxes for shipping news and ask USPS, now. */
export async function checkPackagesNow(): Promise<PackageScanResult> {
  return (await callScan({})).data;
}
