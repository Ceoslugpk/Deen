import { Platform } from 'react-native';

/**
 * What each phone brand does to an app in the background, and how to get out.
 *
 * The Android code is not the problem. `setAlarmClock` already fires through
 * Doze, and the alarms are re-armed after a reboot. What breaks the adhan is a
 * second power manager each manufacturer puts on top of Android - MIUI,
 * ColorOS, OriginOS, EMUI, One UI - which stops the app outright and has no
 * API, no query, and no broadcast to tell you it happened.
 *
 * Two things follow, and they shape everything here:
 *
 *   1. The only lever is the person holding the phone. So the app has to open
 *      the right screen and name the right switches. The generic Android
 *      battery screen is the wrong screen on every one of these brands, and
 *      flipping it changes nothing.
 *
 *   2. These activity names are undocumented and change between firmware
 *      versions. Every one has to be tried and may fail, which is why nothing
 *      here is allowed to throw or to block a single thing.
 */

/** Brands whose power manager is known to stop background work. */
export type Brand = 'xiaomi' | 'oppo' | 'vivo' | 'huawei' | 'samsung' | 'transsion' | 'stock';

export type IntentTarget = {
  /** The manufacturer's manager app. */
  packageName: string;
  /** The activity inside it. Not documented, and not stable across versions. */
  className: string;
};

export type BrandGuidance = {
  brand: Brand;
  /** Human name, for the sentence "your Xiaomi needs...". */
  label: string;
  /**
   * Screens to try, most likely first. Older ROMs keep older activities, so
   * the list is a sequence rather than one guess.
   */
  targets: IntentTarget[];
  /**
   * The switches that must all be set. Most brands need more than one, and
   * setting only the obvious one is why people still miss Fajr.
   */
  steps: string[];
  /**
   * True where the brand penalises frequent exact alarms. More alarms here is
   * actively worse: the phone classifies the app as a battery offender.
   */
  alarmFrequencySensitive: boolean;
};

/**
 * Reads the manufacturer as Android reports it, and folds the many names each
 * company uses into the handful of behaviours that actually differ.
 */
export function brandOf(manufacturer: string | null | undefined, brand?: string | null): Brand {
  const value = `${manufacturer || ''} ${brand || ''}`.toLowerCase();
  if (!value.trim()) return 'stock';

  /* Xiaomi ships under three marques, all on the same security centre. */
  if (/(xiaomi|redmi|poco)/.test(value)) return 'xiaomi';
  /* Honor split from Huawei but keeps the same system manager lineage. */
  if (/(huawei|honor)/.test(value)) return 'huawei';
  /* OnePlus runs ColorOS now; realme always did. */
  if (/(oppo|realme|oneplus)/.test(value)) return 'oppo';
  if (/(vivo|iqoo)/.test(value)) return 'vivo';
  if (/samsung/.test(value)) return 'samsung';
  /* The group behind Tecno, Infinix and itel. */
  if (/(tecno|infinix|itel)/.test(value)) return 'transsion';
  return 'stock';
}

