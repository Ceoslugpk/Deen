const assert = require('node:assert/strict');
const test = require('node:test');
const path = require('node:path');
const fs = require('node:fs');
const { createLoader } = require('./helpers/load-typescript.cjs');

/**
 * Correcting a prayer time to the local mosque.
 *
 * The complaint this answers is the most common one in the category: the app
 * says one time and the mosque prays at another. No calculation setting fixes
 * it, because the difference is local and human.
 */

const load = createLoader({}, { process: { env: {} } });

test('an offset moves the prayer and nothing else', () => {
  const { adjustedTime } = load('src/services/prayerAdjustments.ts');
  const at = new Date(2026, 10, 26, 12, 30, 0);
  const moved = adjustedTime(at, { Fajr: 3 }, 'Fajr');
  assert.equal(moved.getMinutes(), 33);
  assert.equal(moved.getHours(), 12);
  /* The original instant is not mutated: the caller may want to show both. */
  assert.equal(at.getMinutes(), 30);
});

test('a prayer with no offset is untouched', () => {
  const { adjustedTime } = load('src/services/prayerAdjustments.ts');
  const at = new Date(2026, 10, 26, 12, 30, 0);
  assert.equal(adjustedTime(at, {}, 'Dhuhr').getTime(), at.getTime());
  assert.equal(adjustedTime(at, undefined, 'Dhuhr').getTime(), at.getTime());
  assert.equal(adjustedTime(at, { Fajr: 5 }, 'Dhuhr').getTime(), at.getTime());
});

test('a negative offset moves the prayer earlier', () => {
  const { adjustedTime } = load('src/services/prayerAdjustments.ts');
  const at = new Date(2026, 10, 26, 12, 30, 0);
  const moved = adjustedTime(at, { Dhuhr: -4 }, 'Dhuhr');
  assert.equal(moved.getHours(), 12);
  assert.equal(moved.getMinutes(), 26);
});

test('an offset larger than a quarter hour is refused', () => {
  const { normaliseOffset, MAX_ADJUSTMENT_MINUTES } = load('src/services/prayerAdjustments.ts');
  /* Fifteen minutes covers a genuine disagreement with a local mosque. An
     hour is not a correction, it is a different timetable - and one a person
     could set by accident and not notice until they had missed a prayer. */
  assert.equal(MAX_ADJUSTMENT_MINUTES, 15);
  assert.equal(normaliseOffset(15), 15);
  assert.equal(normaliseOffset(-15), -15);
  assert.equal(normaliseOffset(90), 15);
  assert.equal(normaliseOffset(-90), -15);
});

test('rubbish in storage becomes no correction, not a broken alarm', () => {
  const { normaliseOffset } = load('src/services/prayerAdjustments.ts');
  /* A value read back from storage is not trusted: NaN added to a date makes
     an Invalid Date, and a NaN alarm time is one that never fires. */
  for (const bad of [NaN, Infinity, -Infinity, undefined, null, 'abc', {}, []]) {
    assert.equal(normaliseOffset(bad), 0, `${String(bad)} should become 0`);
  }
});

test('fractional minutes are rounded, not truncated', () => {
  const { normaliseOffset } = load('src/services/prayerAdjustments.ts');
  assert.equal(normaliseOffset(2.6), 3);
  assert.equal(normaliseOffset(-2.6), -3);
});

test('only the five prayers can be adjusted, and zeros are dropped', () => {
  const { normaliseAdjustments } = load('src/services/prayerAdjustments.ts');
  const cleaned = normaliseAdjustments({
    Fajr: 3, Dhuhr: 0, Asr: -2, Sunrise: 9, Midnight: 5,
  });
  /* Sunrise is a time, not a prayer; an unknown key is not ours to store. */
  /* JSON.stringify, not deepEqual: an object built in the loaded module's
     realm is not reference-equal to one built here even when identical. */
  assert.equal(JSON.stringify(cleaned), JSON.stringify({ Fajr: 3, Asr: -2 }));
});

