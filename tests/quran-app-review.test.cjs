const assert = require('node:assert/strict');
const test = require('node:test');
const { createLoader } = require('./helpers/load-typescript.cjs');

/**
 * When the app is allowed to ask for a rating.
 *
 * The card is drawn by the Play Store and the store enforces its own quota
 * without telling us, so every rule here is about not wasting an ask and not
 * nagging someone. These tests pin the moments it must stay quiet: too early,
 * too soon after the last ask, the same version again, and someone who has
 * installed the app but not actually used it.
 */

const DAY = 86_400_000;

function loader() {
  const store = new Map();
  const load = createLoader(
    {
      './storage': {
        readJson: async (key, fallback) => (store.has(key) ? JSON.parse(store.get(key)) : fallback),
        writeJson: async (key, value) => { store.set(key, JSON.stringify(value)); return true; },
        readText: async () => null,
        writeText: async () => true,
      },
      'react-native': { Platform: { OS: 'android' } },
    },
    { process: { env: {} }, __DEV__: false },
  );
  return { load, store };
}

const NOW = Date.UTC(2026, 5, 1);
const daysAgo = (n) => NOW - n * DAY;
const dayKeys = (offsets) => offsets.map((n) => new Date(daysAgo(n)).toISOString().slice(0, 10));

function record(overrides = {}) {
  return {
    firstSeenAt: daysAgo(30),
    askedAt: null,
    askedVersion: null,
    readingDays: [],
    ...overrides,
  };
}

test('a settled reader is asked', () => {
  const { shouldAskForReview } = loader().load('src/services/appReview.ts');
  const ok = shouldAskForReview(record(), { now: NOW, version: '2.0.0', activityDays: dayKeys([1, 2, 3]) });
  assert.equal(ok, true);
});

test('nobody is asked on the day they install', () => {
  const { shouldAskForReview } = loader().load('src/services/appReview.ts');
  const fresh = record({ firstSeenAt: daysAgo(0) });
  assert.equal(shouldAskForReview(fresh, { now: NOW, version: '2.0.0', activityDays: dayKeys([0]) }), false);
});

test('the first week is quiet even if they read every day', () => {
  const { shouldAskForReview } = loader().load('src/services/appReview.ts');
  const sixDays = record({ firstSeenAt: daysAgo(6) });
  assert.equal(shouldAskForReview(sixDays, { now: NOW, version: '2.0.0', activityDays: dayKeys([1, 2, 3]) }), false);
});

test('someone who installed it but never read anything is not asked', () => {
  const { shouldAskForReview } = loader().load('src/services/appReview.ts');
  /* Two reading days is not enough: they have barely used the app. */
  assert.equal(shouldAskForReview(record(), { now: NOW, version: '2.0.0', activityDays: dayKeys([1, 2]) }), false);
});

test('reading days from the activity record and from the review record are both counted', () => {
  const { shouldAskForReview } = loader().load('src/services/appReview.ts');
  const partly = record({ readingDays: dayKeys([10]) });
  /* One recorded here plus two from the app's own activity is three. */
  assert.equal(shouldAskForReview(partly, { now: NOW, version: '2.0.0', activityDays: dayKeys([5, 6]) }), true);
});

test('the same day counted twice is still one day', () => {
  const { shouldAskForReview } = loader().load('src/services/appReview.ts');
  const same = dayKeys([3])[0];
  const twice = record({ readingDays: [same] });
  assert.equal(shouldAskForReview(twice, { now: NOW, version: '2.0.0', activityDays: [same] }), false);
});

test('never twice on the same version', () => {
  const { shouldAskForReview } = loader().load('src/services/appReview.ts');
  const asked = record({ askedAt: daysAgo(400), askedVersion: '2.0.0' });
  assert.equal(shouldAskForReview(asked, { now: NOW, version: '2.0.0', activityDays: dayKeys([1, 2, 3]) }), false);
});

test('a new version can be asked about, once the quiet period has passed', () => {
  const { shouldAskForReview } = loader().load('src/services/appReview.ts');
  const asked = record({ askedAt: daysAgo(200), askedVersion: '1.9.0' });
  assert.equal(shouldAskForReview(asked, { now: NOW, version: '2.0.0', activityDays: dayKeys([1, 2, 3]) }), true);
});

test('the quiet period is honoured even across a version bump', () => {
  const { shouldAskForReview } = loader().load('src/services/appReview.ts');
  /* Upgraded a week after being asked: the store would refuse, so we stay quiet. */
  const asked = record({ askedAt: daysAgo(7), askedVersion: '1.9.0' });
  assert.equal(shouldAskForReview(asked, { now: NOW, version: '2.0.0', activityDays: dayKeys([1, 2, 3]) }), false);
});

