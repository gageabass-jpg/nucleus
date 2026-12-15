// Reading an iCloud inbox, for the email scan.
//
// Apple has no sign-in flow for apps that read someone's mail, so this goes in by
// IMAP (imap.mail.me.com) with the iCloud address and an app-specific password the
// person made at account.apple.com. It is a MailClient like Gmail's, so a scan
// can't tell the two apart. It only reads: every mailbox is opened read-only, nothing
// is flagged, moved or deleted, and the password is never logged.

import { ImapFlow, type SearchObject } from "imapflow";
import { simpleParser } from "mailparser";
import { MAX_BODY_CHARS, stripHtml } from "./shared/emailEvents";
import { MAX_IMAGE_BYTES, type EmailFull, type EmailSummary, type FolderSearch, type MailClient, type MailImage } from "./shared/gmailClient";
import { isMailpieceScan } from "./shared/mailDigest";
import { parseMailQuery, type MailQuery } from "./shared/mailQuery";
import { trackingFromLinks } from "./shared/packages";
import { LinkNeedsReconnect } from "./gmailLinks";

const HOST = "imap.mail.me.com";
const PORT = 993;
/** A message id: a UID in the inbox ("123"), or in a folder searchFolder found ("f0-123"). */
const MESSAGE_ID = /^(?:f(\d{1,2})-)?(\d{1,10})$/;
/** Bytes of one message read for its summary, and for reading it whole. */
const PEEK_BYTES = 24 * 1024;
const READ_BYTES = 1024 * 1024;
// A digest with its envelope scans runs to ~0.5 MB; room for a busy day.
const IMAGE_READ_BYTES = 4 * 1024 * 1024;
const MAX_RESULTS = 15;

/** What to ask the server for: the date floor and the words, as IMAP search keys. */
export function imapSearch(q: MailQuery, now = new Date()): SearchObject {
  const search: SearchObject = {};
  if (q.sinceDays) search.since = new Date(now.getTime() - q.sinceDays * 86_400_000);
  const terms = q.terms.map((text) => ({ text }));
  // `all` keeps a query of only operators ("newer_than:7d") from being an empty search.
  if (terms.length === 1) search.text = terms[0].text;
  else if (terms.length > 1) search.or = terms;
  else if (!search.since) search.all = true;
  return search;
}

function dateHeader(d: Date | string | undefined): string {
  const date = d ? new Date(d) : undefined;
  return date && !Number.isNaN(date.getTime()) ? date.toUTCString() : "";
}

function fromHeader(from: Array<{ name?: string; address?: string }> | undefined): string {
  const a = from?.[0];
  if (!a) return "";
  return a.name && a.address ? `${a.name} <${a.address}>` : a.address ?? a.name ?? "";
}

/** A folder name as people type it: case, spaces and punctuation ignored. */
export const folderKey = (s: string) => s.toLowerCase().replace(/[^a-z0-9]+/g, "");

/** The path of the first mailbox whose own name (last part of its path) is one of `names`. */
export function findFolder(boxes: ReadonlyArray<{ path: string; name: string }>, names: readonly string[]): string | undefined {
  const want = names.map(folderKey).filter(Boolean);
  for (const k of want) {
    const hit = boxes.find((b) => folderKey(b.name) === k);
    if (hit) return hit.path;
  }
  return undefined;
}

/** A message's readable text from its source: plain text, else the HTML reduced to its
 *  words (HTML first with `preferHtml`). */
async function textOf(source: Buffer, preferHtml = false): Promise<string> {
  try {
    const mail = await simpleParser(source);
    const raw = typeof mail.html === "string" ? mail.html : "";
    const html = raw ? stripHtml(raw) : "";
    const text = (preferHtml ? html || mail.text?.trim() : mail.text?.trim() || html) ?? "";
    // First, so a cut-off body never loses them.
    const links = raw ? trackingFromLinks(raw) : [];
    const head = links.length ? `Tracking numbers in this email's links: ${links.join(", ")}\n\n` : "";
    return head + text.replace(/[ \t]+\n/g, "\n").replace(/\n{3,}/g, "\n\n").trim();
  } catch {
    return "";
  }
}

