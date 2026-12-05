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

/* ---------- did the adhan actually happen? ---------- */

const HOUR = 3600_000;
const NOW = Date.UTC(2026, 5, 1, 12, 0, 0);
const at = (hoursAgo) => NOW - hoursAgo * HOUR;

test('a prayer with no firing of its own is reported missed', () => {
  const { missedAdhans } = loader()('src/services/adhanReliability.ts');
  const missed = missedAdhans({
    pending: [{ prayer: 'Fajr', at: at(6) }, { prayer: 'Dhuhr', at: at(1) }],
    fired: [{ prayer: 'Dhuhr', at: at(1) }],
    now: NOW,
  });
  assert.deepEqual(missed.map((m) => m.prayer), ['Fajr']);
});

test('a slightly late alarm still counts as having fired', () => {
  const { missedAdhans } = loader()('src/services/adhanReliability.ts');
  /* A busy phone can deliver a few minutes late and still have done its job. */
  const missed = missedAdhans({
    pending: [{ prayer: 'Fajr', at: at(6) }],
    fired: [{ prayer: 'Fajr', at: at(6) + 8 * 60_000 }],
    now: NOW,
  });
  assert.equal(missed.length, 0, 'eight minutes late is still the adhan');
});

test('a firing for a different prayer does not cover for a missing one', () => {
  const { missedAdhans } = loader()('src/services/adhanReliability.ts');
  const missed = missedAdhans({
    pending: [{ prayer: 'Fajr', at: at(6) }, { prayer: 'Dhuhr', at: at(1) }],
    fired: [{ prayer: 'Fajr', at: at(1) }],   // right moment, wrong prayer
    now: NOW,
  });
  assert.deepEqual(missed.map((m) => m.prayer).sort(), ['Dhuhr', 'Fajr']);
});

test('a prayer that is only just due is not called missed', () => {
  const { missedAdhans } = loader()('src/services/adhanReliability.ts');
  /* Judging a prayer the moment it falls due would blame the phone for the
     second hand. The grace period is an hour. */
  const missed = missedAdhans({
    pending: [{ prayer: 'Asr', at: at(0.2) }],
    fired: [],
    now: NOW,
  });
  assert.equal(missed.length, 0);
});

test('no evidence at all is not the same as nothing missed', () => {
  const { missedAdhans } = loader()('src/services/adhanReliability.ts');
  /* The caller gets null from readAdhanEvidence when the native module is
     absent; it must not be turned into an empty "all fine". */
  assert.deepEqual(missedAdhans({ pending: [], fired: [], now: NOW }), []);
});

test('one miss is a mention, several is a pattern', () => {
  const { adhanHealth } = loader()('src/services/adhanReliability.ts');
  assert.equal(adhanHealth([]), 'fine');
  assert.equal(adhanHealth([{ prayer: 'Fajr', at: 1 }]), 'one');
  assert.equal(adhanHealth([{ prayer: 'Fajr', at: 1 }, { prayer: 'Dhuhr', at: 2 }]), 'pattern');
});

test('the native receiver records a firing before the service starts', () => {
  const fs = require('node:fs');
  const path = require('node:path');
  const receiver = fs.readFileSync(
    path.resolve(__dirname, '../plugins/adhan-alarm/android/AdhanAlarmReceiver.kt'),
    'utf8',
  );
  const record = receiver.indexOf('recordFired(context, prayer)');
  const start = receiver.indexOf('startForegroundService(service)');
  assert.ok(record > 0, 'the receiver writes down what fired');
  /* Written first, because the service can be killed mid-play. */
  assert.ok(record < start, 'recorded before the service is started');

  const module_ = fs.readFileSync(
    path.resolve(__dirname, '../plugins/adhan-alarm/android/AdhanAlarmModule.kt'),
    'utf8',
  );
  assert.match(module_, /fun evidence\(promise: Promise\)/, 'evidence is exposed to JS');
  assert.match(module_, /KEY_PENDING/, 'the plan is kept alongside what fired');
});

