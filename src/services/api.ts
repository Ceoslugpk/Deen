import { getCachedJson, setCachedJson } from './contentCache';
import { cached, singleFlight } from './requestCache';
import { daysOfHijriMonth, gregorianForHijri, hijriForDate } from './hijri';
import { getChapters as getWorkerChapters, getDailyHadith as getWorkerDailyHadith, getEditions, getSurah, IslamicCategory, IslamicChapter, IslamicDataError, IslamicEdition } from './islamicDataApi';
import {
  ayahNumberToKey, convertTajweedMarkup, globalAyahNumber, isScriptName, isTajweedScript,
  juzOfVerse, juzVerseKeys, MUSHAF_PAGE_COUNT, pageOfVerse, pageSegments,
  QURAN_AYAH_COUNT, rubOfVerse, rubVerseKeys, scriptEditionId, versesInSurah,
} from './quranMeta';
import { quranPayloadProblem } from './quranPayloads';
import { DEFAULT_TRANSLITERATION_EDITION, attachTransliteration, getSurahTransliteration } from './transliteration';
import { getSurahWordByWord, pairWords, wordsForAyah } from './wordByWord';
import { wordMorphology } from './morphology';
import { repetitionOf, type Repetition } from './duaRepetition';
import { isRtlCode } from './languages';
import { surahName, SURAH_NAMES_AR } from '../content/surahNames';
import { DEFAULT_TRANSLATION_EDITION } from './quranState';
import { fetchHadithOne, getHadithLanguage } from './hadithService';
import {
  computeDayTimes,
  hijriLabel,
  methodName,
  PRAYER_NAMES,
} from './prayerTimes';

export type Prayer = { name: string; time: string; raw: string };
export type PrayerSnapshot = { prayers: Prayer[]; hijri: string; hijriAr?: string; hijriYear: number; hijriMonth: number; readable: string; timezone: string; method: string };
export type CalendarDay = { gregorian: string; weekday: string; weekdayAr?: string; hijriDay: number; hijriMonth: string; hijriMonthAr?: string; hijriMonthNumber: number; hijriYear: number; prayers: Prayer[] };
export type Chapter = { id: number; name_simple: string; name_arabic: string; verses_count: number; revelation_place?: string; translated_name?: { name: string } };
export type Verse = {
  id: number;
  verse_key: string;
  text_uthmani: string;
  translation?: string;
  /**
   * The Arabic sounded out in Latin letters, when the reader asked for it and
   * the edition carries this surah. Absent rather than empty on every other
   * path, so a screen that does not want it never has to know about it.
   */
  transliteration?: string;
  /** The verse split into words, each with its meaning. Paired, never guessed. */
  wordByWord?: Array<{ word: string; meaning: string | null; root?: string; rootLatin?: string; lemma?: string }>;
  audio?: string;
  page?: number;
  juz?: number;
  hizbQuarter?: number;
  surah_name?: string;
};
export type DailyHadith = { collection: string; number: string; text: string; arabic?: string };
export type DivineName = { number: number; name: string; transliteration: string; meaning: string; meanings: Record<string, string> };
export type DailyAyah = {
  reference: string;
  arabicReference?: string;
  arabic: string;
  translation: string;
  /**
   * The edition the meaning actually came from.
   *
   * When the chosen edition has no verse for that day the card falls back to
   * English - the app has always done that rather than leave the card bare -
   * and the label beside the verse has to say so. Attributing an English
   * meaning to an Urdu edition is not a styling problem; it misnames the
   * source of the text.
   */
  translationEdition?: string;
  /** Set when the meaning shown is not the one chosen in Settings. */
  fellBackFrom?: string;
};
export type QuranEdition = { identifier: string; language: string; englishName: string; name: string; type: string; direction?: string };
export type QuranSearchResult = { verseKey: string; surahId: number; surahName: string; ayah: number; text: string; edition: string };
/**
 * A per-ayah audio track.
 *
 * `bitrate`, `audioBase` and `audioNaming` are the escape hatches for the two
 * things that are not uniform across the catalogue. See `ayahAudioUrl` for why
 * they exist and what happens when they are absent.
 */
export type AudioEdition = {
  identifier: string;
  language: string;
  englishName: string;
  name: string;
  type: string;
  direction?: string;
  /**
   * The bitrate this recording exists at, where it is not the default.
   *
   * Compulsory rather than cosmetic: the CDN only holds each recording at the
   * rate it was encoded at, and asking for it at any other rate is a 403. The
   * English, Farsi and Urdu spoken translations exist at 192, 40 and 64
   * respectively and nowhere else — which is why a single fixed rate in the
   * base URL silently excluded all three.
   */
  bitrate?: number;
  /**
   * A host and path this track lives outside the CDN, where it does.
   *
   * Two spoken translations — Azerbaijani and Bosnian — are not on the CDN at
   * all. They are published on everyayah.com, which also names its files by
   * surah and verse rather than by position in the whole book.
   */
  audioBase?: string;
  /** `surahverse` names a file `001001.mp3` (surah 3 digits, verse 3 digits). */
  audioNaming?: 'surahverse';
};
export type SurahAudioAyah = { numberInSurah: number; globalNumber: number; audio: string; text: string };
export type SurahReciter = { id: number; name: string; letter: string; urlTemplate: string; moshaf: string; rewaya: string; surahTotal: number };

/**
 * Nothing here speaks to api.islamic.app any more.
 *
 * The Beautiful Names and the adhkar are bundled in the app, the Qibla is
 * worked out from the coordinates, and the hadith of the day comes from our
 * own server. The nearby-mosque directory was the last caller and it has been
 * removed, so the host is gone rather than merely unused.
 */

/**
 * Per-ayah recitations, bundled and verified.
 *
 * Every identifier here was checked against the CDN before shipping. The
 * list the app used to fetch was 190 long and most of it did not resolve,
 * which is how a reciter ends up in the list and silent in the player.
 */
const AUDIO_TABLE: { base: string; editions: AudioEdition[] } =
  require('../data/audio-editions.json');
const AUDIO_EDITIONS: AudioEdition[] = AUDIO_TABLE.editions;

/**
 * Where one ayah of one recitation lives.
 *
 * This wants to be our own Worker, and every one of the 24 editions has been
 * checked as present and playable there:
 *
 *   https://audio.islamicdata.uz/v1/audio/media/audio/128/{edition}/{ayah}.mp3
 *
 * It cannot be used yet. A player asks for media by range, and that route
 * answers every range request with `416` and a content-range of zero length,
 * so the element refuses the source and the verse never plays. Its full-Surah
 * sibling (`/v1/audio/media/mp3quran/...`) answers `206` correctly, so this is
 * a fault in the one route rather than in the idea.
 *
 * Raise the line below back to the Worker's base once it honours Range, and
 * the app moves off the CDN with nothing else to change.
 */
/**
 * The bitrate assumed for a recording that does not name one.
 *
 * Every edition already in the catalogue resolves at 128, so leaving them
 * unnamed keeps the table honest about what is unusual rather than what is
 * merely possible.
 */
const DEFAULT_AUDIO_BITRATE = 128;
/** The bitrate is no longer part of the base — see `ayahAudioUrl`. */
const AUDIO_BASE = 'https://cdn.islamic.network/quran/audio';
// const AUDIO_BASE = 'https://audio.islamicdata.uz/v1/audio/media/audio';

/** What the app calls its Arabic scripts when it has to name one. */
const SCRIPT_NAMES: Record<string, string> = {
  'quran-uthmani': 'Uthmani',
  'quran-simple': "Imla'i Simple",
  'quran-indopak': 'IndoPak',
  'quran-tajweed': 'Tajweed colour',
  'quran-mushaf': 'Mushaf page',
};

/**
 * The meaning of a verse, from the app's own server.
 *
 * `getVerses` and its siblings were written when there was one provider for
 * everything, and they read the translation, the page number and the juz from
 * the same response. The app's own Worker serves the meaning but carries no
 * page index, so those two jobs have to come apart: the Arabic edition keeps
 * supplying where a verse sits, and the Worker supplies what it means.
 *
 * Which provider answers is decided by trying the Worker first and falling
 * back on a 404. It is not decided by inspecting the id, because an id that
 * looks like one thing and is another is exactly the mistake that leaves a
 * reader staring at a blank column, and a round trip tells you for certain.
 *
 * Results are held per surah for the session. Reading a surah touches this
 * once, and paging through every surah touches it 114 times, which the Worker
 * is happy to serve but a phone is not obliged to wait for twice.
 */
const workerSurahCache = new Map<string, Map<string, string> | null>();

