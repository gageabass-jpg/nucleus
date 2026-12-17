export { askClaude, undoNucleusChange } from "./askClaude";
export { logStateEdits } from "./editLog";
export { scanEmailForEvents } from "./emailEvents";
export { createGmailLink, gmailLinkStart, gmailOAuthCallback, disconnectGmailLink } from "./gmailLinks";
export { connectIcloudInbox } from "./icloudLinks";
export { weeklyEmailScan, scanLinkedInboxes } from "./emailWeekly";
export { dailyPackageScan, uspsPackageCheck, mailDigestCheck, scanPackagesNow } from "./packages";
export { parseSchedule } from "./parseSchedule";
export { syncHealthCalendar } from "./healthCalendar";
export { getWallState } from "./wallState";
export { icsFeed } from "./icsFeed";
export { wvuSchedule } from "./wvuSchedule";
export { placesAutocomplete } from "./placesAutocomplete";
export { checkCommutes } from "./commute";
export { mirrorCaregiverView, caregiverAction } from "./caregiver";
export { setNowPlaying, getNowPlaying } from "./nowPlaying";
export { sendPiCommand, getPiCommand } from "./piCommand";

import { initializeApp } from "firebase-admin/app";
import { getFirestore, FieldValue } from "firebase-admin/firestore";
import { getMessaging, type Message } from "firebase-admin/messaging";
import { onDocumentUpdated, onDocumentCreated } from "firebase-functions/v2/firestore";
import { goalChanges, goalActorRole, type GoalDoc } from "./goalLogic";
import { onSchedule } from "firebase-functions/v2/scheduler";
import { setGlobalOptions } from "firebase-functions/v2";
import { logger } from "firebase-functions";
import { readHouseholdState } from "./householdState";
import type { HouseholdState } from "./shared/state";

initializeApp();
setGlobalOptions({ region: "us-central1", maxInstances: 10 });

// ---- types --------------------------------------------------------------

type CoverageStatus = "pending" | "confirmed" | "declined" | "issue";

interface CoverageRequest {
  id: string;
  date: string;
  startTime: string;
  endTime: string;
  endsNextDay?: boolean;
  arriveBy?: string;
  notes?: string;
  status: CoverageStatus;
  caregiverNote?: string;
  /** Manager-proposed change awaiting the caregiver's approval. Resolving it
   *  leaves `status` untouched, so the diff below watches this field
   *  separately — a status-only diff would miss it entirely. */
  proposedChange?: {
    startTime: string;
    endTime: string;
    endsNextDay?: boolean;
    note?: string;
    proposedAt?: number;
  };
  /** ISO time of the caregiver's last answer (caregiverLogic.ts). */
  caregiverActedAt?: string;
  /** The caregiver's answer to the last proposal (caregiverLogic.ts). */
  changeResponse?: { approved: boolean; note?: string; at: number };
}

type CaregiverRequestType = "schedule-block" | "shift-conflict" | "other";
type CaregiverRequestStatus = "new" | "acknowledged" | "dismissed";

interface CaregiverRequest {
  id: string;
  type: CaregiverRequestType;
  date: string;
  startTime?: string;
  endTime?: string;
  notes?: string;
  status: CaregiverRequestStatus;
  createdAt: number;
  createdBy: string;
  createdByName?: string;
}

interface PushTokenDoc {
  token: string;
  uid: string;
  role: "admin" | "partner" | "supporting";
  platform: "ios" | "android" | "web";
}

// ---- helpers ------------------------------------------------------------

function byId<T extends { id?: string }>(list: T[]): Map<string, T> {
  const m = new Map<string, T>();
  for (const r of list || []) if (r && r.id) m.set(r.id, r);
  return m;
}

function friendlyDate(iso: string): string {
  // "2026-05-12" → "Tue, May 12"
  const [y, mo, d] = (iso || "").split("-").map(Number);
  if (!y || !mo || !d) return iso || "";
  const dt = new Date(Date.UTC(y, mo - 1, d));
  return dt.toLocaleDateString("en-US", {
    weekday: "short", month: "short", day: "numeric", timeZone: "UTC",
  });
}

function fmtWindow(r: CoverageRequest): string {
  return `${r.startTime}–${r.endTime}${r.endsNextDay ? " (+1d)" : ""}`;
}

