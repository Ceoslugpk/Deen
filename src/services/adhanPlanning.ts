import type { Prayer } from './api';

/**
 * Planning the adhan across several days instead of only today.
 *
 * The alarms used to be laid down for the current day alone, and nothing
 * rebuilt them in the background. So an app that was not opened for a day had
 * no adhan for that day: the alarm simply never existed. That failure is
 * indistinguishable on a phone from a manufacturer's power manager killing the
 * app, which is what made it worth fixing before blaming any ROM.
 *
 * Two things make this less obvious than multiplying by 86,400,000:
 *
 *   1. The prayer times themselves move. Fajr in December is not Fajr in June
 *      at the same clock time, so each future day needs its own times worked
 *      out. Reusing today's raw strings would put the adhan at the wrong
 *      minute, every day, drifting further from correct as the days pass.
 *
 *   2. Daylight saving shifts the clock. Adding 24 hours to an instant lands
 *      an hour out on the day a zone changes, so each day is built from a
 *      calendar date and then located, never by adding milliseconds.
 */

/** How many days ahead the alarms are laid down. */
export const ADHAN_PLAN_DAYS = 7;

/** The prayers that have an adhan. Sunrise is a time, not a prayer. */
const ADHAN_PRAYERS = ['Fajr', 'Dhuhr', 'Asr', 'Maghrib', 'Isha'] as const;

export type PlannedAdhan = {
  /** Epoch milliseconds. */
  at: number;
  /** 'Fajr', 'Dhuhr', ... */
  prayerName: string;
  /** YYYY-MM-DD in the device's own zone, for debugging and de-duplication. */
  day: string;
};

/**
 * The calendar date of day `offset` from `from`, at the same wall-clock hour.
 *
 * Built from the date fields rather than by adding milliseconds, so a day that
 * is 23 or 25 hours long lands on the right date.
 */
export function dayDate(from: Date, offset: number): Date {
  const date = new Date(from.getTime());
  date.setHours(12, 0, 0, 0); // midday: an hour either way cannot move the date
  date.setDate(date.getDate() + offset);
  return date;
}

/** YYYY-MM-DD in the device's zone. */
export function dayKey(date: Date): string {
  const month = String(date.getMonth() + 1).padStart(2, '0');
  const day = String(date.getDate()).padStart(2, '0');
  return `${date.getFullYear()}-${month}-${day}`;
}

/**
 * The times for one day, as instants.
 *
 * `times` is whatever the calculation produced for that date: a map from prayer
 * name to a Date. Missing prayers are skipped rather than guessed at.
 */
export function prayersForDay(times: Partial<Record<string, Date>>, day: Date): PlannedAdhan[] {
  const key = dayKey(day);
  const out: PlannedAdhan[] = [];
  for (const name of ADHAN_PRAYERS) {
    const at = times[name];
    /* Duck-typed rather than `instanceof Date`. A Date built in another realm -
       a test harness, a worker - is not this realm's Date even though it
       behaves identically, and `instanceof` would silently reject every one
       of them. Asking for a finite getTime is the property actually wanted. */
    if (!at || typeof (at as Date).getTime !== 'function') continue;
    if (!Number.isFinite((at as Date).getTime())) continue;
    /* A date object from the calculation belongs to that calendar day. If it
       somehow does not, skip rather than schedule an alarm on the wrong day. */
    if (dayKey(at) !== key) continue;
    out.push({ at: at.getTime(), prayerName: name, day: key });
  }
  return out;
}

/**
 * Every adhan worth setting from now onwards, newest last.
 *
 * `timesFor` is called once per day rather than once per prayer, because the
 * calculation is the expensive part and it produces all five together.
 *
 * Prayers already past are dropped: an alarm set for a moment that has gone is
 * dead weight in the system, and on Android an immediate one can fire at once.
 */
/**
 * How many days ahead to plan.
 *
 * A week by default. Brands whose own power manager counts how often an app
 * wakes the system - Huawei/Honor's PowerGenie flags an app after roughly
 * three alarm-clock alarms a day - get the shorter horizon, so the adhan is
 * not cancelled by the very thing watching for it. On those phones the list
 * is two days, which is still one whole day of cover for an app that is not
 * opened, and the app refills it whenever it runs.
 */
export const ADHAN_SHORT_PLAN_DAYS = 2;

/** The horizon for a brand that is sensitive to alarm frequency. */
export function planDaysFor(options: { alarmFrequencySensitive: boolean }): number {
  return options.alarmFrequencySensitive ? ADHAN_SHORT_PLAN_DAYS : ADHAN_PLAN_DAYS;
}

export function planAdhans(options: {
  from: Date;
  days?: number;
  timesFor: (day: Date) => Partial<Record<string, Date>>;
}): PlannedAdhan[] {
  const days = Math.max(1, Math.min(options.days ?? ADHAN_PLAN_DAYS, ADHAN_PLAN_DAYS));
  const now = options.from.getTime();
  const out: PlannedAdhan[] = [];
  for (let offset = 0; offset < days; offset += 1) {
    const day = dayDate(options.from, offset);
    let times: Partial<Record<string, Date>> = {};
    try {
      times = options.timesFor(day);
    } catch {
      /* A day that cannot be computed is left out, not filled with today's. */
      continue;
    }
    for (const entry of prayersForDay(times, day)) {
      if (entry.at > now) out.push(entry);
    }
  }
  out.sort((a, b) => a.at - b.at);
  return out;
}

/** The same prayers, from a snapshot whose `raw` strings belong to today. */
export function todaysPrayers(snapshot: { prayers: Prayer[] }, now: Date): PlannedAdhan[] {
  const out: PlannedAdhan[] = [];
  for (const prayer of snapshot.prayers) {
    if (!(ADHAN_PRAYERS as readonly string[]).includes(prayer.name)) continue;
    const [hour, minute] = String(prayer.raw || '').split(':').map(Number);
    if (!Number.isFinite(hour) || !Number.isFinite(minute)) continue;
    const at = new Date(now.getTime());
    at.setHours(hour, minute, 0, 0);
    if (at.getTime() <= now.getTime()) continue;
    out.push({ at: at.getTime(), prayerName: prayer.name, day: dayKey(now) });
  }
  return out;
}
