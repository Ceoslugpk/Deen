import { Platform } from 'react-native';
import { readJson, writeJson } from './storage';

/**
 * When to ask someone for a rating.
 *
 * The card itself belongs to the Play Store: `expo-store-review` asks it to
 * show one, and the store draws it. That means the decision that matters is
 * not how to display it but *when* to ask, because Google's own rules make
 * several obvious approaches wrong:
 *
 *   - There is a quota, roughly one showing a month, and it is enforced
 *     whether we know about it or not. Asking again inside it shows nothing.
 *   - Neither platform reports whether the card appeared, or whether the
 *     person rated. `requestReview()` resolves either way. So code that waits
 *     for an answer waits forever.
 *   - A "Rate us" button wired to it is explicitly discouraged, because a tap
 *     that does nothing reads as a broken app. A button belongs to the store
 *     listing instead.
 *   - No question may come before the card. "Do you like the app?" ahead of it
 *     is a policy violation, not just a design choice.
 *
 * So the app keeps its own record and picks one good moment, rather than
 * asking often and letting the store silently refuse. Everything here is
 * about restraint: it is better to miss a chance than to nag someone who is
 * reading Quran.
 */

const KEY = '@deen/review/v1';

/** Roughly Google's floor. Kept longer so a refusal is never repeated inside it. */
const MIN_DAYS_BETWEEN_ASKS = 120;
/** Long enough that the app is genuinely part of someone's week. */
const MIN_DAYS_SINCE_FIRST_USE = 7;
/** A quiet measure of use: they have actually read something. */
const MIN_READING_DAYS = 3;

export type ReviewRecord = {
  /** When the app was first opened, so "a week in" means a week in. */
  firstSeenAt: number | null;
  /** Last time the card was asked for, shown or silently refused. */
  askedAt: number | null;
  /** App version the last request was made on. */
  askedVersion: string | null;
  /** Days on which the person actually read. */
  readingDays: string[];
};

const EMPTY: ReviewRecord = { firstSeenAt: null, askedAt: null, askedVersion: null, readingDays: [] };

/** Days between two timestamps. */
function daysBetween(from: number, to: number): number {
  return Math.floor((to - from) / 86_400_000);
}

/**
 * Whether to ask now.
 *
 * Pure, so the timing can be tested without a store, a device, or a clock.
 * `activity` is the app's own record of days on which something was read —
 * the same signal the weekly summary is built from.
 */
export function shouldAskForReview(
  record: ReviewRecord,
  options: { now: number; version: string; activityDays: string[] },
): boolean {
  const { now, version, activityDays } = options;

  /* Never twice on the same version, however long has passed. The store would
     usually refuse anyway; not asking is cheaper than a silent refusal. */
  if (record.askedVersion === version) return false;

  /* Not before the person has had the app for a while. */
  if (record.firstSeenAt === null) return false;
  if (daysBetween(record.firstSeenAt, now) < MIN_DAYS_SINCE_FIRST_USE) return false;

  /* Not during the store's quiet period, whichever ask it was. */
  if (record.askedAt !== null && daysBetween(record.askedAt, now) < MIN_DAYS_BETWEEN_ASKS) return false;

  /* They have to have actually used it. Someone who installed it and never
     read anything has no experience to rate yet. */
  const days = new Set([...record.readingDays, ...activityDays]);
  const meaningful = [...days].filter((day) => {
    const at = Date.parse(`${day}T00:00:00Z`);
    return Number.isFinite(at) && daysBetween(record.firstSeenAt as number, at) >= 0;
  });
  if (meaningful.length < MIN_READING_DAYS) return false;

  return true;
}

/**
 * Where the store lives, for the "rate this app" entry in Settings.
 *
 * Deliberately separate from the card: a person who taps a button should
 * always arrive somewhere. The card can decline to appear; a link cannot.
 */
export function storeListingUrl(): string | null {
  /* Android goes straight to the listing in the Play app; the web URL is the
     fallback for a device without it. The iOS id is left out rather than
     invented - a wrong id opens nothing. */
  if (Platform.OS === 'android') return 'market://details?id=com.qashi.islamic';
  /* No App Store id has ever been provided for this app, and an invented one
     opens the wrong page. Until there is a real id, iOS has no listing to
     point at, so the entry is not drawn there at all. */
  return null;
}

/** True only where a native card can exist at all. */
export function reviewPromptPossible(): boolean {
  return Platform.OS === 'android' || Platform.OS === 'ios';
}

let cached: ReviewRecord | null = null;

async function read(): Promise<ReviewRecord> {
  if (cached) return cached;
  const saved = await readJson<Partial<ReviewRecord>>(KEY, {}).catch(() => ({} as Partial<ReviewRecord>));
  cached = { ...EMPTY, ...saved, readingDays: Array.isArray(saved.readingDays) ? saved.readingDays : [] };
  return cached;
}

async function write(next: ReviewRecord): Promise<void> {
  cached = next;
  await writeJson(KEY, next).catch(() => undefined);
}

/**
 * Record the first launch. Cheap and idempotent: the earliest timestamp wins,
 * so reinstalling does not restart the waiting period from zero.
 */
export async function noteFirstSeen(now = Date.now()): Promise<void> {
  const record = await read();
  if (record.firstSeenAt !== null) return;
  await write({ ...record, firstSeenAt: now });
}

/**
 * Ask the store for its card, if this is a good moment.
 *
 * Never throws, never reports back, and never blocks anything. A refusal from
 * the store is recorded exactly like a showing, because from here they are
 * indistinguishable and both should silence the next attempt.
 */
export async function maybeAskForReview(options: {
  version: string;
  activityDays: string[];
  review: { isAvailableAsync: () => Promise<boolean>; requestReview: () => Promise<void> };
  now?: number;
}): Promise<boolean> {
  const now = options.now ?? Date.now();

  if (!reviewPromptPossible()) return false;

  try {
    const record = await read();
    if (record.firstSeenAt === null) return false;
    if (!shouldAskForReview(record, { now, version: options.version, activityDays: options.activityDays })) {
      return false;
    }
    if (!(await options.review.isAvailableAsync())) return false;

    /* Marked before the call, not after. If the card appears and the app is
       killed while it is on screen, the record still says we asked. */
    await write({ ...record, askedAt: now, askedVersion: options.version });
    await options.review.requestReview();
    return true;
  } catch {
    /* A review must never be the reason something else fails. */
    return false;
  }
}

/** Test seams. */
export function __resetReviewRecord(): void {
  cached = null;
}
export function __readForTest(): Promise<ReviewRecord> {
  return read();
}