// ---- notification history -----------------------------------------------
//
// Pushes are fire-and-forget, so nothing was kept: a push that landed while
// the phone was in a drawer, or went to someone with no push token at all,
// simply vanished. Every notable event is now also recorded, one doc each, in
// households/{hid}/notifications, which the Mac's bell reads. It's written
// whether or not anyone had a token, so the history is complete.
//
// `roles` says who it's for (the same routing the push uses); `readBy` is a
// map of uid → true that each member adds themselves to when they read it.
// Clients can only touch readBy (see firestore.rules).

type NotifyRole = "admin" | "partner" | "supporting";

async function recordNotification(
  householdId: string,
  n: { kind: string; title: string; body: string; roles: NotifyRole[]; date?: string; requestId?: string },
): Promise<void> {
  try {
    await getFirestore().collection("households").doc(householdId)
      .collection("notifications").add({
        kind: n.kind,
        title: n.title,
        body: n.body,
        roles: n.roles,
        ...(n.date ? { date: n.date } : {}),
        ...(n.requestId ? { requestId: n.requestId } : {}),
        readBy: {},
        createdAt: FieldValue.serverTimestamp(),
      });
  } catch (e) {
    logger.warn("recordNotification failed", { householdId, kind: n.kind, error: String(e) });
  }
}

/** One schedule addition in words, for the history: "Dentist · Fri, Oct 9". */
function describeAddition(key: string, doc: Record<string, unknown>): { text: string; date?: string } {
  const [kind, id] = [key.slice(0, key.indexOf(":")), key.slice(key.indexOf(":") + 1)];
  const self = typeof doc.selfName === "string" && doc.selfName ? doc.selfName : "Gage";
  const partner = (doc.partner as { name?: string } | undefined)?.name || "Kaylene";
  const daisy = (doc.dependents as { daisy?: { name?: string } } | undefined)?.daisy?.name || "Daisy";
  const arr = (v: unknown): Record<string, unknown>[] => (Array.isArray(v) ? (v as Record<string, unknown>[]) : []);
  if (kind === "ev") {
    const e = arr(doc.events).find((x) => x?.id === id);
    const date = typeof e?.date === "string" ? e.date : undefined;
    return { text: `${String(e?.title ?? "An event")}${date ? ` · ${friendlyDate(date)}` : ""}`, date };
  }
  const date = id.split(":")[0];
  const when = friendlyDate(date);
  if (kind === "ov") {
    const o = arr(doc.overrides).find((x) => x?.date === date);
    return { text: o && o.shiftTypeId == null ? `${self} is off · ${when}` : `${self}'s shift · ${when}`, date };
  }
  if (kind === "pk") return { text: `${partner}'s shift · ${when}`, date };
  if (kind === "dz") return { text: `${daisy}'s class · ${when}`, date };
  if (kind === "ot") return { text: `Overtime available · ${when}`, date };
  return { text: when, date };
}

async function tokensForRoles(
  householdId: string,
  roles: PushTokenDoc["role"][],
): Promise<{ token: string; uid: string }[]> {
  const db = getFirestore();
  const snap = await db
    .collection("households").doc(householdId)
    .collection("pushTokens")
    .where("role", "in", roles)
    .get();
  const out: { token: string; uid: string }[] = [];
  snap.forEach((doc) => {
    const data = doc.data() as Partial<PushTokenDoc> | undefined;
    if (data && typeof data.token === "string" && data.token.length > 0) {
      out.push({ token: data.token, uid: data.uid || doc.id });
    }
  });
  return out;
}

/**
 * How many things actually need this person, for the app-icon badge.
 *
 * Previously every push sent a hardcoded `badge: 1`, which meant nothing and
 * — since nothing ever cleared it — stuck to the icon permanently.
 *
 *   caregiver      → requests awaiting her reply (unanswered + proposed changes)
 *   admin/partner  → caregiver responses needing review + caregiver-raised requests
 *
 * Best-effort: any failure returns 0 rather than blocking the notification.
 */
async function badgeCountFor(householdId: string, uid: string): Promise<number> {
  try {
    const db = getFirestore();
    const hh = await db.collection("households").doc(householdId).get();
    const role = (hh.data()?.roles ?? {})[uid] ?? "partner";

    const st = (await readHouseholdState(householdId)) ?? ({} as Partial<HouseholdState>);
    const coverage = (st.coverageRequests ?? []) as CoverageRequest[];

    let count = 0;
    if (role === "supporting") {
      count += coverage.filter((r) =>
        r && (r.status === "pending" || r.proposedChange)).length;
    } else {
      count += coverage.filter((r) =>
        r && (r.status === "declined" || r.status === "issue") &&
        !(r as { managerReviewed?: boolean }).managerReviewed).length;
      count += ((st.caregiverRequests ?? []) as { status?: string }[])
        .filter((c) => c && c.status === "new").length;
    }

    return count;
  } catch (e) {
    logger.warn("badgeCountFor failed", { householdId, uid, error: String(e) });
    return 0;
  }
}