/**
 * How many surahs to hold in memory.
 *
 * A surah of Arabic is about 51 KB of UTF-16 once it is in memory, so all 114
 * in one script is 5.7 MB and in a script plus five translations is 34 MB.
 * Nothing here used to be evicted, which meant the map grew for the whole
 * session and a phone that had been reading for an hour held every edition it
 * had ever touched - the kind of growth that ends in the system killing the
 * app on a device with half a gigabyte of memory.
 *
 * Ninety-six entries is roughly one script plus one translation across forty
 * surahs, which is far more than a reading session touches in one sitting, and
 * the surahs already on disk are a cache miss away rather than a request away.
 *
 * `Map` iterates in insertion order, so re-inserting on a read is all the
 * bookkeeping an LRU needs.
 */
const WORKER_SURAH_CACHE_LIMIT = 96;

function surahCacheGet(key: string): Map<string, string> | null | undefined {
  const value = workerSurahCache.get(key);
  if (value === undefined) return undefined;
  /* Re-insert so the least recently used falls out first. */
  workerSurahCache.delete(key);
  workerSurahCache.set(key, value);
  return value;
}

function surahCacheSet(key: string, value: Map<string, string> | null): void {
  workerSurahCache.delete(key);
  workerSurahCache.set(key, value);
  if (workerSurahCache.size > WORKER_SURAH_CACHE_LIMIT) {
    const oldest = workerSurahCache.keys().next();
    if (!oldest.done) workerSurahCache.delete(oldest.value);
  }
}

async function workerTexts(
  editionId: string,
  surahs: Iterable<string>,
  options: { strict?: boolean; category?: 'quran' | 'tafsir' } = {},
): Promise<Map<string, string> | null> {
  if (!editionId) return null;
  const category = options.category || 'quran';
  const out = new Map<string, string>();
  for (const surah of new Set(surahs)) {
    /* Scoped to the catalogue it was asked from. The same string can name an
       edition on one side of the Worker and something else on another, and a
       reader asking for a translation must never be handed a tafsir. */
    const cacheKey = `${category}:${editionId}:${surah}`;
    let rows = surahCacheGet(cacheKey);
    if (rows === undefined) {
      try {
        const response = await getSurah(category, editionId, Number(surah));
        rows = new Map(response.rows.map((row) => [row.verseKey, row.text]));
        /* Every verse with no meaning in this edition is a hole in the page,
           so it matters why: the edition really ends there, or the request
           gave up early. Only the first may be remembered as an answer. */
        if (response.complete === false && options.strict) {
          return null;
        }
      } catch (error) {
        /* A 404 means this is not one of ours, and the caller should ask the
           other provider - that is a fact about the edition and is worth
           keeping. Anything else - offline, timeout - is not an answer either
           way, so it is not cached as one; the next caller asks again. */
        if (error instanceof IslamicDataError && error.status === 404) {
          surahCacheSet(cacheKey, null);
          if (options.strict) return null;
          continue;
        }
        if (options.strict) return null;
        continue;
      }
      surahCacheSet(cacheKey, rows);
    }
    if (rows === null) {
      if (options.strict) return null;
      continue;
    }
    for (const [key, value] of rows) out.set(key, value);
  }
  return out;
}

/**
 * The Arabic of one surah, from the app's own server.
 *
 * Scripts are addressed by our ids, which are not the ones the app has always
 * kept in a person's saved preferences, so the stored name is translated on
 * the way in. Tajweed comes back as HTML spans and is rewritten here into the
 * bracket form the renderer reads, which is also what every surah already
 * cached on a device is stored in - so converting on arrival means nothing
 * on disk goes stale and the component is left alone.
 */
async function scriptTexts(script: string, surah: number): Promise<Map<string, string> | null> {
  const editionId = scriptEditionId(script);
  const cacheKey = `script:${editionId}:${surah}`;
  const cached = surahCacheGet(cacheKey);
  if (cached !== undefined) return cached;
  try {
    const response = await getSurah('scripts', editionId, surah);
    const rows = new Map<string, string>();
    for (const row of response.rows) {
      rows.set(row.verseKey, isTajweedScript(editionId) ? convertTajweedMarkup(row.text) : row.text);
    }
    surahCacheSet(cacheKey, rows);
    return rows;
  } catch (error) {
    /* A missing script is not a reason to blank the reader: the caller falls
       back to Uthmani, which every surah has. The absence is not remembered,
       though - one 404 can be a snapshot still publishing that file, and a
       remembered one would keep the reader on the fallback long after. */
    return null;
  }
}

/**
 * The Arabic for any list of verses, whichever surahs they straddle.
 *
 * Juz, hizb and Mushaf pages all cross surah boundaries, so the verses are
 * grouped by surah first and one request is made per surah rather than one
 * per verse.
 */
async function scriptTextsFor(script: string, keys: string[]): Promise<Map<string, string>> {
  const bySurah = new Map<string, string[]>();
  for (const key of keys) {
    const surah = key.split(':')[0];
    const list = bySurah.get(surah);
    if (list) list.push(key);
    else bySurah.set(surah, [key]);
  }
  const out = new Map<string, string>();
  await Promise.all(
    [...bySurah.keys()].map(async (surah) => {
      const rows = await scriptTexts(script, Number(surah));
      if (!rows) return;
      for (const key of bySurah.get(surah) || []) {
        const text = rows.get(key);
        if (text) out.set(key, text);
      }
    }),
  );
  return out;
}

async function json(url: string) {
  const response = await fetch(url, { headers: { Accept: 'application/json' } });
  if (!response.ok) throw new Error(`Request failed (${response.status})`);
  const body = await response.json();
  if (body.code && body.code !== 200) throw new Error(body.status || 'API request failed');
  return body.data;
}

/** The device's own IANA zone, as a fallback when a place has not named one. */
function deviceZoneName(): string {
  try {
    return Intl.DateTimeFormat().resolvedOptions().timeZone || '';
  } catch {
    return '';
  }
}

const cleanTime = (value: string) => value?.split(' ')[0] ?? '';
const displayTime = (value: string, format: '12' | '24' = '12') => {
  const [h, m] = cleanTime(value).split(':').map(Number);
  if (!Number.isFinite(h)) return '';
  if (format === '24') return `${String(h).padStart(2, '0')}:${String(m).padStart(2, '0')}`;
  return `${h % 12 || 12}:${String(m).padStart(2, '0')} ${h >= 12 ? 'PM' : 'AM'}`;
};

/**
 * `timezone` is an IANA name. Prayer times are instants; the zone says whose
 * clock reads them. Without one we use the device's, which is right whenever
 * the person is in the place they have selected.
 */
export type PrayerRequestOptions = {
  method?: number;
  school?: 'shafi' | 'hanafi';
  timeFormat?: '12' | '24';
  timezone?: string;
  /**
   * Minutes to add to each prayer, to match the local mosque.
   *
   * Applied here rather than at each screen so the time shown, the countdown
   * and the moment the adhan sounds cannot disagree - a correction that
   * reached the display but not the alarm would be worse than none.
   */
  adjustments?: Record<string, number>;
};

/**
 * Today's times, worked out on the device.
 *
 * This used to call AlAdhan. It no longer does: the calculation is done here
 * from the coordinates and the date, so it needs no connection, tells a third
 * party nothing about where you are, and keeps working when the network does
 * not. The Hijri line comes from the bundled Umm al-Qura table rather than
 * the arithmetic approximation, because the month view matches events by
 * Hijri date and a day either side of the first of Ramadan is not a rounding
 * error.
 */
export async function getPrayerSnapshot(latitude = 25.2048, longitude = 55.2708, options: PrayerRequestOptions = {}): Promise<PrayerSnapshot> {
  const method = options.method ?? 8;
  const school = options.school === 'hanafi' ? 'hanafi' : 'shafi';
  const timeFormat = options.timeFormat ?? '12';

  const now = new Date();
  const times = computeDayTimes(latitude, longitude, now, method, school, options.timezone, options.adjustments);
  const prayers = PRAYER_NAMES.map(name => ({
    name,
    raw: times[name],
    time: displayTime(times[name], timeFormat),
  }));

  const h = hijriLabel(now);
  return {
    prayers,
    hijri: h.hijri,
    hijriAr: h.hijriAr,
    hijriYear: h.hijriYear,
    hijriMonth: h.hijriMonth,
    readable: now.toLocaleDateString('en-GB', { day: 'numeric', month: 'short', year: 'numeric' }),
    timezone: options.timezone || deviceZoneName(),
    method: methodName(method),
  };
}

export async function getPrayerTimes(latitude = 25.2048, longitude = 55.2708): Promise<Prayer[]> {
  return (await getPrayerSnapshot(latitude, longitude)).prayers;
}

/**
 * A Gregorian month of days, each with its times and its Hijri date.
 *
 * The calendar screen's month view. It now runs on the device for the same
 * reason the day card does; it delegates to the month builder below rather
 * than keeping its own copy of the arithmetic.
 */
export async function getGregorianCalendar(
  latitude: number,
  longitude: number,
  month: number,
  year: number,
  options: PrayerRequestOptions = {},
): Promise<CalendarDay[]> {
  return getPrayerCalendar(latitude, longitude, month, year, { method: 8, ...options });
}

