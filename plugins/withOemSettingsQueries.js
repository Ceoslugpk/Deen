const { withAndroidManifest } = require('expo/config-plugins');

/**
 * Makes each manufacturer's manager package visible to this app.
 *
 * Since Android 11, an app cannot even *see* another package unless it says so.
 * The phone-manager apps below belong to other vendors, so without this list a
 * launch of their settings screen is refused before it is attempted - and it
 * fails the same way on every ROM, which makes it look like the activity name
 * was wrong rather than that we were never allowed to look.
 *
 * `expo-intent-launcher` ships an empty manifest, so nothing declares this for
 * us. Every entry here is the package named in `adhanReliability.ts`; if one is
 * added there it has to be added here too, which is what the test checks.
 */
const MANAGER_PACKAGES = [
  'com.miui.securitycenter',      // Xiaomi, Redmi, POCO
  'com.oneplus.security',         // OnePlus
  'com.coloros.safecenter',       // OPPO, realme
  'com.oppo.safe',                // OPPO, older ColorOS
  'com.vivo.permissionmanager',   // vivo
  'com.iqoo.secure',              // vivo, iQOO
  'com.huawei.systemmanager',     // Huawei, Honor
  'com.samsung.android.lool',     // Samsung
  'com.samsung.android.sm_cn',    // Samsung, China firmware
  'com.meizu.safe',               // Meizu
  'com.asus.mobilemanager',       // Asus
  'com.lenovo.powersetting',      // Lenovo
];

module.exports = function withOemSettingsQueries(config) {
  return withAndroidManifest(config, (c) => {
    const manifest = c.modResults;
    if (!Array.isArray(manifest.manifest.queries)) manifest.manifest.queries = [];

    /* One <queries> block holding every package. Android allows several, but a
       single block is easier to check and cannot half-apply. */
    let block = manifest.manifest.queries.find((entry) => Array.isArray(entry.package));
    if (!block) {
      block = { package: [] };
      manifest.manifest.queries.push(block);
    }
    for (const name of MANAGER_PACKAGES) {
      const present = block.package.some((entry) => entry?.$?.['android:name'] === name);
      if (!present) block.package.push({ $: { 'android:name': name } });
    }
    return c;
  });
};

module.exports.MANAGER_PACKAGES = MANAGER_PACKAGES;
