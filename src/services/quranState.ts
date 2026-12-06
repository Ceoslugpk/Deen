import AsyncStorage from '@react-native-async-storage/async-storage';
import { clearCacheNamespace, getCachedJson, listCachedKeys, setCachedJson } from './contentCache';
import { readJson as readStoredJson, writeJson as writeStoredJson } from './storage';
import { quranPayloadProblem } from './quranPayloads';

export type QuranPreferences = {
  translationEdition: string;
  translationName: string;
  translationLanguage: string;
  /** Last interface language handled by content sync. A manual translation
   * remains selected across launches until the interface language changes. */
  translationAppLanguage: string | null;
  /**
   * A transliteration is the Arabic sounded out in Latin letters. It is not a
   * translation and does not replace one: someone learning to recite wants it
   * *and* the meaning, side by side. So it is its own setting, on its own
   * switch, rather than a third option in the translation list.
   */
  transliterationEdition: string;
  transliterationName: string;
  showTransliteration: boolean;
  /** Each word of the verse with its own meaning, under the Arabic. */
  showWordByWord: boolean;
  wordByWordEdition: string;
  scriptEdition: string;
  scriptName: string;
  arabicFont: 'hafs' | 'scheherazade' | 'amiri-quran' | 'naskh' | 'kufi';
  fontSize: number;
  lineHeight: number;
  showTranslation: boolean;
  readingMode: 'cards' | 'continuous' | 'mushaf';
  /** Hides the reading chrome while you scroll down, so the page is all there is. */
  focusMode: boolean;

  /* ---- the mushaf page view ---- */

  /**
   * Whether to show one page or two facing pages.
   *
   * 'auto' is two wherever the screen is genuinely wide enough for them —
   * turned sideways, or on a tablet or an opened foldable — and one otherwise.
   * The other two override that outright, for the person who always wants the
   * spread or never does. It is a choice rather than a rule because people
   * turn their devices sideways for different reasons: some want the spread,
   * some only want the width.
   */

  /**
   * Which of the division marks to print.
   *
   * All five are on by default because they are what makes a mushaf a mushaf,
   * but somebody reading for meaning rather than by portion may want the page
   * quiet, so each can be turned off on its own.
   */
  mushafMarkers: Record<'juz' | 'hizb' | 'rub' | 'nisf' | 'thuluth', boolean>;

  /**
   * Whether to flag a verse cut across a page turn.
   *
   * On by default: without it a sentence that simply stops looks like a fault
   * in the app rather than the foot of a page.
   */
  showVerseConnections: boolean;

  /**
   * Whether the screen stays on while a surah is open.
   *
   * On by default. The phone's screen timeout cannot tell reading from
   * idleness - a person following the mushaf with their eyes is doing nothing
   * the system can see - so without this the screen goes dark mid-surah. It
   * only suppresses the idle timer: the power button still locks, and the
   * screen sleeps as usual once the reader is left, or after ten still minutes
   * on one page.
   */
  keepScreenAwake: boolean;

  /**
   * How the mushaf page is ruled.
   *
   * 'madani' sets the page at fifteen lines the way the printed Madinah mushaf
   * is set, and chooses the size of the script to make the text fall into
   * them. 'flowing' makes the script as large as fits and lets the number of
   * lines fall where it may.
   *
   * Both are kept because they suit different reading. The fifteen-line page
   * is the book as it is printed and is the one to use for reciting and
   * memorising, where a passage is found by where it sits on the page. The
   * flowing page gives the largest script the screen allows, which some eyes
   * need more than they need the grid.
   */
  mushafLayout: 'madani' | 'flowing';

  /**
   * Whether the meaning appears on the mushaf page under the script.
   *
   * Off by default. A printed page carries no translation, and putting one on
   * it changes what the page is for — but somebody still building their
   * Arabic needs the meaning to hand, and opening a second screen to find it
   * breaks the reading. So it is offered, and off until asked for.
   */
  mushafTranslation: boolean;

  /**
   * The translation's own size, separate from the Arabic.
   *
   * The script and the meaning are not read at the same speed or from the same
   * distance, and one size for both forces a compromise that suits neither.
   */
  translationFontSize: number;
};
export type QuranBookmark = { verseKey: string; surahId: number; surahName: string; arabic: string; translation?: string; savedAt: number };
export type QuranNote = QuranBookmark & { note: string; updatedAt: number };
export type ReadingPosition = { surahId: number; surahName: string; verseKey: string; ayah: number; page?: number; updatedAt: number };
export type HifzStatus = 'not-started' | 'revising' | 'memorized';

