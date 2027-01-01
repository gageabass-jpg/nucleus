// What the wall display gets of a commute (shared/wallCommute.ts).
// Runs against the built functions: `npm --prefix functions run build` first.

import assert from "node:assert/strict";
import { test } from "node:test";
import wall from "../functions/lib/shared/wallCommute.js";

const { decodePolyline, drawRoutes, toWallCommute } = wall;

// Google's own example: (38.5,-120.2) (40.7,-120.95) (43.252,-126.453)
const LINE = "_p~iF~ps|U_ulLnnqC_mqNvxq`@";

const doc = {
  date: "2026-12-31", who: "G", shiftStart: "07:00", shiftStartMs: 1, placeLabel: "Hospital",
  durationMin: 26, leaveBy: "06:24", leaveByMs: 2, routes: [{ durationMin: 26, polyline: LINE }],
};

test("decodes an encoded polyline", () => {
  assert.deepEqual(decodePolyline(LINE), [[38.5, -120.2], [40.7, -120.95], [43.252, -126.453]]);
});

test("a drawing fills its box, north up, start and end kept", () => {
  const d = drawRoutes([LINE]);
  assert.equal(d.lines.length, 1);
  const l = d.lines[0];
  assert.deepEqual(l.slice(0, 2), [1000, 1000]);   // starts south-east
  assert.deepEqual(l.slice(-2), [0, 0]);           // ends north-west
  assert.ok(Math.min(...l) >= 0 && Math.max(...l) <= 1000);
});

test("long lines are thinned, with both ends kept", () => {
  const d = drawRoutes([LINE], 2);
  assert.deepEqual(d.lines[0], [1000, 1000, 0, 0]);
});

test("nothing sent to the wall carries the route's coordinates", () => {
  const out = JSON.stringify(toWallCommute(doc));
  for (const secret of ["38.5", "120.2", "polyline", LINE.slice(0, 8)]) {
    assert.ok(!out.includes(secret), `${secret} leaked`);
  }
});

test("older results without the newer fields still work", () => {
  const c = toWallCommute({ ...doc, routes: undefined });
  assert.equal(c.route, null);
  assert.equal(c.windowFrom, null);
  assert.equal(c.usualMin, 26);
  assert.equal(c.exit, null);
});
