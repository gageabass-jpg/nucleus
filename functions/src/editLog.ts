// Edit history: one households/{hid}/editLog doc for every save of state/main
// that changed the schedule, whoever made it (Mac app, phone, nucleusAI, or a
// server job). nucleusAI reads it (list_recent_edits) and undoes entries from
// it (undo_edit), so "undo the shift I just entered" works for edits made by
// hand as well as its own. The diff and undo logic is editLogic.ts.
//
// Who: the trigger's auth context names the signed-in user for app writes.
// Function writes come in as a service account; a nucleusAI reply's write
// lands with a nucleusChanges record in the same transaction, so the newest
// such record from the last two minutes names the person and what they asked.

import { onDocumentWrittenWithAuthContext } from "firebase-functions/v2/firestore";
import { getFirestore, FieldValue, Timestamp } from "firebase-admin/firestore";
import { logger } from "firebase-functions";
import { diffState, describeChange, stableJson, type EditChange } from "./editLogic";

/** Changes kept per entry; a save bigger than this is logged but can't be undone from the log. */
export const MAX_CHANGES = 60;
/** Entries older than this are let go. */
const KEEP_DAYS = 45;

export interface EditLogEntry {
  at: Timestamp | FieldValue;
  /** "app" = a person in the Mac or phone app; "nucleusAI"; "server" = a scan, the caregiver flow, etc. */
  source: "app" | "nucleusAI" | "server";
  uid: string | null;
  who: string | null;
  /** nucleusAI only: what the person asked, and the reply's own undo record. */
  userMessage?: string;
  changeId?: string;
  changes: EditChange[];
  /** One line per change, in the same order. */
  summary: string[];
  otherFields: string[];
  /** More changes than MAX_CHANGES; only the first ones are kept. */
  truncated?: number;
  undone: boolean;
}

export const logStateEdits = onDocumentWrittenWithAuthContext(
  { document: "households/{householdId}/state/main", region: "us-central1" },
  async (event) => {
    const hid = event.params.householdId;
    const before = event.data?.before?.data() as Record<string, unknown> | undefined;
    const after = event.data?.after?.data() as Record<string, unknown> | undefined;
    if (!before || !after) return; // created or deleted whole: not an edit
    // A household moving back rewrites everything it gained meanwhile.
    if (after._movedBackAt && after._movedBackAt !== before._movedBackAt) return;

    const { changes, otherFields } = diffState(before, after);
    if (changes.length === 0 && otherFields.length === 0) return;

    const db = getFirestore();
    const hhRef = db.collection("households").doc(hid);
    const hh = (await hhRef.get()).data() ?? {};
    const names = (hh.memberNames ?? {}) as Record<string, string>;

    // authType "app_user" is missing from the SDK's type, but it is what a
    // signed-in client write carries.
    const authType = String(event.authType);
    let source: EditLogEntry["source"] = "server";
    let uid: string | null = null;
    let extra: Partial<EditLogEntry> = {};
    if (authType === "app_user" && event.authId) {
      source = "app";
      uid = event.authId;
    } else {
      const recent = await hhRef.collection("nucleusChanges").orderBy("at", "desc").limit(3).get().catch(() => null);
      const now = Date.now();
      const fresh = (recent?.docs ?? []).filter((d) => {
        const at = d.data().at as Timestamp | undefined;
        return at && now - at.toMillis() < 120_000;
      });
      // Prefer the record whose fields match this save exactly.
      const match = fresh.find((d) => {
        const a = (d.data().after ?? {}) as Record<string, unknown>;
        return Object.keys(a).every((k) => stableJson(after[k]) === stableJson(a[k]));
      }) ?? fresh[0];
      if (match) {
        const m = match.data();
        source = "nucleusAI";
        uid = m.uid ?? null;
        extra = { changeId: match.id, ...(m.userMessage ? { userMessage: String(m.userMessage).slice(0, 300) } : {}) };
      }
    }

    const shiftName = (id: string) =>
      ((after.shiftTypes ?? before.shiftTypes ?? []) as Array<{ id: string; name: string }>).find((s) => s.id === id)?.name;
    const kept = changes.slice(0, MAX_CHANGES);
    const entry: EditLogEntry = {
      at: FieldValue.serverTimestamp(),
      source, uid,
      who: uid ? (names[uid] ?? null) : null,
      ...extra,
      changes: kept,
      summary: kept.map((c) => describeChange(c, shiftName)),
      otherFields,
      ...(changes.length > MAX_CHANGES ? { truncated: changes.length - MAX_CHANGES } : {}),
      undone: false,
    };
    try {
      await hhRef.collection("editLog").add(entry);
    } catch (e) {
      // A save can carry a lot (an imported month). Keep the words, drop the values.
      logger.warn("edit log: full entry failed, writing summary only", { hid, error: e instanceof Error ? e.message : String(e) });
      await hhRef.collection("editLog").add({ ...entry, changes: [], truncated: changes.length });
    }

    // Let go of old entries, a few at a time.
    const cutoff = Timestamp.fromMillis(Date.now() - KEEP_DAYS * 86_400_000);
    const old = await hhRef.collection("editLog").where("at", "<", cutoff).limit(20).get();
    if (!old.empty) {
      const batch = db.batch();
      old.docs.forEach((d) => batch.delete(d.ref));
      await batch.commit();
    }
  },
);
