// Edit history: what one save changed, and undoing it (functions/src/editLogic.ts).
// Runs against the built functions: `npm --prefix functions run build` first.

import assert from "node:assert/strict";
import { test } from "node:test";
import logic from "../functions/lib/editLogic.js";

const { diffState, planUndo, describeChange } = logic;

const base = () => ({
  ui: { calLayout: "month" },
  shiftTypes: [{ id: "day", name: "Day (8hr)", start: "07:00", end: "17:30" }],
  overrides: [{ date: "2026-12-10", shiftTypeId: "day", label: "" }],
  partner: { name: "Kaylene", shifts: [{ date: "2026-12-11", shiftTypeId: "day", label: "" }] },
  events: [{ id: "ev1", date: "2026-12-12", title: "Dentist", who: "G" }],
});

test("a rewrite with only view changes logs nothing", () => {
  const before = base();
  const after = { ...structuredClone(before), ui: { calLayout: "week" } };
  const d = diffState(before, after);
  assert.equal(d.changes.length, 0);
  assert.deepEqual(d.otherFields, []);
});

test("an added shift is one added item", () => {
  const before = base();
  const after = structuredClone(before);
  after.partner.shifts.push({ date: "2026-12-17", shiftTypeId: "day", label: "" });
  const d = diffState(before, after);
  assert.equal(d.changes.length, 1);
  assert.equal(d.changes[0].op, "added");
  assert.equal(d.changes[0].list, "partner.shifts");
  assert.match(describeChange(d.changes[0], (id) => (id === "day" ? "Day (8hr)" : undefined)), /added Kaylene's shift: 2026-12-17 · Day \(8hr\)/);
});

test("a note added to a shift is one changed item, keyed by date", () => {
  const before = base();
  const after = structuredClone(before);
  after.overrides[0].note = "bring badge";
  const d = diffState(before, after);
  assert.equal(d.changes.length, 1);
  assert.equal(d.changes[0].op, "changed");
});

test("partner.name changing is reported as another field", () => {
  const before = base();
  const after = structuredClone(before);
  after.partner.name = "Kay";
  const d = diffState(before, after);
  assert.equal(d.changes.length, 0);
  assert.deepEqual(d.otherFields, ["partner"]);
});

test("undo of an add removes only that item and keeps later edits", () => {
  const before = base();
  const mid = structuredClone(before);
  mid.partner.shifts.push({ date: "2026-12-17", shiftTypeId: "day", label: "" });
  const { changes } = diffState(before, mid);
  // A later, unrelated edit to the same list.
  const now = structuredClone(mid);
  now.partner.shifts.push({ date: "2026-12-20", shiftTypeId: "day", label: "" });
  const plan = planUndo(now, changes);
  assert.deepEqual(plan.conflicts, []);
  assert.deepEqual(plan.patch.partner.shifts.map((s) => s.date), ["2026-12-11", "2026-12-20"]);
  assert.equal(plan.patch.partner.name, "Kaylene");
});

test("undo refuses when the item was edited since", () => {
  const before = base();
  const mid = structuredClone(before);
  mid.events.push({ id: "ev2", date: "2026-12-18", title: "Vet", who: "family" });
  const { changes } = diffState(before, mid);
  const now = structuredClone(mid);
  now.events[1].title = "Vet (moved)";
  const plan = planUndo(now, changes);
  assert.equal(plan.conflicts.length, 1);
});

test("undo of a removal puts it back; of a change restores the old one", () => {
  const before = base();
  const mid = structuredClone(before);
  mid.events = [];
  mid.overrides[0].label = "Swapped";
  const { changes } = diffState(before, mid);
  const plan = planUndo(structuredClone(mid), changes);
  assert.deepEqual(plan.conflicts, []);
  assert.deepEqual(plan.patch.events, before.events);
  assert.deepEqual(plan.patch.overrides, before.overrides);
});

test("undo of a nested list creates it when the parent is missing", () => {
  const before = {};
  const after = { dependents: { daisy: { name: "Daisy", shifts: [{ date: "2026-12-01", label: "class" }] } } };
  const { changes } = diffState(before, after);
  assert.equal(changes.length, 1);
  const plan = planUndo(structuredClone(after), changes);
  assert.deepEqual(plan.patch.dependents.daisy.shifts, []);
});

test("a whole-field setting is undone only while unchanged", () => {
  const before = { ...base(), templateEndDate: "2026-12-31" };
  const after = { ...structuredClone(before), templateEndDate: "2027-01-31" };
  const { changes } = diffState(before, after);
  assert.equal(changes[0].kind, "field");
  assert.equal(planUndo(after, changes).patch.templateEndDate, "2026-12-31");
  assert.equal(planUndo({ ...after, templateEndDate: "2027-02-28" }, changes).conflicts.length, 1);
});
