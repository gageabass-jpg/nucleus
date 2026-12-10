// Tasks ("Goals for today", state.goals): which goals one save added and
// which it marked off. Pure, so tests/goalLogic.test.mjs can run it.

export interface GoalDoc {
  id?: string;
  title?: string;
  deadlineDate?: string;
  /** "G" (Gage, admin) or "K" (Kaylene, partner). */
  assignedBy?: string;
  done?: { by?: string; at?: number; notes?: string } | null;
}

/** The role that a goal's "G"/"K" person code stands for. */
export function goalActorRole(who: string | undefined): "admin" | "partner" {
  return who === "K" ? "partner" : "admin";
}

/**
 * Goals added and goals marked off between two saves, keyed by goal id so the
 * whole-doc rewrites of state/main don't count. A goal that is reopened and
 * marked off again counts again. A goal added already done counts as both.
 */
export function goalChanges(
  beforeDoc: Record<string, unknown>,
  afterDoc: Record<string, unknown>,
): { created: GoalDoc[]; completed: GoalDoc[] } {
  const list = (d: Record<string, unknown>): GoalDoc[] =>
    (Array.isArray(d.goals) ? (d.goals as GoalDoc[]) : [])
      .filter((g) => g && typeof g.id === "string" && g.id.length > 0);
  const prev = new Map(list(beforeDoc).map((g) => [g.id as string, g]));
  const created: GoalDoc[] = [];
  const completed: GoalDoc[] = [];
  for (const g of list(afterDoc)) {
    const was = prev.get(g.id as string);
    if (!was) created.push(g);
    if (g.done && (!was || !was.done)) completed.push(g);
  }
  return { created, completed };
}
