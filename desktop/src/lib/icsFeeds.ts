// Calendar feeds (.ics / webcal links) that Nucleus imports events from.
//
// households/{hid}/icsFeeds/{id}   one per feed: name, url, whose events, and
//                                  whether they show as appointments. Admin-only
//                                  (a feed URL is a bearer token). The sync
//                                  function adds lastSyncAt / lastCount / lastError.
//
// The sync is the syncHealthCalendar function (the name it had when it held one
// feed): the phone runs it when Gage opens the app, and the list here runs it
// after each change and from Sync now.

import { addDoc, collection, deleteDoc, doc, onSnapshot, updateDoc, type Unsubscribe } from "firebase/firestore";
import { getFunctions, httpsCallable } from "firebase/functions";
import { app, db } from "../firebase";

export type FeedWho = "G" | "K" | "Daisy" | "family";
export type FeedKind = "appointments" | "events";

export interface IcsFeed {
  id: string;
  name: string;
  url: string;
  who: FeedWho;
  kind: FeedKind;
  createdAt?: number;
  lastSyncAt?: number;
  lastCount?: number;
  lastError?: string;
  lastErrorAt?: number;
}

export interface SyncResult {
  added: number;
  updated: number;
  feeds: Array<{ id: string; name: string; count: number; error: string | null }>;
}

/** The household's feeds, live, oldest first. */
export function subscribeIcsFeeds(householdId: string, onChange: (feeds: IcsFeed[]) => void, onError?: (e: Error) => void): Unsubscribe {
  return onSnapshot(
    collection(db, "households", householdId, "icsFeeds"),
    (snap) => onChange(snap.docs.map((d) => ({ id: d.id, ...(d.data() as Omit<IcsFeed, "id">) }))
      .sort((a, b) => (a.createdAt ?? 0) - (b.createdAt ?? 0))),
    (e) => { onChange([]); onError?.(e); },
  );
}

/** webcal:// and https:// links only. Returns the link as saved, or null. */
export function cleanFeedUrl(raw: string): string | null {
  const s = raw.trim();
  let u: URL;
  try { u = new URL(s.replace(/^webcals?:\/\//i, "https://")); } catch { return null; }
  if (u.protocol !== "https:" || !u.hostname.includes(".")) return null;
  return s;
}

/** Shows the host and hides the rest, which is the secret part. */
export function maskFeedUrl(url: string): string {
  try {
    const u = new URL(url.replace(/^webcals?:\/\//i, "https://"));
    return `${u.hostname}/…`;
  } catch { return "…"; }
}

/** Adds a feed and returns its id. */
export async function addIcsFeed(householdId: string, f: { name: string; url: string; who: FeedWho; kind: FeedKind }): Promise<string> {
  const url = cleanFeedUrl(f.url);
  if (!url) throw new Error("That isn't a calendar link. It should start with webcal:// or https://.");
  const ref = await addDoc(collection(db, "households", householdId, "icsFeeds"), {
    name: f.name.trim().slice(0, 80) || "Calendar", url, who: f.who, kind: f.kind, createdAt: Date.now(),
  });
  return ref.id;
}

export async function updateIcsFeed(householdId: string, id: string, patch: Partial<Pick<IcsFeed, "name" | "url" | "who" | "kind">>): Promise<void> {
  const next = { ...patch };
  if (next.url !== undefined) {
    const url = cleanFeedUrl(next.url);
    if (!url) throw new Error("That isn't a calendar link. It should start with webcal:// or https://.");
    next.url = url;
  }
  if (next.name !== undefined) next.name = next.name.trim().slice(0, 80) || "Calendar";
  await updateDoc(doc(db, "households", householdId, "icsFeeds", id), next);
}

export async function removeIcsFeed(householdId: string, id: string): Promise<void> {
  await deleteDoc(doc(db, "households", householdId, "icsFeeds", id));
}

const callSync = httpsCallable<{ householdId: string; tz: string }, SyncResult>(
  getFunctions(app, "us-central1"), "syncHealthCalendar", { timeout: 120_000 });

/** Fetch every feed now and update the calendar. */
export async function syncIcsFeeds(householdId: string): Promise<SyncResult> {
  const tz = Intl.DateTimeFormat().resolvedOptions().timeZone || "America/New_York";
  return (await callSync({ householdId, tz })).data;
}
