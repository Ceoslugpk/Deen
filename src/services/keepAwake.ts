/**
 * Keeping the screen on while somebody is reading.
 *
 * The phone's own screen timeout cannot tell reading from idleness: a person
 * following a line of the mushaf with their eyes is doing nothing the system
 * can see, so the screen goes dark mid-surah. That is the whole complaint, and
 * the fix is the flag Android and iOS already provide for exactly this case —
 * FLAG_KEEP_SCREEN_ON on Android, the idle-timer flag on iOS, both reached
 * through expo-keep-awake.
 *
 * Two things this deliberately does not do.
 *
 * It does not keep the screen on all the time. Holding the display awake for
 * an app left open on a table is a battery drain with nobody's consent, so the
 * hold is released after a while with no page turn or scroll, and taken again
 * the moment there is one.
 *
 * It does not stop the phone locking. The flag suppresses the *idle* timer
 * only, which is exactly right: pressing the power button still locks, and the
 * flag does nothing at all while the app is in the background.
 *
 * The logic lives here rather than in the screen so it can be tested without a
 * device, and the platform call is injected: everything below is the decision,
 * and `wake` is the effect.
 */

/**
 * How long a still page stays awake.
 *
 * Ten minutes is a long pause on one page — long enough to read the page in
 * front of you slowly, or listen to a recitation of it, without the screen
 * going dark; short enough that a phone left open face-up gets to sleep while
 * the battery is still mostly full. It matches what other Quran readers settle
 * on, and there is nothing sacred about the exact figure.
 */
export const KEEP_AWAKE_IDLE_MS = 10 * 60 * 1000;

/** What the platform has to provide. Both are no-ops when unavailable. */
export type WakeControl = {
  activate: (tag: string) => void | Promise<void>;
  deactivate: (tag: string) => void | Promise<void>;
  now?: () => number;
};

export type KeepAwakeController = {
  /** Something happened: hold the screen, or hold it again if it was released. */
  touch: () => void;
  /** The reader went away: let go, and forget everything. */
  release: () => void;
  /** Whether the screen is being held right now. For tests and for the UI. */
  isHolding: () => boolean;
};

/**
 * A hold scoped to one visit to one reader.
 *
 * The tag carries the visit id because a tag identifies a hold: if two visits
 * ever used the same one, the first visit's release would silently drop the
 * second visit's hold, and the screen would sleep on a page being read. That
 * is a real bug other apps have shipped, and it costs nothing to prevent.
 *
 * `touch` is expected to be called on every page turn, scroll and tap. It is
 * cheap: when the screen is already held it only moves the deadline.
 */
export function createKeepAwake(options: {
  wake: WakeControl;
  visitId: string;
  idleMs?: number;
  /** Used instead of setTimeout so tests can drive the clock directly. */
  setTimer?: (fn: () => void, ms: number) => unknown;
  clearTimer?: (handle: unknown) => void;
}): KeepAwakeController {
  const idleMs = options.idleMs ?? KEEP_AWAKE_IDLE_MS;
  const tag = `deen-reader-${options.visitId}`;
  const setTimer =
    options.setTimer ?? ((fn: () => void, ms: number) => setTimeout(fn, ms) as unknown);
  const clearTimer =
    options.clearTimer ?? ((handle: unknown) => clearTimeout(handle as ReturnType<typeof setTimeout>));

  let holding = false;
  let timer: unknown = null;
  let released = false;

  const drop = () => {
    if (timer !== null) {
      clearTimer(timer);
      timer = null;
    }
    if (!holding) return;
    holding = false;
    void options.wake.deactivate(tag);
  };

  const armRelease = () => {
    if (timer !== null) clearTimer(timer);
    /* A still page lets the screen sleep. Note this does not end the visit:
       the next page turn takes the hold again, which is why `released` is not
       used to block a re-take. */
    timer = setTimer(drop, idleMs);
  };

  return {
    touch() {
      if (released) return;
      if (!holding) {
        holding = true;
        void options.wake.activate(tag);
      }
      armRelease();
    },
    release() {
      released = true;
      drop();
    },
    isHolding() {
      return holding;
    },
  };
}

/**
 * Whether a reader should hold the screen at all.
 *
 * The preference defaults to on — somebody who came to read a surah wants to
 * read it, and the screen going dark is the surprise, not the battery. Turning
 * it off leaves the phone completely untouched.
 */
export function shouldKeepAwake(preferences: { keepScreenAwake?: boolean } | null | undefined): boolean {
  return preferences?.keepScreenAwake !== false;
}