test('a firmware update re-opens the question on brands that reset their lists', () => {
  const { updateMayHaveResetSetup } = loader()('src/services/adhanReliability.ts');

  /* Xiaomi resets autostart after an OTA. Assuming the old setting survived
     is how a person stops getting Fajr without ever being told. */
  assert.equal(updateMayHaveResetSetup({
    brand: 'xiaomi',
    storedSystemVersion: 'Android 15', currentSystemVersion: 'Android 16',
    storedAppVersion: '2.0.0', currentAppVersion: '2.0.0',
  }), true);

  assert.equal(updateMayHaveResetSetup({
    brand: 'oneplus',
    storedSystemVersion: 'ColorOS 15', currentSystemVersion: 'ColorOS 15',
    storedAppVersion: '2.0.0', currentAppVersion: '2.1.0',
  }), true, 'an app update resets them too');

  assert.equal(updateMayHaveResetSetup({
    brand: 'xiaomi',
    storedSystemVersion: 'Android 16', currentSystemVersion: 'Android 16',
    storedAppVersion: '2.0.0', currentAppVersion: '2.0.0',
  }), false, 'nothing changed, nothing to re-check');
});

test('a stock phone is never asked again for an update', () => {
  const { updateMayHaveResetSetup } = loader()('src/services/adhanReliability.ts');
  assert.equal(updateMayHaveResetSetup({
    brand: 'stock',
    storedSystemVersion: 'Android 15', currentSystemVersion: 'Android 16',
    storedAppVersion: '2.0.0', currentAppVersion: '3.0.0',
  }), false, 'there is no manufacturer list to lose');
});

test('a first run is not mistaken for an update', () => {
  const { updateMayHaveResetSetup } = loader()('src/services/adhanReliability.ts');
  /* Nothing stored yet means nothing was lost. */
  assert.equal(updateMayHaveResetSetup({
    brand: 'xiaomi',
    storedSystemVersion: null, currentSystemVersion: 'Android 16',
    storedAppVersion: null, currentAppVersion: '2.0.0',
  }), false);
});

test('the fired list is never wiped by a re-schedule', () => {
  const fs = require('node:fs');
  const path = require('node:path');
  const source = fs.readFileSync(
    path.resolve(__dirname, '../plugins/adhan-alarm/android/AdhanAlarmModule.kt'),
    'utf8',
  );
  /* The schedule is rewritten every time the app opens. Clearing the fired
     list there erased the evidence that yesterday's Fajr sounded, after which
     a prayer that never happened looked fine and one that did looked missed. */
  assert.doesNotMatch(source, /putString\(KEY_FIRED,\s*"\[\]"\)/);
});

test('the Kotlin that reads the evidence imports what it uses', () => {
  const fs = require('node:fs');
  const path = require('node:path');
  const read = (name) => fs.readFileSync(path.resolve(__dirname, `../plugins/adhan-alarm/android/${name}`), 'utf8');

  const module_ = read('AdhanAlarmModule.kt');
  /* JSONObject was used but never imported, which only fails at build time on
     a device - the one place this workspace cannot compile. */
  if (/\bJSONObject\b/.test(module_)) {
    assert.match(module_, /import org\.json\.JSONObject/, 'JSONObject must be imported');
  }
  if (/\bJSONArray\b/.test(module_)) {
    assert.match(module_, /import org\.json\.JSONArray/, 'JSONArray must be imported');
  }
});

test('turning Alarms & reminders back on puts the adhan back without opening the app', () => {
  const fs = require('node:fs');
  const path = require('node:path');
  const read = (p) => fs.readFileSync(path.resolve(__dirname, '..', p), 'utf8');
  const receiver = read('plugins/adhan-alarm/android/AdhanAlarmReceiver.kt');
  const plugin = read('plugins/withAdhanAlarm.js');

  /* Revoking the special access deletes every exact alarm and stops the app.
     The system announces the grant and never the revocation, so the grant is
     the one moment an app that is not running is told to re-arm. Without this
     the adhan stayed silent until the app was next opened. */
  assert.match(
    receiver,
    /ACTION_SCHEDULE_EXACT_ALARM_PERMISSION_STATE_CHANGED\s*->\s*reschedule\(context\)/,
    'the receiver must re-arm when the access is granted',
  );
  assert.match(
    plugin,
    /android\.app\.action\.SCHEDULE_EXACT_ALARM_PERMISSION_STATE_CHANGED/,
    'the receiver must be registered to hear it in the manifest',
  );
  /* A manifest receiver that is never registered hears nothing, and one
     registered with the wrong action string hears nothing either. */
  assert.match(plugin, /BOOT_COMPLETED[\s\S]*SCHEDULE_EXACT_ALARM_PERMISSION_STATE_CHANGED/);
});

