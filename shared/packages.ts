/**
 * Packages found in email: one record per tracking number, kept in
 * households/{hid}/packages/{id}. The package scan (functions/src/packages.ts)
 * writes what the emails and the carriers' tracking APIs (USPS, UPS, FedEx) say; the apps add a label
 * and can hide a package. Pure, in shared/ so the function, the apps and the
 * tests run the same code.
 */

export type Carrier = "USPS" | "UPS" | "FedEx" | "Amazon" | "DHL" | "Other";
export type PackageStatus = "ordered" | "shipped" | "transit" | "out" | "delivered" | "exception";

export const CARRIERS: readonly Carrier[] = ["USPS", "UPS", "FedEx", "Amazon", "DHL", "Other"];
export const PACKAGE_STATUSES: readonly PackageStatus[] = ["ordered", "shipped", "transit", "out", "delivered", "exception"];

/** The Gmail label the household puts on USPS Informed Delivery digests.
 *  Every message with it in a scan's window is read in full first. */
export const REVIEW_LABEL = "Nucleus Package Review";
/** Gmail's search name for a label: lower case, spaces and slashes as hyphens. */
export const gmailLabelQuery = (label: string) => `label:${label.trim().toLowerCase().replace(/[\s/]+/g, "-")}`;
export const REVIEW_LABEL_QUERY = gmailLabelQuery(REVIEW_LABEL);
/** iCloud has no labels: the scan reads a folder with one of these names instead
 *  (case and spaces ignored). An Apple Mail Smart Mailbox is not a folder and the
 *  server can't see it; an iCloud.com Mail rule that moves mail into a folder works. */
export const REVIEW_FOLDERS: readonly string[] = ["Nucleus Package Track", REVIEW_LABEL];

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
  /** Who said so: the shipping email, or a carrier's tracking API (which wins). */
  etaSource?: "email" | TrackSource;
  /** The day it was delivered, YYYY-MM-DD. */
  deliveredOn?: string;
  /** The day it shipped (label made or handed to the carrier), YYYY-MM-DD, when an email says. */
  shippedOn?: string;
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
  /** When a carrier's tracking API last answered, and why it last failed. */
  checkedAt?: number;
  checkError?: string;
  /** The same, from before UPS and FedEx were added. Dropped on the next check. */
  uspsCheckedAt?: number;
  uspsError?: string;
}

/** The carriers whose tracking APIs Nucleus asks. */
export type TrackSource = "usps" | "ups" | "fedex";
export const TRACK_SOURCES: readonly TrackSource[] = ["usps", "ups", "fedex"];

