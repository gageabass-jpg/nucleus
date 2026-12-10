// Task (goal) pushes: what one save added and marked off (functions/src/goalLogic.ts).
// Runs against the built functions: `npm --prefix functions run build` first.

import assert from "node:assert/strict";
import { test } from "node:test";
import logic from "../functions/lib/goalLogic.js";

const { goalChanges, goalActorRole } = logic;
const ids = (l) => l.map((g) => g.id);

test("a new goal is created, not completed", () => {
  const r = goalChanges({ goals: [] }, { goals: [{ id: "a", assignedBy: "G" }] });
  assert.deepEqual(ids(r.created), ["a"]);
  assert.deepEqual(ids(r.completed), []);
});

test("marking a goal off is one completion", () => {
  const before = { goals: [{ id: "a", assignedBy: "G" }] };
  const after = { goals: [{ id: "a", assignedBy: "G", done: { by: "K", at: 1 } }] };
  const r = goalChanges(before, after);
  assert.deepEqual(ids(r.created), []);
  assert.deepEqual(ids(r.completed), ["a"]);
});

test("a rewrite of the same goals fires nothing", () => {
  const doc = { goals: [{ id: "a" }, { id: "b", done: { by: "G" } }] };
  const r = goalChanges(doc, structuredClone(doc));
  assert.deepEqual([r.created.length, r.completed.length], [0, 0]);
});

test("edits, reorders and deletes fire nothing", () => {
  const before = { goals: [{ id: "a", title: "x" }, { id: "b" }] };
  const after = { goals: [{ id: "a", title: "y", ord: 1 }] };
  const r = goalChanges(before, after);
  assert.deepEqual([r.created.length, r.completed.length], [0, 0]);
});

test("missing or junk goals lists are safe", () => {
  const r = goalChanges({}, { goals: [null, { title: "no id" }, { id: "" }] });
  assert.deepEqual([r.created.length, r.completed.length], [0, 0]);
});

test("the person code maps to a role", () => {
  assert.equal(goalActorRole("K"), "partner");
  assert.equal(goalActorRole("G"), "admin");
  assert.equal(goalActorRole(undefined), "admin");
});
