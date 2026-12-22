import type {User} from 'firebase/auth';
import {useCallback, useEffect, useRef, useState} from 'react';
import {isOfflineLikeError} from '../firebase/config';
import {
  clearAttemptState,
  clearUnlockToken,
  createPasscodeGateInCloud,
  fetchPasscodeGateFromCloud,
  isUnlockTokenValid,
  loadAttemptState,
  loadCachedPasscodeConfig,
  loadLockedAtTimestamp,
  loadRememberPreference,
  LOCKOUT_DURATION_MS,
  MAX_WRONG_ATTEMPTS,
  saveAttemptState,
  saveLockedAtTimestamp,
  saveRememberPreference,
  saveUnlockToken,
  subscribeToPasscodeGate,
  updatePasscodeGateInCloud,
  type PasscodeGateConfig,
  type RememberDurationChoice,
} from '../firebase/passcodeService';
import {
  hashPasscode,
  validatePasscodeFormat,
  verifyPasscode,
} from '../utils/passcodeCrypto';

export type PasscodeGateStatus =
  | 'loading'
  | 'offline-no-cache'
  | 'needs-setup'
  | 'locked'
  | 'unlocked';

export interface PasscodeActionResult {
  ok: boolean;
  error?: string;
}

interface UsePasscodeGateOptions {
  isOnline: boolean;
  onUnlockAfterLock: (lockedDurationMs: number) => void;
}