/**
 * A month of prayer times, from AlAdhan's calendar endpoint - the same source
 * today's card uses, so the two cannot disagree.
 *
 * The method and the Asr school are the ones chosen in Settings rather than
 * the API's defaults. A week that applied a different rule from the day above
 * it would be worse than showing nothing.
 */
export async function getPrayerCalendar(
  latitude: number,
  longitude: number,
  month: number,
  year: number,
  options: PrayerRequestOptions = {},
): Promise<CalendarDay[]> {
  const method = options.method ?? 8;
  const school = options.school === 'hanafi' ? 'hanafi' : 'shafi';
  const timeFormat = options.timeFormat ?? '12';

  /*
   * Built a day at a time rather than fetched a month at a time. Each day is
   * an independent calculation, which is what makes a month of them instant
   * and offline: there is no month-length request to wait on and no partially
   * filled calendar when the connection drops halfway.
   */
  const daysInMonth = new Date(year, month, 0).getDate();
  const days: CalendarDay[] = [];
  for (let day = 1; day <= daysInMonth; day += 1) {
    const date = new Date(year, month - 1, day);
    const times = computeDayTimes(latitude, longitude, date, method, school, options.timezone);
    const h = hijriLabel(date);
    days.push({
      gregorian: `${String(day).padStart(2, '0')}-${String(month).padStart(2, '0')}-${year}`,
      weekday: date.toLocaleDateString('en', { weekday: 'long' }),
      weekdayAr: date.toLocaleDateString('ar-u-nu-latn', { weekday: 'long' }),
      hijriDay: h.hijriDay,
      hijriMonth: h.hijriMonthName,
      hijriMonthAr: h.hijriMonthNameAr,
      hijriMonthNumber: h.hijriMonth,
      hijriYear: h.hijriYear,
      prayers: PRAYER_NAMES.map(name => ({
        name,
        raw: times[name],
        time: displayTime(times[name], timeFormat),
      })),
    });
  }
  return days;
}

/**
 * A run of consecutive Gregorian months as one list of days.
 *
 * Fixed Hijri dates - Ashura, the Eids, the start of Ramadan - do not fall on
 * a predictable Gregorian day, so the only honest way to say when one lands is
 * to read the mapping for the months it could fall in. This fetches those
 * months once and hands them back in order.
 */
export async function getCalendarSpan(
  latitude: number,
  longitude: number,
  months: number,
  options: PrayerRequestOptions = {},
): Promise<CalendarDay[]> {
  const now = new Date();
  const wanted: [number, number][] = [];
  for (let ahead = 0; ahead < months; ahead += 1) {
    const when = new Date(now.getFullYear(), now.getMonth() + ahead, 1);
    wanted.push([when.getFullYear(), when.getMonth() + 1]);
  }
  /* Three at a time rather than a dozen at once - the endpoint throttles a
     burst - and a month that fails is dropped rather than losing the lot.
     A partial map still answers "when is Eid"; an empty one answers nothing. */
  const out: CalendarDay[] = [];
  for (let i = 0; i < wanted.length; i += 3) {
    const batch = wanted.slice(i, i + 3);
    const settled = await Promise.allSettled(
      batch.map(([y, mo]) => getPrayerCalendar(latitude, longitude, mo, y, options)),
    );
    for (const result of settled) if (result.status === 'fulfilled') out.push(...result.value);
  }
  // `out` is built in order because the batches are awaited in order
  return out;
}

/**
 * The days of Ramadan, worked out on the device.
 *
 * Ramadan is a Hijri month, so finding it means knowing when that month
 * begins in ordinary dates — which the bundled Umm al-Qura table answers
 * directly. Each day is then calculated like any other. Nothing here needs a
 * connection, which matters most for exactly this screen: a month of suhoor
 * and iftar times is the thing you are most likely to want with no signal.
 */
export async function getRamadanCalendar(
  latitude: number,
  longitude: number,
  hijriYear: number,
  options: PrayerRequestOptions = {},
): Promise<CalendarDay[]> {
  const method = options.method ?? 8;
  const school = options.school === 'hanafi' ? 'hanafi' : 'shafi';
  const timeFormat = options.timeFormat ?? '12';

  return daysOfHijriMonth(hijriYear, 9).map((date) => {
    const times = computeDayTimes(latitude, longitude, date, method, school, options.timezone);
    const h = hijriLabel(date);
    const day = date.getUTCDate();
    const month = date.getUTCMonth() + 1;
    const year = date.getUTCFullYear();
    return {
      gregorian: `${String(day).padStart(2, '0')}-${String(month).padStart(2, '0')}-${year}`,
      weekday: date.toLocaleDateString('en', { weekday: 'long', timeZone: 'UTC' }),
      weekdayAr: date.toLocaleDateString('ar-u-nu-latn', { weekday: 'long', timeZone: 'UTC' }),
      hijriDay: h.hijriDay,
      hijriMonth: h.hijriMonthName,
      hijriMonthAr: h.hijriMonthNameAr,
      hijriMonthNumber: h.hijriMonth,
      hijriYear: h.hijriYear,
      prayers: PRAYER_NAMES.map(name => ({
        name,
        raw: times[name],
        time: displayTime(times[name], timeFormat),
      })),
    };
  });
}

/**
 * The list of surahs.
 *
 * This is the index to the whole Quran: without it nothing can be opened, no
 * matter how much text is cached. It also barely ever changes, which makes it
 * the one thing that should always be answered from the device first.
 *
 * The stored list is used whenever the network will not answer, so a cold open
 * with no signal still shows all 114 surahs rather than a failure message.
 */
const CHAPTERS_KEY = 'chapters-v1';


export async function getChapters(): Promise<Chapter[]> {
  const cached = await getCachedJson<Chapter[]>('quran', CHAPTERS_KEY).catch(() => null);
  try {
    const worker = await getWorkerChapters();
    const chapters: Chapter[] = worker.map((c: IslamicChapter) => ({
      id: c.number,
      name_simple: c.nameSimple,
      /* Our server writes the Arabic as "سُورَةُ ٱلْفَاتِحَةِ", with the word
         for chapter in front. The list shows the name on its own, so the
         prefix comes off here rather than in the row. */
      name_arabic: String(c.nameArabic || '').replace(/^سُورَةُ\s*/, ''),
      verses_count: c.ayahCount,
      revelation_place: c.revelationPlace,
      translated_name: { name: c.nameEnglish },
    }));
    if (chapters.length) void setCachedJson('quran', CHAPTERS_KEY, chapters).catch(() => undefined);
    return chapters;
  } catch (error) {
    // Offline, or the server refused. A stored index is enough to open any
    // surah whose text is on the device, so it is returned rather than thrown.
    if (cached && cached.length) return cached;
    throw error;
  }
}

export async function getVerses(chapterId: number, options: { script?: string; translation?: string; transliteration?: string; wordByWord?: string } = {}): Promise<Verse[]> {
  /* The Arabic and the meaning underneath are already saved to disk by
     `getSurah`, and the reader keeps its own copy of the finished list. What
     nothing held is the list once it has been built, so opening a surah,
     going back and opening it again assembled all two hundred and eighty-six
     verses a second time. Held in memory only: saving it too would put a
     third copy of the same text on the device. */
  const script = options.script || 'quran-uthmani';
  const translation = options.translation || DEFAULT_TRANSLATION_EDITION;
  return cached('quran', `composed:verses:${chapterId}:${script}:${translation}:${options.transliteration || ''}:${options.wordByWord || ''}`,
    async () => requireWholeSurah(await composeVerses(chapterId, options), chapterId),
    { memoryOnly: true, ttlMs: 30 * 60 * 1000 });
}

/**
 * Attach the transliteration to verses that already have their Arabic.
 *
 * Opt-in, because it costs one more request per surah and most readers never
 * ask for it. The request runs beside the composition rather than after it,
 * and a failure is not an error: the verses come back exactly as they were,
 * without the extra line. `surahOf` says which surah each verse belongs to,
 * because a page or a juz spans several.
 */
async function withTransliteration(
  verses: Verse[],
  options: { transliteration?: string },
  surahOf: (verse: Verse) => number,
): Promise<Verse[]> {
  const editionId = options.transliteration;
  if (!editionId || !verses.length) return verses;
  const surahs = [...new Set(verses.map(surahOf))].filter((n) => Number.isInteger(n) && n > 0);
  const maps = new Map<number, Map<number, string>>();
  await Promise.all(
    surahs.map(async (surah) => {
      maps.set(surah, await getSurahTransliteration(surah, editionId));
    }),
  );
  return attachTransliteration(verses, surahOf, maps);
}

/**
 * Attach the word by word to verses that already have their Arabic.
 *
 * Opt-in, like the transliteration, and for the same reason: it costs a
 * download most readers never ask for. The words come from the verse's own
 * text, so this adds meanings to what is already on the page rather than
 * replacing any part of it. Anything that does not pair cleanly is left
 * without meanings instead of being guessed at - see wordByWord.ts.
 */
