import {useCallback, useEffect, useRef, useState} from 'react';
import {registerSW} from 'virtual:pwa-register';

const UPDATE_CHECK_INTERVAL_MS = 30 * 60 * 1000; // Check every 30 minutes

export function useAppUpdate() {
  const [updateAvailable, setUpdateAvailable] = useState(false);
  const [updating, setUpdating] = useState(false);
  const updateSWRef = useRef<((reloadPage?: boolean) => Promise<void>) | null>(null);

  useEffect(() => {
    let cleanupListeners: (() => void) | undefined;

    const updateSW = registerSW({
      immediate: true,
      onNeedRefresh() {
        setUpdateAvailable(true);
      },
      onRegisteredSW(_swUrl, registration) {
        if (!registration) return;

        if (registration.waiting) {
          setUpdateAvailable(true);
        }

        const checkForUpdate = () => {
          if (typeof navigator !== 'undefined' && !navigator.onLine) return;
          void registration.update().catch(() => {});
        };

        const handleVisibility = () => {
          if (document.visibilityState === 'visible') {
            checkForUpdate();
          }
        };

        const intervalId = window.setInterval(checkForUpdate, UPDATE_CHECK_INTERVAL_MS);
        document.addEventListener('visibilitychange', handleVisibility);
        window.addEventListener('online', checkForUpdate);

        // Trigger one check soon after app launch for installed PWAs
        window.setTimeout(checkForUpdate, 3000);

        cleanupListeners = () => {
          window.clearInterval(intervalId);
          document.removeEventListener('visibilitychange', handleVisibility);
          window.removeEventListener('online', checkForUpdate);
        };
      },
    });

    updateSWRef.current = updateSW;

    return () => {
      cleanupListeners?.();
    };
  }, []);

  const applyUpdate = useCallback(async (onBeforeRefresh?: () => Promise<void> | void) => {
    setUpdating(true);
    try {
      await onBeforeRefresh?.();
    } catch {
      // Proceed with reload even if flush fails silently
    }
    if (updateSWRef.current) {
      try {
        await updateSWRef.current(true);
        return;
      } catch {
        // Fallback to hard reload below
      }
    }
    window.location.reload();
  }, []);

  return {
    updateAvailable,
    updating,
    applyUpdate,
  };
}