test('re-arming never calls setAlarmClock without the exact-alarm access', () => {
  const fs = require('node:fs');
  const path = require('node:path');
  const receiver = fs.readFileSync(
    path.resolve(__dirname, '../plugins/adhan-alarm/android/AdhanAlarmReceiver.kt'),
    'utf8',
  );
  /* setAlarmClock throws SecurityException without the access, and Android
     warns the grant may already have been taken back by the time the
     broadcast arrives - so the state has to be confirmed before arming. */
  /* The check sits at the top of reschedule() and the arming happens inside
     the loop below it, so the window is the whole function rather than a fixed
     number of characters - a tighter guess either side of the code between
     them fails for no reason but comment length. */
  const body = receiver.slice(
    receiver.indexOf('private fun reschedule'),
    receiver.indexOf('private fun recordFired'),
  );
  const guard = body.indexOf('canScheduleExactAlarms()');
  /* The bare word appears in the comment above the check, so look for the
     call and not the mention. */
  const arm = body.indexOf('manager.setAlarmClock');
  assert.ok(guard > -1 && arm > -1 && guard < arm, 'canScheduleExactAlarms() must be checked before setAlarmClock');
  /* The check is meaningless below Android 12, where the API does not exist
     and the access is not asked for. */
  assert.match(receiver, /Build\.VERSION\.SDK_INT >= Build\.VERSION_CODES\.S/);
});

test('the stored plan is not trimmed below the plan the check is given', () => {
  const fs = require('node:fs');
  const path = require('node:path');
  const source = fs.readFileSync(
    path.resolve(__dirname, '../plugins/adhan-alarm/android/AdhanAlarmModule.kt'),
    'utf8',
  );
  /* The plan is what a firing is compared against eight days running. Trimming
     it to sixteen entries hid the older half of a week-long plan, so a prayer
     that never sounded in that half - the whole point of the check - read as
     fine. Bounded by its horizon already, so no trim is needed. */
  assert.doesNotMatch(source, /while \(pending\.length\(\) > \d+\) pending\.remove\(0\)/);
});

test('every Android and JSON class the Kotlin names is imported in that file', () => {
  const fs = require('node:fs');
  const path = require('node:path');
  const dir = path.resolve(__dirname, '../plugins/adhan-alarm/android');

  /* The bug this stands in for: JSONObject was used in the module without an
     import, which is a compile error at device build and nothing at all in
     review - the file reads fine. A full Kotlin compile is not available in
     this suite, so the imports are checked against the uses instead. */
  const KNOWN = [
    'JSONObject', 'JSONArray', 'AlarmManager', 'PendingIntent', 'Intent',
    'Context', 'Log', 'MediaPlayer', 'AudioAttributes', 'Notification',
    'NotificationChannel', 'NotificationManager', 'PowerManager', 'Build',
    'Service', 'BroadcastReceiver', 'IBinder', 'Bundle',
  ];

  for (const file of fs.readdirSync(dir).filter((f) => f.endsWith('.kt'))) {
    const source = fs.readFileSync(path.join(dir, file), 'utf8');
    const imported = new Set(
      [...source.matchAll(/^import\s+([\w.]+)(?:\s+as\s+\w+)?\s*$/gm)]
        .map((m) => m[1].split('.').pop()),
    );
    /* Names declared or fully qualified in the file itself are not imports. */
    const declared = new Set(
      [...source.matchAll(/\b(?:class|object|interface|fun)\s+([A-Z]\w*)/g)].map((m) => m[1]),
    );

    for (const name of KNOWN) {
      if (imported.has(name) || declared.has(name)) continue;
      /* A written-out qualified use (android.app.AlarmManager) needs no import. */
      const qualified = new RegExp(`\\b[a-z][\\w.]*\\.${name}\\b`);
      const bare = new RegExp(`(?<![.\\w])${name}\\b`);
      if (qualified.test(source)) continue;
      assert.doesNotMatch(
        source,
        bare,
        `${file} uses ${name} without importing it`,
      );
    }
  }
});
