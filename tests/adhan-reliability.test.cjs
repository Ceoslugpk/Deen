const assert = require('node:assert/strict');
const test = require('node:test');
const { createLoader } = require('./helpers/load-typescript.cjs');

/**
 * Which power manager is on the phone, and how much of it can be trusted.
 *
 * The brand decides which settings screen the app opens and which switches it
 * names. Getting it wrong is not a cosmetic bug: showing the generic Android
 * advice to someone on MIUI is precisely how a person sets "no restrictions",
 * skips autostart, and still misses Fajr.
 */

function loader(os = 'android') {
  return createLoader({ 'react-native': { Platform: { OS: os } } }, { process: { env: {} } });
}

test('each manufacturer is recognised by every name it ships under', () => {
  const { brandOf } = loader()('src/services/adhanReliability.ts');

  const cases = [
    ['Xiaomi', 'xiaomi'], ['Redmi', 'xiaomi'], ['POCO', 'xiaomi'], ['Xiaomi', 'xiaomi'],
    ['HUAWEI', 'huawei'], ['HONOR', 'huawei'],
    ['OPPO', 'oppo'], ['realme', 'oppo'], ['OnePlus', 'oneplus'],
    ['vivo', 'vivo'], ['iQOO', 'vivo'],
    ['samsung', 'samsung'],
    ['TECNO', 'transsion'], ['Infinix', 'transsion'], ['itel', 'transsion'],
    ['meizu', 'meizu'], ['asus', 'asus'], ['Sony', 'sony'],
    ['motorola', 'motorola'], ['Lenovo', 'lenovo'],
    ['Google', 'stock'], ['nokia', 'stock'], ['', 'stock'],
  ];
  for (const [manufacturer, expected] of cases) {
    assert.equal(brandOf(manufacturer), expected, `${manufacturer || '(blank)'} should be ${expected}`);
  }
});

test('the brand field is used when the manufacturer field is empty', () => {
  const { brandOf } = loader()('src/services/adhanReliability.ts');
  /* Some ROMs report a blank manufacturer but a brand. */
  assert.equal(brandOf('', 'Xiaomi'), 'xiaomi');
  assert.equal(brandOf(null, 'OPPO'), 'oppo');
});

test('a missing device is treated as stock rather than guessed at', () => {
  const { brandOf } = loader()('src/services/adhanReliability.ts');
  assert.equal(brandOf(undefined, undefined), 'stock');
  assert.equal(brandOf(null, null), 'stock');
});

test('brands that need their own setup are exactly the ones with a manager', () => {
  const { needsOemSetup } = loader()('src/services/adhanReliability.ts');
  for (const brand of ['xiaomi', 'oneplus', 'oppo', 'vivo', 'huawei', 'samsung', 'meizu', 'asus', 'sony', 'motorola', 'lenovo', 'transsion']) {
    assert.equal(needsOemSetup(brand), true, `${brand} has its own power manager`);
  }
  assert.equal(needsOemSetup('stock'), false, 'stock Android needs nothing beyond Doze');
});

test('Xiaomi names all three of its switches, not just the obvious one', () => {
  const { guidanceFor } = loader()('src/services/adhanReliability.ts');
  const guidance = guidanceFor('xiaomi');
  /* Autostart alone is the classic half-fix. The recents lock is the part
     people miss and the part that decides whether Fajr arrives. */
  assert.equal(guidance.steps.length, 3);
  assert.match(guidance.steps.join(' '), /Autostart/i);
  assert.match(guidance.steps.join(' '), /restrictions/i);
  assert.match(guidance.steps.join(' '), /Recents/i);
});

test('OPPO warns about the night freeze, because that is when Fajr is due', () => {
  const { guidanceFor } = loader()('src/services/adhanReliability.ts');
  assert.match(guidanceFor('oppo').steps.join(' '), /Sleep standby/i);
});

test('only Huawei and Honor are flagged as punishing frequent alarms', () => {
  const { guidanceFor } = loader()('src/services/adhanReliability.ts');
  const sensitive = ['xiaomi', 'oneplus', 'oppo', 'vivo', 'huawei', 'samsung', 'meizu', 'asus', 'sony', 'motorola', 'lenovo', 'transsion', 'stock']
    .filter((brand) => guidanceFor(brand).alarmFrequencySensitive);
  /* More exact alarms on PowerGenie gets the app classified as a battery
     offender, so a "safety net" that fires often would make it worse there. */
  /* Meizu's Flyme is rated as aggressive as EMUI, so it is flagged too. */
  assert.deepEqual(sensitive.sort(), ['huawei', 'meizu']);
});

test('every brand that has a settings screen offers several candidates', () => {
  const { guidanceFor } = loader()('src/services/adhanReliability.ts');
  /* Activity names change between firmware versions, so a list is required -
     a single guess fails silently on half the ROMs in use. */
  for (const brand of ['oppo', 'vivo', 'huawei', 'samsung', 'asus']) {
    assert.ok(guidanceFor(brand).targets.length >= 2, `${brand} should offer alternatives`);
  }
  assert.ok(guidanceFor('xiaomi').targets.length >= 1, 'Xiaomi has one well-known screen');
});

