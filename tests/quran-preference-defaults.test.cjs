const assert = require('node:assert/strict');
const test = require('node:test');
const { createLoader } = require('./helpers/load-typescript.cjs');

/**
 * Turning transliteration on by default must not cost anyone the cache they
 * already have.
 *
 * The reader's saved copy of a surah is addressed by a key that includes the
 * transliteration edition - the same surah with and without transliteration is
 * two different entries, because the composed verses differ. So switching the
 * default from off to on changes the key for anyone who had never chosen
 * *anything*: they would lose the use of what is on the device and start
 * downloading again.
 *
 * These tests pin down both halves of that: a person who turned it off keeps
 * their choice, and the key for transliteration-off is exactly what it always
 * was, so the copy already on the device is still found.
 */

function loader() {
  const load = createLoader(
    {
      '@react-native-async-storage/async-storage': {
        getItem: async () => null,
        setItem: async () => undefined,
        removeItem: async () => undefined,
      },
      'expo-file-system/legacy': {
        documentDirectory: '/tmp/', cacheDirectory: '/tmp/',
        getInfoAsync: async () => ({ exists: false }),
        makeDirectoryAsync: async () => undefined,
        readAsStringAsync: async () => null,
        writeAsStringAsync: async () => undefined,
        deleteAsync: async () => undefined,
      },
      'react-native': { Platform: { OS: 'web' } },
    },
    { indexedDB: undefined, process: { env: {} }, __DEV__: false },
  );
  return { load };
}

test('transliteration is on for someone who has never chosen', () => {
  const { DEFAULTS } = loader().load('src/services/quranState.ts');
  assert.equal(DEFAULTS.showTransliteration, true, 'the reader shows it from the start');
});

test('the key without transliteration is unchanged, so an existing cache is still found', () => {
  const { readerTranslationKey, surahCacheKey } = loader().load('src/services/quranState.ts');

  /* This exact string is what the reader wrote before the default changed.
     If it ever gains a suffix for the absent case, every device that already
     holds a surah loses it. */
  const off = readerTranslationKey('en.sahih', undefined, undefined);
  assert.equal(off, 'en.sahih', 'no suffix when transliteration is off');
  assert.equal(
    surahCacheKey(1, 'quran-uthmani', off),
    'surah:1:1:1:null:quran-uthmani:en.sahih',
    'the stored key shape is the one already on devices',
  );
});

test('turning it on addresses a separate entry rather than overwriting the plain one', () => {
  const { readerTranslationKey, surahCacheKey } = loader().load('src/services/quranState.ts');

  const plain = surahCacheKey(1, 'quran-uthmani', readerTranslationKey('en.sahih'));
  const withTl = surahCacheKey(
    1,
    'quran-uthmani',
    readerTranslationKey('en.sahih', 'translit_en_english_transliteration'),
  );

  /* Kept apart so that toggling the setting does not leave a half-filled
     entry behind or serve verses missing the line that was asked for. */
  assert.notEqual(plain, withTl);
  assert.match(withTl, /\|tl:translit_en_english_transliteration$/, 'the edition is named in the key');
});

test('a stored choice wins over the default, in either direction', () => {
  const source = require('node:fs').readFileSync(
    require('node:path').resolve(__dirname, '../src/services/quranState.ts'),
    'utf8',
  );
  /* The merge is `{ ...DEFAULTS, ...stored }`, so a person who deliberately
     turned transliteration off keeps it off after this change. Asserted on
     the source because the merge happens inside an async loader. */
  assert.match(source, /return \{ \.\.\.DEFAULTS, \.\.\.stored \}/, 'stored preferences override defaults');
});
