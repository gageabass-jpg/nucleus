import type { Shift } from "../data";

/** Whether a shift gets the right-click menu (and Cancel): Gage's and
 *  Kaylene's stored shifts only. Daisy's rows are read-only. */
export function shiftHasMenu(shift: Shift): boolean {
  return (shift.who === "G" || shift.who === "K") && !!shift.source && !!shift.shiftTypeId;
}