async function withWordByWord(
  verses: Verse[],
  options: { wordByWord?: string },
  surahOf: (verse: Verse) => number,
): Promise<Verse[]> {
  const editionId = options.wordByWord;
  if (!editionId || !verses.length) return verses;
  const surahs = [...new Set(verses.map(surahOf))].filter((n) => Number.isInteger(n) && n > 0);
  const maps = new Map<number, Map<number, string[]>>();
  await Promise.all(
    surahs.map(async (surah) => {
      maps.set(surah, await getSurahWordByWord(surah, editionId));
    }),
  );
  return verses.map((verse) => {
    const surah = surahOf(verse);
    const meanings = maps.get(surah)?.get(Number(verse.verse_key.split(':')[1]));
    if (!meanings) return verse;
    const paired = pairWords(wordsForAyah(verse.text_uthmani || ''), meanings);
    if (!paired) return verse;
    /* The root hangs on the word at the same position the meaning took, using
       the key this app already uses for words. A word with no root - a
       particle, or a verse the morphology catalogue does not cover - gets
       none, rather than an empty label. */
    const withRoots = paired.map((entry, index) => {
      const found = wordMorphology(`${verse.verse_key}:${index + 1}`);
      if (!found.root && !found.lemma) return entry;
      return {
        ...entry,
        ...(found.root ? { root: found.root, rootLatin: found.rootLatin } : {}),
        ...(found.lemma ? { lemma: found.lemma } : {}),
      };
    });
    return { ...verse, wordByWord: withRoots };
  });
}

/**
 * A session-held composition, refused unless it is whole.
 *
 * The check sits *inside* the fetch rather than after it, so a short list is
 * never the thing the session remembers. These compositions live only in
 * memory for a reading session, so nothing needs clearing when one is
 * rejected: the next read builds it again from the surahs already on disk.
 * Without this a surah that failed part-way through stayed the surah for
 * thirty minutes, and every screen reading it showed the gap.
 */
function requireWholeList(verses: Verse[], expected: number): Verse[] {
  const problem = quranPayloadProblem(verses, expected);
  if (problem) throw new Error(`The Quran text for this passage could not be loaded in full (${problem}).`);
  return verses;
}

function requireWholeSurah(verses: Verse[], chapterId: number): Verse[] {
  return requireWholeList(verses, versesInSurah(chapterId));
}

async function composeVerses(chapterId: number, options: { script?: string; translation?: string; transliteration?: string; wordByWord?: string } = {}): Promise<Verse[]> {
  const script = options.script || 'quran-uthmani';
  const translation = options.translation || DEFAULT_TRANSLATION_EDITION;

  /* Everything here comes from the app's own server now - the Arabic, the
     meaning, and the page and juz, which used to be read off the Arabic
     edition because that was the only place they were guaranteed. They are
     computed from the bundled structure instead, so they cost no request and
     stay right offline. */
  const [arabic, worker] = await Promise.all([
    scriptTexts(script, chapterId),
    workerTexts(translation, [String(chapterId)], { strict: true }),
  ]);

  /* No Arabic at all means the fetch failed, not that the surah is empty.
     Handing back an empty list would let the caller cache it as a chapter -
     which is exactly how a surah came to be stored with no verses and then
     shown, offline, as though it had none. Fail instead, so the reader keeps
     whatever it already has and says the connection could not be reached. */
  if (!arabic?.size) {
    throw new Error('The Quran text for this surah could not be reached. It will load when the connection returns.');
  }

  const count = versesInSurah(chapterId) || arabic?.size || 0;
  const verses: Verse[] = [];
  for (let verse = 1; verse <= count; verse += 1) {
    const verseKey = `${chapterId}:${verse}`;
    const text = arabic?.get(verseKey);
    if (!text) continue;
    verses.push({
      id: globalAyahNumber(chapterId, verse),
      verse_key: verseKey,
      text_uthmani: text,
      translation: worker?.get(verseKey) || '',
      page: pageOfVerse(chapterId, verse),
      juz: juzOfVerse(chapterId, verse),
      hizbQuarter: rubOfVerse(chapterId, verse),
    });
  }
  return withWordByWord(await withTransliteration(verses, options, () => chapterId), options, () => chapterId);
}

/**
 * One Mushaf page.
 *
 * Which verses are on the page comes from the map bundled with the app, so
 * opening a page costs one request per surah the page touches and nothing at
 * all once those surahs are held. No provider is asked which verses belong
 * together - the book has not changed since it was written down.
 */
export async function getPageVerses(page: number, options: { script?: string; translation?: string; transliteration?: string; wordByWord?: string } = {}): Promise<Verse[]> {
  const script = options.script || 'quran-uthmani';
  const translation = options.translation || DEFAULT_TRANSLATION_EDITION;
  if (page < 1 || page > MUSHAF_PAGE_COUNT) return [];

  const segments = pageSegments(page);
  if (!segments.length) return [];

  const keys: string[] = [];
  for (const segment of segments) {
    for (let verse = segment.start; verse <= segment.end; verse += 1) {
      keys.push(`${segment.surah}:${verse}`);
    }
  }

  const [arabic, worker] = await Promise.all([
    scriptTextsFor(script, keys),
    workerTexts(translation, keys.map((k) => k.split(':')[0]), { strict: true }),
  ]);

  /* Nothing at all came back - the request failed rather than the page being
     empty. An empty list is never cached as a success: see `composeVerses`. */
  if (!arabic.size) {
    throw new Error('The Quran text for this passage could not be reached. It will load when the connection returns.');
  }

  const rows = keys.map((key) => {
    const [surahText, verseText] = key.split(':');
    const surah = Number(surahText);
    const verse = Number(verseText);
    return {
      id: globalAyahNumber(surah, verse),
      verse_key: key,
      text_uthmani: arabic.get(key) || '',
      translation: worker?.get(key) || '',
      page,
      juz: juzOfVerse(surah, verse),
      hizbQuarter: rubOfVerse(surah, verse),
      surah_name: surahName(surah),
    };
  }).filter((verse) => verse.text_uthmani);
  /* A page crosses surah boundaries, so each verse says which surah it is in. */
  return withWordByWord(await withTransliteration(rows, options, (verse) => Number(verse.verse_key.split(':')[0])), options, (verse) => Number(verse.verse_key.split(':')[0]));
}

export async function getAyahOfDay(edition = DEFAULT_TRANSLATION_EDITION): Promise<DailyAyah> {
  return getAyahForDate(new Date(), edition);
}

/**
 * The ayah for a given day.
 *
 * The day is chosen by position in the year, so which ayah a date gets is
 * fixed and knowable in advance - which is what lets the app fetch the next
 * several before they are needed and keep them on the device.
 */
export async function getAyahForDate(date: Date, edition = DEFAULT_TRANSLATION_EDITION): Promise<DailyAyah> {
  /* Which ayah a day gets is settled by arithmetic on the day of the year, so
     the answer cannot change — and yet every visit rebuilt it, which meant a
     request for the surah and another for the meaning each time the home
     screen appeared. Held for the rest of the session, and on disk for a
     month so that tomorrow's is still there after a restart. */
  const day = Math.floor((new Date(date.getFullYear(), date.getMonth(), date.getDate()).getTime() - new Date(date.getFullYear(), 0, 0).getTime()) / 86400000);
  return cached('daily', `ayah:${date.getFullYear()}:${day}:${edition}`,
    async () => {
      const ayah = await composeAyahForDate(date, edition);
      /* A day without its Arabic was a failed read, not a quiet day. Storing
         it would keep the card empty for a month on every open, and the
         preload for the week ahead would copy it forward. */
      if (!ayah.arabic?.trim()) {
        throw new Error('The verse for today could not be reached. It will load when the connection returns.');
      }
      return ayah;
    },
    { ttlMs: 30 * 24 * 60 * 60 * 1000, staleMs: 90 * 24 * 60 * 60 * 1000 });
}

async function composeAyahForDate(date: Date, edition: string): Promise<DailyAyah> {
  const start = new Date(date.getFullYear(), 0, 0);
  const day = Math.floor((new Date(date.getFullYear(), date.getMonth(), date.getDate()).getTime() - start.getTime()) / 86400000);
  const ayahNumber = (day % QURAN_AYAH_COUNT) + 1;
  /* Which surah and verse that number lands in is arithmetic on the bundled
     surah lengths - it used to cost a round trip to a third party whose only
     advantage was that it numbered the whole book the same way. */
  const { surah, verse } = ayahNumberToKey(ayahNumber);
  const verseKey = `${surah}:${verse}`;
  const arabicText = (await scriptTexts('quran-uthmani', surah))?.get(verseKey) || '';
  /* The meaning is asked for at home, and only at home. This used to fall back
     to a hardcoded English edition on the third-party index - which pinned the
     ayah of the day to one language whatever the person reads, and was the
     last caller still addressing that index by a legacy id. Where the chosen
     edition is not served here, the day is shown in Arabic alone rather than
     in a language that was never chosen. */
  let shownEdition = edition;
  let fellBackFrom: string | undefined;
  let translation = (await workerTexts(edition, [String(surah)]))?.get(verseKey);
  if (!translation && edition !== DEFAULT_TRANSLATION_EDITION) {
    translation = (await workerTexts(DEFAULT_TRANSLATION_EDITION, [String(surah)]))?.get(verseKey);
    if (translation) {
      /* English was shown under a different edition's name until now. The
         card can only be honest about the fallback if it is told about it. */
      shownEdition = DEFAULT_TRANSLATION_EDITION;
      fellBackFrom = edition;
    }
  }
  return {
    reference: `${surahName(surah)} ${surah}:${verse}`,
    arabicReference: `${SURAH_NAMES_AR[surah] || ''} ${surah}:${verse}`.trim(),
    arabic: arabicText,
    translation: translation || '',
    translationEdition: shownEdition,
    ...(fellBackFrom ? { fellBackFrom } : {}),
  };
}

