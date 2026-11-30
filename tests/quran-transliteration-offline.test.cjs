const assert = require('node:assert/strict');
const test = require('node:test');
const { createLoader } = require('./helpers/load-typescript.cjs');

/**
 * The offline plan and the reader must agree, on disk, about transliteration.
 *
 * Turning transliteration on used to mean waiting for a download. The plan now
 * keeps it while the rest of the offline content comes down, so the reader can
 * turn it on with no connection. That only works if both sides write and read
 * the *same* cache entry — two namespaces, or two key shapes, and the copy
 * saved at onboarding is invisible to the reader that needs it.
 *
 * These tests run the real services against a fake disk and a fake server, and
 * assert what lands where.
 */

function harness() {
  const disk = new Map();          // `${namespace}:${key}` -> stored value
  const requests = [];             // every translated URL, in order
  let respond = async () => ({ status: 404, body: '' });

  const contentCache = {
    getCachedJson: async (namespace, key) => {
      const raw = disk.get(`${namespace}:${key}`);
      return raw === undefined ? null : JSON.parse(raw);
    },
    setCachedJson: async (namespace, key, value) => {
      disk.set(`${namespace}:${key}`, JSON.stringify(value));
    },
    listCachedKeys: async (namespace) => [...disk.keys()]
      .filter((entry) => entry.startsWith(`${namespace}:`))
      .map((entry) => entry.slice(namespace.length + 1)),
    flushCacheIndex: async () => undefined,
  };

  const load = createLoader(
    {
      '@react-native-async-storage/async-storage': {
        getItem: async () => null,
        setItem: async () => undefined,
        removeItem: async () => undefined,
      },
      './contentCache': contentCache,
      'expo-file-system/legacy': {
        documentDirectory: '/tmp/', cacheDirectory: '/tmp/',
        getInfoAsync: async () => ({ exists: false }), makeDirectoryAsync: async () => undefined,
        readAsStringAsync: async () => null, writeAsStringAsync: async () => undefined,
        deleteAsync: async () => undefined,
      },
      'react-native': { Platform: { OS: 'web' } },
    },
    {
      fetch: async (url, init = {}) => {
        requests.push(url);
        const answer = await respond(url, init);
        return {
          status: answer.status,
          headers: { get: (name) => (answer.headers || {})[String(name).toLowerCase()] ?? null },
          text: async () => answer.body ?? '',
          json: async () => JSON.parse(answer.body || 'null'),
          ok: answer.status >= 200 && answer.status < 300,
        };
      },
      indexedDB: undefined,
      AbortController,
      process: { env: {} },
      __DEV__: false,
    },
  );

  return { load, disk, requests, respondWith(fn) { respond = fn; } };
}

/* A payload shaped like the one the server returns, and complete enough to
   pass the API's own validation: the schema version, the category and the
   edition it was asked for, and contiguous `numberInSurah` from 1. */
function transliterationBody(surah, verses, editionId) {
  return JSON.stringify({
    schemaVersion: 1,
    category: 'transliteration',
    edition: { id: editionId, name: 'English transliteration', language: 'en' },
    surah: {
      number: surah,
      ayahs: Array.from({ length: verses }, (_, index) => ({
        numberInSurah: index + 1,
        text: `Transliteration of ${surah}:${index + 1}`,
      })),
    },
  });
}

test('the reader and the offline plan address transliteration by the same cache key', async () => {
  const { load } = harness();
  const { getSurahTransliteration, transliterationCacheKey } = load('src/services/transliteration.ts');
  const { versesInSurah } = load('src/services/quranMeta.ts');

  /* The key is built by one exported function, not assembled twice. If the
     plan ever grew its own string, these two would drift and the saved copy
     would be orphaned. */
  assert.equal(
    transliterationCacheKey('translit_en_english_transliteration', 7),
    'transliteration:translit_en_english_transliteration:7',
    'the key shape is the one the reader looks up',
  );
  assert.ok(versesInSurah(7) > 0, 'the bundled table knows how long surah 7 is');
});

test('saving a surah leaves exactly what the reader later reads, without a second request', async () => {
  const { load, disk, requests, respondWith } = harness();
  const { getSurahTransliteration, DEFAULT_TRANSLITERATION_EDITION } = load('src/services/transliteration.ts');
  const { versesInSurah } = load('src/services/quranMeta.ts');

  const surah = 1;
  const count = versesInSurah(surah);
  respondWith(async () => ({ status: 200, body: transliterationBody(surah, count, DEFAULT_TRANSLITERATION_EDITION) }));

  // The plan's download: one call per surah, same function the reader uses.
  const saved = await getSurahTransliteration(surah, DEFAULT_TRANSLITERATION_EDITION);
  assert.equal(saved.size, count, 'every verse was kept');

  // Let the fire-and-forget write settle.
  await new Promise((resolve) => setTimeout(resolve, 0));

  /* One request for the surah, plus the data-version probe the API makes to
     build its cache key. What matters is that the surah itself was fetched
     once - a second read must not go back for it. */
  const surahRequests = () => requests.filter((url) => url.includes('/surahs/'));
  assert.equal(surahRequests().length, 1, 'the surah was fetched once');

  // The reader's read: must be answered from disk, so no second fetch.
  const read = await getSurahTransliteration(surah, DEFAULT_TRANSLITERATION_EDITION);
  assert.equal(read.size, count, 'the reader received the whole surah');
  assert.equal(surahRequests().length, 1, 'the reader did not download it again');

  assert.ok(
    [...disk.keys()].some((key) => key === `quran:transliteration:${DEFAULT_TRANSLITERATION_EDITION}:${surah}`),
    'the copy is in the quran namespace, under the reader\'s key',
  );
});

test('a short transliteration is not stored as if the surah were whole', async () => {
  const { load, disk, respondWith } = harness();
  const { getSurahTransliteration, DEFAULT_TRANSLITERATION_EDITION } = load('src/services/transliteration.ts');
  const { versesInSurah } = load('src/services/quranMeta.ts');

  const surah = 2;
  const count = versesInSurah(surah);
  // Two verses short: a read that stopped early, not a short surah.
  respondWith(async () => ({ status: 200, body: transliterationBody(surah, count - 2, DEFAULT_TRANSLITERATION_EDITION) }));

  const result = await getSurahTransliteration(surah, DEFAULT_TRANSLITERATION_EDITION);
  await new Promise((resolve) => setTimeout(resolve, 0));

  assert.equal(result.size, 0, 'a short payload shows nothing rather than misaligned text');
  assert.equal(
    disk.has(`quran:transliteration:${DEFAULT_TRANSLITERATION_EDITION}:${surah}`),
    false,
    'and nothing half-length is written to the device',
  );
});

test('a failed download is silent and leaves the app readable', async () => {
  const { load, respondWith } = harness();
  const { getSurahTransliteration, DEFAULT_TRANSLITERATION_EDITION } = load('src/services/transliteration.ts');

  respondWith(async () => { throw new Error('offline'); });

  /* Duck-typed rather than `instanceof Map`: the source runs in a separate
     VM realm, so its Map is not this realm's Map even though it behaves the
     same. */
  const result = await getSurahTransliteration(3, DEFAULT_TRANSLITERATION_EDITION);
  assert.ok(result && typeof result.get === 'function', 'something map-shaped, never a rejection');
  assert.equal(result.size, 0);
});
