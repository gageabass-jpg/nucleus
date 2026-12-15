// Edit history: what one save of state/main changed, and how to take it back.
// Pure, so tests/editLogic.test.mjs can run it. The trigger that writes the
// log is editLog.ts; nucleusAI reads and undoes entries in askClaude.ts.
//
// state/main is rewritten whole on every save, so a save is diffed item by
// item: each dated list (shifts, events, coverage...) is compared as a set of
// items, and an item that left and came back with the same key (date or id)
// is one "changed" item. That lets an undo put back one shift without
// touching anything else saved since.

/** A list in state/main that the log follows item by item. */
export interface TrackedList {
  /** Where it lives, e.g. ["partner", "shifts"]. */
  path: string[];
  /** Plain words for one item, e.g. "Kaylene's shift". */
  noun: string;
  /** What makes two items "the same thing" (a changed item keeps its key). */
  key: (item: unknown) => string;
}

const field = (k: string) => (item: unknown): string => {
  if (item && typeof item === "object") return String((item as Record<string, unknown>)[k] ?? "");
  return String(item ?? "");
};
const self = (item: unknown) => String(item ?? "");
const dateWho = (item: unknown) => `${field("date")(item)}|${field("who")(item)}`;

export const TRACKED_LISTS: TrackedList[] = [
  { path: ["overrides"], noun: "Gage's one-off shift or day off", key: field("date") },
  { path: ["ot"], noun: "Gage's overtime shift", key: field("date") },
  { path: ["partner", "shifts"], noun: "Kaylene's shift", key: field("date") },
  { path: ["partner", "onCall"], noun: "Kaylene on call", key: field("date") },
  { path: ["partner", "templateOff"], noun: "Kaylene's recurring shift switched off", key: self },
  { path: ["cancelledShifts"], noun: "cancelled shift", key: dateWho },
  { path: ["dependents", "daisy", "shifts"], noun: "Daisy's class day", key: field("date") },
  { path: ["events"], noun: "event", key: field("id") },
  { path: ["childcareOff"], noun: "no-childcare day", key: field("date") },
  { path: ["coverageRequests"], noun: "childcare coverage request", key: field("id") },
  { path: ["caregiverRequests"], noun: "caregiver request", key: field("id") },
  { path: ["scheduleBlocks"], noun: "schedule block", key: field("id") },
  { path: ["occasions"], noun: "occasion", key: field("id") },
  { path: ["goals"], noun: "goal", key: field("id") },
  { path: ["shiftTypes"], noun: "shift type", key: field("id") },
];

/** Small settings kept whole: logged with their values and undone as a whole. */
export const TRACKED_FIELDS: Record<string, string> = {
  weeklyTemplates: "weekly schedule templates",
  template: "Gage's old weekly template",
  templateEndDate: "the template's end date",
  alt: "alternating weekends",
  paydays: "paydays",
  employers: "employers",
  householdName: "household name",
  timeZone: "time zone",
  caregiverBlackouts: "caregiver blackout times",
};

/** Never logged: view state, bookkeeping, and the photo imports (large). */
const IGNORED = new Set(["ui", "calView", "range", "calName", "imports", "_migrations"]);

export type ItemChange = {
  kind: "item";
  /** TrackedList.path joined with "." */
  list: string;
  op: "added" | "removed" | "changed";
  before?: unknown;
  after?: unknown;
};
export type FieldChange = { kind: "field"; field: string; before: unknown; after: unknown };
export type EditChange = ItemChange | FieldChange;

export interface StateDiff {
  changes: EditChange[];
  /** Other top-level fields that changed, by name only (values not kept). */
  otherFields: string[];
}

/** JSON with object keys sorted, so equal values compare equal however
 *  Firestore orders their keys. undefined reads as null. */
export function stableJson(v: unknown): string {
  if (Array.isArray(v)) return `[${v.map(stableJson).join(",")}]`;
  if (v && typeof v === "object") {
    const o = v as Record<string, unknown>;
    return `{${Object.keys(o).sort().filter((k) => o[k] !== undefined)
      .map((k) => `${JSON.stringify(k)}:${stableJson(o[k])}`).join(",")}}`;
  }
  return JSON.stringify(v ?? null);
}