export async function getJuzVerses(juz: number, options: { script?: string; translation?: string; transliteration?: string; wordByWord?: string } = {}): Promise<Verse[]> {
  return cached('quran', `composed:juz:${juz}:${options.script || 'quran-uthmani'}:${options.translation || DEFAULT_TRANSLATION_EDITION}:${options.transliteration || ''}:${options.wordByWord || ''}`,
    () => versesForDivision(juzVerseKeys(juz), juz, options, (surah, verse) => juz),
    { memoryOnly: true, ttlMs: 30 * 60 * 1000 });
}

/**
 * The verses of any run of keys, with their Arabic, meaning and position.
 *
 * Juz and hizb are both just named stretches of the same book, so they share
 * one path: the bundled table says which verses belong to the stretch, and
 * the text for those verses comes from our own server.
 */
async function versesForDivision(
  keys: string[],
  fallbackJuz: number,
  options: { script?: string; translation?: string; transliteration?: string; wordByWord?: string },
  juzFor: (surah: number, verse: number) => number,
): Promise<Verse[]> {
  if (!keys.length) return [];
  const script = options.script || 'quran-uthmani';
  const translation = options.translation || DEFAULT_TRANSLATION_EDITION;

  const [arabic, worker] = await Promise.all([
    scriptTextsFor(script, keys),
    workerTexts(translation, keys.map((k) => k.split(':')[0]), { strict: true }),
  ]);

  /* Nothing at all came back - the request failed rather than the page being
     empty. An empty list is never cached as a success: see `composeVerses`. */
  if (!arabic.size) {
    throw new Error('The Quran text for this passage could not be reached. It will load when the connection returns.');
  }

  const rows = keys.map((key) => {
    const [surahText, verseText] = key.split(':');
    const surah = Number(surahText);
    const verse = Number(verseText);
    return {
      id: globalAyahNumber(surah, verse),
      verse_key: key,
      text_uthmani: arabic.get(key) || '',
      translation: worker?.get(key) || '',
      page: pageOfVerse(surah, verse),
      juz: juzFor(surah, verse) || fallbackJuz,
      hizbQuarter: rubOfVerse(surah, verse),
      surah_name: surahName(surah),
    } as Verse & { surah_name: string };
  }).filter((verse) => verse.text_uthmani);
  const composed = await withWordByWord(await withTransliteration(rows, options, (verse) => Number(verse.verse_key.split(':')[0])), options, (verse) => Number(verse.verse_key.split(':')[0]));
  return composed as Array<Verse & { surah_name: string }>;
}

/**
 * One hizb.
 *
 * A hizb is four rub - the quarter-hizb our server publishes - so the keys
 * are the four runs taken together rather than four separate fetches that
 * then need de-duplicating.
 */
export async function getHizbVerses(hizb: number, options: { script?: string; translation?: string; transliteration?: string; wordByWord?: string } = {}): Promise<Verse[]> {
  const script = options.script || 'quran-uthmani';
  const translation = options.translation || DEFAULT_TRANSLATION_EDITION;
  /* Four quarters, each counted from the bundled table - the same key list
     `composeHizbVerses` builds, so the two cannot disagree about the target. */
  const expected = Array.from({ length: 4 }, (_, i) => (hizb - 1) * 4 + i + 1)
    .reduce((total, quarter) => total + rubVerseKeys(quarter).length, 0);
  return cached('quran', `composed:hizb:${hizb}:${script}:${translation}:${options.transliteration || ''}:${options.wordByWord || ''}`,
    async () => requireWholeList(await composeHizbVerses(hizb, options), expected),
    { memoryOnly: true, ttlMs: 30 * 60 * 1000 });
}

async function composeHizbVerses(hizb: number, options: { script?: string; translation?: string } = {}): Promise<Verse[]> {
  const quarters = Array.from({ length: 4 }, (_, i) => (hizb - 1) * 4 + i + 1);
  const keys = quarters.flatMap((quarter) => rubVerseKeys(quarter));
  /* A hizb can straddle a juz boundary, so each verse is asked which juz it
     is in rather than the whole run being labelled with the first one's. */
  return versesForDivision(keys, juzOfVerse(1, 1), options, juzOfVerse);
}

/**
 * The editions offered for reading side by side.
 *
 * These are our own editions now - the ids the app actually stores - rather
 * than the third party's list, which named the same books differently and
 * quietly handed back Arabic for any id it did not recognise.
 */
export async function getQuranEditions(type = 'translation'): Promise<QuranEdition[]> {
  const category = type === 'tafsir' ? 'tafsir' : 'quran';
  const editions = await getEditions(category as 'quran' | 'tafsir');
  return editions.map((e) => ({
    identifier: e.id,
    language: e.language || '',
    englishName: e.displayName || e.id,
    name: e.author || e.displayName || e.id,
    type: e.variant || type,
    /* Urdu, Persian and Pashto are right-to-left too. Telling the comparison
       screen they are left-to-right lays their columns out mirrored. */
    direction: isRtlCode(e.language) ? 'rtl' : 'ltr',
  }));
}

/**
 * Every verse of one edition, asked surah by surah, so a search can run
 * against the text itself.
 *
 * The Worker is the only server that knows our own edition ids, and a search
 * is the one place the whole book has to be read rather than one surah of it.
 * The requests go out a handful at a time - enough to fill the wait, few
 * enough that a phone is not juggling a hundred sockets - and every surah
 * lands in the Worker's cache, so a second search costs nothing and works
 * with the network off.
 *
 * A 404 means the edition is not one of ours, and the caller should ask the
 * other provider instead.
 */
async function wholeEdition(
  editionId: string,
  category: IslamicCategory = 'quran',
): Promise<Array<{ surah: number; rows: Array<{ verseKey: string; numberInSurah: number; text: string }> }> | null> {
  const out: Array<{ surah: number; rows: Array<{ verseKey: string; numberInSurah: number; text: string }> }> = [];
  const queue = Array.from({ length: 114 }, (_, i) => i + 1);
  const WORKERS = 16;
  let index = 0;
  const lane = async () => {
    while (index < queue.length) {
      const surah = queue[index];
      index += 1;
      const rows = (await getSurah(category, editionId, surah)).rows || [];
      out.push({ surah, rows });
    }
  };
  try {
    await Promise.all(Array.from({ length: WORKERS }, lane));
  } catch (error) {
    if (error instanceof IslamicDataError && error.status === 404) return null;
    throw error;
  }
  /* The lanes finish in whatever order the network allows, so `out` is not in
     Quran order. A search reading it as-is would list the same matches in a
     different order on every run. */
  out.sort((a, b) => a.surah - b.surah);
  return out;
}

export async function searchQuran(query: string, edition = DEFAULT_TRANSLATION_EDITION): Promise<QuranSearchResult[]> {
  /* Not stored — a search is answered once and thrown away. But two callers
     typing the same thing at the same moment still share one request rather
     than sending it twice. */
  return singleFlight(`search:${edition}:${query}`, () => runSearch(query, edition));
}

/**
 * The form Arabic is *matched* in, never the form it is shown in.
 *
 * Typed Arabic is bare - الصبر - while the Uthmani text is fully vocalised and
 * uses a joined alef and tatweel: ٱلرَّحْمَـٰن. Compared literally, a person
 * typing the word they can see on the page finds nothing at all, which is why
 * an Arabic search used to come back empty however it was spelled.
 *
 * Folding both sides to the same plain letters is a matching decision and only
 * that: the verse drawn on screen is the source text, character for character.
 * Alef variants, alef maqsura, the marks and the tatweel are the differences
 * that are orthographic rather than lexical, so those are what it folds.
 */
function foldArabicForSearch(text: string): string {
  return String(text || '')
    .normalize('NFC')
    .replace(/[\u0671\u0622\u0623\u0625\u0672\u0673]/g, '\u0627')
    .replace(/\u0649/g, '\u064A')
    .replace(/[\u064B-\u065F\u0670\u06D6-\u06ED\u0640\u0653-\u0655]/g, '')
    .replace(/\s+/g, ' ')
    .trim()
    .toLowerCase();
}