async function sendToTokens(
  tokens: { token: string; uid: string }[],
  notification: { title: string; body: string },
  data: Record<string, string>,
  householdId: string,
): Promise<void> {
  if (tokens.length === 0) return;
  const messaging = getMessaging();
  // Badge is per-recipient, so resolve each uid's count once (several tokens
  // can belong to the same person).
  const uids = Array.from(new Set(tokens.map((t) => t.uid)));
  const badges = new Map<string, number>();
  await Promise.all(uids.map(async (uid) => {
    badges.set(uid, await badgeCountFor(householdId, uid));
  }));
  const messages: Message[] = tokens.map(({ token, uid }) => ({
    token,
    notification,
    data,
    apns: {
      payload: {
        aps: {
          alert: { title: notification.title, body: notification.body },
          sound: "default",
          badge: badges.get(uid) ?? 0,
        },
      },
    },
  }));
  const responses = await Promise.allSettled(messages.map((m) => messaging.send(m)));
  // Best-effort cleanup of dead tokens
  const db = getFirestore();
  await Promise.all(responses.map(async (res, i) => {
    if (res.status === "rejected") {
      const err = res.reason as { code?: string; message?: string };
      const code = err?.code || "";
      logger.warn("FCM send failed", { code, message: err?.message, uid: tokens[i].uid });
      if (
        code === "messaging/registration-token-not-registered" ||
        code === "messaging/invalid-registration-token"
      ) {
        try {
          await db
            .collection("households").doc(householdId)
            .collection("pushTokens").doc(tokens[i].uid)
            .delete();
        } catch (e) {
          logger.warn("Failed to delete stale token", { uid: tokens[i].uid, e });
        }
      }
    }
  }));
}

// ---- main trigger -------------------------------------------------------
//
// state/main is written as whole-doc overwrites every ~300ms while the
// desktop is open, so we MUST diff before/after to avoid spamming. We key
// on coverageRequests[].id and compare status transitions.

export const onCoverageRequestsChange = onDocumentUpdated(
  "households/{householdId}/state/main",
  async (event) => {
    const before = event.data?.before.data() ?? {};
    const after = event.data?.after.data() ?? {};
    // A household moving back from the model rewrites state/main with all it
    // gained meanwhile — each of which was announced when it happened.
    if (after._movedBackAt && after._movedBackAt !== before._movedBackAt) return;
    await notifyScheduleDiff(event.params.householdId, before, after);
  },
);

/**
 * The notifications one save deserves, from the household's state before and
 * after it. Called by the state/main trigger above.
 */
