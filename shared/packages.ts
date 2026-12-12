/**
 * Packages found in email: one record per tracking number, kept in
 * households/{hid}/packages/{id}. The package scan (functions/src/packages.ts)
 * writes what the emails and the USPS tracking API say; the apps add a label
 * and can hide a package. Pure, in shared/ so the function, the apps and the
 * tests run the same code.
 */

export type Carrier = "USPS" | "UPS" | "FedEx" | "Amazon" | "DHL" | "Other";
export type PackageStatus = "ordered" | "shipped" | "transit" | "out" | "delivered" | "exception";

export const CARRIERS: readonly Carrier[] = ["USPS", "UPS", "FedEx", "Amazon", "DHL", "Other"];
export const PACKAGE_STATUSES: readonly PackageStatus[] = ["ordered", "shipped", "transit", "out", "delivered", "exception"];

/** Longest label a person may give a package. */
export const MAX_LABEL = 40;
/** Packages one scan of one inbox may record. */
export const MAX_PACKAGES_PER_SCAN = 20;

export interface TrackedPackage {
  /** The document id: the tracking number, upper case, letters and digits only. */
  id: string;
  tracking: string;
  carrier: Carrier;
  status: PackageStatus;
  /** Expected arrival, YYYY-MM-DD. */
  eta?: string;
  /** Who said so: the shipping email, or the USPS tracking API (which wins). */
  etaSource?: "email" | "usps";
  /** The day it was delivered, YYYY-MM-DD. */
  deliveredOn?: string;
  /** The latest status in a few words ("Arrived at hub · Charleston, WV"). */
  statusLine?: string;
  /** The person's own name for it. Scans never write this. */
  label?: string;
  /** Set by a person to take it off the calendar and the list. Scans never write this. */
  hidden?: boolean;
  /** Who sent it ("Amazon", "Depop") and what it is, from the email. */
  merchant?: string;
  item?: string;
  /** Whose inbox it was found in. */
  owner?: "G" | "K";
  firstSeenAt: number;
  updatedAt: number;
  uspsCheckedAt?: number;
  uspsError?: string;
}

/** What a scan learned about one package from one email. */
export interface PackageFinding {
  tracking: string;
  carrier?: Carrier;
  status?: PackageStatus;
  eta?: string;
  deliveredOn?: string;
  statusLine?: string;
  merchant?: string;
  item?: string;
  owner?: "G" | "K";
}

/** Upper case, letters and digits only; null when it can't be a tracking number. */
export function normalizeTracking(raw: unknown): string | null {
  if (typeof raw !== "string") return null;
  const t = raw.toUpperCase().replace(/[^A-Z0-9]/g, "");
  if (t.length < 10 || t.length > 34) return null;
  if (!/\d/.test(t)) return null;
  // A run of one digit ("0000000000") is a placeholder, not a parcel.
  if (/^(.)\1+$/.test(t)) return null;
  return t;
}

/** The carrier a tracking number's shape points to. */
export function detectCarrier(tracking: string): Carrier {
  const t = tracking.toUpperCase();
  if (/^1Z[0-9A-Z]{16}$/.test(t)) return "UPS";
  if (/^TBA\d{9,15}$/.test(t)) return "Amazon";
  if (/^(94|93|92|95|91)\d{18,24}$/.test(t)) return "USPS";
  if (/^420\d{5,9}(9[1-5]\d{18,24})$/.test(t)) return "USPS";
  if (/^[A-Z]{2}\d{9}US$/.test(t)) return "USPS";
  if (/^(\d{12}|\d{15}|96\d{20}|\d{20})$/.test(t)) return "FedEx";
  if (/^(JJD\d{10,}|JD\d{18}|\d{10})$/.test(t)) return "DHL";
  return "Other";
}

/** USPS can be asked about this one. */
export const isUspsTrackable = (p: Pick<TrackedPackage, "carrier">) => p.carrier === "USPS";

/** The tracking number as the apps show it: "•••• 7945". */
export function maskTracking(tracking: string): string {
  return `•••• ${tracking.slice(-4)}`;
}

/** The text a label may hold: one line, trimmed, at most MAX_LABEL characters. */
export function cleanLabel(raw: unknown): string {
  if (typeof raw !== "string") return "";
  return raw.replace(/\s+/g, " ").trim().slice(0, MAX_LABEL);
}