async function runSearch(query: string, edition = DEFAULT_TRANSLATION_EDITION): Promise<QuranSearchResult[]> {
  const needle = foldArabicForSearch(query);
  if (needle.length < 2) return [];
  const rawQuery = query.trim().toLowerCase();

  /* A search for Arabic is a search of a script, and scripts live under their
     own route with their own ids. The reader passes the app's script name, so
     it is translated here rather than sent to the translation route, where it
     would 404 and the search would quietly answer with nothing. */
  const scriptSearch = isScriptName(edition);
  const category: IslamicCategory = scriptSearch ? 'scripts' : 'quran';
  const editionId = scriptSearch ? scriptEditionId(edition) : edition;

  /* Our own server first: it is the one that understands our edition ids.
     A 404 is an answer - this edition does not exist here - and the fallback
     below handles it. An outage, a timeout or a run of failures is not an
     answer at all: it is passed on so the screen can say the connection could
     not be reached, instead of showing a confident "no verses found". */
  const book = await wholeEdition(editionId, category).catch((error) => {
    if (error instanceof IslamicDataError && error.status === 404) return null;
    throw error;
  });
  if (book) {
    /* Surah names come from the same server as the text. Reaching for the
       chapter list on the other provider here would mean a search could fail
       on their outage while everything it needs is sat in our own cache. */
    const matches: QuranSearchResult[] = [];
    for (const { surah, rows } of book) {
      for (const row of rows || []) {
        const text = scriptSearch && isTajweedScript(editionId) ? convertTajweedMarkup(row.text) : row.text;
        /* Both sides folded, so a bare query and a vocalised verse meet. */
        if (foldArabicForSearch(text).includes(needle) || (text || '').toLowerCase().includes(rawQuery)) {
          matches.push({
            verseKey: row.verseKey,
            surahId: surah,
            surahName: surahName(surah),
            ayah: row.numberInSurah,
            text: text || '',
            edition,
          });
        }
      }
    }
    return matches;
  }

  /* An edition we do not hold - a preference saved before the move, say.
     There is nowhere else to ask now, so the search is run in the edition
     everyone starts in rather than coming back empty. The reader shows which
     edition the matches came from, so nothing is being passed off as a
     choice the person made. */
  if (scriptSearch && edition !== 'quran-uthmani') {
    return searchQuran(query, 'quran-uthmani');
  }
  if (!scriptSearch && edition !== DEFAULT_TRANSLATION_EDITION) {
    return searchQuran(query, DEFAULT_TRANSLATION_EDITION);
  }
  return [];
}

/**
 * Any list of editions for one verse, split across the Worker's catalogues.
 *
 * The split has to happen before the asking, not after. Handed an id it does
 * not know, a server that guesses does not fail - it answers with a stand-in,
 * an Arabic script where a translation was wanted. The row arrives, carries a
 * plausible edition object, and passes every check on the way in, so the
 * screen shows the wrong book with no error anywhere to see.
 *
 * Which catalogue an id belongs to is therefore decided by the catalogues, and
 * never by elimination. Every id that is not a translation used to be treated
 * as a script, which sent tafsir ids - and the old dotted ids from the
 * previous provider - to the script route, where they 404 and the column came
 * back empty. `ar.jalalayn` is a tafsir and `en.sahih` is a translation; the
 * catalogues say so, and the ids below are what those entries are called on
 * our own server. Everything else is asked for as what it is: a translation.
 */
export async function getAyahEditions(verseKey: string, editions: string[]): Promise<{edition:string;name:string;language:string;text:string}[]> {
  /* Commentary on a verse is the one thing in the app that can never change:
     the tafsir of 2:255 is the tafsir of 2:255, today and for as long as the
     book is read. It was being fetched again on every visit to a topic page
     and every comparison. Saved for a year, which is to say effectively
     forever — and served from memory for the rest of the session. */
  const key = `ayah-editions:${verseKey}:${(editions || []).filter(Boolean).slice().sort().join(',')}`;
  return cached('tafsir', key, () => composeAyahEditions(verseKey, editions), {
    ttlMs: 365 * 24 * 60 * 60 * 1000,
    staleMs: 365 * 24 * 60 * 60 * 1000,
  });
}

/**
 * The old provider's names for editions we now serve, and the route each one
 * belongs on.
 *
 * Only ids that were actually shipped - the app stored `en.sahih`,
 * `en.pickthall`, `ar.jalalayn` and the rest of the reader's list - and only
 * ones whose Worker entry is named by the same publisher. A dotted id that is
 * not here is not translated into a guess: it is asked for as it was given,
 * and if the server does not know it the row is left out rather than filled
 * with something else.
 */
const LEGACY_EDITION_ROUTES: Record<string, { category: 'quran' | 'tafsir' | 'scripts'; id: string }> = {
  'en.sahih': { category: 'quran', id: 'tr_en_saheeh_international' },
  'en.pickthall': { category: 'quran', id: 'tr_en_mohammed_marmaduke_william_pickt' },
  'en.maududi': { category: 'quran', id: 'tr_en_abul_ala_maududi' },
  'ur.jalandhry': { category: 'quran', id: 'tr_ur_fateh_muhammad_jalandhry' },
  'ar.jalalayn': { category: 'tafsir', id: 'tafsir_ar_jalal_ad_din_al_mahalli_and_jala' },
  'ar.muyassar': { category: 'tafsir', id: 'tafsir_ar_king_fahad_quran_complex' },
  'ar-tafsir-muyassar': { category: 'tafsir', id: 'tafsir_ar_arabic_ar-tafsir-muyassar' },
};

/** The Worker route an id belongs on, decided by which catalogue holds it. */
type EditionRoute =
  | { kind: 'translation'; id: string; meta: IslamicEdition }
  | { kind: 'tafsir'; id: string; meta: IslamicEdition }
  | { kind: 'script'; id: string };

type EditionCatalogues = { translations: IslamicEdition[]; tafsirs: IslamicEdition[] };

/** Both catalogues, once per comparison rather than once per edition. */
async function loadEditionCatalogues(): Promise<EditionCatalogues> {
  const [translations, tafsirs] = await Promise.all([
    getEditions('quran').catch(() => [] as IslamicEdition[]),
    getEditions('tafsir').catch(() => [] as IslamicEdition[]),
  ]);
  return { translations, tafsirs };
}

function resolveEditionRoute(id: string, catalogues: EditionCatalogues): EditionRoute {
  const legacy = LEGACY_EDITION_ROUTES[id];
  if (legacy?.category === 'tafsir') {
    const meta = catalogues.tafsirs.find((entry) => entry.id === legacy.id);
    /* A legacy tafsir id whose replacement is not in this snapshot is asked
       for as a translation like anything else - never as a script. */
    return meta
      ? { kind: 'tafsir', id: legacy.id, meta }
      : { kind: 'translation', id: legacy.id, meta: undefined as unknown as IslamicEdition };
  }
  const translationId = legacy?.category === 'quran' ? legacy.id : id;
  const meta = catalogues.translations.find((entry) => entry.id === translationId);
  if (meta) return { kind: 'translation', id: translationId, meta };

  /* Not a translation. A script, if it is named like one of ours; otherwise
     it may still be a tafsir id we have never been told about. */
  if (isScriptName(id) || isScriptName(translationId)) {
    return { kind: 'script', id: translationId };
  }
  const tafsir = catalogues.tafsirs.find((entry) => entry.id === translationId);
  if (tafsir) return { kind: 'tafsir', id: translationId, meta: tafsir };

  /* Asked for as a translation and left to the server to refuse. The row is
     dropped below rather than filled with a stand-in. */
  return { kind: 'translation', id: translationId, meta: undefined as unknown as IslamicEdition };
}

async function composeAyahEditions(verseKey: string, editions: string[]): Promise<{edition:string;name:string;language:string;text:string}[]> {
  const surah = String(verseKey).split(':')[0];
  const wanted = (editions || []).filter(Boolean);

  const rows: {edition:string;name:string;language:string;text:string}[] = [];
  const catalogues = await loadEditionCatalogues();

  await Promise.all(
    wanted.map(async (id) => {
      const route = resolveEditionRoute(id, catalogues);
      if (route.kind === 'script') {
        const arabic = await scriptTexts(route.id, Number(surah));
        const text = arabic?.get(verseKey);
        if (text) {
          rows.push({
            edition: id,
            name: SCRIPT_NAMES[route.id] || SCRIPT_NAMES[id] || 'Arabic',
            language: 'ar',
            text,
          });
        }
        return;
      }
      /* `kind` says which book it is; the route segment it maps to is the
         catalogue's own name, and a tafsir is not served from `quran`. */
      const texts = await workerTexts(route.id, [surah], { category: route.kind === 'tafsir' ? 'tafsir' : 'quran' });
      const text = texts?.get(verseKey) || '';
      /* A blank column is worse than a missing one: it looks like a verse
         that says nothing. If the edition has no text for this verse it is
         left out, and the screen shows the editions it does have. */
      if (!text) return;
      rows.push({
        edition: id,
        name: route.meta?.displayName || (LEGACY_EDITION_ROUTES[id] ? id : route.id),
        language: route.meta?.language || '',
        text,
      });
    }),
  );

  /* Nothing at all could be read: that is a failure, not a verse that every
     edition is silent about. Thrown rather than returned so the caller cannot
     store it - this list is kept for a year once it is written. */
  if (!rows.length) {
    throw new Error('This verse could not be loaded from the selected editions. Check the connection and try again.');
  }

  /* Back in the order they were asked for, so a caller reading by position -
     or by "the one that is not Arabic" - still finds what it expected. */
  const order = new Map(wanted.map((id, index) => [id, index]));
  return rows.sort((a, b) => (order.get(a.edition) ?? 0) - (order.get(b.edition) ?? 0));
}