const K = {
  prefs: '@deen/quran/preferences/v1', bookmarks: '@deen/quran/bookmarks/v1', notes: '@deen/quran/notes/v1',
  position: '@deen/quran/position/v1', recent: '@deen/quran/recent/v1', searches: '@deen/quran/searches/v1',
  hifz: '@deen/quran/hifz/v1', plan: '@deen/quran/plan/v1', vocabulary: '@deen/quran/vocabulary/v1',
  hifzReviews: '@deen/quran/hifz-reviews/v1',
};
/**
 * The translation everyone starts on.
 *
 * These are the Worker's own edition ids, not the third-party ones the app
 * used to carry. `tr_en_saheeh_international` is the closest match to the
 * Sahih International that was the previous default, so a person who never
 * opened the translation screen reads the same book they were reading.
 */
/** The Arabic sounded out in Latin letters. Off until asked for. */
export const DEFAULT_TRANSLITERATION = {
  edition: 'translit_en_english_transliteration',
  name: 'English Transliteration',
} as { edition: string; name: string };

export const WORKER_DEFAULT_TRANSLATION: {
  translationEdition: string; translationName: string; translationLanguage: string;
} = {
  translationEdition: 'tr_en_saheeh_international',
  translationName: 'Saheeh International',
  translationLanguage: 'English',
};

/**
 * The edition id on its own, for the modules that only need to name one.
 *
 * Every request that used to default to a third-party identifier now defaults
 * here. Left as `en.sahih` in even one place, that place asks a server that
 * has never heard of the id and quietly comes back with no meaning in it.
 */
export const DEFAULT_TRANSLATION_EDITION = WORKER_DEFAULT_TRANSLATION.translationEdition;

export const DEFAULTS: QuranPreferences = {
  translationAppLanguage: null,
  focusMode: false,
  keepScreenAwake: true,
  mushafMarkers: { juz: true, hizb: true, rub: true, nisf: true, thuluth: true },
  showVerseConnections: true,
  mushafLayout: 'madani',
  mushafTranslation: false,
  translationFontSize: 16, ...WORKER_DEFAULT_TRANSLATION,
  transliterationEdition: DEFAULT_TRANSLITERATION.edition,
  transliterationName: DEFAULT_TRANSLITERATION.name,
  showTransliteration: true,
  showWordByWord: false,
  wordByWordEdition: 'wbw_en',
  scriptEdition: 'quran-uthmani', scriptName: 'Uthmani', arabicFont: 'hafs', fontSize: 30, lineHeight: 1.9, showTranslation: true, readingMode: 'cards' };
async function read<T>(key:string,fallback:T):Promise<T>{try{const v=await AsyncStorage.getItem(key);return v?JSON.parse(v):fallback}catch{return fallback}}
const write=(key:string,value:unknown)=>AsyncStorage.setItem(key,JSON.stringify(value));

/** Reading preferences must never reset an existing translation. The former
 * migration replaced even valid saved Urdu editions with English when its
 * flag was absent. Preserve all saved choices and only fill missing defaults;
 * the API already knows how to resolve Worker and older edition identifiers.
 * The shared storage layer retries reads and serialises/validates writes. */
