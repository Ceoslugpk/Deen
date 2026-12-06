import { useCallback, useRef } from 'react';
import { useFocusEffect } from '@react-navigation/native';
import { createKeepAwake, shouldKeepAwake, type KeepAwakeController } from './keepAwake';

/**
 * Holds the screen on while a reading screen is the one in front of you.
 *
 * Scoped to focus rather than to mount, because a reader stays mounted while
 * another screen is pushed over it — settings, an ayah's tools, the audio
 * player. Keeping the display on for a screen nobody is looking at is a
 * battery cost with no reader behind it.
 *
 * Errors from the platform are swallowed on purpose. This is a comfort, not a
 * feature anybody asked for by pressing something: a device that refuses the
 * flag should read exactly as it did before, not show an error.
 */
export function useKeepScreenAwake(enabled: boolean): () => void {
  /* One controller per focused visit. The id is what keeps two readers from
     releasing each other's hold, so it is created fresh each time focus is
     taken and never reused. */
  const visitRef = useRef(0);
  /* Held outside the focus callback so a scroll can reach it. A no-op until a
     focus has created one, so the caller never has to check. */
  const controllerRef = useRef<KeepAwakeController | null>(null);
  const touch = useCallback(() => {
    controllerRef.current?.touch();
  }, []);

  useFocusEffect(
    useCallback(() => {
      if (!enabled) {
        controllerRef.current = null;
        return undefined;
      }

      visitRef.current += 1;
      const controller: KeepAwakeController = createKeepAwake({
        visitId: String(visitRef.current),
        wake: {
          activate: (tag) => {
            try {
              // Loaded lazily so a build without the module still runs.
              // eslint-disable-next-line @typescript-eslint/no-var-requires
              const { activateKeepAwakeAsync } = require('expo-keep-awake');
              void Promise.resolve(activateKeepAwakeAsync(tag)).catch(() => {});
            } catch {
              /* No keep-awake on this platform: nothing to do. */
            }
          },
          deactivate: (tag) => {
            try {
              const { deactivateKeepAwake } = require('expo-keep-awake');
              void Promise.resolve(deactivateKeepAwake(tag)).catch(() => {});
            } catch {
              /* Nothing was held. */
            }
          },
        },
      });

      /* A page is in front of somebody the moment it opens, so the hold is
         taken straight away rather than waiting for the first scroll. */
      controller.touch();

      controllerRef.current = controller;
      return () => {
        controllerRef.current = null;
        controller.release();
      };
    }, [enabled]),
  );

  return touch;
}

/**
 * The same hold, driven by the reader's own preference.
 *
 * Kept here so each reading screen adds one line rather than repeating the
 * preference lookup, which is where the screens would start to disagree about
 * what "on" means.
 */
export function useReaderKeepAwake(
  preferences: { keepScreenAwake?: boolean } | null | undefined,
): () => void {
  return useKeepScreenAwake(shouldKeepAwake(preferences));
}