test('the same correction is applied to the displayed time and the alarm', () => {
  const { computeDayTimes, computeDayDates } = load('src/services/prayerTimes.ts');
  /* These two are the display path and the scheduling path. If they disagree,
     the phone shows one time and sounds at another - worse than no setting. */
  const day = new Date(2026, 10, 26, 0, 0, 0);
  const adjustments = { Fajr: 4, Isha: -3 };
  const strings = computeDayTimes(52.52, 13.405, day, 4, 'shafi', 'Europe/Berlin', adjustments);
  const dates = computeDayDates(52.52, 13.405, day, 4, 'shafi', adjustments);

  /* The contract is the same absolute instant, rendered in the requested
     zone by one path and handed over raw by the other. Comparing local hour
     fields would only be testing the machine's own timezone. */
  const rendered = (instant) =>
    instant.toLocaleTimeString('en-GB', {
      hour: '2-digit', minute: '2-digit', hour12: false, timeZone: 'Europe/Berlin',
    });
  for (const name of ['Fajr', 'Dhuhr', 'Asr', 'Maghrib', 'Isha']) {
    assert.equal(strings[name], rendered(dates[name]), `${name} must agree across both paths`);
  }
});

test('sunrise is never moved, because it is not a prayer', () => {
  const { computeDayDates } = load('src/services/prayerTimes.ts');
  const day = new Date(2026, 10, 26, 0, 0, 0);
  const plain = computeDayDates(52.52, 13.405, day, 4, 'shafi');
  const shifted = computeDayDates(52.52, 13.405, day, 4, 'shafi', { Sunrise: 10, Fajr: 10 });
  assert.equal(shifted.Sunrise.getTime(), plain.Sunrise.getTime());
  assert.notEqual(shifted.Fajr.getTime(), plain.Fajr.getTime());
});

test('a correction that crosses midnight is a real time, not wrapped back', () => {
  const { adjustedTime, crossesMidnight } = load('src/services/prayerAdjustments.ts');
  const late = new Date(2026, 5, 21, 23, 55, 0);
  const moved = adjustedTime(late, { Isha: 10 }, 'Isha');
  /* It belongs to the next day and must be scheduled there. Wrapping it back
     to 00:05 the same evening would put the adhan a day early. */
  assert.equal(moved.getDate(), 22);
  assert.equal(crossesMidnight(late, { Isha: 10 }, 'Isha'), true);
  assert.equal(crossesMidnight(late, { Isha: 2 }, 'Isha'), false);
});

// ---------------------------------------------------------------------------
// The Android receiver's missing events
// ---------------------------------------------------------------------------

test('the alarm is re-armed when the phone travels or the clock changes', () => {
  const receiver = fs.readFileSync(
    path.resolve(__dirname, '../plugins/adhan-alarm/android/AdhanAlarmReceiver.kt'),
    'utf8',
  );
  /* Re-arming is the right answer to a restart, and the WRONG answer to a
     clock change: the schedule holds absolute instants computed for the old
     clock, so laying them down again reproduces the same wrong times. The
     clock cases must mark the schedule for recomputation instead. */
  assert.match(receiver, /Intent\.ACTION_TIMEZONE_CHANGED,\s*\n\s*Intent\.ACTION_TIME_CHANGED\s*->\s*markForRecompute\(context\)/);
  assert.doesNotMatch(
    receiver,
    /ACTION_TIMEZONE_CHANGED[\s\S]{0,60}?->\s*reschedule\(context\)/,
    'a timezone change must not be answered by re-arming the stale times',
  );
  assert.match(receiver, /Intent\.ACTION_LOCKED_BOOT_COMPLETED\s*->\s*reschedule\(context\)/);
});