const GUIDANCE: Record<Brand, Omit<BrandGuidance, 'brand'>> = {
  xiaomi: {
    label: 'Xiaomi, Redmi or POCO',
    targets: [
      { packageName: 'com.miui.securitycenter', className: 'com.miui.permcenter.autostart.AutoStartManagementActivity' },
    ],
    /* Three separate switches, and the third is the one everybody misses. */
    steps: [
      'Turn Autostart on for this app.',
      'Set its battery saver to "No restrictions".',
      'Open Recents, hold this app\'s card, and lock it.',
    ],
    alarmFrequencySensitive: false,
  },
  oppo: {
    label: 'OPPO, realme or OnePlus',
    targets: [
      { packageName: 'com.coloros.safecenter', className: 'com.coloros.safecenter.permission.startup.StartupAppListActivity' },
      { packageName: 'com.coloros.safecenter', className: 'com.coloros.safecenter.startupapp.StartupAppListActivity' },
      { packageName: 'com.oppo.safe', className: 'com.oppo.safe.permission.startup.StartupAppListActivity' },
    ],
    steps: [
      'Turn Auto-launch on for this app.',
      'Allow background activity for it.',
      'Turn off "Sleep standby optimisation" - it freezes apps at night, which is when Fajr is due.',
    ],
    alarmFrequencySensitive: false,
  },
  vivo: {
    label: 'vivo or iQOO',
    targets: [
      { packageName: 'com.vivo.permissionmanager', className: 'com.vivo.permissionmanager.activity.BgStartUpManagerActivity' },
      { packageName: 'com.iqoo.secure', className: 'com.iqoo.secure.ui.phoneoptimize.AddWhiteListActivity' },
      { packageName: 'com.iqoo.secure', className: 'com.iqoo.secure.ui.phoneoptimize.BgStartUpManager' },
    ],
    steps: [
      'Allow this app under "High background power consumption".',
      'Turn Autostart on for it.',
    ],
    alarmFrequencySensitive: false,
  },
  huawei: {
    label: 'Huawei or Honor',
    targets: [
      { packageName: 'com.huawei.systemmanager', className: 'com.huawei.systemmanager.startupmgr.ui.StartupNormalAppListActivity' },
      { packageName: 'com.huawei.systemmanager', className: 'com.huawei.systemmanager.optimize.process.ProtectActivity' },
    ],
    steps: [
      'Open App launch and take this app off "Manage automatically".',
      'Then turn on auto-launch, secondary launch and run in background by hand.',
    ],
    /* PowerGenie counts exact alarms and punishes frequent ones. */
    alarmFrequencySensitive: true,
  },
  samsung: {
    label: 'Samsung',
    targets: [],
    steps: [
      'Set this app\'s battery usage to "Unrestricted".',
      'Turn off "Put unused apps to sleep".',
    ],
    alarmFrequencySensitive: false,
  },
  transsion: {
    label: 'Tecno, Infinix or itel',
    targets: [],
    steps: [
      'Allow this app to start automatically in the phone\'s manager app.',
      'Set its battery use to unrestricted.',
    ],
    alarmFrequencySensitive: false,
  },
  stock: {
    label: 'this phone',
    targets: [],
    steps: [
      'Set this app\'s battery usage to "Unrestricted".',
    ],
    alarmFrequencySensitive: false,
  },
};

/** Everything the screen needs to explain, for one brand. */
export function guidanceFor(brand: Brand): BrandGuidance {
  return { brand, ...GUIDANCE[brand] };
}

/**
 * The brand, read here rather than in the screen.
 *
 * Kept behind this name so the screen imports one module instead of reaching
 * for the device API itself, which keeps the UI testable without a phone.
 */
export function currentBrandForUi(): Brand {
  try {
    // eslint-disable-next-line @typescript-eslint/no-var-requires
    const Device = require('expo-device');
    return brandOf(Device?.manufacturer, Device?.brand);
  } catch {
    return 'stock';
  }
}

/** True when this brand's own manager will stop us regardless of Doze. */
export function needsOemSetup(brand: Brand): boolean {
  return brand !== 'stock';
}

/**
 * Whether a prayer can be trusted to fire right now.
 *
 * Deliberately pessimistic: on a brand with its own manager, being exempt from
 * Android's Doze is not enough, because the manufacturer's layer is separate
 * and can be switched off independently. Saying "fine" here would be the same
 * mistake the existing code makes.
 */
export function adhanTrustworthy(options: {
  brand: Brand;
  dozeExempt: boolean;
  oemSetupConfirmed: boolean;
}): boolean {
  if (Platform.OS !== 'android') return true;
  if (!options.dozeExempt) return false;
  if (needsOemSetup(options.brand) && !options.oemSetupConfirmed) return false;
  return true;
}
