import {
  doc,
  getDoc,
  onSnapshot,
  serverTimestamp,
  setDoc,
  updateDoc,
  type DocumentData,
} from 'firebase/firestore';
import {
  PASSCODE_ALGORITHM,
  type DerivedPasscodeHash,
} from '../utils/passcodeCrypto';
import {
  db,
  handleFirestoreError,
  isOfflineLikeError,
  OperationType,
} from './config';

export type RememberDurationChoice = '1h' | '1d' | '30d' | 'always';

export const REMEMBER_OPTIONS: ReadonlyArray<{
  value: RememberDurationChoice;
  label: string;
  durationMs: number;
}> = [
  {value: '1h', label: '1 hour', durationMs: 60 * 60 * 1000},
  {value: '1d', label: '1 day', durationMs: 24 * 60 * 60 * 1000},
  {value: '30d', label: '30 days', durationMs: 30 * 24 * 60 * 60 * 1000},
  {value: 'always', label: 'Ask every time', durationMs: 0},
];

export interface PasscodeGateConfig {
  ownerUid: string;
  algorithm: typeof PASSCODE_ALGORITHM;
  iterations: number;
  salt: string;
  hash: string;
  version: number;
  updatedAt: number;
}

interface StoredUnlockToken {
  version: number;
  salt: string;
  choice: RememberDurationChoice;
  expiresAt: number;
}

interface StoredAttemptState {
  failedAttempts: number;
  lockoutUntil: number;
}

const PASSCODE_DOC_PATH = 'appConfig/passcodeGate';
const KEY_CACHE = 'jayraj_passcode_cache_v1';
const KEY_UNLOCK = 'jayraj_passcode_unlock_v1';
const KEY_ATTEMPTS = 'jayraj_passcode_attempts_v1';
const KEY_REMEMBER_PREF = 'jayraj_passcode_remember_pref_v1';
const KEY_LOCKED_AT = 'jayraj_passcode_locked_at_v1';

export const MAX_WRONG_ATTEMPTS = 5;
export const LOCKOUT_DURATION_MS = 60 * 1000; // 1 minute

function parseRememberChoice(raw: unknown): RememberDurationChoice {
  if (raw === '1h' || raw === '1d' || raw === '30d' || raw === 'always') {
    return raw;
  }
  return '1d';
}

function getDurationMs(choice: RememberDurationChoice): number {
  return REMEMBER_OPTIONS.find((o) => o.value === choice)?.durationMs ?? 0;
}

function isValidConfigShape(value: unknown): value is PasscodeGateConfig {
  if (!value || typeof value !== 'object') return false;
  const d = value as Record<string, unknown>;
  return (
    typeof d.ownerUid === 'string' &&
    d.ownerUid.length >= 1 &&
    d.algorithm === PASSCODE_ALGORITHM &&
    typeof d.iterations === 'number' &&
    d.iterations >= 100000 &&
    d.iterations <= 1000000 &&
    typeof d.salt === 'string' &&
    d.salt.length >= 16 &&
    typeof d.hash === 'string' &&
    d.hash.length >= 32 &&
    typeof d.version === 'number' &&
    d.version >= 1 &&
    typeof d.updatedAt === 'number' &&
    d.updatedAt >= 0
  );
}

function docToPasscodeConfig(data: DocumentData): PasscodeGateConfig | null {
  const candidate = {
    ownerUid: data.ownerUid,
    algorithm: data.algorithm,
    iterations: data.iterations,
    salt: data.salt,
    hash: data.hash,
    version: data.version,
    updatedAt: data.updatedAt,
  };
  return isValidConfigShape(candidate) ? candidate : null;
}

export function loadCachedPasscodeConfig(): PasscodeGateConfig | null {
  try {
    const raw = localStorage.getItem(KEY_CACHE);
    if (!raw) return null;
    const parsed: unknown = JSON.parse(raw);
    return isValidConfigShape(parsed) ? parsed : null;
  } catch {
    return null;
  }
}

export function saveCachedPasscodeConfig(config: PasscodeGateConfig): void {
  try {
    localStorage.setItem(KEY_CACHE, JSON.stringify(config));
  } catch {
    // Ignore quota errors
  }
}

export function loadRememberPreference(): RememberDurationChoice {
  try {
    return parseRememberChoice(localStorage.getItem(KEY_REMEMBER_PREF));
  } catch {
    return '1d';
  }
}

export function saveRememberPreference(choice: RememberDurationChoice): void {
  try {
    localStorage.setItem(KEY_REMEMBER_PREF, choice);
  } catch {
    // Ignore storage errors
  }
}

export function saveUnlockToken(
  config: PasscodeGateConfig,
  choice: RememberDurationChoice
): void {
  try {
    if (choice === 'always') {
      localStorage.removeItem(KEY_UNLOCK);
      return;
    }
    const token: StoredUnlockToken = {
      version: config.version,
      salt: config.salt,
      choice,
      expiresAt: Date.now() + getDurationMs(choice),
    };
    localStorage.setItem(KEY_UNLOCK, JSON.stringify(token));
  } catch {
    // Ignore storage errors
  }
}

export function clearUnlockToken(): void {
  try {
    localStorage.removeItem(KEY_UNLOCK);
  } catch {
    // Ignore
  }
}