async function notifyScheduleDiff(
  householdId: string,
  beforeDoc: Record<string, unknown>,
  afterDoc: Record<string, unknown>,
): Promise<void> {
  // --- Broadcast: anything ADDED to the schedule notifies the whole
  // household (no approval, no role routing). Identity-keyed by date/id so
  // the ~300ms whole-doc rewrites and in-place edits don't fire — only
  // genuinely new items do. Coverage requests are handled separately below
  // (with richer detail) so they're excluded here to avoid a double push.
  const scheduleKeys = (d: Record<string, unknown>): Set<string> => {
    const keys = new Set<string>();
    const arr = (v: unknown): Record<string, unknown>[] =>
      Array.isArray(v) ? (v as Record<string, unknown>[]) : [];
    for (const e of arr(d.events))    if (e?.id)   keys.add(`ev:${e.id}`);
    for (const o of arr(d.overrides)) if (o?.date) keys.add(`ov:${o.date}`);
    const partner = d.partner as { shifts?: unknown } | undefined;
    for (const s of arr(partner?.shifts)) if (s?.date) keys.add(`pk:${s.date}`);
    const daisy = (d.dependents as { daisy?: { shifts?: unknown } } | undefined)?.daisy;
    for (const s of arr(daisy?.shifts)) if (s?.date) keys.add(`dz:${s.date}`);
    return keys;
  };
  const beforeKeys = scheduleKeys(beforeDoc);
  const afterKeys  = scheduleKeys(afterDoc);
  const added: string[] = [];
  for (const k of afterKeys) if (!beforeKeys.has(k)) added.push(k);
  if (added.length > 0) {
    const first = describeAddition(added[0], afterDoc);
    await recordNotification(householdId, {
      kind: "schedule_added",
      title: added.length === 1 ? "Added to the schedule" : `${added.length} things added to the schedule`,
      body: added.length === 1 ? first.text : `${first.text} and ${added.length - 1} more`,
      roles: ["admin", "partner", "supporting"],
      date: first.date,
    });
    const tokens = await tokensForRoles(householdId, ["admin", "partner", "supporting"]);
    logger.info("Schedule additions → broadcast", { householdId, added: added.length, tokens: tokens.length });
    if (tokens.length > 0) {
      const body = added.length === 1
        ? "A new item was added to the schedule."
        : `${added.length} new items were added to the schedule.`;
      await sendToTokens(tokens, { title: "Schedule updated", body }, {
        kind: "schedule_added",
        householdId,
        count: String(added.length),
      }, householdId);
    }
  }

  // --- Schedule blocks: their own push. Keyed by range + label so the
  // whole-doc rewrites don't fire; a range is one block, so one push.
  const blockKeys = (d: Record<string, unknown>): Map<string, Record<string, unknown>> => {
    const m = new Map<string, Record<string, unknown>>();
    const list = Array.isArray(d.scheduleBlocks) ? (d.scheduleBlocks as Record<string, unknown>[]) : [];
    for (const b of list) {
      if (b && typeof b.startDate === "string") m.set(`${b.startDate}|${b.endDate ?? b.startDate}|${b.label ?? ""}`, b);
    }
    return m;
  };
  const blocksBefore = blockKeys(beforeDoc);
  const newBlocks = [...blockKeys(afterDoc)].filter(([k]) => !blocksBefore.has(k)).map(([, b]) => b);
  if (newBlocks.length > 0) {
    // The earliest new block is the one a tap opens.
    newBlocks.sort((x, y) => String(x.startDate).localeCompare(String(y.startDate)));
    const first = newBlocks[0]!;
    const date = String(first.startDate);
    const title = "Schedule Block";
    const body = "A Schedule Block was added. Tap to view.";
    await recordNotification(householdId, { kind: "schedule_block", title, body, roles: ["admin", "partner"], date });
    const tokens = await tokensForRoles(householdId, ["admin", "partner"]);
    logger.info("Schedule block added → push", { householdId, blocks: newBlocks.length, tokens: tokens.length });
    if (tokens.length > 0) {
      await sendToTokens(tokens, { title, body }, { kind: "schedule_block", householdId, date }, householdId);
    }
  }

  // --- Tasks (state.goals, "Goals for today" on the phone): one push when a
  // goal is added and one when it is marked off. Keyed by goal id, so the
  // whole-doc rewrites don't fire. Goals belong to Gage (admin) and Kaylene
  // (partner); the caregiver can't open them. The push goes to the OTHER of
  // the two: the one who made the change already knows.
  await notifyGoalChanges(householdId, beforeDoc, afterDoc);

  // --- Caregiver inbox (caregiverRequests): deliberately does NOT push.
  //
  // These used to notify managers whenever Daisy raised something. They now
  // arrive silently: the Inbox tray shows them live, and badgeCountFor()
  // still counts "new" entries, so they surface on the app icon at the next
  // push or app open — just without interrupting.
  //
  // Push is reserved for Daisy answering us (status_change, change_resolved)
  // and In-Basket Messages.
  const cgBefore = byId<CaregiverRequest>((beforeDoc.caregiverRequests ?? []) as CaregiverRequest[]);
  const cgAfter  = (afterDoc.caregiverRequests ?? []) as CaregiverRequest[];
  const newCaregiverEntries = cgAfter.filter(
    (r) => r && r.id && !cgBefore.has(r.id) && r.status === "new");
  if (newCaregiverEntries.length > 0) {
    logger.info("New caregiver requests (no push by design)", {
      householdId, count: newCaregiverEntries.length,
    });
  }

  // --- Coverage requests (caregivers receive new pending; managers
  // receive status transitions). Same path as before.
  const before = (beforeDoc.coverageRequests ?? []) as CoverageRequest[];
  const after  = (afterDoc.coverageRequests  ?? []) as CoverageRequest[];

  const beforeMap = byId(before);
  const afterMap  = byId(after);

  const newPending: CoverageRequest[] = [];
  const statusChanges: { req: CoverageRequest; from: CoverageStatus; to: CoverageStatus }[] = [];
  // Change proposals move no status, so they need their own diff.
  const newProposals: CoverageRequest[] = [];
  const resolvedProposals: { req: CoverageRequest; approved: boolean }[] = [];

  for (const [id, req] of afterMap) {
    const prev = beforeMap.get(id);
    if (!prev) {
      if (req.status === "pending") newPending.push(req);
      continue;
    }
    if (prev.status !== req.status) {
      statusChanges.push({ req, from: prev.status, to: req.status });
    }
    // Proposal appeared → tell the caregiver.
    // A new ask that replaces an unanswered one counts too.
    if (req.proposedChange && (!prev.proposedChange
      || prev.proposedChange.proposedAt !== req.proposedChange.proposedAt)) {
      newProposals.push(req);
    }
    // Proposal answered → tell the managers whether she took it.
    // Only her answer counts: a manager taking the ask back clears it too,
    // and that sends nothing. caregiverAction stamps caregiverActedAt.
    if (prev.proposedChange && !req.proposedChange && req.caregiverActedAt !== prev.caregiverActedAt) {
      // changeResponse says it outright; older clients left only the times.
      const approved = req.changeResponse
        ? req.changeResponse.approved
        : req.startTime === prev.proposedChange.startTime
          && req.endTime === prev.proposedChange.endTime;
      resolvedProposals.push({ req, approved });
    }
  }

  // Removed requests → caregiver, for an upcoming day she had (or was asked
  // for). A day that got a fresh request in the same save was rewritten,
  // not cancelled, so it sends nothing here.
  const today = nyTodayIso();
  const addedDates = new Set([...afterMap.values()].filter((r) => !beforeMap.has(r.id)).map((r) => r.date));
  const removed: CoverageRequest[] = [];
  for (const [id, req] of beforeMap) {
    if (afterMap.has(id)) continue;
    if (req.date < today || addedDates.has(req.date)) continue;
    if (req.status !== "pending" && req.status !== "confirmed") continue;
    removed.push(req);
  }

  // Approving new times on a declined day also confirms it; the change push
  // below says so, so don't send an "accepted" push for it as well.
  for (let i = statusChanges.length - 1; i >= 0; i--) {
    if (resolvedProposals.some((rp) => rp.req.id === statusChanges[i].req.id)) statusChanges.splice(i, 1);
  }

  if (newPending.length === 0 && statusChanges.length === 0
    && newProposals.length === 0 && resolvedProposals.length === 0 && removed.length === 0) {
    logger.info("No coverage diff to push", { householdId });
    return;
  }

  logger.info("Coverage diff detected", {
    householdId,
    newPending: newPending.length,
    statusChanges: statusChanges.length,
    newProposals: newProposals.length,
    resolvedProposals: resolvedProposals.length,
    removed: removed.length,
    statusChangeSummary: statusChanges.map((c) => `${c.req.id}:${c.from}->${c.to}`),
  });

  // 1. New pending requests → everyone (adds notify the whole household)
  if (newPending.length > 0) {
    const one = newPending[0];
    await recordNotification(householdId, {
      kind: "new_pending",
      title: newPending.length === 1 ? "New coverage request" : "New coverage requests",
      body: newPending.length === 1
        ? `${friendlyDate(one.date)} · ${fmtWindow(one)}${one.arriveBy ? ` · arrive ${one.arriveBy}` : ""}`
        : `${newPending.length} new coverage requests`,
      roles: ["admin", "partner", "supporting"],
      date: one.date,
      requestId: newPending.length === 1 ? one.id : undefined,
    });
    const tokens = await tokensForRoles(householdId, ["admin", "partner", "supporting"]);
    logger.info("Caregiver tokens resolved", { householdId, tokens: tokens.length });
    if (tokens.length > 0) {
      const single = newPending[0];
      const body = newPending.length === 1
        ? `${friendlyDate(single.date)} · ${fmtWindow(single)}${single.arriveBy ? ` · arrive ${single.arriveBy}` : ""}`
        : `${newPending.length} new coverage requests`;
      await sendToTokens(tokens, {
        title: newPending.length === 1 ? "New coverage request" : "New coverage requests",
        body,
      }, {
        kind: "new_pending",
        householdId,
        requestId: newPending.length === 1 ? single.id : "",
      }, householdId);
    }
  }

  // 2. Status changes → managers (admin + partner)
  if (statusChanges.length > 0) {
    for (const ch of statusChanges) {
      const verb =
        ch.to === "confirmed" ? "accepted" :
        ch.to === "declined"  ? "declined" :
        ch.to === "issue"     ? "reported an issue with" :
                                "updated";
      await recordNotification(householdId, {
        kind: `status_${ch.to}`,
        title: `Caregiver ${verb} coverage`,
        body: `${friendlyDate(ch.req.date)} · ${fmtWindow(ch.req)}` +
          (ch.to === "issue" && ch.req.caregiverNote ? ` — “${ch.req.caregiverNote}”` : ""),
        roles: ["admin", "partner"],
        date: ch.req.date,
        requestId: ch.req.id,
      });
    }
    const tokens = await tokensForRoles(householdId, ["admin", "partner"]);
    logger.info("Manager tokens resolved", { householdId, tokens: tokens.length });
    if (tokens.length > 0) {
      for (const ch of statusChanges) {
        const verb =
          ch.to === "confirmed" ? "accepted" :
          ch.to === "declined"  ? "declined" :
          ch.to === "issue"     ? "reported an issue with" :
                                  "updated";
        const title = `Caregiver ${verb} coverage`;
        const body = `${friendlyDate(ch.req.date)} · ${fmtWindow(ch.req)}` +
          (ch.to === "issue" && ch.req.caregiverNote ? ` — “${ch.req.caregiverNote}”` : "");
        await sendToTokens(tokens, { title, body }, {
          kind: "status_change",
          householdId,
          requestId: ch.req.id,
          status: ch.to,
        }, householdId);
      }
    }
  }

  // 3. New change proposals → caregivers. She already agreed to this day,
  //    so this is a "can we move it?" not a new assignment.
  if (newProposals.length > 0) {
    for (const req of newProposals) {
      const pc = req.proposedChange!;
      await recordNotification(householdId, {
        kind: "change_proposed",
        title: "Coverage time change requested",
        body: `${friendlyDate(req.date)} · now ${pc.startTime} → ${pc.endTime} (was ${req.startTime} → ${req.endTime})`
          + (pc.note ? ` — “${pc.note}”` : ""),
        roles: ["supporting"],
        date: req.date,
        requestId: req.id,
      });
    }
    const tokens = await tokensForRoles(householdId, ["supporting"]);
    if (tokens.length > 0) {
      for (const req of newProposals) {
        const pc = req.proposedChange!;
        await sendToTokens(tokens, {
          title: "Coverage time change requested",
          body: `${friendlyDate(req.date)} · now ${pc.startTime} → ${pc.endTime}`
            + ` (was ${req.startTime} → ${req.endTime})`
            + (pc.note ? ` — “${pc.note}”` : ""),
        }, {
          kind: "change_proposed",
          householdId,
          requestId: req.id,
        }, householdId);
      }
    }
  }

  // 4. Resolved proposals → managers.
  if (resolvedProposals.length > 0) {
    for (const rp of resolvedProposals) {
      await recordNotification(householdId, {
        kind: "change_resolved",
        title: rp.approved ? "Caregiver approved the new time" : "Caregiver denied the time change",
        body: `${friendlyDate(rp.req.date)} · ${fmtWindow(rp.req)}`
          + (rp.req.changeResponse?.note ? ` — “${rp.req.changeResponse.note}”` : ""),
        roles: ["admin", "partner"],
        date: rp.req.date,
        requestId: rp.req.id,
      });
    }
    const tokens = await tokensForRoles(householdId, ["admin", "partner"]);
    if (tokens.length > 0) {
      for (const rp of resolvedProposals) {
        await sendToTokens(tokens, {
          title: rp.approved
            ? "Caregiver approved the new time"
            : "Caregiver denied the time change",
          body: `${friendlyDate(rp.req.date)} · ${fmtWindow(rp.req)}`
            + (rp.req.changeResponse?.note ? ` — “${rp.req.changeResponse.note}”` : ""),
        }, {
          kind: "change_resolved",
          householdId,
          requestId: rp.req.id,
          approved: rp.approved ? "1" : "0",
        }, householdId);
      }
    }
  }

  // 5. Deleted coverage → caregivers. Three at most per save, so a bulk
  //    clean-up can't fire a burst.
  if (removed.length > 0) {
    const sends = removed.slice(0, 3);
    for (const req of sends) {
      await recordNotification(householdId, {
        kind: "coverage_deleted",
        title: "Coverage cancelled",
        body: `${friendlyDate(req.date)} · ${fmtWindow(req)} is no longer needed`,
        roles: ["supporting"],
        date: req.date,
      });
    }
    const tokens = await tokensForRoles(householdId, ["supporting"]);
    if (tokens.length > 0) {
      for (const req of sends) {
        await sendToTokens(tokens, {
          title: "Coverage cancelled",
          body: `${friendlyDate(req.date)} · ${fmtWindow(req)} is no longer needed`,
        }, {
          kind: "coverage_deleted",
          householdId,
          requestId: req.id,
        }, householdId);
      }
    }
  }
}

