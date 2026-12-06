/**
 * Turning real reading into plan progress.
 *
 * A reading plan is only worth anything if it moves when you read. The screen
 * used to ask people to tick the day themselves, which is a checklist rather
 * than a plan - it records intention, not reading.
 *
 * The rule here is deliberately small and generous: a day counts as read once
 * the position you reached covers the portion that day asked for. Anything
 * further on covers the earlier days too, because somebody who reads the
 * fourth juz in one sitting has read the third.
 *
 * Nothing here reads storage, a clock, or a screen. Give it a plan and a
 * position and it says what the plan should look like now.
 */

/** Pages the whole book covers, as the plan screen has always counted them. */
export const TOTAL_PAGES = 604;

export type Plan = { days: number; startedAt: number; completed: number[] };
export type Position = { page?: number; verseKey?: string; ayah?: number; updatedAt?: number } | null;

/** The day of the plan a moment falls on, counting the first day as 1. */
export function planDay(plan: Plan, now: number): number {
  const elapsed = Math.floor((now - plan.startedAt) / 86_400_000);
  return Math.max(1, Math.min(plan.days, elapsed + 1));
}

/**
 * Whether the position reached covers the reading that `day` asks for.
 *
 * The target is the end of that day's share, so day 2 of a 30-day plan is
 * covered at page 41, not page 20 - finishing a day's pages means reaching the
 * end of them.
 */
export function coversDay(plan: Plan, day: number, position: Position): boolean {
  const page = position?.page;
  if (typeof page !== 'number' || !Number.isFinite(page) || page <= 0) return false;
  const share = TOTAL_PAGES / plan.days;
  const target = Math.min(TOTAL_PAGES, Math.ceil(share * Math.max(1, day)));
  return page >= target;
}

/**
 * The plan with any days the reading has already covered ticked off.
 *
 * Returns the same object when nothing changed, so a caller can store the
 * result only when there is something to store.
 */
export function advance(plan: Plan, position: Position, now: number): Plan {
  const reached = planDay(plan, now);
  const wanted: number[] = [];
  for (let day = 1; day <= reached; day += 1) {
    if (coversDay(plan, day, position)) wanted.push(day);
  }
  const merged = plan.completed.slice();
  let changed = false;
  for (const day of wanted) {
    if (!merged.includes(day)) {
      merged.push(day);
      changed = true;
    }
  }
  if (!changed) return plan;
  merged.sort((a, b) => a - b);
  return { ...plan, completed: merged };
}

/** How far through the book the plan reckons the person has got, as pages. */
export function pagesBehind(plan: Plan, position: Position, now: number): number {
  const page = position?.page;
  if (typeof page !== 'number' || !Number.isFinite(page) || page <= 0) return 0;
  const share = TOTAL_PAGES / plan.days;
  const expected = Math.min(TOTAL_PAGES, Math.ceil(share * planDay(plan, now)));
  return Math.max(0, expected - page);
}