/**
 * The hadith of the day.
 *
 * Our own server decides the day's narration, so the same date always returns
 * the same one and a day can be cached whole. A person who opens the app twice
 * sees the same hadith rather than whichever came next in a rotation.
 */
export async function getDailyHadith(): Promise<DailyHadith> {
  const data = await getWorkerDailyHadith();
  const slug = data.collection?.slug || data.collection?.name || 'bukhari';
  const number = String(data.hadith?.number ?? '');

  /* The daily route answers in English whatever `language` you send it - the
     payload comes back byte-identical and even reports language "en". So the
     day is taken from it (which keeps everyone on the same narration) and the
     text is then fetched in the reader's own language by number. If that
     second call fails the English is still here to show. */
  let text = data.hadith?.text || '';
  let arabic = data.hadith?.arabic || undefined;
  const wanted = getHadithLanguage();
  if (number && wanted !== 'en') {
    try {
      const local = await fetchHadithOne(slug, Number(number), wanted);
      /* A 200 is not proof of content - one Tamil edition answers with an
         empty body - so the text is only swapped when there is one. */
      if (local?.english) { text = local.english; if (local.arabic) arabic = local.arabic; }
    } catch { /* the English already in hand is the fallback */ }
  }

  /* The day's pick is made by the server, and a small share of the catalogue
     carries no text — audited at 216 fully blank records, concentrated in the
     introduction books. Left alone that is a quote card with nothing in it
     about five days a year. Rather than publish a blank, walk to the next
     narration that does have words; a handful of tries is plenty. */
  if (!text.trim() && number) {
    for (let step = 1; step <= 5 && !text.trim(); step += 1) {
      const candidate = Number(number) + step;
      try {
        const next = await fetchHadithOne(slug, candidate, wanted === 'en' ? 'en' : wanted);
        if (next?.english) { text = next.english; if (next.arabic) arabic = next.arabic; }
      } catch { /* try the next one */ }
    }
  }

  return { collection: slug, number, text, arabic };
}

export const NAME_LANGUAGES = [
  { code: 'ar', label: 'Arabic' },
  { code: 'en', label: 'English' },
  { code: 'fr', label: 'Français' },
  { code: 'de', label: 'Deutsch' },
  { code: 'es', label: 'Español' },
  { code: 'tr', label: 'Türkçe' },
  { code: 'ru', label: 'Русский' },
  { code: 'ur', label: 'اردو' },
  { code: 'id', label: 'Bahasa Indonesia' },
  { code: 'bn', label: 'বাংলা' },
];

/** Islamic.app publishes each Name's meaning in nine languages; the app shows whatever the source has. */
function nameMeanings(row: any) {
  const meanings: Record<string, string> = {};
  if (row.en?.meaning) meanings.en = row.en.meaning;
  if (row.es?.meaning) meanings.es = row.es.meaning;
  Object.keys(row.i18n || {}).forEach((code) => {
    const value = row.i18n[code]?.meaning;
    if (value) meanings[code] = value;
  });
  return meanings;
}

/**
 * The Beautiful Names, carried in the app.
 *
 * Ninety-nine short records — under 50 KB — that never change. They were
 * fetched once from the old host and written to `src/data/names.json`, so the
 * screen answers instantly and works with no signal.
 *
 * Required rather than imported so the text is not pulled into memory at
 * start-up; it is read the first time a name is actually wanted.
 */
function namesTable(): any[] {
  return require('../data/names.json').names || [];
}

function toDivineName(n: any): DivineName {
  const meanings = nameMeanings(n);
  return {
    number: Number(n.number),
    name: String(n.name || ''),
    transliteration: String(n.transliteration || ''),
    meaning: meanings.en || n.en?.meaning || '',
    meanings,
  };
}

export async function getNames(): Promise<DivineName[]> {
  return namesTable().map(toDivineName);
}

/**
 * The Name of the day, chosen by the date.
 *
 * It used to be whichever one the host happened to serve, which meant the app
 * had to ask and could not answer offline. Walking the list by day number is
 * what the offline path always did as a fallback, and it is stable: everyone
 * sees the same Name on the same day, and each of the ninety-nine comes round
 * in turn.
 */
export async function getNameOfDay(date = new Date()): Promise<DivineName> {
  const names = namesTable().map(toDivineName);
  if (!names.length) throw new Error('The Beautiful Names are missing from this build.');
  const day = Math.floor(Date.UTC(date.getUTCFullYear(), date.getUTCMonth(), date.getUTCDate()) / 86400000);
  return names[((day % names.length) + names.length) % names.length];
}

/**
 * Where the Kaaba is.
 *
 * The bearing to it is the initial course of the great circle that runs from
 * where you stand to Makkah. That is arithmetic on two coordinates, not a
 * fact that lives on a server, so it is worked out here and works with no
 * signal at all. Checked against the old host for a dozen cities spread over
 * six continents — London, New York, Tokyo, Sydney, Cape Town, São Paulo and
 * Makkah itself among them — the two never differed by more than three
 * thousandths of a degree, which is far finer than any phone compass reads.
 */
const KAABA = { latitude: 21.4225, longitude: 39.8262 };

export function qiblaBearing(latitude: number, longitude: number): number {
  const here = (latitude * Math.PI) / 180;
  const there = (KAABA.latitude * Math.PI) / 180;
  const between = ((KAABA.longitude - longitude) * Math.PI) / 180;
  const y = Math.sin(between) * Math.cos(there);
  const x = Math.cos(here) * Math.sin(there) - Math.sin(here) * Math.cos(there) * Math.cos(between);
  return ((Math.atan2(y, x) * 180) / Math.PI + 360) % 360;
}

/**
 * Great-circle distance to the Kaaba, in kilometres.
 *
 * Deliberately built from the same KAABA coordinates as the bearing and with
 * the same function shape, so the two can never disagree — a screen that said
 * "face 137°" and "Makkah is 4,800 km away" from two different notions of
 * where Makkah is would be worse than a screen that said only one of them.
 */
export function qiblaDistance(latitude: number, longitude: number): number {
  const R = 6371.0088; // mean Earth radius, km
  const rad = (d: number) => (d * Math.PI) / 180;
  const dLat = rad(KAABA.latitude - latitude);
  const dLon = rad(KAABA.longitude - longitude);
  const a =
    Math.sin(dLat / 2) ** 2 +
    Math.cos(rad(latitude)) * Math.cos(rad(KAABA.latitude)) * Math.sin(dLon / 2) ** 2;
  return 2 * R * Math.asin(Math.sqrt(a));
}

export async function getQibla(latitude: number, longitude: number): Promise<number | null> {
  if (!Number.isFinite(latitude) || !Number.isFinite(longitude)) return null;
  return qiblaBearing(latitude, longitude);
}

