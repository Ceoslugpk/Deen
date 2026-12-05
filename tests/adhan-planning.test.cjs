const assert = require('node:assert/strict');
const test = require('node:test');
const { createLoader } = require('./helpers/load-typescript.cjs');

/**
 * Planning the adhan across several days.
 *
 * The bug this replaces: alarms were laid down for the current day only, and
 * nothing rebuilt them in the background, so an app not opened for a day had
 * no adhan for that day. On a phone that is indistinguishable from a
 * manufacturer's power manager killing the app - which is why it is worth
 * fixing before blaming a ROM.
 */

const load = createLoader({}, { process: { env: {} } });

/** A day's times, standing in for the real calculation. */
function timesFor(day) {
  const make = (h, m) => {
    const at = new Date(day.getTime());
    at.setHours(h, m, 0, 0);
    return at;
  };
  return {
    Fajr: make(5, 12),
    Sunrise: make(6, 40),
    Dhuhr: make(12, 30),
    Asr: make(15, 45),
    Maghrib: make(18, 20),
    Isha: make(19, 50),
  };
}

test('a week of days is planned, not just today', () => {
  const { planAdhans } = load('src/services/adhanPlanning.ts');
  const from = new Date(2026, 5, 1, 1, 0, 0); // before Fajr, so today counts
  const planned = planAdhans({ from, days: 7, timesFor });

  /* Seven days, five prayers with an adhan each. Sunrise is excluded because
     it is a time, not a prayer. */
  assert.equal(planned.length, 35);
  const days = new Set(planned.map((entry) => entry.day));
  assert.equal(days.size, 7, 'seven distinct calendar days');
});

test('Sunrise is never given an adhan', () => {
  const { planAdhans } = load('src/services/adhanPlanning.ts');
  const planned = planAdhans({ from: new Date(2026, 5, 1, 1, 0, 0), days: 2, timesFor });
  assert.ok(!planned.some((entry) => entry.prayerName === 'Sunrise'));
});

test('prayers already past today are dropped, not scheduled in the past', () => {
  const { planAdhans } = load('src/services/adhanPlanning.ts');
  /* Just after Dhuhr: Fajr and Dhuhr have gone, Asr onwards has not. */
  const from = new Date(2026, 5, 1, 13, 0, 0);
  const planned = planAdhans({ from, days: 1, timesFor });
  /* Compared as JSON: the source runs in another realm, so its arrays are not
     reference-equal to this file's even when identical. */
  assert.equal(JSON.stringify(planned.map((entry) => entry.prayerName)), JSON.stringify(['Asr', 'Maghrib', 'Isha']));
});

test('tomorrow is a different set of times, not today repeated', () => {
  const { planAdhans } = load('src/services/adhanPlanning.ts');
  const shifting = (day) => {
    /* Fajr moves five minutes later each day, as it really does. */
    const at = new Date(day.getTime());
    at.setHours(5, 12 + Math.floor((day.getDate() - 1) % 60), 0, 0);
    return { Fajr: at };
  };
  const from = new Date(2026, 5, 1, 1, 0, 0);
  const planned = planAdhans({ from, days: 3, timesFor: shifting });
  const minutes = planned.map((entry) => new Date(entry.at).getMinutes());
  /* Reusing today's string for every day would give three identical times. */
  assert.equal(new Set(minutes).size, 3, 'each day was worked out separately');
});

test('a day that cannot be computed is skipped, not filled with today', () => {
  const { planAdhans } = load('src/services/adhanPlanning.ts');
  let calls = 0;
  const flaky = (day) => {
    calls += 1;
    if (calls === 2) throw new Error('no times for this day');
    return timesFor(day);
  };
  const planned = planAdhans({ from: new Date(2026, 5, 1, 1, 0, 0), days: 3, timesFor: flaky });
  const days = new Set(planned.map((entry) => entry.day));
  assert.equal(days.size, 2, 'the failed day contributes nothing rather than wrong times');
});

test('the plan is ordered, because alarms are laid down in order', () => {
  const { planAdhans } = load('src/services/adhanPlanning.ts');
  const planned = planAdhans({ from: new Date(2026, 5, 1, 1, 0, 0), days: 3, timesFor });
  const times = planned.map((entry) => entry.at);
  assert.equal(JSON.stringify(times), JSON.stringify([...times].sort((a, b) => a - b)));
});