/** What the apps call it: the person's label, else what the email said. */
export function packageName(p: Pick<TrackedPackage, "label" | "item" | "merchant" | "carrier">): string {
  if (p.label) return p.label;
  if (p.item && p.merchant) return `${p.item} (${p.merchant})`;
  return p.item || p.merchant || (p.carrier === "Other" ? "Package" : `${p.carrier} package`);
}

/** How far along each status is. A scan never moves a package backwards,
 *  so an old "shipped" email read after "out for delivery" changes nothing. */
const RANK: Record<PackageStatus, number> = { ordered: 0, shipped: 1, transit: 2, exception: 3, out: 4, delivered: 5 };

export const validIsoDate = (s: unknown): s is string =>
  typeof s === "string" && /^\d{4}-\d{2}-\d{2}$/.test(s) && !Number.isNaN(Date.parse(`${s}T00:00:00Z`)) &&
  new Date(`${s}T00:00:00Z`).toISOString().slice(0, 10) === s;

const clip = (s: unknown, n: number) => (typeof s === "string" ? s.replace(/\s+/g, " ").trim().slice(0, n) : "");

/**
 * The package record after a finding: a new one, or the old one brought up to
 * date. The label and hidden flag are the person's and are never touched. An
 * ETA from USPS is not replaced by one from an email.
 */
export function mergeFinding(existing: TrackedPackage | undefined, f: PackageFinding, now: number): TrackedPackage {
  const tracking = normalizeTracking(f.tracking);
  if (!tracking) throw new Error("not a tracking number");
  const base: TrackedPackage = existing ?? {
    id: tracking, tracking, carrier: f.carrier && f.carrier !== "Other" ? f.carrier : detectCarrier(tracking),
    status: "shipped", firstSeenAt: now, updatedAt: now,
  };
  const next: TrackedPackage = { ...base, updatedAt: now };

  if (f.carrier && f.carrier !== "Other" && next.carrier === "Other") next.carrier = f.carrier;
  const merchant = clip(f.merchant, 40);
  const item = clip(f.item, 60);
  if (merchant && !next.merchant) next.merchant = merchant;
  if (item && !next.item) next.item = item;
  if (f.owner && !next.owner) next.owner = f.owner;

  const status = f.status && PACKAGE_STATUSES.includes(f.status) ? f.status : undefined;
  const forward = status && (RANK[status] > RANK[next.status] || !existing);
  if (forward) {
    next.status = status;
    const line = clip(f.statusLine, 70);
    if (line) next.statusLine = line;
  }
  if (next.status === "delivered") {
    const on = validIsoDate(f.deliveredOn) ? f.deliveredOn : undefined;
    if (on && (!next.deliveredOn || forward)) next.deliveredOn = on;
  } else if (validIsoDate(f.eta) && next.etaSource !== "usps") {
    next.eta = f.eta;
    next.etaSource = "email";
  }
  return next;
}

/** What the USPS tracking API answered, cut down to what Nucleus keeps. */
export interface UspsResult {
  status: PackageStatus;
  eta?: string;
  deliveredOn?: string;
  statusLine?: string;
}

/** USPS status words → a package status. */
export function classifyUsps(text: string): PackageStatus {
  const s = text.toLowerCase();
  if (/out for delivery/.test(s)) return "out";
  if (/deliver/.test(s) && !/expected|estimat|attempt|undeliverable|delivery exception/.test(s)) return "delivered";
  if (/alert|exception|undeliverable|return to sender|attempt/.test(s)) return "exception";
  if (/pre-shipment|label created|shipping label|awaiting item/.test(s)) return "shipped";
  return "transit";
}

const titleCase = (s: string) => s.toLowerCase().replace(/\b[a-z]/g, (c) => c.toUpperCase()).replace(/\bUsps\b/g, "USPS");

/** Read a USPS tracking v3 answer. Dates become YYYY-MM-DD as USPS wrote them. */
export function parseUspsTracking(j: Record<string, unknown>): UspsResult {
  type Ev = { eventType?: string; eventCity?: string; eventState?: string; eventTimestamp?: string; GMTTimestamp?: string };
  const events = (Array.isArray(j.trackingEvents) ? (j.trackingEvents as Ev[]) : [])
    .map((e) => ({ label: String(e.eventType ?? ""), city: e.eventCity, state: e.eventState, at: String(e.eventTimestamp ?? e.GMTTimestamp ?? "") }))
    .sort((a, b) => b.at.localeCompare(a.at));
  const latest = events[0];
  const summary = String(j.statusCategory ?? j.status ?? latest?.label ?? "");
  const status = classifyUsps(`${summary} ${j.status ?? ""}`);
  const day = (v: unknown) => (typeof v === "string" && validIsoDate(v.slice(0, 10)) ? v.slice(0, 10) : undefined);
  const eta = day(j.expectedDeliveryDate) ?? day(j.expectedDeliveryTimeStamp);
  const place = latest?.city ? `${titleCase(latest.city)}${latest.state ? `, ${latest.state}` : ""}` : "";
  const what = latest?.label ? titleCase(latest.label) : titleCase(String(j.status ?? "In transit"));
  return {
    status,
    ...(eta ? { eta } : {}),
    ...(status === "delivered" ? { deliveredOn: day(latest?.at) } : {}),
    statusLine: (place ? `${what} · ${place}` : what).slice(0, 70),
  };
}