function getPath(doc: unknown, path: string[]): unknown {
  let cur = doc;
  for (const p of path) {
    if (!cur || typeof cur !== "object") return undefined;
    cur = (cur as Record<string, unknown>)[p];
  }
  return cur;
}

const asList = (v: unknown): unknown[] => (Array.isArray(v) ? v : []);
const plain = (v: unknown): unknown => (v === undefined ? null : JSON.parse(JSON.stringify(v)));

/** What changed in one list: items gone, items new, and pairs with one key. */
function diffList(list: TrackedList, before: unknown[], after: unknown[]): ItemChange[] {
  const name = list.path.join(".");
  // Multiset difference by exact content.
  const left = new Map<string, unknown[]>();
  for (const it of before) {
    const s = stableJson(it);
    left.set(s, [...(left.get(s) ?? []), it]);
  }
  const added: unknown[] = [];
  for (const it of after) {
    const s = stableJson(it);
    const same = left.get(s);
    if (same?.length) same.shift();
    else added.push(it);
  }
  const removed = [...left.values()].flat();

  const out: ItemChange[] = [];
  const unpaired = [...added];
  for (const gone of removed) {
    const k = list.key(gone);
    const i = k ? unpaired.findIndex((a) => list.key(a) === k) : -1;
    if (i >= 0) {
      out.push({ kind: "item", list: name, op: "changed", before: plain(gone), after: plain(unpaired[i]) });
      unpaired.splice(i, 1);
    } else {
      out.push({ kind: "item", list: name, op: "removed", before: plain(gone) });
    }
  }
  for (const a of unpaired) out.push({ kind: "item", list: name, op: "added", after: plain(a) });
  return out;
}

/** Everything one save changed, from the document before and after it. */
export function diffState(beforeDoc: Record<string, unknown> | undefined, afterDoc: Record<string, unknown> | undefined): StateDiff {
  const b = beforeDoc ?? {};
  const a = afterDoc ?? {};
  const changes: EditChange[] = [];
  for (const list of TRACKED_LISTS) {
    const bv = getPath(b, list.path), av = getPath(a, list.path);
    if (stableJson(bv) === stableJson(av)) continue;
    changes.push(...diffList(list, asList(bv), asList(av)));
  }
  for (const f of Object.keys(TRACKED_FIELDS)) {
    if (stableJson(b[f]) !== stableJson(a[f])) changes.push({ kind: "field", field: f, before: plain(b[f]), after: plain(a[f]) });
  }
  // Top-level fields that hold a tracked list are covered above.
  const covered = new Set([...TRACKED_LISTS.map((l) => l.path[0]), ...Object.keys(TRACKED_FIELDS)]);
  const otherFields: string[] = [];
  for (const k of new Set([...Object.keys(b), ...Object.keys(a)])) {
    if (covered.has(k) || IGNORED.has(k) || k.startsWith("_")) continue;
    if (stableJson(b[k]) !== stableJson(a[k])) otherFields.push(k);
  }
  // A list's top-level parent can change outside the tracked part (partner.name).
  for (const top of new Set(TRACKED_LISTS.map((l) => l.path[0]))) {
    if (TRACKED_LISTS.some((l) => l.path.length === 1 && l.path[0] === top)) continue;
    const strip = (doc: Record<string, unknown>) => {
      const copy = plain(doc[top]) as Record<string, unknown> | null;
      if (!copy || typeof copy !== "object") return copy;
      for (const l of TRACKED_LISTS.filter((x) => x.path[0] === top)) {
        let cur: Record<string, unknown> | undefined = copy;
        for (const p of l.path.slice(1, -1)) cur = cur?.[p] as Record<string, unknown> | undefined;
        if (cur && typeof cur === "object") delete cur[l.path[l.path.length - 1]];
      }
      return copy;
    };
    if (stableJson(strip(b)) !== stableJson(strip(a))) otherFields.push(top);
  }
  return { changes, otherFields };
}

// ── Words ────────────────────────────────────────────────────────────────

const listNoun = (list: string) => TRACKED_LISTS.find((l) => l.path.join(".") === list)?.noun ?? list;

