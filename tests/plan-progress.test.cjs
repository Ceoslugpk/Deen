/* Tests for the reading-plan progress rules. */
'use strict';

const test = require('node:test');
const assert = require('node:assert');
const { createLoader } = require('./helpers/load-typescript.cjs');

const load = createLoader({}, { process: { env: {} } });
const { TOTAL_PAGES, planDay, coversDay, advance, pagesBehind } =
  load('./src/services/planProgress.ts');

const DAY = 86_400_000;
const start = Date.UTC(2026, 0, 1);
const plan = (extra = {}) => ({ days: 30, startedAt: start, completed: [], ...extra });

test('the first day of a plan is day one', () => {
  assert.equal(planDay(plan(), start), 1);
});

test('a plan day turns over at midnight, not after twenty-four hours of reading', () => {
  assert.equal(planDay(plan(), start + DAY - 1), 1);
  assert.equal(planDay(plan(), start + DAY), 2);
  assert.equal(planDay(plan(), start + 5 * DAY + 3600_000), 6);
});

test('the day never runs past the length of the plan, however long it has sat there', () => {
  assert.equal(planDay(plan({ days: 30 }), start + 400 * DAY), 30);
});

test('finishing a day means reaching the end of its share, not starting it', () => {
  /* 30 days over 604 pages: day 1 is pages 1-21, day 2 ends at page 41. */
  assert.equal(coversDay(plan(), 1, { page: 20 }), false);
  assert.equal(coversDay(plan(), 1, { page: 21 }), true);
  assert.equal(coversDay(plan(), 2, { page: 21 }), false);
  assert.equal(coversDay(plan(), 2, { page: 41 }), true);
});

test('nothing to go on means nothing is ticked', () => {
  assert.equal(coversDay(plan(), 1, null), false);
  assert.equal(coversDay(plan(), 1, { page: 0 }), false);
  assert.equal(coversDay(plan(), 1, {}), false);
});

test('reading ahead covers the days that were skipped', () => {
  /* Six days in, having reached page 200 of the 30-day share (which asks for
     page 121 by now): every day up to six is done. */
  const next = advance(plan(), { page: 200 }, start + 5 * DAY);
  assert.equal(JSON.stringify(next.completed), JSON.stringify([1, 2, 3, 4, 5, 6]));
});

test('a plan that has not been read is left alone, and the same object comes back', () => {
  const before = plan();
  assert.equal(advance(before, { page: 2 }, start), before);
});

test('days already ticked by hand are kept', () => {
  const next = advance(plan({ completed: [1] }), { page: 21 }, start);
  assert.equal(JSON.stringify(next.completed), JSON.stringify([1]));
});

test('a day ticked out of order is joined by the earlier ones, in order', () => {
  /* Day 10 of 30 is due page 201; page 100 covers days one to four only. */
  const next = advance(plan({ completed: [2] }), { page: 100 }, start + 9 * DAY);
  assert.equal(JSON.stringify(next.completed), JSON.stringify([1, 2, 3, 4]));
});

test('being behind is counted in pages, and being ahead is not a negative debt', () => {
  assert.equal(pagesBehind(plan(), { page: 21 }, start), 0);
  assert.equal(pagesBehind(plan(), { page: 100 }, start), 0);
  /* Day 3 of 30 asks for page 61. */
  assert.equal(pagesBehind(plan(), { page: 40 }, start + 2 * DAY), 21);
});

test('the whole book is reachable on the last day', () => {
  assert.equal(coversDay(plan(), 30, { page: TOTAL_PAGES }), true);
  assert.equal(coversDay(plan({ days: 120 }), 120, { page: TOTAL_PAGES }), true);
});
