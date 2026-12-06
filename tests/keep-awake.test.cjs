const assert = require('node:assert/strict');
const test = require('node:test');
const { createLoader } = require('./helpers/load-typescript.cjs');

/**
 * Keeping the screen on while reading.
 *
 * The complaint this answers: reading a surah, not touching the screen for a
 * while, and the phone decides the person has walked away. The screen has to
 * stay on while reading, and stop staying on when the reading stops.
 */

const load = createLoader({}, { process: { env: {} } });

/** A controllable clock standing in for setTimeout. */
function fakeClock() {
  let time = 0;
  let nextId = 1;
  const pending = new Map();
  return {
    setTimer(fn, ms) {
      const id = nextId++;
      pending.set(id, { fn, at: time + ms });
      return id;
    },
    clearTimer(id) {
      pending.delete(id);
    },
    advance(ms) {
      time += ms;
      for (const [id, entry] of [...pending]) {
        if (entry.at <= time) {
          pending.delete(id);
          entry.fn();
        }
      }
    },
    get size() {
      return pending.size;
    },
  };
}

/** Records what the platform was asked to do. */
function recorder() {
  const calls = [];
  return {
    calls,
    wake: {
      activate: (tag) => calls.push(['activate', tag]),
      deactivate: (tag) => calls.push(['deactivate', tag]),
    },
    get activations() {
      return calls.filter(([kind]) => kind === 'activate').length;
    },
    get deactivations() {
      return calls.filter(([kind]) => kind === 'deactivate').length;
    },
  };
}

function controller(options = {}) {
  const { createKeepAwake } = load('src/services/keepAwake.ts');
  const clock = fakeClock();
  const rec = recorder();
  const ctrl = createKeepAwake({
    wake: rec.wake,
    visitId: options.visitId ?? 'visit-1',
    idleMs: options.idleMs ?? 1000,
    setTimer: clock.setTimer,
    clearTimer: clock.clearTimer,
  });
  return { ctrl, clock, rec };
}

test('a page turn holds the screen', () => {
  const { ctrl, rec } = controller();
  assert.equal(ctrl.isHolding(), false);
  ctrl.touch();
  assert.equal(ctrl.isHolding(), true);
  assert.equal(rec.activations, 1);
  /* The tag names the visit, so two readers can never release each other. */
  assert.deepEqual(rec.calls[0], ['activate', 'deen-reader-visit-1']);
});

test('touching again does not take a second hold', () => {
  const { ctrl, rec } = controller();
  ctrl.touch();
  ctrl.touch();
  ctrl.touch();
  /* Re-activating on every scroll would be one platform call per frame of a
     fast flick, and some platforms queue them. */
  assert.equal(rec.activations, 1);
});

test('a still page lets the screen sleep, and the next turn takes it back', () => {
  const { ctrl, clock, rec } = controller();
  ctrl.touch();
  assert.equal(ctrl.isHolding(), true);

  clock.advance(999);
  assert.equal(ctrl.isHolding(), true, 'still inside the idle window');

  clock.advance(1);
  assert.equal(ctrl.isHolding(), false, 'released once idle');
  assert.equal(rec.deactivations, 1);

  /* The person has not left, only paused: reading on must wake it again. */
  ctrl.touch();
  assert.equal(ctrl.isHolding(), true);
  assert.equal(rec.activations, 2);
});

test('reading on resets the idle window instead of ending it', () => {
  const { ctrl, clock } = controller();
  ctrl.touch();
  clock.advance(600);
  ctrl.touch();
  clock.advance(600);
  /* 1200ms of real time, but never 1000ms without a touch. */
  assert.equal(ctrl.isHolding(), true);
  clock.advance(400);
  assert.equal(ctrl.isHolding(), false);
});

test('leaving the reader releases at once, and does not come back', () => {
  const { ctrl, clock, rec } = controller();
  ctrl.touch();
  ctrl.release();
  assert.equal(ctrl.isHolding(), false);
  assert.equal(rec.deactivations, 1);

  /* A late scroll event from a scroll view that is still settling must not
     re-take the hold after the reader has gone. */
  ctrl.touch();
  assert.equal(ctrl.isHolding(), false);
  clock.advance(5000);
  assert.equal(rec.activations, 1);
});

test('release is safe to call when nothing was ever held', () => {
  const { ctrl, rec } = controller();
  ctrl.release();
  assert.equal(rec.deactivations, 0, 'no release for a hold that never existed');
});

test('release drops the pending timer, so nothing fires afterwards', () => {
  const { ctrl, clock } = controller();
  ctrl.touch();
  ctrl.release();
  assert.equal(clock.size, 0, 'no timer left armed');
  clock.advance(10000);
  assert.equal(ctrl.isHolding(), false);
});

test('two readers open at once do not release each other', () => {
  const { createKeepAwake } = load('src/services/keepAwake.ts');
  const rec = recorder();
  const clock = fakeClock();
  const make = (visitId) =>
    createKeepAwake({
      wake: rec.wake,
      visitId,
      idleMs: 1000,
      setTimer: clock.setTimer,
      clearTimer: clock.clearTimer,
    });
  const first = make('a');
  const second = make('b');
  first.touch();
  second.touch();
  first.release();
  assert.equal(second.isHolding(), true, 'the second reader keeps its hold');
  /* The first reader's one activate and one deactivate, and the second's
     activate. The second has not released, so it has no deactivate yet. */
  assert.deepEqual(rec.calls, [
    ['activate', 'deen-reader-a'],
    ['activate', 'deen-reader-b'],
    ['deactivate', 'deen-reader-a'],
  ]);
});

test('the preference is on unless it is switched off', () => {
  const { shouldKeepAwake } = load('src/services/keepAwake.ts');
  /* Absent means "never asked" - which is somebody who is reading, so hold. */
  assert.equal(shouldKeepAwake(undefined), true);
  assert.equal(shouldKeepAwake(null), true);
  assert.equal(shouldKeepAwake({}), true);
  assert.equal(shouldKeepAwake({ keepScreenAwake: true }), true);
  assert.equal(shouldKeepAwake({ keepScreenAwake: false }), false);
});

test('the idle window is ten minutes', () => {
  const { KEEP_AWAKE_IDLE_MS } = load('src/services/keepAwake.ts');
  assert.equal(KEEP_AWAKE_IDLE_MS, 600000);
});