/** A short line for one item, e.g. "2026-12-17 · Day (8hr) · note: bring badge". */
export function itemWords(item: unknown, shiftName?: (id: string) => string | undefined): string {
  if (item === null || item === undefined) return "";
  if (typeof item !== "object") return String(item);
  const o = item as Record<string, unknown>;
  const bits: string[] = [];
  if (o.date) bits.push(String(o.date));
  if (o.startDate) bits.push(`${o.startDate}${o.endDate && o.endDate !== o.startDate ? ` to ${o.endDate}` : ""}`);
  if (o.title) bits.push(String(o.title));
  if (o.name && !o.date) bits.push(String(o.name));
  if (o.who) bits.push(`who: ${o.who}`);
  if ("shiftTypeId" in o) {
    const id = o.shiftTypeId as string | null;
    bits.push(id ? (shiftName?.(id) ?? id) : "off");
  }
  if (o.label) bits.push(String(o.label));
  if (o.startTime || o.endTime) bits.push(`${o.startTime ?? "?"}-${o.endTime ?? "?"}`);
  if (o.start && o.end && !o.date) bits.push(`${o.start}-${o.end}`);
  if (o.status) bits.push(`status: ${o.status}`);
  if (o.note || o.notes) bits.push(`note: ${String(o.note ?? o.notes).slice(0, 80)}`);
  return bits.join(" · ");
}

/** One line per change, for the model and the log. */
export function describeChange(c: EditChange, shiftName?: (id: string) => string | undefined): string {
  if (c.kind === "field") return `changed ${TRACKED_FIELDS[c.field] ?? c.field}`;
  const noun = listNoun(c.list);
  if (c.op === "added") return `added ${noun}: ${itemWords(c.after, shiftName)}`;
  if (c.op === "removed") return `removed ${noun}: ${itemWords(c.before, shiftName)}`;
  return `changed ${noun}: ${itemWords(c.before, shiftName)} → ${itemWords(c.after, shiftName)}`;
}

// ── Undo ─────────────────────────────────────────────────────────────────

export interface UndoPlan {
  /** Top-level fields to write, with their new values (null = delete). */
  patch: Record<string, unknown>;
  /** Why parts couldn't be undone; when any, nothing should be written. */
  conflicts: string[];
}

function setPath(root: Record<string, unknown>, path: string[], value: unknown): void {
  let cur = root;
  for (const p of path.slice(0, -1)) {
    if (!cur[p] || typeof cur[p] !== "object") cur[p] = {};
    cur = cur[p] as Record<string, unknown>;
  }
  cur[path[path.length - 1]] = value;
}

/**
 * How to put back what `changes` did, against the state as it is now. Each
 * item is checked first: an item added by the edit must still be there as it
 * was saved, a removed one must not have been put back. If anything has moved
 * since, it says so in `conflicts` rather than erase the newer edit.
 */
export function planUndo(current: Record<string, unknown>, changes: EditChange[]): UndoPlan {
  const conflicts: string[] = [];
  // Work on copies of only the top-level fields touched.
  const tops = new Set(changes.map((c) => (c.kind === "field" ? c.field : c.list.split(".")[0])));
  const work: Record<string, unknown> = {};
  for (const t of tops) work[t] = plain(current[t]);

  for (const c of changes) {
    if (c.kind === "field") {
      if (stableJson(work[c.field]) !== stableJson(c.after)) {
        conflicts.push(`${TRACKED_FIELDS[c.field] ?? c.field} changed again since`);
        continue;
      }
      work[c.field] = plain(c.before);
      continue;
    }
    const def = TRACKED_LISTS.find((l) => l.path.join(".") === c.list);
    if (!def) { conflicts.push(`unknown list ${c.list}`); continue; }
    const items = [...asList(getPath(work, def.path))];
    const words = describeChange(c);
    if (c.op === "added" || c.op === "changed") {
      const at = items.findIndex((it) => stableJson(it) === stableJson(c.after));
      if (at < 0) { conflicts.push(`${words} (it was edited or removed since)`); continue; }
      if (c.op === "added") items.splice(at, 1);
      else items[at] = plain(c.before);
    } else {
      const k = def.key(c.before);
      if (k && items.some((it) => def.key(it) === k)) {
        conflicts.push(`${words} (something is already back in its place)`);
        continue;
      }
      items.push(plain(c.before));
    }
    setPath(work, def.path, items);
  }
  return { patch: work, conflicts };
}