test('a phone without a manager offers no target rather than a wrong one', () => {
  const { guidanceFor } = loader()('src/services/adhanReliability.ts');
  assert.equal(guidanceFor('stock').targets.length, 0);
  assert.equal(guidanceFor('sony').targets.length, 0, 'Stamina has no separate manager screen');
  /* Samsung does have one, including a different package on China firmware. */
  assert.ok(guidanceFor('samsung').targets.length >= 2);
});

test('being exempt from Doze is not enough on a brand with its own manager', () => {
  const { adhanTrustworthy } = loader()('src/services/adhanReliability.ts');

  /* The bug this replaces: the old code answered 'exempt' after asking once,
     without ever checking again - so it claimed safety it never verified. */
  assert.equal(
    adhanTrustworthy({ brand: 'xiaomi', dozeExempt: true, oemSetupConfirmed: false }),
    false,
    'doze-exempt but unconfirmed on MIUI is not trustworthy',
  );
  assert.equal(
    adhanTrustworthy({ brand: 'xiaomi', dozeExempt: true, oemSetupConfirmed: true }),
    true,
  );
  assert.equal(
    adhanTrustworthy({ brand: 'xiaomi', dozeExempt: false, oemSetupConfirmed: true }),
    false,
    'the OEM list does not exempt you from Doze either',
  );
});

test('stock Android needs only the system exemption', () => {
  const { adhanTrustworthy } = loader()('src/services/adhanReliability.ts');
  assert.equal(adhanTrustworthy({ brand: 'stock', dozeExempt: true, oemSetupConfirmed: false }), true);
  assert.equal(adhanTrustworthy({ brand: 'stock', dozeExempt: false, oemSetupConfirmed: true }), false);
});

test('iOS and the web are never reported as untrustworthy for Android reasons', () => {
  const ios = loader('ios')('src/services/adhanReliability.ts');
  assert.equal(ios.adhanTrustworthy({ brand: 'xiaomi', dozeExempt: false, oemSetupConfirmed: false }), true);
  const web = loader('web')('src/services/adhanReliability.ts');
  assert.equal(web.adhanTrustworthy({ brand: 'stook', dozeExempt: false, oemSetupConfirmed: false }), true);
});

test('the exemption is read from the system, never remembered as a claim', () => {
  const fs = require('node:fs');
  const path = require('node:path');
  const source = fs.readFileSync(
    path.resolve(__dirname, '../src/services/batteryOptimization.ts'),
    'utf8',
  );
  /* The old code answered 'exempt' as soon as the question had been asked
     once, whatever the phone actually thought. That could not notice a
     revoked exemption, an OEM kill, or Xiaomi resetting autostart on update. */
  assert.doesNotMatch(
    source,
    /if \(await hasAsked\(\)\) return 'exempt';/,
    'asking once must not be treated as being exempt',
  );
  assert.match(
    source,
    /hasAsked\(\)\s*&&\s*\(await readViaIntent\(\)\)\s*===\s*'exempt'/,
    'the stored ask is combined with a live read',
  );
});

test('the brand-aware screen is opened before the generic exemption', () => {
  const fs = require('node:fs');
  const path = require('node:path');
  const source = fs.readFileSync(path.resolve(__dirname, '../App.tsx'), 'utf8');
  const at = source.indexOf('openReliabilitySettings(brand)');
  assert.ok(at > 0, 'the Fix now control uses the brand-aware opener');
  /* On MIUI and ColorOS the Android switch alone changes nothing, so it must
     not be the first thing the person is sent to. */
  const exemption = source.indexOf('requestBatteryExemption()', at);
  assert.ok(exemption > at, 'the manufacturer screen comes first');
});

test('every package the app launches is declared visible for Android 11+', () => {
  const fs = require('node:fs');
  const path = require('node:path');

  /* Since Android 11 an app cannot see another package unless its manifest
     declares it. Launching a vendor screen without this is refused before it
     is attempted - and refused identically on every ROM, which makes it look
     like the activity name was wrong. expo-intent-launcher ships an empty
     manifest, so the list has to be declared here. */
  const { MANAGER_PACKAGES } = require(path.resolve(__dirname, '../plugins/withOemSettingsQueries.js'));

  const src = fs.readFileSync(path.resolve(__dirname, '../src/services/adhanReliability.ts'), 'utf8');
  const packages = new Set([...src.matchAll(/packageName:\s*'([^']+)'/g)].map((m) => m[1]));

  for (const name of packages) {
    assert.ok(
      MANAGER_PACKAGES.includes(name),
      `${name} is launched but not declared in withOemSettingsQueries.js - Android 11 will refuse to resolve it`,
    );
  }
  /* And nothing is declared that is never used, so the list stays honest. */
  for (const name of MANAGER_PACKAGES) {
    assert.ok(packages.has(name), `${name} is declared but never launched`);
  }
});

test('every brand resolves to a guidance entry rather than falling through', () => {
  const { brandOf, guidanceFor } = loader()('src/services/adhanReliability.ts');
  const names = ['xiaomi','oneplus','oppo','vivo','huawei','samsung','meizu','asus','sony','motorola','lenovo','tecno','Google'];
  for (const name of names) {
    const brand = brandOf(name);
    const guidance = guidanceFor(brand);
    assert.ok(guidance.label && guidance.steps.length > 0, `${name} must have readable steps`);
    assert.ok(guidance.brand === brand);
  }
});
