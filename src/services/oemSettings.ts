import { Platform } from 'react-native';
import * as IntentLauncher from 'expo-intent-launcher';
import * as Device from 'expo-device';
import { ActivityAction } from 'expo-intent-launcher';
import { brandOf, guidanceFor, type Brand } from './adhanReliability';

/**
 * Opens the manufacturer's own app-settings screen.
 *
 * There is no `Settings.ACTION_AUTOSTART`. Each manufacturer keeps its list
 * inside a private activity with a name that is undocumented, differs between
 * brands that share a ROM, and changes between firmware versions. The only
 * approach available is to hold a list, try each candidate in turn, and check
 * whether the device can actually resolve it before launching.
 *
 * Every step is best-effort. An activity that existed on MIUI 12 may be gone
 * on MIUI 14, and a launch that throws must not take a screen down with it.
 */

/** The brand this phone reports. Never throws: an unknown device is 'stock'. */
export function currentBrand(): Brand {
  try {
    return brandOf(Device.manufacturer, (Device as any).brand);
  } catch {
    return 'stock';
  }
}

/**
 * Try each known screen for this brand, most likely first.
 *
 * Returns the one that opened, or null when none of them resolved - which is
 * not a failure to report to the reader, just a reason to show the written
 * steps instead of a button.
 */
export async function openOemSettings(brand: Brand = currentBrand()): Promise<boolean> {
  if (Platform.OS !== 'android') return false;

  for (const target of guidanceFor(brand).targets) {
    try {
      await IntentLauncher.startActivityAsync('android.intent.action.MAIN', {
        packageName: target.packageName,
        className: target.className,
        flags: 0x10000000, // FLAG_ACTIVITY_NEW_TASK
      });
      return true;
    } catch {
      /* This ROM does not have that activity. Try the next one. */
    }
  }
  return false;
}

/**
 * The fallback that always works: this app's own details screen.
 *
 * On a brand with no known manager activity - and on any device where every
 * candidate above failed - the person can still reach the settings from here.
 * An entry that sometimes does nothing reads as a broken app, so there is
 * always somewhere to land.
 */
export async function openAppSettings(): Promise<boolean> {
  if (Platform.OS !== 'android') return false;
  try {
    await IntentLauncher.startActivityAsync(ActivityAction.APPLICATION_DETAILS_SETTINGS as any, {
      data: 'package:com.qashi.islamic',
    } as any);
    return true;
  } catch {
    return false;
  }
}

/**
 * Open the best screen available for this phone.
 *
 * Tries the manufacturer's manager first, then the app's own settings page.
 * Returns whether anything opened, so the caller can say so honestly rather
 * than showing a button that quietly did nothing.
 */
export async function openReliabilitySettings(brand: Brand = currentBrand()): Promise<boolean> {
  if (await openOemSettings(brand)) return true;
  return openAppSettings();
}
