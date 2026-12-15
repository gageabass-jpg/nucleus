import { describe, expect, it } from "vitest";
import { buildCancelledShiftMap, buildShiftMap, type HouseholdState } from "../state";

/**
 * A cancelled shift (called in / called off / traded) stays in its list but
 * must not count as worked: buildShiftMap leaves it out and
 * buildCancelledShiftMap returns it, with its reason, for the calendar.
 */
const DAY = { id: "day", name: "Day", start: "07:00", end: "19:30" };

function state(cancelled: HouseholdState["cancelledShifts"]): HouseholdState {
  return {
    shiftTypes: [DAY],
    // 2026-10-04 is a Sunday: Gage's template works it.
    template: ["day", null, null, null, null, null, null],
    overrides: [],
    ot: [{ date: "2026-10-07", shiftTypeId: "day", label: "" }],
    partner: { name: "Kaylene", shifts: [{ date: "2026-10-07", shiftTypeId: "day", label: "" }] },
    cancelledShifts: cancelled,
  } as unknown as HouseholdState;
}

describe("cancelled shifts", () => {
  const s = state([
    { date: "2026-10-04", who: "G", shiftTypeId: "day", reason: "called-in", at: 1 },
    { date: "2026-10-07", who: "K", shiftTypeId: "day", reason: "traded", note: "Sam", at: 2 },
  ]);
  const active = buildShiftMap(s, "2026-10-04", "2026-10-08");
  const cancelled = buildCancelledShiftMap(s, "2026-10-04", "2026-10-08");

  it("leaves a cancelled template day out of the worked shifts", () => {
    expect(active["2026-10-04"]).toBeUndefined();
    expect(cancelled["2026-10-04"]).toHaveLength(1);
    expect(cancelled["2026-10-04"][0]).toMatchObject({ who: "G", cancelled: { reason: "called-in" } });
  });

  it("cancels only the named person's shift", () => {
    expect(active["2026-10-07"].map((x) => x.who)).toEqual(["G"]);
    expect(cancelled["2026-10-07"][0]).toMatchObject({ who: "K", source: { kind: "partner", index: 0 }, cancelled: { reason: "traded", note: "Sam" } });
  });

  it("changes nothing when there are no cancellations", () => {
    const plain = state(undefined);
    expect(buildShiftMap(plain, "2026-10-04", "2026-10-08")["2026-10-04"]).toHaveLength(1);
    expect(buildCancelledShiftMap(plain, "2026-10-04", "2026-10-08")).toEqual({});
  });
});

describe("Kaylene's template days switched off", () => {
  it("skips her template on a templateOff date and leaves Gage alone", () => {
    const s = {
      shiftTypes: [DAY],
      template: ["day", null, null, null, null, null, null],
      overrides: [],
      ot: [],
      weeklyTemplates: { K: { days: ["day", "day", null, null, null, null, null] } },
      partner: { name: "Kaylene", shifts: [], templateOff: ["2026-10-04"] },
    } as unknown as HouseholdState;
    const map = buildShiftMap(s, "2026-10-04", "2026-10-05");
    expect(map["2026-10-04"].map((x) => x.who)).toEqual(["G"]);
    expect(map["2026-10-05"].map((x) => x.who)).toEqual(["K"]);
  });
});