test('the plan is capped, so a phone is never handed an unbounded list', () => {
  const { planAdhans, ADHAN_PLAN_DAYS } = load('src/services/adhanPlanning.ts');
  const planned = planAdhans({ from: new Date(2026, 5, 1, 1, 0, 0), days: 99, timesFor });
  assert.equal(planned.length, ADHAN_PLAN_DAYS * 5);
});

test('day arithmetic crosses a month boundary without adding milliseconds', () => {
  const { dayDate, dayKey } = load('src/services/adhanPlanning.ts');
  /* 28 February plus two days, in a non-leap year. */
  const from = new Date(2026, 1, 28, 9, 0, 0);
  assert.equal(dayKey(dayDate(from, 2)), '2026-03-02');
});

test('a daylight-saving day is 23 or 25 hours, and still lands on the right date', () => {
  const { dayDate, dayKey } = load('src/services/adhanPlanning.ts');
  /* Europe/London springs forward on the last Sunday in March. This process
     runs in whatever zone the test host has; the assertion that matters is
     that the calendar date advances by exactly one, whatever the offset. */
  const from = new Date(2026, 2, 28, 12, 0, 0);
  const next = dayDate(from, 1);
  const expected = new Date(2026, 2, 29, 12, 0, 0);
  assert.equal(dayKey(next), dayKey(expected));
  /* And it is anchored at midday, so an hour's shift cannot roll the date. */
  assert.equal(next.getHours(), 12);
});

test("today's own snapshot still plans correctly, and skips what has passed", () => {
  const { todaysPrayers } = load('src/services/adhanPlanning.ts');
  const now = new Date(2026, 5, 1, 13, 0, 0);
  const snapshot = {
    prayers: [
      { name: 'Fajr', time: '05:12', raw: '05:12' },
      { name: 'Sunrise', time: '06:40', raw: '06:40' },
      { name: 'Dhuhr', time: '12:30', raw: '12:30' },
      { name: 'Asr', time: '15:45', raw: '15:45' },
    ],
  };
  const planned = todaysPrayers(snapshot, now);
  assert.equal(JSON.stringify(planned.map((entry) => entry.prayerName)), JSON.stringify(['Asr']));
});

test('today yields nothing once every prayer has gone', () => {
  const { todaysPrayers } = load('src/services/adhanPlanning.ts');
  const now = new Date(2026, 5, 1, 23, 0, 0);
  const snapshot = { prayers: [{ name: 'Isha', time: '19:50', raw: '19:50' }] };
  assert.equal(todaysPrayers(snapshot, now).length, 0);
});

test('the horizon is shorter on phones that count how often an app wakes', () => {
  const { planDaysFor, ADHAN_PLAN_DAYS, ADHAN_SHORT_PLAN_DAYS } =
    load('src/services/adhanPlanning.ts');
  /* Huawei/Honor's PowerGenie flags an app after a few alarm-clock alarms in a
     day, so a full week handed over at once is the shape that gets the app
     cancelled - and a cancelled app has no adhan at all. */
  assert.equal(planDaysFor({ alarmFrequencySensitive: true }), ADHAN_SHORT_PLAN_DAYS);
  assert.equal(planDaysFor({ alarmFrequencySensitive: false }), ADHAN_PLAN_DAYS);
  assert.ok(ADHAN_SHORT_PLAN_DAYS >= 2, 'a short plan still covers a day not opened');
  assert.ok(ADHAN_SHORT_PLAN_DAYS < ADHAN_PLAN_DAYS);
});

test('the short horizon really produces fewer alarms', () => {
  const { planAdhans, planDaysFor } = load('src/services/adhanPlanning.ts');
  const from = new Date(2026, 5, 1, 4, 0, 0);
  const timesFor = (day) => {
    const out = {};
    ['Fajr', 'Dhuhr', 'Asr', 'Maghrib', 'Isha'].forEach((name, i) => {
      out[name] = new Date(day.getFullYear(), day.getMonth(), day.getDate(), 5 + i * 3, 0, 0);
    });
    return out;
  };
  const full = planAdhans({ from, days: planDaysFor({ alarmFrequencySensitive: false }), timesFor });
  const short = planAdhans({ from, days: planDaysFor({ alarmFrequencySensitive: true }), timesFor });
  assert.ok(short.length < full.length);
  assert.ok(short.length >= 5, 'at least a day of prayers');
});