const GOAL_COPY = {
  goal_created: { title: "New Task Created", body: "A new task is available. Tap for details." },
  goal_completed: { title: "Task Complete", body: "A task has been marked complete. Tap for details." },
} as const;

async function notifyGoalChanges(
  householdId: string,
  beforeDoc: Record<string, unknown>,
  afterDoc: Record<string, unknown>,
): Promise<void> {
  const { created, completed } = goalChanges(beforeDoc, afterDoc);
  const sends: { kind: keyof typeof GOAL_COPY; goal: GoalDoc; actor: string | undefined }[] = [
    ...created.map((goal) => ({ kind: "goal_created" as const, goal, actor: goal.assignedBy })),
    ...completed.map((goal) => ({ kind: "goal_completed" as const, goal, actor: goal.done?.by })),
  ];
  // One save normally holds one change. A stale device restoring a batch of
  // old goals must not fire a burst, so a save sends three at most.
  for (const { kind, goal, actor } of sends.slice(0, 3)) {
    const to: "admin" | "partner" = goalActorRole(actor) === "admin" ? "partner" : "admin";
    const copy = GOAL_COPY[kind];
    await recordNotification(householdId, {
      kind,
      title: copy.title,
      body: String(goal.title ?? copy.body),
      roles: [to],
      date: typeof goal.deadlineDate === "string" ? goal.deadlineDate : undefined,
    });
    const tokens = await tokensForRoles(householdId, [to]);
    logger.info("Goal change → push", { householdId, kind, to, tokens: tokens.length });
    if (tokens.length > 0) {
      await sendToTokens(tokens, { title: copy.title, body: copy.body }, {
        kind,
        householdId,
        goalId: String(goal.id),
      }, householdId);
    }
  }
}