const plain = (value = '') => value
  .replace(/<br\s*\/?>/gi, '\n')
  .replace(/<[^>]+>/g, ' ')
  .replace(/&nbsp;/g, ' ')
  .replace(/&quot;/g, '"')
  .replace(/&#39;/g, "'")
  .replace(/\s+/g, ' ')
  .trim();

export type DuaCategory = { key: string; number: string; en: string; ar: string; count: number };

export type Dua = {
  id: string;
  number: string;
  categoryKey: string;
  category: string;
  arabic: string;
  transliteration: string;
  translation: string;
  reference: string;
  /**
   * How many times the remembrance is said, when its own wording states it.
   *
   * Read out of the text rather than added to it, so the number the counter
   * shows is the number the sentence above it gives. Absent on the majority of
   * rows - a narration, a compound, or a dua that states no count has no
   * business showing a number this app invented. See `duaRepetition.ts`.
   */
  repetition?: Repetition;
};

/** The Islamic.app dhikr payload keeps transliteration, translation and reference inside
 *  one HTML string; splitting them out is what lets the app show each one on its own line. */
function spanText(body = '', className: string) {
  const match = body.match(new RegExp(`<span class="${className}"[^>]*>([\\s\\S]*?)</span>`, 'i'));
  return match ? plain(match[1]) : '';
}

/**
 * Hisn al-Muslim, carried in the app.
 *
 * The whole book is 132 categories and about 900 KB, which is small enough to
 * ship and far too small to be worth a request every time someone opens it.
 * It was fetched once from the old host and written to `src/data/adhkar.json`.
 *
 * The shortcuts — `morning`, `evening`, `travel` and the rest — are groupings
 * the host builds across categories rather than categories themselves, so
 * they are stored alongside the numbered ones and looked up by the same key.
 *
 * Required rather than imported so the book is not read into memory at
 * start-up; it is loaded the first time a page of adhkar is opened.
 */
function adhkarTable(): any {
  return require('../data/adhkar.json');
}

export async function getDuaCategories(): Promise<{ shortcuts: string[]; categories: DuaCategory[] }> {
  const data = adhkarTable();
  const shortcuts: string[] = data.shortcuts || [];
  const categories: DuaCategory[] = (data.categories || []).map((category: any) => ({
    key: String(category.number),
    number: String(category.number),
    en: category.en,
    ar: String(category.ar || '').normalize('NFC'),
    count: Number(category.count) || 0,
  }));
  return { shortcuts, categories };
}

export async function getDuasByCategory(key: string): Promise<Dua[]> {
  const data = adhkarTable().byKey?.[String(key)];
  if (!data) return [];
  const rows = data.duas || data.items || [];
  return rows.map((row: any) => {
    const body = row.en?.body || '';
    const transliteration = spanText(body, 'transliteration');
    const translation = spanText(body, 'translation') || plain(row.en?.text || '');
    const arabic = plain(row.ar?.text || row.ar?.body || '');
    /* What is counted is the wording the reader reads - never the citation
       line, where "Muslim 4/2083" is a reference rather than a number of
       repetitions. */
    const repetition = repetitionOf(`${transliteration} ${translation}`.trim(), arabic) || undefined;
    return {
      id: `${key}:${row.number}`,
      number: String(row.number ?? ''),
      categoryKey: key,
      category: row.category?.en || data.label || '',
      arabic,
      transliteration,
      translation,
      reference: spanText(body, 'hisn_english_reference') || spanText(body, 'hisn_arabic_reference'),
      ...(repetition ? { repetition } : {}),
    };
  }).filter((dua: Dua) => dua.arabic || dua.translation);
}

export async function getDuas(category = 'morning'): Promise<any[]> {
  const rows = await getDuasByCategory(category);
  return rows.map((dua) => ({
    number: dua.number,
    arabic: dua.arabic,
    transliteration: dua.transliteration,
    translation: dua.translation,
    reference: dua.reference,
    ...(dua.repetition ? { repetition: dua.repetition } : {}),
    category: dua.category,
  }));
}

/**
 * The recitations available ayah by ayah.
 *
 * These were listed by the third-party index before. The list is bundled
 * instead, and every entry in it was checked against the CDN - of the 190 the
 * index offered, 24 actually resolve per ayah, so shipping the verified set
 * means nobody is shown a reciter whose audio will not play. The Arabic ones
 * cover the reciters people ask for by name; the rest are translation
 * recitations, which the index had no equivalent of at all.
 */
export async function getAudioEditions(): Promise<AudioEdition[]> {
  return AUDIO_EDITIONS.map((edition) => ({ ...edition }));
}

/**
 * One surah's ayah-by-ayah audio, in the recitation asked for.
 *
 * The URLs are built rather than fetched: the CDN names a file by the ayah's
 * position in the whole book, which is arithmetic on the bundled surah
 * lengths. It costs no request to work out where the audio is.
 */
export async function getSurahAudio(chapterId: number, edition: string): Promise<SurahAudioAyah[]> {
  const known = AUDIO_EDITIONS.find((entry) => entry.identifier === edition);
  if (!known) return [];
  const arabic = await scriptTexts('quran-uthmani', chapterId).catch(() => null);
  const count = versesInSurah(chapterId);
  const out: SurahAudioAyah[] = [];
  for (let verse = 1; verse <= count; verse += 1) {
    const globalNumber = globalAyahNumber(chapterId, verse);
    out.push({
      numberInSurah: verse,
      globalNumber,
      audio: ayahAudioUrl(edition, globalNumber),
      text: arabic?.get(`${chapterId}:${verse}`) || '',
    });
  }
  return out;
}

/**
 * Where one ayah of one recitation lives.
 *
 * Two things vary across the catalogue and both used to be assumed away.
 *
 * The bitrate comes first. The CDN holds each recording only at the rate it
 * was encoded at, and answers any other rate with a 403 — so a single rate in
 * the base URL made three whole languages (English, Farsi, Urdu) unreachable
 * while they sat in the catalogue, listed and silent. Each edition now names
 * its own.
 *
 * The second is the host and the file naming. Two spoken translations are not
 * on the CDN at all: they are published on everyayah.com, whose files are
 * named by surah and verse (`001001.mp3`) rather than by position in the book.
 * The position is already what the caller has, and `ayahNumberToKey` turns it
 * back into a surah and a verse, so the one number still serves both schemes.
 */
export function ayahAudioUrl(edition: string, globalAyahNumber: number): string {
  const known = AUDIO_EDITIONS.find((entry) => entry.identifier === edition);
  const bitrate = known?.bitrate ?? DEFAULT_AUDIO_BITRATE;

  if (known?.audioBase && known.audioNaming === 'surahverse') {
    const { surah, verse } = ayahNumberToKey(globalAyahNumber);
    const pad = (n: number) => String(n).padStart(3, '0');
    return `${known.audioBase}/${pad(surah)}${pad(verse)}.mp3`;
  }

  return `${AUDIO_BASE}/${bitrate}/${edition}/${globalAyahNumber}.mp3`;
}

/**
 * How many surahs a recording covers, taken from the coverage list where the
 * Worker sent one and from the declared total where it did not.
 *
 * The Worker derives this from the surah numbers the provider actually lists
 * rather than trusting a `surah_total` field, so where a list is present it is
 * the honest answer: a variant that claims 114 but lists 90 covers 90.
 */
function coverageOf(variant: any): number {
  const listed: number[] = Array.isArray(variant.surahNumbers) ? variant.surahNumbers : null;
  if (listed && listed.length) return listed.length;
  return Number(variant.surahTotal || 0);
}

/**
 * The whole-Surah reciters, from our own Worker.
 *
 * `/v1/reciters` merges every provider behind one normalised catalogue, so the
 * app no longer talks to mp3quran.net nor reads a provider-specific response
 * shape. Each reciter can carry several recordings — a riwaya here, a style
 * there — and only some are complete, so the fullest playable one wins.
 *
 * A group is only offered when at least one of its recordings is playable:
 * the Worker omits the URL template for recordings it cannot proxy, and a
 * reciter that cannot be played has no business in the list. That is what kept
 * the old list honest, and the Worker's own coverage check now does it better.
 *
 * The id stays the provider's numeric reciter id, which is what a saved
 * setting already holds, so someone's chosen reciter survives the switch.
 */
export async function getSurahReciters(): Promise<SurahReciter[]> {
  /* This catalogue is 449 KB and answers in about three quarters of a second,
     and it is the one thing in the app that was fetched in full every single
     time — twice over, because picking a reciter and preparing a download
     both ask. It changes when a recitation is added, which is to say almost
     never, so a week is a generous TTL and a stale copy is still far better
     than a blank list while the network is slow. */
  return cached('audio-meta', 'surah-reciters/v1', fetchReciters, {
    ttlMs: 7 * 24 * 60 * 60 * 1000,
    staleMs: 30 * 24 * 60 * 60 * 1000,
  });
}

async function fetchReciters(): Promise<SurahReciter[]> {
  const response = await fetch('https://audio.islamicdata.uz/v1/reciters', { headers: { Accept: 'application/json' } });
  if (!response.ok) throw new Error(`Request failed (${response.status})`);
  const body = await response.json();
  const groups: any[] = body.reciters || [];
  const reciters: SurahReciter[] = [];

  groups.forEach((group) => {
    const playable = (group.variants || []).filter(
      (variant: any) => variant && variant.source === 'mp3quran' && variant.audioUrlTemplate,
    );
    if (!playable.length) return;

    /* The fullest recording first; failing that, whichever one exists. */
    const sorted = [...playable].sort((a, b) => coverageOf(b) - coverageOf(a));
    const best = sorted.find((variant: any) => coverageOf(variant) >= 114) || sorted[0];

    reciters.push({
      id: Number(best.providerReciterId ?? group.id),
      name: String(group.name || best.name || '').trim(),
      letter: String(group.letter || '#'),
      urlTemplate: String(best.audioUrlTemplate),
      moshaf: String(best.moshafName || group.style || ''),
      rewaya: String(best.rewaya || group.rewaya || ''),
      surahTotal: coverageOf(best),
    });
  });

  return reciters.filter((reciter) => reciter.name && reciter.urlTemplate.includes('{surahPadded3}'));
}
