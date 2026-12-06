const assert = require('node:assert/strict');
const test = require('node:test');
const { createLoader } = require('./helpers/load-typescript.cjs');

/**
 * When a memorised surah comes back.
 *
 * The app can already say how well a surah is known. This is the part that
 * decides when to look at it again, which is the only decision that matters
 * once something is memorised.
 */

const load = createLoader({}, { process: { env: {} } });
const DAY = 86_400_000;
const NOW = new Date(2026, 10, 26, 9, 0, 0).getTime();

test('a good review pushes the next one further away', () => {
  const { nextReview, REVIEW_INTERVALS } = load('src/services/hifzSchedule.ts');
  let state = nextReview(undefined, { well: true, now: NOW });
  /* Never reviewed: the first rung, tomorrow. */
  assert.equal(state.step, 0);
  assert.equal(state.dueAt, NOW + REVIEW_INTERVALS[0] * DAY);

  state = nextReview(state, { well: true, now: NOW });
  assert.equal(state.step, 1);
  assert.equal(state.dueAt, NOW + REVIEW_INTERVALS[1] * DAY);
});

test('the ladder keeps climbing but stops at the cap', () => {
  const { nextReview, MAX_INTERVAL_DAYS } = load('src/services/hifzSchedule.ts');
  let state;
  for (let i = 0; i < 20; i += 1) state = nextReview(state, { well: true, now: NOW });
  /* Twenty good reviews must not push it out to a year. */
  assert.ok(state.dueAt - NOW <= MAX_INTERVAL_DAYS * DAY);
  assert.equal(state.reviews, 20);
});

test('a bad review brings it back soon, without going back to the start', () => {
  const { nextReview, REVIEW_INTERVALS } = load('src/services/hifzSchedule.ts');
  const strong = { step: 4, dueAt: NOW, reviews: 9 };
  const after = nextReview(strong, { well: false, now: NOW });
  /* Down one rung, not to zero: somebody who has reviewed a surah nine times
     and fumbled today still knows more of it than a beginner. */
  assert.equal(after.step, 3);
  assert.equal(after.dueAt, NOW + REVIEW_INTERVALS[3] * DAY);
  assert.equal(after.reviews, 10);
});

test('a bad review at the bottom stays at the bottom, not below it', () => {
  const { nextReview } = load('src/services/hifzSchedule.ts');
  const fresh = nextReview(undefined, { well: false, now: NOW });
  assert.equal(fresh.step, 0);
  const again = nextReview(fresh, { well: false, now: NOW });
  assert.equal(again.step, 0);
  assert.ok(again.dueAt > NOW);
});

test('nothing is scheduled into the past', () => {
  const { nextReview, REVIEW_INTERVALS } = load('src/services/hifzSchedule.ts');
  for (const well of [true, false]) {
    const state = nextReview({ step: 0, dueAt: NOW - 9 * DAY, reviews: 3 }, { well, now: NOW });
    assert.ok(state.dueAt > NOW, 'a review must always point forwards');
    assert.ok(REVIEW_INTERVALS.includes(state.step === 0 ? REVIEW_INTERVALS[0] : REVIEW_INTERVALS[state.step]));
  }
});

test('due means due today or earlier', () => {
  const { isDue } = load('src/services/hifzSchedule.ts');
  assert.equal(isDue(undefined, NOW), false, 'nothing scheduled is not due');
  assert.equal(isDue({ step: 1, dueAt: NOW, reviews: 1 }, NOW), true);
  assert.equal(isDue({ step: 1, dueAt: NOW - 1, reviews: 1 }, NOW), true);
  assert.equal(isDue({ step: 1, dueAt: NOW + 1, reviews: 1 }, NOW), false);
});

test('the most overdue comes first, because that is the one at risk', () => {
  const { dueSurahs } = load('src/services/hifzSchedule.ts');
  const ledger = {
    1: { step: 2, dueAt: NOW - 1 * DAY, reviews: 3 },
    2: { step: 2, dueAt: NOW - 10 * DAY, reviews: 3 },
    3: { step: 2, dueAt: NOW + 2 * DAY, reviews: 3 },
    4: { step: 2, dueAt: NOW - 4 * DAY, reviews: 3 },
  };
  const due = dueSurahs(ledger, NOW);
  /* JSON, not deepEqual: an array built inside the loaded module's realm is
     not reference-equal to one built here even when identical. */
  assert.equal(JSON.stringify(due.map((d) => d.surahId)), JSON.stringify([2, 4, 1]));
  assert.equal(due[0].overdueDays, 10);
});

test('a limit takes the worst offenders', () => {
  const { dueSurahs } = load('src/services/hifzSchedule.ts');
  const ledger = {
    1: { step: 2, dueAt: NOW - 1 * DAY, reviews: 3 },
    2: { step: 2, dueAt: NOW - 10 * DAY, reviews: 3 },
  };
  const due = dueSurahs(ledger, NOW, 1);
  assert.equal(due.length, 1);
  assert.equal(due[0].surahId, 2);
});

test('a confident memoriser is not told to review tomorrow', () => {
  const { scheduleFromConfidence, REVIEW_INTERVALS } = load('src/services/hifzSchedule.ts');
  /* Somebody who has been revising for months and marks it memorised today has
     already earned a longer first interval than a beginner. */
  const confident = scheduleFromConfidence('memorized', 0.95, NOW);
  const beginner = scheduleFromConfidence('memorized', 0.55, NOW);
  assert.ok(confident.dueAt > beginner.dueAt);
  assert.equal(confident.dueAt, NOW + REVIEW_INTERVALS[confident.step] * DAY);
});

test('a surah still being learnt is not scheduled at all', () => {
  const { scheduleFromConfidence } = load('src/services/hifzSchedule.ts');
  assert.equal(scheduleFromConfidence('revising', 0.9, NOW), null);
  assert.equal(scheduleFromConfidence('not-started', 0.9, NOW), null);
});

test('the day count is readable and never negative-silly', () => {
  const { daysUntil } = load('src/services/hifzSchedule.ts');
  assert.equal(daysUntil(undefined, NOW), null);
  assert.equal(daysUntil({ step: 1, dueAt: NOW + 3 * DAY, reviews: 1 }, NOW), 3);
  /* Overdue reports as a negative number of days, which the screen turns into
     "3 days overdue" rather than pretending it is not late. */
  assert.equal(daysUntil({ step: 1, dueAt: NOW - 2 * DAY, reviews: 1 }, NOW), -2);
});