export async function loadQuranPreferences(): Promise<QuranPreferences> {
  const stored = await readStoredJson<Partial<QuranPreferences>>(K.prefs, {});
  return { ...DEFAULTS, ...stored };
}
export async function saveQuranPreferences(value: QuranPreferences) {
  return writeStoredJson(K.prefs, value);
}
export async function loadBookmarks(){return read<QuranBookmark[]>(K.bookmarks,[])}
export async function toggleBookmark(bookmark:QuranBookmark){const all=await loadBookmarks();const exists=all.some(x=>x.verseKey===bookmark.verseKey);const next=exists?all.filter(x=>x.verseKey!==bookmark.verseKey):[bookmark,...all];await write(K.bookmarks,next);return next}
export async function loadNotes(){return read<QuranNote[]>(K.notes,[])}
export async function saveNote(note:QuranNote){const all=await loadNotes();const next=[note,...all.filter(x=>x.verseKey!==note.verseKey)];await write(K.notes,next);return next}
export async function deleteNote(verseKey:string){const next=(await loadNotes()).filter(x=>x.verseKey!==verseKey);await write(K.notes,next);return next}
export async function loadReadingPosition(){return read<ReadingPosition|null>(K.position,null)}
export async function saveReadingPosition(value:ReadingPosition){await write(K.position,value);const recent=await read<number[]>(K.recent,[]);await write(K.recent,[value.surahId,...recent.filter(x=>x!==value.surahId)].slice(0,8))}
export async function loadRecentSurahs(){return read<number[]>(K.recent,[])}
export async function loadSearchHistory(){return read<string[]>(K.searches,[])}
export async function addSearchHistory(query:string){const all=await loadSearchHistory();const next=[query,...all.filter(x=>x!==query)].slice(0,10);await write(K.searches,next);return next}
export async function removeSearchHistory(query:string){const next=(await loadSearchHistory()).filter(x=>x!==query);await write(K.searches,next);return next}
export async function clearSearchHistory(){await write(K.searches,[])}
export async function loadHifz(){return read<Record<number,HifzStatus>>(K.hifz,{})}
export async function saveHifz(value:Record<number,HifzStatus>){return write(K.hifz,value)}

/**
 * When each memorised surah is next worth looking at.
 *
 * Kept apart from the hifz status on purpose. The status is what the person
 * says about a surah; this is what the schedule has worked out from how their
 * reviews actually went. Storing the two together would make it easy to
 * overwrite one while updating the other.
 */
export async function loadHifzReviews(){
  return read<Record<number,{step:number;dueAt:number;reviews:number}>>(K.hifzReviews,{});
}
export async function saveHifzReviews(value:Record<number,{step:number;dueAt:number;reviews:number}>){
  return write(K.hifzReviews,value);
}
export async function loadPlan(){return read<{days:number;startedAt:number;completed:number[]}|null>(K.plan,null)}
export async function savePlan(value:{days:number;startedAt:number;completed:number[]}|null){return write(K.plan,value)}
/** What the vocabulary screen keeps: which cards were reviewed, which the
 *  reader said they know, and which they bookmarked to come back to. */
export type VocabularyProgress = { reviewed: string[]; known: string[]; saved: string[] };

/**
 * `saved` is newer than the records already on devices, so a stored record
 * without it is filled in rather than thrown away.
 */
