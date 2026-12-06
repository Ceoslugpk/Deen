/**
 * Correcting a prayer time to match the mosque down the road.
 *
 * Every calculation method (Umm al-Qura, MWL, ISNA, the rest) is a set of
 * conventions, and no two mosques even on the same method agree to the minute:
 * a mosque rounds up, or waits a fixed number of minutes after the solar
 * event, or follows a neighbouring city's timetable. The result is the single
 * most common complaint about prayer apps - the times are a few minutes off
 * the mosque everyone actually prays at - and no calculation setting fixes it,
 * because the difference is local and human.
 *
 * So each prayer gets an offset in minutes, added to the calculated time. It is
 * arithmetic and nothing else: this app is not deciding when a prayer is due,
 * it is recording what the person's own mosque already decided.
 *
 * The offset applies everywhere at once - the times shown, the countdown, and
 * the moment the adhan sounds - because a correction that reached the display
 * but not the alarm would be worse than no correction at all.
 */

/** The five prayers a correction can apply to. Sunrise is a time, not a prayer. */
export const ADJUSTABLE_PRAYERS = ['Fajr', 'Dhuhr', 'Asr', 'Maghrib', 'Isha'] as const;

export type PrayerAdjustments = Partial<Record<(typeof ADJUSTABLE_PRAYERS)[number], number>>;

/**
 * Offsets are stored in whole minutes, and clamped.
 *
 * Fifteen minutes covers a genuine disagreement with a local mosque - a few
 * minutes of rounding plus a safety margin someone was taught to observe. An
 * hour would not be a correction, it would be a different timetable, and a
 * prayer app that will happily move Dhuhr by an hour is one a person can set
 * wrongly and not notice until they have missed a prayer.
 */
export const MAX_ADJUSTMENT_MINUTES = 15;

/** A value from storage, made safe to add to a date. */
export function normaliseOffset(value: unknown): number {
  const minutes = typeof value === 'number' ? value : Number(value);
  if (!Number.isFinite(minutes)) return 0;
  const rounded = Math.round(minutes);
  if (rounded === 0) return 0;
  return Math.max(-MAX_ADJUSTMENT_MINUTES, Math.min(MAX_ADJUSTMENT_MINUTES, rounded));
}

/** The whole record, cleaned: only the five prayers, only sane values, no zeros. */
export function normaliseAdjustments(value: unknown): PrayerAdjustments {
  const out: PrayerAdjustments = {};
  if (!value || typeof value !== 'object') return out;
  for (const prayer of ADJUSTABLE_PRAYERS) {
    const minutes = normaliseOffset((value as Record<string, unknown>)[prayer]);
    if (minutes !== 0) out[prayer] = minutes;
  }
  return out;
}

/**
 * The offset for one prayer, given the saved settings.
 *
 * `undefined` and `0` mean the same thing here - no correction - so a fresh
 * install behaves exactly as it did before this existed.
 */
export function offsetFor(
  settings: { prayerAdjustments?: PrayerAdjustments } | null | undefined,
  prayer: string,
): number {
  const record = (settings as { prayerAdjustments?: Record<string, unknown> } | null | undefined)
    ?.prayerAdjustments;
  if (!record) return 0;
  return normaliseOffset(record[prayer]);
}

/**
 * The same thing, for callers that already hold the bare record.
 *
 * Screens and the calculation pipeline store `{ Fajr: 3, ... }` on its own,
 * while the settings object nests it; both spellings mean the same thing and
 * neither should have to wrap or unwrap to ask.
 */
function recordFrom(
  settings: { prayerAdjustments?: PrayerAdjustments } | PrayerAdjustments | null | undefined,
): Record<string, unknown> | null {
  if (!settings || typeof settings !== 'object') return null;
  const nested = (settings as { prayerAdjustments?: Record<string, unknown> }).prayerAdjustments;
  return (nested ?? (settings as Record<string, unknown>)) || null;
}

/**
 * A moment, moved by the correction for that prayer.
 *
 * Returns a new instant rather than mutating: the caller holds the calculated
 * time and may want to show both.
 */
export function adjustedTime(
  at: Date,
  settings: { prayerAdjustments?: PrayerAdjustments } | PrayerAdjustments | null | undefined,
  prayer: string,
): Date {
  const record = recordFrom(settings);
  const minutes = record ? normaliseOffset(record[prayer]) : 0;
  if (minutes === 0) return at;
  return new Date(at.getTime() + minutes * 60000);
}

/**
 * Whether the correction moves a prayer across midnight.
 *
 * Worth knowing rather than worth preventing: a Maghrib correction of fifteen
 * minutes cannot cross midnight in practice, but Isha late enough in summer at
 * a high latitude can be near it, and a time that has crossed into the next
 * day is a real time - it should be shown and scheduled as such, not wrapped
 * back to the same evening.
 */
export function crossesMidnight(
  at: Date,
  settings: { prayerAdjustments?: PrayerAdjustments } | PrayerAdjustments | null | undefined,
  prayer: string,
): boolean {
  const moved = adjustedTime(at, settings, prayer);
  return moved.getDate() !== at.getDate() || moved.getMonth() !== at.getMonth();
}