export function usePasscodeGate({
  isOnline,
  onUnlockAfterLock,
}: UsePasscodeGateOptions) {
  const [status, setStatus] = useState<PasscodeGateStatus>('loading');
  const [config, setConfig] = useState<PasscodeGateConfig | null>(null);
  const [rememberChoice, setRememberChoiceState] = useState<RememberDurationChoice>(() =>
    loadRememberPreference()
  );
  const [failedAttempts, setFailedAttempts] = useState<number>(
    () => loadAttemptState().failedAttempts
  );
  const [lockoutUntil, setLockoutUntil] = useState<number>(() => {
    const saved = loadAttemptState().lockoutUntil;
    return saved > Date.now() ? saved : 0;
  });
  const [nowMs, setNowMs] = useState(() => Date.now());
  const [busy, setBusy] = useState(false);

  const configRef = useRef<PasscodeGateConfig | null>(null);
  configRef.current = config;
  const statusRef = useRef<PasscodeGateStatus>('loading');
  statusRef.current = status;
  const onUnlockAfterLockRef = useRef(onUnlockAfterLock);
  onUnlockAfterLockRef.current = onUnlockAfterLock;

  const markLockedNow = useCallback((preserveExisting = true) => {
    if (!preserveExisting || loadLockedAtTimestamp() === null) {
      saveLockedAtTimestamp(Date.now());
    }
    setStatus('locked');
  }, []);

  const markUnlockedNow = useCallback(
    (nextConfig: PasscodeGateConfig, choice: RememberDurationChoice) => {
      saveRememberPreference(choice);
      setRememberChoiceState(choice);
      saveUnlockToken(nextConfig, choice);
      clearAttemptState();
      setFailedAttempts(0);
      setLockoutUntil(0);

      const lockedAt = loadLockedAtTimestamp();
      saveLockedAtTimestamp(null);
      const lockedDurationMs = lockedAt ? Math.max(0, Date.now() - lockedAt) : 0;
      setStatus('unlocked');
      if (lockedDurationMs > 0) {
        onUnlockAfterLockRef.current(lockedDurationMs);
      }
    },
    []
  );

  // Live 1-second tick only while rate-limit lockout is active
  useEffect(() => {
    if (lockoutUntil <= Date.now()) return;
    const id = window.setInterval(() => {
      const now = Date.now();
      setNowMs(now);
      if (now >= lockoutUntil) {
        setLockoutUntil(0);
        setFailedAttempts(0);
        saveAttemptState({failedAttempts: 0, lockoutUntil: 0});
      }
    }, 500);
    return () => window.clearInterval(id);
  }, [lockoutUntil]);

  const loadGate = useCallback(async () => {
    const cached = loadCachedPasscodeConfig();
    if (cached) {
      configRef.current = cached;
      setConfig(cached);
      if (isUnlockTokenValid(cached)) {
        saveLockedAtTimestamp(null);
        setStatus('unlocked');
      } else {
        markLockedNow(true);
      }
    } else {
      setStatus('loading');
    }

    try {
      const remote = await fetchPasscodeGateFromCloud();
      if (remote) {
        configRef.current = remote;
        setConfig(remote);
        // If passcode changed on another device, revoke stale local unlock token
        if (cached && (remote.version !== cached.version || remote.salt !== cached.salt)) {
          clearUnlockToken();
          markLockedNow(true);
        } else if (!cached) {
          if (isUnlockTokenValid(remote)) {
            saveLockedAtTimestamp(null);
            setStatus('unlocked');
          } else {
            markLockedNow(true);
          }
        }
      } else if (!cached) {
        setStatus('needs-setup');
      }
    } catch (error) {
      if (!cached) {
        if (isOfflineLikeError(error)) {
          setStatus('offline-no-cache');
        } else {
          // If Firestore is temporarily unreachable, fail closed instead of bypassing the gate
          setStatus('offline-no-cache');
        }
      }
    }
  }, [markLockedNow]);

  useEffect(() => {
    void loadGate();
  }, [loadGate]);

  // Keep cached passcode hash in sync while online so rotating the passcode locks other tabs/devices
  useEffect(() => {
    if (!isOnline || status === 'loading' || status === 'offline-no-cache') return;

    const unsubscribe = subscribeToPasscodeGate(
      (remote) => {
        if (!remote) {
          if (!configRef.current && statusRef.current !== 'unlocked') {
            setStatus('needs-setup');
          }
          return;
        }
        const prev = configRef.current;
        configRef.current = remote;
        setConfig(remote);
        if (prev && (remote.version !== prev.version || remote.salt !== prev.salt)) {
          if (!isUnlockTokenValid(remote)) {
            clearUnlockToken();
            markLockedNow(true);
          }
        } else if (!prev && statusRef.current === 'needs-setup') {
          markLockedNow(true);
        }
      },
      () => {
        // Offline or transient read error — continue safely with cached verifier
      }
    );

    return () => unsubscribe();
  }, [isOnline, status, markLockedNow]);

  const lockoutRemainingSec =
    lockoutUntil > nowMs ? Math.max(1, Math.ceil((lockoutUntil - nowMs) / 1000)) : 0;

  const recordWrongAttempt = useCallback((): PasscodeActionResult => {
    const nextAttempts = failedAttempts + 1;
    if (nextAttempts >= MAX_WRONG_ATTEMPTS) {
      const until = Date.now() + LOCKOUT_DURATION_MS;
      setFailedAttempts(0);
      setLockoutUntil(until);
      setNowMs(Date.now());
      saveAttemptState({failedAttempts: 0, lockoutUntil: until});
      return {
        ok: false,
        error: 'Too many wrong attempts. Please wait 1 minute before trying again.',
      };
    }
    setFailedAttempts(nextAttempts);
    saveAttemptState({failedAttempts: nextAttempts, lockoutUntil: 0});
    const remaining = MAX_WRONG_ATTEMPTS - nextAttempts;
    return {
      ok: false,
      error: `Wrong passcode. ${remaining} ${remaining === 1 ? 'attempt' : 'attempts'} left before a 1-minute wait.`,
    };
  }, [failedAttempts]);

  const unlock = useCallback(
    async (
      passcode: string,
      choice: RememberDurationChoice
    ): Promise<PasscodeActionResult> => {
      const current = configRef.current;
      if (!current) {
        return {ok: false, error: 'Passcode lock is not loaded yet.'};
      }
      if (lockoutUntil > Date.now()) {
        return {
          ok: false,
          error: 'Too many wrong attempts. Please wait 1 minute before trying again.',
        };
      }
      if (!passcode) {
        return {ok: false, error: 'Enter the passcode.'};
      }

      setBusy(true);
      try {
        const matches = await verifyPasscode(passcode, current);
        if (!matches) {
          return recordWrongAttempt();
        }
        markUnlockedNow(current, choice);
        return {ok: true};
      } catch {
        return {ok: false, error: 'Could not check passcode on this device.'};
      } finally {
        setBusy(false);
      }
    },
    [lockoutUntil, markUnlockedNow, recordWrongAttempt]
  );

  const setupPasscode = useCallback(
    async (
      signedInUser: User | null,
      passcode: string,
      confirmPasscode: string,
      choice: RememberDurationChoice
    ): Promise<PasscodeActionResult> => {
      if (!signedInUser) {
        return {ok: false, error: 'Sign in with Google first to set the passcode.'};
      }
      if (!signedInUser.emailVerified) {
        return {ok: false, error: 'Your Google account email must be verified.'};
      }
      const formatErr = validatePasscodeFormat(passcode);
      if (formatErr) return {ok: false, error: formatErr};
      if (passcode !== confirmPasscode) {
        return {ok: false, error: 'Passcodes do not match.'};
      }

      setBusy(true);
      try {
        // Re-check remotely so we never try to overwrite if someone else already claimed setup
        const existing = await fetchPasscodeGateFromCloud();
        if (existing) {
          configRef.current = existing;
          setConfig(existing);
          markLockedNow(true);
          return {
            ok: false,
            error: 'A passcode was already set. Please enter it to unlock.',
          };
        }

        const derived = await hashPasscode(passcode);
        const created = await createPasscodeGateInCloud(signedInUser.uid, derived);
        configRef.current = created;
        setConfig(created);
        markUnlockedNow(created, choice);
        return {ok: true};
      } catch (error) {
        if (isOfflineLikeError(error)) {
          return {
            ok: false,
            error: 'Connect to the internet to save the initial passcode.',
          };
        }
        return {ok: false, error: 'Could not save passcode right now. Try again.'};
      } finally {
        setBusy(false);
      }
    },
    [markLockedNow, markUnlockedNow]
  );

  const changePasscode = useCallback(
    async (
      signedInUser: User | null,
      currentPasscode: string,
      newPasscode: string,
      confirmPasscode: string
    ): Promise<PasscodeActionResult> => {
      const currentConfig = configRef.current;
      if (!currentConfig) {
        return {ok: false, error: 'No passcode is configured yet.'};
      }
      if (!signedInUser || signedInUser.uid !== currentConfig.ownerUid) {
        return {
          ok: false,
          error: 'Only the owner Google account that set the passcode can change it.',
        };
      }
      if (lockoutUntil > Date.now()) {
        return {
          ok: false,
          error: 'Too many wrong attempts. Please wait 1 minute before trying again.',
        };
      }

      const formatErr = validatePasscodeFormat(newPasscode);
      if (formatErr) return {ok: false, error: formatErr};
      if (newPasscode !== confirmPasscode) {
        return {ok: false, error: 'New passcodes do not match.'};
      }

      setBusy(true);
      try {
        const matches = await verifyPasscode(currentPasscode, currentConfig);
        if (!matches) {
          return recordWrongAttempt();
        }
        const derived = await hashPasscode(newPasscode);
        const updated = await updatePasscodeGateInCloud(currentConfig, derived);
        configRef.current = updated;
        setConfig(updated);
        saveUnlockToken(updated, rememberChoice);
        clearAttemptState();
        setFailedAttempts(0);
        setLockoutUntil(0);
        return {ok: true};
      } catch (error) {
        if (isOfflineLikeError(error)) {
          return {
            ok: false,
            error: 'Connect to the internet to update the passcode.',
          };
        }
        return {ok: false, error: 'Could not update passcode right now. Try again.'};
      } finally {
        setBusy(false);
      }
    },
    [lockoutUntil, recordWrongAttempt, rememberChoice]
  );

  const resetPasscodeAsOwner = useCallback(
    async (
      signedInUser: User | null,
      newPasscode: string,
      confirmPasscode: string,
      choice: RememberDurationChoice
    ): Promise<PasscodeActionResult> => {
      const currentConfig = configRef.current;
      if (!currentConfig) {
        return {ok: false, error: 'No passcode is configured yet.'};
      }
      if (!signedInUser || signedInUser.uid !== currentConfig.ownerUid) {
        return {
          ok: false,
          error: 'Only the owner Google account that set the passcode can reset it.',
        };
      }
      if (!signedInUser.emailVerified) {
        return {ok: false, error: 'Your Google account email must be verified.'};
      }

      const formatErr = validatePasscodeFormat(newPasscode);
      if (formatErr) return {ok: false, error: formatErr};
      if (newPasscode !== confirmPasscode) {
        return {ok: false, error: 'New passcodes do not match.'};
      }

      setBusy(true);
      try {
        const latest = (await fetchPasscodeGateFromCloud()) ?? currentConfig;
        const derived = await hashPasscode(newPasscode);
        const updated = await updatePasscodeGateInCloud(latest, derived);
        configRef.current = updated;
        setConfig(updated);
        markUnlockedNow(updated, choice);
        return {ok: true};
      } catch (error) {
        if (isOfflineLikeError(error)) {
          return {
            ok: false,
            error: 'Connect to the internet to reset the passcode.',
          };
        }
        return {ok: false, error: 'Could not reset passcode right now. Try again.'};
      } finally {
        setBusy(false);
      }
    },
    [markUnlockedNow]
  );

  const lockNow = useCallback(() => {
    clearUnlockToken();
    markLockedNow(false);
  }, [markLockedNow]);

  const setRememberChoice = useCallback((choice: RememberDurationChoice) => {
    saveRememberPreference(choice);
    setRememberChoiceState(choice);
    const currentConfig = configRef.current;
    if (currentConfig && statusRef.current === 'unlocked') {
      saveUnlockToken(currentConfig, choice);
    }
  }, []);

  return {
    status,
    isUnlocked: status === 'unlocked',
    config,
    rememberChoice,
    lockoutRemainingSec,
    busy,
    retryLoad: loadGate,
    unlock,
    setupPasscode,
    changePasscode,
    resetPasscodeAsOwner,
    lockNow,
    setRememberChoice,
  };
}
