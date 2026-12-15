import { describe, expect, it } from "vitest";
import type { HouseholdState } from "../state";
import { daisyScheduleSummary } from "./daisySchedule";

const st = (p: Partial<HouseholdState>) => ({ shiftTypes: [], ...p }) as unknown as HouseholdState;

describe("daisyScheduleSummary", () => {
  it("names the weekdays of her school week", () => {
    expect(daisyScheduleSummary(st({ weeklyTemplates: { daisy: { days: [null, "s", null, { start: "10:00", end: "14:00" }, null, null, null] } } })))
      .toBe("School week Mon, Wed");
  });
  it("adds one-off days, and says when no week is set", () => {
    expect(daisyScheduleSummary(st({ dependents: { daisy: { name: "Daisy", shifts: [{ date: "2026-12-01", shiftTypeId: "s" }] } } } as never)))
      .toBe("No school week set · 1 other day");
  });
});