/** The record after a USPS answer. USPS is the better source, so its status
 *  and ETA replace what the emails said. */
export function mergeUsps(p: TrackedPackage, u: UspsResult, now: number): TrackedPackage {
  const next: TrackedPackage = { ...p, status: u.status, updatedAt: now, uspsCheckedAt: now };
  delete next.uspsError;
  if (u.statusLine) next.statusLine = u.statusLine;
  if (u.eta) { next.eta = u.eta; next.etaSource = "usps"; }
  if (u.status === "delivered") next.deliveredOn = u.deliveredOn ?? next.deliveredOn ?? new Date(now).toISOString().slice(0, 10);
  return next;
}

/** The day a package belongs on the calendar: the day it came, else the day it's due. */
export function calendarDay(p: Pick<TrackedPackage, "status" | "eta" | "deliveredOn" | "hidden">): string | null {
  if (p.hidden) return null;
  if (p.status === "delivered") return p.deliveredOn ?? p.eta ?? null;
  return p.eta ?? null;
}

/** Packages by the calendar day they belong on, in the order they came in. */
export function packagesByDay<P extends TrackedPackage>(pkgs: ReadonlyArray<P>): Map<string, P[]> {
  const out = new Map<string, P[]>();
  for (const p of [...pkgs].sort((a, b) => a.firstSeenAt - b.firstSeenAt)) {
    const day = calendarDay(p);
    if (!day) continue;
    const list = out.get(day);
    if (list) list.push(p); else out.set(day, [p]);
  }
  return out;
}

const DAY_MS = 86_400_000;
const daysBetween = (a: string, b: string) => Math.round((Date.parse(`${b}T00:00:00Z`) - Date.parse(`${a}T00:00:00Z`)) / DAY_MS);

/** A package the scan can forget: delivered two weeks ago, or not heard of for six. */
export function isStale(p: TrackedPackage, today: string, now: number): boolean {
  if (p.status === "delivered") return daysBetween(p.deliveredOn ?? p.eta ?? today, today) > 14;
  if (p.eta && daysBetween(p.eta, today) > 21) return true;
  return now - p.updatedAt > 42 * DAY_MS;
}

/** Still on its way: the list the apps show, soonest first; undated last. */
export function activePackages<P extends TrackedPackage>(pkgs: ReadonlyArray<P>, today: string): P[] {
  return pkgs
    .filter((p) => !p.hidden && (p.status !== "delivered" || daysBetween(p.deliveredOn ?? today, today) <= 2))
    .sort((a, b) => (calendarDay(a) ?? "9999").localeCompare(calendarDay(b) ?? "9999") || a.firstSeenAt - b.firstSeenAt);
}

/** "Arriving today", "Due Tue, Dec 16", "Delivered Dec 12": the status for a row. */
export function arrivalText(p: TrackedPackage, today: string): string {
  const fmt = (iso: string) => {
    const [y, m, d] = iso.split("-").map(Number);
    return new Date(Date.UTC(y, m - 1, d)).toLocaleDateString("en-US", { weekday: "short", month: "short", day: "numeric", timeZone: "UTC" });
  };
  if (p.status === "delivered") return p.deliveredOn === today ? "Delivered today" : p.deliveredOn ? `Delivered ${fmt(p.deliveredOn)}` : "Delivered";
  if (p.status === "out") return "Out for delivery";
  if (p.status === "exception") return p.statusLine || "Delivery problem";
  if (!p.eta) return p.statusLine || "On its way, no date yet";
  const n = daysBetween(today, p.eta);
  if (n === 0) return "Arriving today";
  if (n === 1) return "Arriving tomorrow";
  if (n < 0) return `Was due ${fmt(p.eta)}`;
  return `Due ${fmt(p.eta)}`;
}