// Convenience: when a household is first created (initial state doc
// creation) there's no `before` snapshot, so onDocumentUpdated misses the
// very first batch of requests. Mirror the trigger on create.
export const onCoverageRequestsCreate = onDocumentCreated(
  "households/{householdId}/state/main",
  async (event) => {
    const householdId = event.params.householdId;
    const list = (event.data?.data()?.coverageRequests ?? []) as CoverageRequest[];
    const pending = list.filter((r) => r && r.status === "pending");
    if (pending.length === 0) return;
    const single = pending[0];
    await recordNotification(householdId, {
      kind: "new_pending",
      title: pending.length === 1 ? "New coverage request" : "New coverage requests",
      body: pending.length === 1
        ? `${friendlyDate(single.date)} · ${fmtWindow(single)}${single.arriveBy ? ` · arrive ${single.arriveBy}` : ""}`
        : `${pending.length} new coverage requests`,
      roles: ["admin", "partner", "supporting"],
      date: single.date,
      requestId: pending.length === 1 ? single.id : undefined,
    });
    const tokens = await tokensForRoles(householdId, ["admin", "partner", "supporting"]);
    if (tokens.length === 0) return;
    const body = pending.length === 1
      ? `${friendlyDate(single.date)} · ${fmtWindow(single)}${single.arriveBy ? ` · arrive ${single.arriveBy}` : ""}`
      : `${pending.length} new coverage requests`;
    await sendToTokens(tokens, {
      title: pending.length === 1 ? "New coverage request" : "New coverage requests",
      body,
    }, {
      kind: "new_pending",
      householdId,
      requestId: pending.length === 1 ? single.id : "",
    }, householdId);
  },
);

