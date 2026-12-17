// Today's mail, read from USPS Informed Delivery's daily digest.
//
// The package scan reads every digest in the household's review label (Gmail)
// or package folder (iCloud) as text, HTML first. This turns that text into
// one record per day: how many mailpieces USPS expects and who they're from,
// where USPS names a sender. It is a plain parser, not the model: a digest has
// a fixed layout, and a wrong count is worse than none, so anything it can't
// read clearly is left out.
//
// Stored at households/{hid}/mail/{YYYY-MM-DD}. Only functions write it; the
// admin and partner can read it (firestore.rules).

export interface MailDay {
  /** The delivery day the digest is for, YYYY-MM-DD. */
  date: string;
  /** Mailpieces USPS expects that day. */
  count: number;
  /** Senders USPS names ("Capital One"), in digest order, no repeats. Some pieces have none. */
  from: string[];
  /** USPS said at least one piece has no image (and so no sender). */
  missingImages: boolean;
  /** Senders Claude read off the envelope scans in the digest, where USPS named
   *  none: not repeats of `from`. Absent when no scan was read. */
  scanned?: string[];
  /** Packages the digest lists as expected that day. */
  packagesToday?: number;
  /** When USPS's "Your Mail Was Delivered" email came that day (ms). Absent until it does. */
  deliveredAt?: number;
  updatedAt?: number;
}

/** Days of mail kept; older ones are deleted by the scan. */
export const MAIL_KEEP_DAYS = 14;
/** Senders kept per day, and characters per sender. */
const MAX_SENDERS = 30;
const MAX_SENDER = 60;

const MONTHS = ["january", "february", "march", "april", "may", "june", "july", "august", "september", "october", "november", "december"];

/** Whether an email is an Informed Delivery digest, by sender and subject. */
export function isMailDigest(from: string, subject: string): boolean {
  return /informeddelivery/i.test(from) && /daily digest/i.test(subject);
}

/** Whether an email is Informed Delivery's "Your Mail Was Delivered Thu, Dec 17" notice. */
export function isMailDelivered(from: string, subject: string): boolean {
  return /informeddelivery/i.test(from) && /mail (was|has been) delivered/i.test(subject);
}

const pad = (n: number) => String(n).padStart(2, "0");

/** The digest's delivery day: "Today's Deliveries: 12/14/2026" or "Monday 14 December 2026". */
function digestDate(text: string): string | null {
  const flat = text.replace(/\s+/g, " ");
  const us = /Today'?s Deliveries:? (\d{1,2})\/(\d{1,2})\/(\d{4})/i.exec(flat);
  if (us) return `${us[3]}-${pad(Number(us[1]))}-${pad(Number(us[2]))}`;
  const long = /\b(?:Mon|Tues|Wednes|Thurs|Fri|Satur|Sun)day,? (\d{1,2}) ([A-Za-z]+),? (\d{4})\b/.exec(flat);
  if (long) {
    const m = MONTHS.indexOf(long[2].toLowerCase());
    if (m >= 0) return `${long[3]}-${pad(m + 1)}-${pad(Number(long[1]))}`;
  }
  return null;
}

/** A sender as USPS prints it, tidied; "" when it isn't a name. */
function cleanSender(raw: string): string {
  const s = raw.replace(/\s+/g, " ").replace(/[<>]/g, "").trim().slice(0, MAX_SENDER);
  if (!s || /^(learn more|share via|view dashboard)/i.test(s)) return "";
  if (/^[\d\s-]+$/.test(s)) return ""; // a tracking number, not a name
  return s;
}

/**
 * Read one digest's text. Returns null when it doesn't look like a digest or the
 * mail count can't be found. `fallbackDate` (YYYY-MM-DD, from the email's own
 * date) is used only when the text names no day.
 */
export function parseMailDigest(text: string, fallbackDate?: string): MailDay | null {
  if (!text) return null;
  const date = digestDate(text) ?? fallbackDate;
  if (!date || !/^\d{4}-\d{2}-\d{2}$/.test(date)) return null;

  // The MAIL section runs from its heading to the PACKAGES heading.
  const mailAt = text.search(/^\s*MAIL\s*$/m);
  const pkgAt = text.search(/^\s*PACKAGES\s*$/m);
  const mail = mailAt >= 0 ? text.slice(mailAt, pkgAt > mailAt ? pkgAt : undefined) : "";
  const packages = pkgAt >= 0 ? text.slice(pkgAt) : "";

  let count: number | null = null;
  const sectionCount = /Expected Today\s+(\d{1,3})\s*item\(s\)/i.exec(mail);
  if (sectionCount) count = Number(sectionCount[1]);
  else {
    const summary = /You have (\d{1,3}) mailpiece\(s\)/i.exec(text);
    if (summary) count = Number(summary[1]);
  }
  if (count === null) return null;

  const from: string[] = [];
  for (const m of mail.matchAll(/FROM:[ \t]*([^\n]*)/gi)) {
    const s = cleanSender(m[1]);
    if (s && !from.includes(s) && from.length < MAX_SENDERS) from.push(s);
  }

  const pkgToday = /Expected Today\s+(\d{1,3})\s*item\(s\)/i.exec(packages);
  return {
    date,
    count,
    from,
    missingImages: /do not currently have an image/i.test(mail),
    ...(pkgToday ? { packagesToday: Number(pkgToday[1]) } : {}),
  };
}

/** Mailpiece scans in a digest are attached as "<number>-<number>.jpg"; the
 *  "content-…" images are senders' ads. */
export function isMailpieceScan(filename: string): boolean {
  return /^\d{6,}-\d{1,4}\.jpe?g$/i.test(filename.trim());
}

/** Envelope scans read per digest. */
export const MAX_SCANS = 10;

/** Whether a day has pieces USPS names no sender for, so the scans are worth reading. */
export function needsScanRead(day: MailDay): boolean {
  return day.count > day.from.length;
}

/**
 * Tidy what Claude read off the envelopes (one entry per scan, null when it
 * couldn't tell) into new senders: names only, no repeats, none USPS already named.
 */
export function scannedSenders(read: Array<string | null | undefined>, named: string[]): string[] {
  const key = (s: string) => s.toLowerCase().replace(/[^a-z0-9]/g, "");
  const seen = new Set(named.map(key));
  const out: string[] = [];
  for (const raw of read) {
    if (typeof raw !== "string") continue;
    const s = cleanSender(raw);
    if (!s || /^(unknown|none|n\/?a|unreadable)$/i.test(s)) continue;
    const k = key(s);
    if (!k || seen.has(k)) continue;
    seen.add(k);
    out.push(s);
    if (out.length >= MAX_SENDERS) break;
  }
  return out;
}

/** Whether a stored day is older than the days kept. */
export function isOldMailDay(date: string, today: string): boolean {
  const d = Date.parse(`${date}T00:00:00Z`), t = Date.parse(`${today}T00:00:00Z`);
  return !(d >= t - MAIL_KEEP_DAYS * 86_400_000);
}