export async function loadVocabularyProgress(): Promise<VocabularyProgress> {
  const raw = await read<Partial<VocabularyProgress>>(K.vocabulary, { reviewed: [], known: [] });
  return {
    reviewed: Array.isArray(raw.reviewed) ? raw.reviewed : [],
    known: Array.isArray(raw.known) ? raw.known : [],
    saved: Array.isArray(raw.saved) ? raw.saved : [],
  };
}
export async function saveVocabularyProgress(value: VocabularyProgress) { return write(K.vocabulary, value); }
const LEGACY_CACHE = '@deen/quran/cache/v1';
const LEGACY_INDEX = '@deen/quran/cache-index/v1';
let legacyMigration: Promise<void> | null = null;
async function migrateLegacySurahCache(){
  if (legacyMigration) return legacyMigration;
  legacyMigration = (async()=>{
    const keys = await read<string[]>(LEGACY_INDEX,[]);
    const remaining:string[]=[];
    for(const key of keys){
      const storageKey=`${LEGACY_CACHE}:${key}`;
      try{
        const value=await AsyncStorage.getItem(storageKey);
        if(value) await setCachedJson('quran',key,JSON.parse(value));
        await AsyncStorage.removeItem(storageKey);
      }catch{remaining.push(key)}
    }
    if(remaining.length) await write(LEGACY_INDEX,remaining);
    else await AsyncStorage.removeItem(LEGACY_INDEX);
  })();
  return legacyMigration;
}
/**
 * The key a cached surah is stored under.
 *
 * Anything that fills the cache and anything that reads it must agree on this
 * exactly, or the text lands on the device and the reader still cannot find
 * it — which looks to the person using it exactly like no download happened.
 * So the key is built here, once, and both sides call it.
 *
 * The juz, hizb and page slots stay in the key because the reader can be
 * pointed at a juz or a page instead of a surah; a plain surah read sends the
 * defaults, which is what `surahCacheKey` below does.
 */
export function readerCacheKey(options: {
  section: string; chapterId: number; juz?: number; hizb?: number;
  page?: number | null; script: string; translation: string;
}): string {
  return `${options.section}:${options.chapterId}:${options.juz ?? 1}:${options.hizb ?? 1}:${options.page ?? null}:${options.script}:${options.translation}`;
}

/**
 * The translation part of a reader key, with the transliteration folded in.
 *
 * A page with the transliteration is not the same page as one without it, and
 * a copy saved under the wrong choice is worse than no copy: it shows a line
 * that is not there, or leaves out one that is. Because the preload fills the
 * same entries the reader looks up, both sides build this here - the note on
 * `readerCacheKey` is the reason.
 */
export function readerTranslationKey(translation: string, transliteration?: string, wordByWord?: string): string {
  const base = transliteration ? `${translation}|tl:${transliteration}` : translation;
  return wordByWord ? `${base}|wbw:${wordByWord}` : base;
}

/** The key for one surah read on its own — what an offline download fills. */
export function surahCacheKey(chapterId: number, script: string, translation: string): string {
  return readerCacheKey({ section: 'surah', chapterId, script, translation });
}

/**
 * A surah read back from the disk.
 *
 * `expected` is how many verses the chapter has, from the bundled table. When
 * it is given, a stored list that does not match is reported as absent rather
 * than returned: a copy saved short by a request that gave up part-way through
 * is not an offline copy, and showing it as one is how a reader came to open a
 * surah offline and find most of it missing. Nothing is deleted here - the
 * next good read replaces the entry - so a rejected copy can never take a good
 * neighbour down with it.
 */
export async function loadSurahCache(key:string,expected=0){
  await migrateLegacySurahCache();
  const value=await getCachedJson<unknown>('quran',key);
  if(!value)return null;
  if(quranPayloadProblem(value,expected))return null;
  return value;
}
export async function saveSurahCache(key:string,value:unknown){await migrateLegacySurahCache();return setCachedJson('quran',key,value)}
export async function loadSurahCacheIndex(){await migrateLegacySurahCache();return listCachedKeys('quran')}
export async function clearSurahCache(){
  const legacyKeys=await read<string[]>(LEGACY_INDEX,[]);
  await Promise.all(legacyKeys.map(key=>AsyncStorage.removeItem(`${LEGACY_CACHE}:${key}`)));
  await AsyncStorage.removeItem(LEGACY_INDEX);
  await clearCacheNamespace('quran');
}