// ──────────── Four-week schedule cadence reminder ────────────
//
// On the last Friday of each 4-week "schedule", remind the admin (Gage) that
// it's time to refresh the schedule and send caregiver requests. Delivered
// two ways: an admin push, and a flag doc the Mac panel reads to raise its
// two reminder cards.
//
// The cycle is anchored to state.alt.refSat — a Saturday. refSat + 27 days is
// always a Friday (Sat dow 6 → (6+27)%7 = 5 = Fri), and it lands right before
// a 4-week block closes; cycles repeat every 28 days. So "last Friday of the
// schedule" = refSat + 27 + 28k. The cron fires every Friday and only acts on
// the ones where (diff − 27) is a non-negative multiple of 28.

/** Today's local date in America/New_York as YYYY-MM-DD (en-CA formats so). */
function nyTodayIso(): string {
  return new Intl.DateTimeFormat("en-CA", { timeZone: "America/New_York" }).format(new Date());
}

/** Whole-day gap between two YYYY-MM-DD dates (a − b), via UTC noon to dodge
 *  DST — the same trick the app's payday/alt-weekend math uses. */
function diffDaysIso(a: string, b: string): number {
  const [ay, am, ad] = a.split("-").map(Number);
  const [by, bm, bd] = b.split("-").map(Number);
  if (!ay || !am || !ad || !by || !bm || !bd) return NaN;
  const aMs = Date.UTC(ay, am - 1, ad, 12);
  const bMs = Date.UTC(by, bm - 1, bd, 12);
  return Math.round((aMs - bMs) / 86_400_000);
}

