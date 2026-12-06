/**
 * Plays the chosen adhan at the prayer times.
 *
 * A notification cannot do this any more. It used to, but a notification can
 * only play a sound compiled into the app, which is why 25 MB of recordings
 * were shipped inside the install until now. Moving them to the device cache
 * means the sound has to be played by the app instead - so the prayer time is
 * handed to the operating system as an alarm, and a small foreground service
 * plays the file when it goes off.
 *
 * This module is the JavaScript half. It only ever asks the system to
 * schedule; the playing is `DeenAdhanAlarm` on Android. Where that module is
 * not present - the web, iOS, and Expo Go - every call here is a no-op and
 * returns false, and the caller keeps using an ordinary notification sound.
 * That is a smaller failure than an alarm that never fires: the reminder still
 * arrives, just with the device's own tone.
 */
import { Platform } from 'react-native';
import { adhanTrack, ADHAN_TRACKS, type AdhanTrack } from './adhanCatalog';
import { isAdhanCached, cachedAdhanUri } from './adhanCache';

type AlarmScheduleItem = {
  /** Milliseconds since the epoch. */
  at: number;
  /** Which prayer, so two alarms never share an id. */
  prayer: string;
  /** Absolute path of the recording on the device. */
  file: string;
  /** Shown on the notification the service must display while playing. */
  title: string;
};

type AlarmBridge = {
  /** Takes a JSON string rather than an array: simpler across the bridge. */
  schedule(itemsJson: string): Promise<boolean>;
  cancel(): Promise<boolean>;
  /** Whether exact alarms are allowed on this device right now. */
  canScheduleExact(): Promise<boolean>;
  /** What was planned and what fired, as JSON. The only evidence of a kill. */
  evidence(): Promise<string>;
};

/**
 * Reaches the native module without making it a hard dependency.
 *
 * `expo` cannot be imported on the web, and the module does not exist in Expo
 * Go, so this is looked up lazily and allowed to be missing.
 */
function bridge(): AlarmBridge | null {
  if (Platform.OS !== 'android') return null;
  try {
    // eslint-disable-next-line @typescript-eslint/no-var-requires
    const { requireNativeModule } = require('expo');
    const mod = requireNativeModule('DeenAdhanAlarm');
    if (!mod) return null;
    return {
      schedule: (itemsJson) => mod.schedule(itemsJson),
      cancel: () => mod.cancel(),
      canScheduleExact: () => mod.canScheduleExact(),
      evidence: () => mod.evidence(),
    };
  } catch {
    return null;
  }
}

export function isAdhanAlarmAvailable(): boolean {
  return bridge() !== null;
}

/**
 * Hands the prayer times to the system.
 *
 * A prayer whose recording is not on the device yet is skipped rather than
 * scheduled: an alarm that fires and plays nothing is worse than a reminder
 * with the system tone, which is what the notification then falls back to.
 */
export async function scheduleAdhanAlarms(
  entries: { at: number; prayerName: string; trackId: string; title: string }[],
): Promise<{ scheduled: number; skipped: number }> {
  const native = bridge();
  if (!native) return { scheduled: 0, skipped: entries.length };

  const items: AlarmScheduleItem[] = [];
  let skipped = 0;
  for (const entry of entries) {
    /* The caller has already settled which recording this prayer uses, so it
       is looked up by that rather than worked out again here - two places
       resolving the same setting differently is how a prayer ends up with the
       wrong voice. */
    const track: AdhanTrack = adhanTrack(entry.trackId, ADHAN_TRACKS[0]);
    const file = track && isAdhanCached(track) ? cachedAdhanUri(track) : null;
    if (!file || !track) { skipped += 1; continue; }
    items.push({ at: entry.at, prayer: entry.prayerName, file, title: entry.title });
  }
  if (!items.length) return { scheduled: 0, skipped };

  try {
    const ok = await native.schedule(JSON.stringify(items));
    return { scheduled: ok ? items.length : 0, skipped: ok ? skipped : skipped + items.length };
  } catch {
    return { scheduled: 0, skipped: entries.length };
  }
}

/** Drops every scheduled alarm. Called when adhan is switched off. */
export async function cancelAdhanAlarms(): Promise<void> {
  const native = bridge();
  if (!native) return;
  try { await native.cancel(); } catch { /* nothing scheduled */ }
}

/**
 * Whether this device will let us use exact alarms.
 *
 * Android 12+ grants `SCHEDULE_EXACT_ALARM` by default but lets the user take
 * it away, and some manufacturers refuse it outright. When it is missing the
 * alarm would be late or dropped, so the caller is told and can keep the
 * notification sounding instead.
 */
export async function canScheduleExactAlarms(): Promise<boolean> {
  const native = bridge();
  if (!native) return false;
  try { return await native.canScheduleExact(); } catch { return false; }
}

/**
 * What the native alarm module recorded: what it planned, and what it fired.
 *
 * Answers null wherever the module is absent - the web, iOS, Expo Go - because
 * "no evidence" and "nothing was missed" are not the same thing and must not
 * be confused by the caller.
 */
export async function readAdhanEvidence(): Promise<{
  pending: { prayer: string; at: number }[];
  fired: { prayer: string; at: number }[];
  /**
   * Why the saved schedule can no longer be trusted, when the native side
   * says so: "clock-changed" after the timezone or the clock itself moved.
   * Empty when nothing is wrong - which is the usual answer.
   */
  recompute: string;
} | null> {
  const bridgeModule = bridge();
  if (!bridgeModule) return null;
  try {
    const raw = await bridgeModule.evidence();
    const parsed = JSON.parse(String(raw));
    return {
      pending: Array.isArray(parsed?.pending) ? parsed.pending : [],
      fired: Array.isArray(parsed?.fired) ? parsed.fired : [],
      recompute: typeof parsed?.recompute === 'string' ? parsed.recompute : '',
    };
  } catch {
    return null;
  }
}
