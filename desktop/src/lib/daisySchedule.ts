import type { HouseholdState } from "../state";

const DOW = ["Sun", "Mon", "Tue", "Wed", "Thu", "Fri", "Sat"];

/**
 * One line on where Daisy's school schedule stands: the weekdays of her
 * recurring week (`weeklyTemplates.daisy`) and how many one-off days
 * (`dependents.daisy.shifts`) are on file. Her week and her one-off days are
 * kept in two places; this names both so neither looks missing.
 */
export function daisyScheduleSummary(state: HouseholdState | null): string {
  const days = state?.weeklyTemplates?.daisy?.days ?? [];
  const weekdays = DOW.filter((_, i) => days[i] != null);
  const oneOff = state?.dependents?.daisy?.shifts?.length ?? 0;
  const week = weekdays.length ? `School week ${weekdays.join(", ")}` : "No school week set";
  const extra = oneOff ? ` · ${oneOff} other day${oneOff === 1 ? "" : "s"}` : "";
  return week + extra;
}