export function isUnlockTokenValid(config: PasscodeGateConfig, now = Date.now()): boolean {
  try {
    const raw = localStorage.getItem(KEY_UNLOCK);
    if (!raw) return false;
    const token = JSON.parse(raw) as Partial<StoredUnlockToken>;
    if (
      token.version !== config.version ||
      token.salt !== config.salt ||
      typeof token.expiresAt !== 'number'
    ) {
      return false;
    }
    if (token.choice === 'always') return false;
    return now < token.expiresAt;
  } catch {
    return false;
  }
}

export function loadAttemptState(): StoredAttemptState {
  try {
    const raw = localStorage.getItem(KEY_ATTEMPTS);
    if (!raw) return {failedAttempts: 0, lockoutUntil: 0};
    const parsed = JSON.parse(raw) as Partial<StoredAttemptState>;
    const failedAttempts =
      typeof parsed.failedAttempts === 'number' && parsed.failedAttempts >= 0
        ? Math.floor(parsed.failedAttempts)
        : 0;
    const lockoutUntil =
      typeof parsed.lockoutUntil === 'number' && parsed.lockoutUntil >= 0
        ? Math.floor(parsed.lockoutUntil)
        : 0;
    return {failedAttempts, lockoutUntil};
  } catch {
    return {failedAttempts: 0, lockoutUntil: 0};
  }
}

export function saveAttemptState(state: StoredAttemptState): void {
  try {
    localStorage.setItem(KEY_ATTEMPTS, JSON.stringify(state));
  } catch {
    // Ignore
  }
}

export function clearAttemptState(): void {
  try {
    localStorage.removeItem(KEY_ATTEMPTS);
  } catch {
    // Ignore
  }
}

export function saveLockedAtTimestamp(timestampMs: number | null): void {
  try {
    if (timestampMs === null) {
      localStorage.removeItem(KEY_LOCKED_AT);
    } else {
      localStorage.setItem(KEY_LOCKED_AT, String(Math.floor(timestampMs)));
    }
  } catch {
    // Ignore
  }
}

export function loadLockedAtTimestamp(): number | null {
  try {
    const raw = localStorage.getItem(KEY_LOCKED_AT);
    if (!raw) return null;
    const num = Number(raw);
    return Number.isFinite(num) && num > 0 ? num : null;
  } catch {
    return null;
  }
}

export async function fetchPasscodeGateFromCloud(): Promise<PasscodeGateConfig | null> {
  const ref = doc(db, 'appConfig', 'passcodeGate');
  try {
    const snap = await getDoc(ref);
    if (!snap.exists()) return null;
    const config = docToPasscodeConfig(snap.data());
    if (config) {
      saveCachedPasscodeConfig(config);
    }
    return config;
  } catch (error) {
    if (isOfflineLikeError(error)) {
      throw error;
    }
    handleFirestoreError(error, OperationType.GET, PASSCODE_DOC_PATH);
  }
}

export function subscribeToPasscodeGate(
  onConfig: (config: PasscodeGateConfig | null) => void,
  onError: (error: unknown) => void
): () => void {
  const ref = doc(db, 'appConfig', 'passcodeGate');
  return onSnapshot(
    ref,
    (snap) => {
      if (!snap.exists()) {
        onConfig(null);
        return;
      }
      const config = docToPasscodeConfig(snap.data());
      if (config) {
        saveCachedPasscodeConfig(config);
        onConfig(config);
      }
    },
    (error) => {
      onError(error);
    }
  );
}

export async function createPasscodeGateInCloud(
  ownerUid: string,
  derived: DerivedPasscodeHash
): Promise<PasscodeGateConfig> {
  const ref = doc(db, 'appConfig', 'passcodeGate');
  const now = Date.now();
  const payload = {
    ownerUid,
    algorithm: derived.algorithm,
    iterations: derived.iterations,
    salt: derived.salt,
    hash: derived.hash,
    version: 1,
    updatedAt: now,
    cloudUpdatedAt: serverTimestamp(),
  };

  try {
    await setDoc(ref, payload);
  } catch (error) {
    if (isOfflineLikeError(error)) throw error;
    handleFirestoreError(error, OperationType.CREATE, PASSCODE_DOC_PATH);
  }

  const saved: PasscodeGateConfig = {
    ownerUid,
    algorithm: derived.algorithm,
    iterations: derived.iterations,
    salt: derived.salt,
    hash: derived.hash,
    version: 1,
    updatedAt: now,
  };
  saveCachedPasscodeConfig(saved);
  return saved;
}

export async function updatePasscodeGateInCloud(
  current: PasscodeGateConfig,
  derived: DerivedPasscodeHash
): Promise<PasscodeGateConfig> {
  const ref = doc(db, 'appConfig', 'passcodeGate');
  const nextVersion = current.version + 1;
  const now = Date.now();
  const payload = {
    algorithm: derived.algorithm,
    iterations: derived.iterations,
    salt: derived.salt,
    hash: derived.hash,
    version: nextVersion,
    updatedAt: now,
    cloudUpdatedAt: serverTimestamp(),
  };

  try {
    await updateDoc(ref, payload);
  } catch (error) {
    if (isOfflineLikeError(error)) throw error;
    handleFirestoreError(error, OperationType.UPDATE, PASSCODE_DOC_PATH);
  }

  const updated: PasscodeGateConfig = {
    ownerUid: current.ownerUid,
    algorithm: derived.algorithm,
    iterations: derived.iterations,
    salt: derived.salt,
    hash: derived.hash,
    version: nextVersion,
    updatedAt: now,
  };
  saveCachedPasscodeConfig(updated);
  return updated;
}