/** What a scan learned about one package from one email. */
export interface PackageFinding {
  tracking: string;
  carrier?: Carrier;
  status?: PackageStatus;
  eta?: string;
  deliveredOn?: string;
  shippedOn?: string;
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

/** Shapes only one carrier uses; a number like these is a tracking number wherever it appears. */
function distinctShape(t: string): boolean {
  const c = detectCarrier(t);
  return c === "UPS" || c === "USPS" || c === "Amazon" || /^96\d{20}$/.test(t);
}

/**
 * Whether the email shows `tracking` as a tracking number, not as an item, order or
 * listing number. Bare 10–15 digit numbers (FedEx 12/15, DHL 10) look just like a
 * store's item or order number (eBay item numbers are 12 digits), so for those at
 * least one place in the text must name it as tracking: "Tracking", "Track",
 * "Shipment", "Waybill" close before it, or the links line the scan adds. Numbers
 * of a shape only one carrier uses pass as they are.
 */
export function shownAsTracking(text: string, tracking: string): boolean {
  if (distinctShape(tracking)) return true;
  const chars = tracking.split("").map((c) => c.replace(/[^A-Z0-9]/gi, ""));
  const re = new RegExp(chars.join("[\\s-]?"), "gi");
  for (const m of text.matchAll(re)) {
    const before = text.slice(Math.max(0, m.index - 80), m.index);
    const near = before.slice(-30);
    if (/(item|order|listing|transaction|invoice|confirmation|account|reference|receipt|model|sku)\s*(number|no\.?|num|#|id)?\s*[:#.-]?\s*$/i.test(near)) continue;
    if (/track|shipment|waybill|airbill|\bawb\b|package (id|number)/i.test(before)) return true;
  }
  return false;
}

/** Whether the carrier the model named can carry a number of this shape. */
export function carrierFitsShape(carrier: Carrier | undefined, tracking: string): boolean {
  if (!carrier || carrier === "Other") return true;
  const shape = detectCarrier(tracking);
  if (shape === "Other") return carrier !== "UPS" && carrier !== "FedEx";
  // A bare 10-digit number reads as DHL but stores reuse such shapes; trust the named carrier only if it can be that long.
  if (carrier === "FedEx") return /^(\d{12}|\d{15}|96\d{20}|\d{20}|\d{22})$/.test(tracking);
  if (carrier === "UPS") return shape === "UPS";
  if (carrier === "USPS") return shape === "USPS" || /^\d{20,22}$/.test(tracking);
  return true;
}

/** Most tracking numbers taken from one email's links. */
const MAX_LINK_TRACKING = 10;

/**
 * Tracking numbers that an email shows only inside its links ("Track package"
 * buttons), which the text of the email loses. Only links whose address reads
 * like tracking (track, trk) are used, decoded up to three times (stores wrap
 * the carrier's link in their own redirect), and only tokens that can be a
 * tracking number are kept, upper case, no repeats.
 */
export function trackingFromLinks(html: string): string[] {
  const out: string[] = [];
  for (const m of html.matchAll(/href\s*=\s*(?:"([^"]*)"|'([^']*)')/gi)) {
    let url = (m[1] ?? m[2] ?? "").replace(/&amp;/gi, "&");
    for (let i = 0; i < 3; i++) {
      try { const d = decodeURIComponent(url); if (d === url) break; url = d; } catch { break; }
    }
    // Store links carry click-tracking ("_trksid", "trkparms") that isn't a parcel:
    // drop those before asking whether the link is about tracking a package.
    const plain = url.replace(/[?&#]_?trk(?:sid|parms|id)=[^&#]*/gi, "");
    if (!/track|trk/i.test(plain)) continue;
    // A store's item, listing or order id is not a tracking number (eBay /itm/123…, item=…).
    const ids = new Set<string>();
    for (const m of plain.matchAll(/(?:\/itm\/(?:[^/?#]*\/)?|[?&](?:item(?:id)?|itm|listing(?:id)?|order(?:id|number)?|orderNo|transaction(?:id)?)=)([A-Za-z0-9]{6,34})/gi)) ids.add(m[1].toUpperCase());
    for (const tok of plain.match(/[A-Za-z0-9]{10,34}/g) ?? []) {
      if (ids.has(tok.toUpperCase())) continue;
      const t = normalizeTracking(tok);
      if (!t || !/^[A-Z0-9]+$/.test(t) || !/\d{6}/.test(t) || out.includes(t)) continue;
      out.push(t);
      if (out.length >= MAX_LINK_TRACKING) return out;
    }
  }
  return out;
}

/** Which carrier's tracking API can be asked about this one, if any. */
export function trackSource(p: Pick<TrackedPackage, "carrier">): TrackSource | null {
  if (p.carrier === "USPS") return "usps";
  if (p.carrier === "UPS") return "ups";
  if (p.carrier === "FedEx") return "fedex";
  return null;
}

/** USPS can be asked about this one. */
export const isUspsTrackable = (p: Pick<TrackedPackage, "carrier">) => trackSource(p) === "usps";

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
 * ETA from a carrier's API is not replaced by one from an email.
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
  // The earliest day any email says it shipped.
  if (validIsoDate(f.shippedOn) && (!next.shippedOn || f.shippedOn < next.shippedOn)) next.shippedOn = f.shippedOn;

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
  } else if (validIsoDate(f.eta) && (!next.etaSource || next.etaSource === "email")) {
    next.eta = f.eta;
    next.etaSource = "email";
  }
  return next;
}

/** What a carrier's tracking API answered, cut down to what Nucleus keeps. */
export interface CarrierResult {
  status: PackageStatus;
  eta?: string;
  deliveredOn?: string;
  statusLine?: string;
}
export type UspsResult = CarrierResult;

/** USPS status words → a package status. */
export function classifyUsps(text: string): PackageStatus {
  const s = text.toLowerCase();
  if (/out for delivery/.test(s)) return "out";
  if (/deliver/.test(s) && !/expected|estimat|attempt|undeliverable|delivery exception/.test(s)) return "delivered";
  if (/alert|exception|undeliverable|return to sender|attempt/.test(s)) return "exception";
  if (/pre-shipment|label created|shipping label|awaiting item/.test(s)) return "shipped";
  return "transit";
}

const titleCase = (s: string) =>
  s.toLowerCase().replace(/\b[a-z]/g, (c) => c.toUpperCase()).replace(/\bUsps\b/g, "USPS").replace(/\bUps\b/g, "UPS").replace(/\bFedex\b/g, "FedEx");

/** A carrier's date as YYYY-MM-DD: "20261215", "2026-12-15" or "2026-12-15T10:00:00-05:00". */
function isoDay(v: unknown): string | undefined {
  if (typeof v !== "string") return undefined;
  const t = v.trim();
  const d = /^\d{8}$/.test(t) ? `${t.slice(0, 4)}-${t.slice(4, 6)}-${t.slice(6, 8)}` : t.slice(0, 10);
  return validIsoDate(d) ? d : undefined;
}

/** "Arrived at facility · Charleston, WV" from a status and a place. */
function line(what: string, city?: unknown, state?: unknown): string {
  const place = typeof city === "string" && city.trim() ? `${titleCase(city.trim())}${typeof state === "string" && state.trim() ? `, ${state.trim()}` : ""}` : "";
  return (place ? `${what} · ${place}` : what).slice(0, 70);
}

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

/**
 * Pick one number's record out of a USPS Tracking 3.2 answer. 3.2 is a POST of
 * [{ trackingNumber }] and may answer with an array, or an object holding one
 * (under any key); each entry carries the v3 fields (status, trackingEvents, …),
 * either directly or under one more key. Throws with USPS's own words when the
 * entry for this number is an error, or no entry matches.
 */
export function uspsV3r2Entry(body: unknown, tracking: string): Record<string, unknown> {
  const want = normalizeTracking(tracking);
  const isObj = (v: unknown): v is Record<string, unknown> => !!v && typeof v === "object" && !Array.isArray(v);
  const numberOf = (e: Record<string, unknown>) => normalizeTracking(e.trackingNumber ?? e.trackingID ?? e.trackingId);
  const tracked = (e: Record<string, unknown>) => "trackingEvents" in e || "status" in e || "statusCategory" in e;
  const list: unknown[] = Array.isArray(body) ? body
    : !isObj(body) ? []
    : tracked(body) ? [body]
    : (Object.values(body).find(Array.isArray) as unknown[] | undefined) ?? [body];
  for (const raw of list) {
    if (!isObj(raw)) continue;
    // The tracking fields may sit one level down ({ trackingNumber, trackingResponse: {...} }).
    const inner = tracked(raw) ? raw : (Object.values(raw).find((v) => isObj(v) && tracked(v)) as Record<string, unknown> | undefined);
    const n = numberOf(raw) ?? (inner ? numberOf(inner) : null);
    if (list.length > 1 && n && n !== want) continue;
    if (inner) return inner;
    const err = raw.error ?? raw.errors ?? raw.message;
    const msg = isObj(err) ? err.message ?? err.detail : Array.isArray(err) ? (isObj(err[0]) ? err[0].message ?? err[0].detail : err[0]) : err;
    throw new Error(`USPS: ${String(msg ?? "no tracking data").slice(0, 60)}`);
  }
  throw new Error("USPS answered with no entry for this number");
}

// ── UPS (Track API v1: GET /api/track/v1/details/{number}) ─────────────────

/** UPS status words, and its one-letter status type, → a package status. */
export function classifyUps(text: string, type?: string): PackageStatus {
  const s = text.toLowerCase();
  if (/out for delivery/.test(s)) return "out";
  const t = (type ?? "").toUpperCase();
  if (t === "D" && !/attempt/.test(s)) return "delivered";
  if (t === "X" || t === "RS") return "exception";
  if (t === "M" || t === "MV") return "shipped";
  if (t === "I" || t === "P") return /attempt|exception|delay/.test(s) ? "exception" : "transit";
  if (/created a label|label created|order processed/.test(s)) return "shipped";
  return classifyUsps(s);
}

/** Read a UPS tracking answer: the first package of the first shipment. */
export function parseUpsTracking(j: Record<string, unknown>): CarrierResult {
  type Status = { type?: string; code?: string; description?: string };
  type Act = { location?: { address?: { city?: string; stateProvince?: string } }; status?: Status; date?: string; time?: string };
  type Pkg = { currentStatus?: Status; deliveryDate?: Array<{ type?: string; date?: string }>; activity?: Act[] };
  const resp = (j.trackResponse ?? {}) as { shipment?: Array<{ package?: Pkg[]; warnings?: Array<{ message?: string }> }> };
  const pkg = resp.shipment?.[0]?.package?.[0];
  if (!pkg) throw new Error(resp.shipment?.[0]?.warnings?.[0]?.message?.slice(0, 80) || "UPS doesn't know this number yet");
  const acts = [...(pkg.activity ?? [])].sort((a, b) => `${b.date ?? ""}${b.time ?? ""}`.localeCompare(`${a.date ?? ""}${a.time ?? ""}`));
  const latest = acts[0];
  const desc = String(pkg.currentStatus?.description ?? latest?.status?.description ?? "In transit");
  const status = classifyUps(`${desc} ${latest?.status?.description ?? ""}`, latest?.status?.type ?? pkg.currentStatus?.type);
  const dates = pkg.deliveryDate ?? [];
  const pick = (type: string) => isoDay(dates.find((d) => d.type === type)?.date);
  const delivered = pick("DEL") ?? (status === "delivered" ? isoDay(latest?.date) : undefined);
  const eta = pick("RDD") ?? pick("SDD") ?? (status !== "delivered" ? isoDay(dates[0]?.date) : undefined);
  return {
    status,
    ...(eta && status !== "delivered" ? { eta } : {}),
    ...(status === "delivered" && delivered ? { deliveredOn: delivered } : {}),
    statusLine: line(titleCase(desc), latest?.location?.address?.city, latest?.location?.address?.stateProvince),
  };
}

// ── FedEx (Track API v1: POST /track/v1/trackingnumbers) ───────────────────

/** FedEx status code (DL, OD, IT, DE …) and words → a package status. */
export function classifyFedex(code: string, text: string): PackageStatus {
  const c = code.toUpperCase();
  if (c === "DL") return "delivered";
  if (c === "OD") return "out";
  if (["DE", "SE", "CA", "RS", "DY", "CD"].includes(c)) return "exception";
  if (["OC", "IN"].includes(c)) return "shipped";
  if (["PU", "IT", "AR", "DP", "AF", "PL", "PM", "AA", "AD", "AP", "EP", "FD", "HL", "OF", "TR", "CC", "CP", "SF", "SP"].includes(c)) return "transit";
  return classifyUsps(text);
}

/** Read a FedEx tracking answer for one number. */
export function parseFedexTracking(j: Record<string, unknown>): CarrierResult {
  type Res = {
    latestStatusDetail?: { code?: string; derivedCode?: string; statusByLocale?: string; description?: string; scanLocation?: { city?: string; stateOrProvinceCode?: string } };
    dateAndTimes?: Array<{ type?: string; dateTime?: string }>;
    estimatedDeliveryTimeWindow?: { window?: { begins?: string; ends?: string } };
    standardTransitTimeWindow?: { window?: { ends?: string } };
    error?: { code?: string; message?: string };
  };
  const out = (j.output ?? {}) as { completeTrackResults?: Array<{ trackResults?: Res[] }> };
  const r = out.completeTrackResults?.[0]?.trackResults?.[0];
  if (!r) throw new Error("FedEx sent no result");
  if (r.error && !r.latestStatusDetail) throw new Error(r.error.code === "TRACKING.TRACKINGNUMBER.NOTFOUND" ? "FedEx doesn't know this number yet" : (r.error.message ?? "FedEx error").slice(0, 80));
  const d = r.latestStatusDetail ?? {};
  const desc = String(d.statusByLocale ?? d.description ?? "In transit");
  const status = classifyFedex(String(d.derivedCode ?? d.code ?? ""), desc);
  const when = (type: string) => isoDay(r.dateAndTimes?.find((x) => x.type === type)?.dateTime);
  const eta = when("ESTIMATED_DELIVERY") ?? isoDay(r.estimatedDeliveryTimeWindow?.window?.ends) ??
    isoDay(r.estimatedDeliveryTimeWindow?.window?.begins) ?? when("APPOINTMENT_DELIVERY") ?? isoDay(r.standardTransitTimeWindow?.window?.ends);
  const delivered = when("ACTUAL_DELIVERY");
  return {
    status,
    ...(eta && status !== "delivered" ? { eta } : {}),
    ...(status === "delivered" && delivered ? { deliveredOn: delivered } : {}),
    statusLine: line(titleCase(desc), d.scanLocation?.city, d.scanLocation?.stateOrProvinceCode),
  };
}

/** The record after a carrier's answer. The carrier is the better source, so
 *  its status and ETA replace what the emails said. */
export function mergeCarrier(p: TrackedPackage, u: CarrierResult, source: TrackSource, now: number): TrackedPackage {
  const next: TrackedPackage = { ...p, status: u.status, updatedAt: now, checkedAt: now };
  delete next.checkError;
  delete next.uspsError;
  delete next.uspsCheckedAt;
  if (u.statusLine) next.statusLine = u.statusLine;
  if (u.eta) { next.eta = u.eta; next.etaSource = source; }
  if (u.status === "delivered") next.deliveredOn = u.deliveredOn ?? next.deliveredOn ?? new Date(now).toISOString().slice(0, 10);
  return next;
}

/** How the carrier's tracking API is doing for one package: it answered (ok),
 *  it doesn't know the number yet (unknown), it failed (failed), or there's
 *  no API for this carrier (none). Not asked yet counts as unknown. */
export type ApiState = "ok" | "unknown" | "failed" | "none";

export function apiState(p: Pick<TrackedPackage, "carrier" | "checkedAt" | "checkError" | "uspsError">): ApiState {
  if (!trackSource(p)) return "none";
  const err = p.checkError ?? p.uspsError;
  if (err) return /doesn't know|no entry|not found/i.test(err) ? "unknown" : "failed";
  return p.checkedAt ? "ok" : "unknown";
}

/** The record after a USPS answer. */
export const mergeUsps = (p: TrackedPackage, u: CarrierResult, now: number) => mergeCarrier(p, u, "usps", now);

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
/** A package status in the words stores and carriers use. */
export const STATUS_TEXT: Record<PackageStatus, string> = {
  ordered: "Ordered", shipped: "Label created", transit: "In transit", out: "Out for delivery", delivered: "Delivered", exception: "Delivery problem",
};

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