/** Sign in to iCloud Mail. Throws LinkNeedsReconnect when Apple refuses the password. */
export async function createIcloudClient(email: string, appPassword: string): Promise<MailClient> {
  const imap = new ImapFlow({
    host: HOST, port: PORT, secure: true,
    auth: { user: email, pass: appPassword },
    logger: false,
    connectionTimeout: 15_000, greetingTimeout: 15_000, socketTimeout: 60_000,
  });
  // A dropped connection is reported by whatever call was waiting on it.
  imap.on("error", () => undefined);
  try {
    await imap.connect();
  } catch (e) {
    imap.close();
    if ((e as { authenticationFailed?: boolean }).authenticationFailed) {
      throw new LinkNeedsReconnect("Apple no longer accepts the saved password.");
    }
    throw e;
  }

  /** Folders searchFolder has opened, by index: "f0-123" is UID 123 in folders[0]. */
  const folders: string[] = [];
  const inMailbox = async <T>(path: string, fn: () => Promise<T>): Promise<T> => {
    const lock = await imap.getMailboxLock(path, { readOnly: true });
    try { return await fn(); } finally { lock.release(); }
  };
  const inbox = <T>(fn: () => Promise<T>) => inMailbox("INBOX", fn);

  const summaries = async (uids: number[], prefix: string): Promise<EmailSummary[]> => {
    const out: EmailSummary[] = [];
    for (const uid of uids) {
      const m = await imap.fetchOne(String(uid), { uid: true, envelope: true, source: { maxLength: PEEK_BYTES } }, { uid: true });
      if (!m) continue;
      const text = m.source ? await textOf(m.source) : "";
      out.push({
        id: `${prefix}${uid}`,
        from: fromHeader(m.envelope?.from),
        subject: m.envelope?.subject ?? "",
        date: dateHeader(m.envelope?.date),
        snippet: text.replace(/\s+/g, " ").slice(0, 300),
      });
    }
    return out;
  };

  return {
    async search(query: string, maxResults = 10): Promise<EmailSummary[]> {
      const n = Math.min(MAX_RESULTS, Math.max(1, Math.floor(maxResults) || 10));
      return inbox(async () => {
        const uids = (await imap.search(imapSearch(parseMailQuery(query)), { uid: true })) || [];
        return summaries(uids.sort((a, b) => b - a).slice(0, n), "");
      });
    },

    async searchFolder(names: readonly string[], sinceDays: number, maxResults: number): Promise<FolderSearch> {
      const boxes = await imap.list();
      const mailboxes = boxes.map((b) => b.path).slice(0, 40);
      const path = findFolder(boxes, names);
      if (!path || path.toUpperCase() === "INBOX") return { path: null, mailboxes, emails: [] };
      let idx = folders.indexOf(path);
      if (idx < 0) { folders.push(path); idx = folders.length - 1; }
      const n = Math.min(MAX_RESULTS, Math.max(1, Math.floor(maxResults) || 10));
      let total: number | undefined;
      const emails = await inMailbox(path, async () => {
        total = imap.mailbox ? imap.mailbox.exists : undefined;
        const uids = (await imap.search(imapSearch({ terms: [], sinceDays }), { uid: true })) || [];
        return summaries(uids.sort((a, b) => b - a).slice(0, n), `f${idx}-`);
      });
      return { path, mailboxes, total, emails };
    },

    async read(id: string, maxChars = MAX_BODY_CHARS, preferHtml = false): Promise<EmailFull> {
      const match = MESSAGE_ID.exec(id);
      if (!match) throw new Error("That isn't a message id.");
      const path = match[1] === undefined ? "INBOX" : folders[Number(match[1])];
      if (!path) throw new Error("That isn't a message id.");
      const uid = match[2];
      return inMailbox(path, async () => {
        const m = await imap.fetchOne(uid, { uid: true, envelope: true, source: { maxLength: READ_BYTES } }, { uid: true });
        if (!m) throw new Error("That message isn't in the mailbox.");
        const body = (m.source ? await textOf(m.source, preferHtml) : "").slice(0, maxChars);
        return {
          id,
          from: fromHeader(m.envelope?.from),
          subject: m.envelope?.subject ?? "",
          date: dateHeader(m.envelope?.date),
          snippet: body.replace(/\s+/g, " ").slice(0, 300),
          body,
        };
      });
    },

    async images(id: string, max: number): Promise<MailImage[]> {
      const match = MESSAGE_ID.exec(id);
      if (!match) throw new Error("That isn't a message id.");
      const path = match[1] === undefined ? "INBOX" : folders[Number(match[1])];
      if (!path) throw new Error("That isn't a message id.");
      return inMailbox(path, async () => {
        const m = await imap.fetchOne(match[2], { uid: true, source: { maxLength: IMAGE_READ_BYTES } }, { uid: true });
        if (!m || !m.source) return [];
        const parsed = await simpleParser(m.source);
        const out: MailImage[] = [];
        for (const a of parsed.attachments ?? []) {
          if (out.length >= max) break;
          const type = (a.contentType ?? "").toLowerCase();
          if (!a.filename || !isMailpieceScan(a.filename)) continue;
          if (type !== "image/jpeg" && type !== "image/png") continue;
          if (a.content.length > MAX_IMAGE_BYTES) continue;
          out.push({ name: a.filename, mediaType: type, data: a.content.toString("base64") });
        }
        return out;
      });
    },

    async close(): Promise<void> {
      try { await imap.logout(); } catch { imap.close(); }
    },
  };
}