test('the re-arm before unlock can read the schedule it needs', () => {
  const receiver = fs.readFileSync(
    path.resolve(__dirname, '../plugins/adhan-alarm/android/AdhanAlarmReceiver.kt'),
    'utf8',
  );
  const module_ = fs.readFileSync(
    path.resolve(__dirname, '../plugins/adhan-alarm/android/AdhanAlarmModule.kt'),
    'utf8',
  );
  /* Ordinary storage is behind the user's credentials and cannot be opened
     before the first unlock - which is exactly when LOCKED_BOOT_COMPLETED
     runs. Reading it there would find nothing and arm nothing. */
  assert.match(module_, /createDeviceProtectedStorageContext/);
  assert.match(module_, /fun storage\(context: Context\)/);
  assert.doesNotMatch(
    receiver,
    /context\.getSharedPreferences\(\s*AdhanAlarmModule\.PREFS/,
    'the receiver must read the boot-readable store, not the locked one',
  );
});

test('the manifest declares the new events and the receiver as direct-boot aware', () => {
  const plugin = fs.readFileSync(path.resolve(__dirname, '../plugins/withAdhanAlarm.js'), 'utf8');
  assert.match(plugin, /android\.intent\.action\.LOCKED_BOOT_COMPLETED/);
  assert.match(plugin, /android\.intent\.action\.TIMEZONE_CHANGED/);
  assert.match(plugin, /android\.intent\.action\.TIME_SET/);
  /* Without this attribute the locked-boot broadcast is never delivered at
     all - the filter alone is not enough. */
  assert.match(plugin, /'android:directBootAware': 'true'/);
});

// ---------------------------------------------------------------------------
// iOS multi-day
// ---------------------------------------------------------------------------

test('iOS gets the planned days as notifications, not nothing', () => {
  const source = fs.readFileSync(
    path.resolve(__dirname, '../src/services/notifications.ts'),
    'utf8',
  );
  /* The multi-day fix skipped iOS entirely: Android got a week of alarms and
     an iPhone still got today only - the original bug, on half the platforms.
     iOS has no alarm, but its notifications carry a bundled sound and can be
     booked for any moment, which is all that was ever needed. */
  const loop = source.slice(
    source.indexOf('The days after today'),
    source.indexOf('Rescheduled every time'),
  );
  assert.ok(loop.length > 0, 'the future-days loop exists');
  assert.match(loop, /Platform\.OS === 'ios'/, 'iOS is handled rather than skipped');
  assert.doesNotMatch(
    loop,
    /if \(Platform\.OS === 'ios'\) \{\s*\/\*[^*]*\*\/\s*continue;/,
    'iOS must not simply continue past every future day',
  );
  assert.match(loop, /scheduleAndLog/, 'iOS days are actually scheduled');
  assert.match(loop, /adhanSoundName/, 'the bundled sound is what iOS plays');
});

test('a clock change is reported to the app, which is the only thing that can recompute', () => {
  const receiver = fs.readFileSync(
    path.resolve(__dirname, '../plugins/adhan-alarm/android/AdhanAlarmReceiver.kt'),
    'utf8',
  );
  const module_ = fs.readFileSync(
    path.resolve(__dirname, '../plugins/adhan-alarm/android/AdhanAlarmModule.kt'),
    'utf8',
  );
  const bridge = fs.readFileSync(
    path.resolve(__dirname, '../src/services/adhanAlarm.ts'),
    'utf8',
  );
  const app = fs.readFileSync(path.resolve(__dirname, '../App.tsx'), 'utf8');

  assert.match(module_, /KEY_RECOMPUTE/);
  assert.match(receiver, /putString\(AdhanAlarmModule\.KEY_RECOMPUTE/);
  assert.match(module_, /put\("recompute"/, 'the reason must reach JavaScript');
  assert.match(bridge, /recompute: typeof parsed\?\.recompute === 'string'/);
  /* Reported is not the same as acted on: the app has to rebuild, or the flag
     is a note nobody reads. */
  assert.match(app, /evidence\.recompute/);
  assert.match(app, /planAdhans\(/, 'the rebuild recomputes the week');
});

test('the recompute flag is cleared once read, so it is not asked for twice', () => {
  const module_ = fs.readFileSync(
    path.resolve(__dirname, '../plugins/adhan-alarm/android/AdhanAlarmModule.kt'),
    'utf8',
  );
  assert.match(module_, /remove\(KEY_RECOMPUTE\)/);
});
