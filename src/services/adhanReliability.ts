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
export type Brand =
  | 'xiaomi'
  | 'oneplus'
  | 'oppo'
  | 'vivo'
  | 'huawei'
  | 'samsung'
  | 'meizu'
  | 'asus'
  | 'sony'
  | 'motorola'
  | 'lenovo'
  | 'transsion'
  | 'stock';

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
  /* OnePlus is deliberately kept apart from OPPO and realme. It runs ColorOS
     underneath now, but it still ships its own manager package - oneplus -
     with a ChainLaunch screen, so folding it in with ColorOS would send those
     users to an activity their phone answers with "not found". */
  if (/oneplus/.test(value)) return 'oneplus';
  /* realme always ran ColorOS; it shares OPPO's security centre. */
  if (/(oppo|realme)/.test(value)) return 'oppo';
  if (/(vivo|iqoo)/.test(value)) return 'vivo';
  if (/samsung/.test(value)) return 'samsung';
  if (/meizu/.test(value)) return 'meizu';
  if (/asus/.test(value)) return 'asus';
  if (/sony/.test(value)) return 'sony';
  if (/motorola/.test(value)) return 'motorola';
  if (/(lenovo|letv)/.test(value)) return 'lenovo';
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
  oneplus: {
    label: 'OnePlus',
    /* Its own package and its own screen name - ChainLaunch - which is not
       the ColorOS startup activity despite the shared foundation. */
    targets: [
      { packageName: 'com.oneplus.security', className: 'com.oneplus.security.chainlaunch.view.ChainLaunchAppListActivity' },
    ],
    steps: [
      'Allow background activity for this app.',
      'Turn Auto-launch on for it.',
      'Open Recents, hold this app\'s card, and lock it.',
    ],
    alarmFrequencySensitive: false,
  },
  samsung: {
    label: 'Samsung',
    targets: [
      { packageName: 'com.samsung.android.lool', className: 'com.samsung.android.sm.ui.battery.BatteryActivity' },
      { packageName: 'com.samsung.android.lool', className: 'com.samsung.android.sm.battery.ui.BatteryActivity' },
      /* The China-firmware build uses a different package entirely. */
      { packageName: 'com.samsung.android.sm_cn', className: 'com.samsung.android.sm.ui.battery.BatteryActivity' },
    ],
    steps: [
      'Set this app\'s battery usage to "Unrestricted".',
      'Turn off "Put unused apps to sleep".',
    ],
    alarmFrequencySensitive: false,
  },
  meizu: {
    label: 'Meizu',
    /* Flyme is rated among the most aggressive, alongside Huawei. */
    targets: [
      { packageName: 'com.meizu.safe', className: 'com.meizu.safe.permission.SmartBGActivity' },
    ],
    steps: [
      'Allow this app to run in the background in the phone manager.',
      'Turn off any power saving that applies to it.',
    ],
    alarmFrequencySensitive: true,
  },
  asus: {
    label: 'Asus',
    targets: [
      { packageName: 'com.asus.mobilemanager', className: 'com.asus.mobilemanager.autostart.AutoStartActivity' },
      { packageName: 'com.asus.mobilemanager', className: 'com.asus.mobilemanager.powersaver.PowerSaverSettings' },
    ],
    steps: [
      'Turn Auto-start on for this app.',
      'Set its power saving to unrestricted.',
    ],
    alarmFrequencySensitive: false,
  },
  sony: {
    label: 'Sony',
    /* Stamina is milder than the Chinese ROMs but still suspends apps. */
    targets: [],
    steps: [
      'Set this app\'s battery usage to "Unrestricted".',
      'Add it to the Stamina exceptions.',
    ],
    alarmFrequencySensitive: false,
  },
  motorola: {
    label: 'Motorola',
    targets: [],
    steps: [
      'Set this app\'s battery usage to "Unrestricted".',
      'Turn off battery optimisation for it.',
    ],
    alarmFrequencySensitive: false,
  },
  lenovo: {
    label: 'Lenovo',
    targets: [
      { packageName: 'com.lenovo.powersetting', className: 'com.lenovo.powersetting.PowerSettingActivity' },
    ],
    steps: [
      'Turn auto-start on for this app.',
      'Set its power saving to unrestricted.',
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

/**
 * Whether this phone's own manager watches how often an app wakes the system.
 *
 * Huawei and Honor count alarm-clock alarms and flag an app that sets them
 * often, which for a prayer app is unavoidable in principle and avoidable in
 * degree: a week of them at once is the shape that gets an app cancelled, so
 * the plan is shortened on exactly those phones. Read here for the same reason
 * as the brand - the scheduling code should not reach for the device API.
 */
export function planHorizonSafe(): boolean {
  try {
    return guidanceFor(currentBrandForUi()).alarmFrequencySensitive;
  } catch {
    return false;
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

/* ---------------------------------------------------------------------------
 * Did the adhan actually happen?
 *
 * Nothing above the platform reports a manufacturer's kill: no callback, no
 * broadcast, no log entry. The alarm receiver on the native side writes down
 * each prayer it saw fire, and the schedule writes down each prayer it planned.
 * Comparing the two is the only evidence available - and it is enough, because
 * a prayer that was planned, is now past, and has no firing to show for it did
 * not sound.
 * ------------------------------------------------------------------------- */

export type PrayerMoment = { prayer: string; at: number };

/** How late a firing may be recorded and still count as that prayer. */
const LATE_WINDOW_MS = 60 * 60 * 1000;

/**
 * Prayer times that passed without firing.
 *
 * Deliberately forgiving about lateness: an alarm can be a few minutes late on
 * a busy phone and still have done its job. Only a prayer with no firing at
 * all, once it is an hour past, is called missed.
 */
export function missedAdhans(options: {
  pending: PrayerMoment[];
  fired: PrayerMoment[];
  now: number;
}): PrayerMoment[] {
  const { pending, fired, now } = options;
  return pending.filter((moment) => {
    if (moment.at > now - LATE_WINDOW_MS) return false;
    return !fired.some(
      (entry) =>
        entry.prayer === moment.prayer &&
        Math.abs(entry.at - moment.at) <= LATE_WINDOW_MS,
    );
  });
}

/**
 * Whether a missed prayer is worth telling someone about.
 *
 * One missed adhan is worth a mention. A pattern of them - which is what a
 * manufacturer's power manager produces - is worth saying plainly. Returning
 * a count rather than a boolean lets the screen choose the sentence, and keeps
 * the decision out of the UI.
 */
export function adhanHealth(missed: PrayerMoment[]): 'fine' | 'one' | 'pattern' {
  if (missed.length === 0) return 'fine';
  return missed.length === 1 ? 'one' : 'pattern';
}

/**
 * Whether a firmware or app update may have quietly undone the setup.
 *
 * Xiaomi, OnePlus, Samsung and others reset autostart and battery allowlists
 * after an over-the-air update, without telling anyone. Nothing can query the
 * manufacturer's list, so the honest move is to notice the version changed and
 * ask the person to check the switches again rather than assume they survived.
 */
export function updateMayHaveResetSetup(options: {
  brand: Brand;
  storedSystemVersion: string | null;
  currentSystemVersion: string;
  storedAppVersion: string | null;
  currentAppVersion: string;
}): boolean {
  if (options.brand === 'stock') return false;
  const systemChanged =
    options.storedSystemVersion !== null && options.storedSystemVersion !== options.currentSystemVersion;
  const appChanged =
    options.storedAppVersion !== null && options.storedAppVersion !== options.currentAppVersion;
  return systemChanged || appChanged;
}