/** YYYY-MM-DD + n whole days. */
function addDaysIso(iso: string, n: number): string {
  const [y, m, d] = iso.split("-").map(Number);
  const dt = new Date(Date.UTC(y!, m! - 1, d! + n, 12));
  return `${dt.getUTCFullYear()}-${String(dt.getUTCMonth() + 1).padStart(2, "0")}-${String(dt.getUTCDate()).padStart(2, "0")}`;
}

export const checkScheduleCadence = onSchedule(
  { schedule: "0 9 * * 5", timeZone: "America/New_York", region: "us-central1" },
  async () => {
    const db = getFirestore();
    const today = nyTodayIso();
    const households = await db.collection("households").get();
    for (const hh of households.docs) {
      const householdId = hh.id;
      try {
        const st = (await readHouseholdState(householdId)) as { alt?: { refSat?: string } } | null;
        const refSat = st?.alt?.refSat;
        if (!refSat || !/^\d{4}-\d{2}-\d{2}$/.test(refSat)) {
          logger.info("cadence: no usable refSat anchor", { householdId });
          continue;
        }
        const diff = diffDaysIso(today, refSat);
        if (!Number.isFinite(diff) || diff < 27) {
          logger.info("cadence: before the first cycle close", { householdId, today, refSat, diff });
          continue;
        }

        // The MOST RECENT cycle-closing Friday on or before today, rather than
        // "is today one". Two reasons: a missed run (function error, or the
        // project sitting downgraded for a week) would otherwise skip a whole
        // cycle silently, and a reminder you didn't act on should keep nagging
        // instead of evaporating with its Friday. Dismissal is per-cycle, so a
        // re-set of the same dueCycle stays acknowledged.
        const cycles = Math.floor((diff - 27) / 28);
        const dueCycle = addDaysIso(refSat, 27 + cycles * 28);
        const isCycleCloserToday = dueCycle === today;

        // 1. Raise the flag the Mac panel reads. Merge so acks survive — an
        //    ack holding the OLD dueCycle no longer matches, so the card
        //    reappears for the new cycle.
        await db.collection("households").doc(householdId)
          .collection("meta").doc("cadence")
          .set({ dueCycle, triggeredAt: Date.now() }, { merge: true });

        // 2. Push the admin — only ON the day, so an overdue flag doesn't
        //    re-notify every Friday until it's dealt with.
        let pushed = 0;
        if (isCycleCloserToday) {
          await recordNotification(householdId, {
            kind: "schedule_reminder",
            title: "Time to update the schedule",
            body: "This 4-week schedule is wrapping up. Update it and send caregiver requests.",
            roles: ["admin"],
          });
          const tokens = await tokensForRoles(householdId, ["admin"]);
          if (tokens.length > 0) {
            await sendToTokens(tokens, {
              title: "Time to update the schedule",
              body: "This 4-week schedule is wrapping up. Update it and send caregiver requests.",
            }, { kind: "schedule_reminder", householdId }, householdId);
            pushed = tokens.length;
          }
        }
        logger.info("cadence: flag set", { householdId, today, refSat, dueCycle, isCycleCloserToday, pushed });
      } catch (e) {
        logger.warn("cadence: household failed", { householdId, error: String(e) });
      }
    }
  },
);

