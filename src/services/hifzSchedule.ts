/**
 * Bringing a surah back before it is forgotten.
 *
 * The memorisation screens can already tell you how well you know a surah — the
 * confidence is computed from your attempts, never typed in. What they could
 * not do is tell you *when* to look at it again, which is the only decision that
 * matters once something is memorised: too soon wastes the sitting, too late
 * and it is gone.
 *
 * This is the schedule. It is deliberately the plainest thing that works:
 * every review sets the next one further away if it went well and close again
 * if it did not. No score to optimise, no streak to protect, nothing that turns
 * worship into a game — the same reasoning that keeps the rest of this app from
 * putting numbers on a person's worship.
 *
 * The intervals are the well-known doubling ladder, capped at two months so a
 * well-known surah is still touched a few times a year rather than disappearing
 * for six months and coming back cold.
 */

/** The rungs of the ladder, in days. */
export const REVIEW_INTERVALS = [1, 3, 7, 16, 35, 60] as const;

/** How far ahead a good review can push the next one. */
export const MAX_INTERVAL_DAYS = 60;

export type ReviewState = {
  /** Position on REVIEW_INTERVALS; -1 means never reviewed. */
  step: number;
  /** When it next wants attention, epoch ms. */
  dueAt: number;
  /** How many times it has been reviewed at all. */
  reviews: number;
};

export type ReviewLedger = Record<number, ReviewState>;

const DAY = 86_400_000;

/**
 * When a surah should come back.
 *
 * `well` is not a grade out of ten. It is the answer to one question the
 * person can actually answer honestly at the end of a sitting: did that go
 * well, or not? Anything finer is asking them to score their own worship.
 */
export function nextReview(
  current: ReviewState | undefined,
  options: { well: boolean; now: number },
): ReviewState {
  const previousStep = current?.step ?? -1;
  const reviews = (current?.reviews ?? 0) + 1;

  /* A bad review does not start again from the bottom: it goes back two rungs,
     because somebody who has reviewed a surah eight times and fumbled today
     still knows more of it than a beginner. Dropping them to the first rung
     would be discouraging and wrong. */
  const step = options.well
    ? Math.min(previousStep + 1, REVIEW_INTERVALS.length - 1)
    : Math.max(previousStep > 0 ? previousStep - 1 : 0, 0);

  const days = REVIEW_INTERVALS[Math.max(0, step)];
  return { step: Math.max(0, step), dueAt: options.now + days * DAY, reviews };
}

/** Whether a surah is asking to be looked at again. */
export function isDue(state: ReviewState | undefined, now: number): boolean {
  if (!state) return false;
  return state.dueAt <= now;
}

/**
 * The surahs wanting attention today, most overdue first.
 *
 * Sorted by how long they have been waiting rather than by surah number: if
 * five are due and someone has time for two, the two that have been drifting
 * longest are the ones actually at risk.
 */
export function dueSurahs(
  ledger: ReviewLedger,
  now: number,
  limit?: number,
): { surahId: number; overdueDays: number; state: ReviewState }[] {
  const due = Object.entries(ledger)
    .map(([id, state]) => ({
      surahId: Number(id),
      overdueDays: Math.floor((now - state.dueAt) / DAY),
      state,
    }))
    .filter((entry) => entry.state.dueAt <= now)
    .sort((a, b) => b.overdueDays - a.overdueDays || a.surahId - b.surahId);

  return typeof limit === 'number' ? due.slice(0, limit) : due;
}

/**
 * Starts the schedule from a surah's existing confidence.
 *
 * Somebody who has been revising a surah for months and marks it memorised
 * today should not be told to review it tomorrow — their own history says it is
 * solid. So the first due date is taken from how well the app already reckons
 * they know it, and only then does the ladder take over.
 *
 * Returns null when the surah is not memorised: there is nothing to schedule
 * for a surah someone is still learning.
 */
export function scheduleFromConfidence(
  status: string,
  confidence: number,
  now: number,
): ReviewState | null {
  if (status !== 'memorized') return null;
  /* 0.9+ is well known, so start four rungs up; 0.6 starts at the bottom. */
  const step = confidence >= 0.9 ? 4 : confidence >= 0.8 ? 3 : confidence >= 0.7 ? 2 : 1;
  return { step, dueAt: now + REVIEW_INTERVALS[step] * DAY, reviews: 0 };
}

/** How the schedule reads to a person, in days. */
export function daysUntil(state: ReviewState | undefined, now: number): number | null {
  if (!state) return null;
  return Math.ceil((state.dueAt - now) / DAY);
}