test('reading days from before install do not count', () => {
  const { shouldAskForReview } = loader().load('src/services/appReview.ts');
  /* Three days of reading, but all recorded before the app was first opened -
     impossible in practice, and if it happens the data is not trustworthy. */
  const odd = record({ firstSeenAt: daysAgo(2) });
  const old = dayKeys([100, 101, 102]);
  assert.equal(shouldAskForReview(odd, { now: NOW, version: '2.0.0', activityDays: old }), false);
});

test('no first-seen date means no ask', () => {
  const { shouldAskForReview } = loader().load('src/services/appReview.ts');
  const unknown = record({ firstSeenAt: null });
  assert.equal(shouldAskForReview(unknown, { now: NOW, version: '2.0.0', activityDays: dayKeys([1, 2, 3]) }), false);
});

/* ---------- the store call itself ---------- */

async function service(options = {}) {
  const { load } = loader();
  const mod = load('src/services/appReview.ts');
  mod.__resetReviewRecord();
  return { mod, ...(options || {}) };
}

test('the record is written before the card is asked for, so a crash cannot cause a second ask', async () => {
  const { mod } = await service();
  await mod.noteFirstSeen(daysAgo(30));

  const order = [];
  await mod.maybeAskForReview({
    version: '2.0.0',
    activityDays: dayKeys([1, 2, 3]),
    now: NOW,
    review: {
      isAvailableAsync: async () => true,
      requestReview: async () => { order.push('requestReview'); },
    },
  });

  /* If the mark were written after the call, an app killed while the card was
     on screen would ask again next launch. */
  const second = await mod.maybeAskForReview({
    version: '2.0.0',
    activityDays: dayKeys([1, 2, 3]),
    now: NOW + DAY,
    review: {
      isAvailableAsync: async () => true,
      requestReview: async () => { order.push('second'); },
    },
  });
  assert.equal(second, false, 'the same version is not asked twice');
  assert.deepEqual(order, ['requestReview'], 'the second attempt never reached the store');
});

test('an unavailable store is not marked as asked, so a later launch can try', async () => {
  const { mod } = await service();
  await mod.noteFirstSeen(daysAgo(30));

  const result = await mod.maybeAskForReview({
    version: '2.0.0', activityDays: dayKeys([1, 2, 3]), now: NOW,
    review: { isAvailableAsync: async () => false, requestReview: async () => { throw new Error('should not run'); } },
  });
  assert.equal(result, false);

  /* Nothing was asked, so nothing should be suppressed. */
  let called = false;
  const second = await mod.maybeAskForReview({
    version: '2.0.0', activityDays: dayKeys([1, 2, 3]), now: NOW,
    review: { isAvailableAsync: async () => true, requestReview: async () => { called = true; } },
  });
  assert.equal(second, true);
  assert.equal(called, true);
});

test('a throwing store never breaks the caller', async () => {
  const { mod } = await service();
  await mod.noteFirstSeen(daysAgo(30));
  const result = await mod.maybeAskForReview({
    version: '2.0.0', activityDays: dayKeys([1, 2, 3]), now: NOW,
    review: { isAvailableAsync: async () => true, requestReview: async () => { throw new Error('boom'); } },
  });
  assert.equal(result, false, 'resolves false rather than rejecting');
});

test('the first-seen date does not move on later launches', async () => {
  const { mod } = await service();
  await mod.noteFirstSeen(daysAgo(30));
  await mod.noteFirstSeen(NOW); // a later launch must not reset the clock
  const record = await mod.__readForTest();
  assert.equal(record.firstSeenAt, daysAgo(30));
});

test('the store link points somewhere a tap can always reach', async () => {
  const { mod } = await service();
  const url = mod.storeListingUrl();
  assert.equal(url, 'market://details?id=com.qashi.islamic', 'the Play listing, not the card');
});

test('a platform without a store is never asked', async () => {
  const load = createLoader(
    {
      './storage': { readJson: async (_k, f) => f, writeJson: async () => true },
      'react-native': { Platform: { OS: 'web' } },
    },
    { process: { env: {} }, __DEV__: false },
  );
  const mod = load('src/services/appReview.ts');
  mod.__resetReviewRecord();
  await mod.noteFirstSeen(daysAgo(30));
  const result = await mod.maybeAskForReview({
    version: '2.0.0', activityDays: dayKeys([1, 2, 3]), now: NOW,
    review: { isAvailableAsync: async () => true, requestReview: async () => { throw new Error('should not run'); } },
  });
  assert.equal(result, false, 'the web build never asks');
  assert.equal(mod.reviewPromptPossible(), false);
});
