import {
  collection,
  deleteDoc,
  doc,
  limit,
  onSnapshot,
  query,
  serverTimestamp,
  setDoc,
  updateDoc,
  where,
  type DocumentData,
} from 'firebase/firestore';
import {
  SESSION_LIMITS,
  type PauseLimitMinutes,
  type PracticeSession,
} from '../types/notebook';
import {getLocalDateKey, isValidPauseLimit} from '../utils/timerUtils';
import {
  db,
  handleFirestoreError,
  isOfflineLikeError,
  OperationType,
} from './config';

const MAX_SYNC_SESSIONS = 500;

function safeNumber(value: unknown, min: number, max: number, fallback: number): number {
  const n = typeof value === 'number' && Number.isFinite(value) ? value : fallback;
  return Math.max(min, Math.min(max, n));
}

function docToPracticeSession(data: DocumentData, fallbackId: string): PracticeSession {
  const startedAt = safeNumber(data.startedAt, 0, Number.MAX_SAFE_INTEGER, 0);
  const endedAt = Math.max(startedAt, safeNumber(data.endedAt, startedAt, Number.MAX_SAFE_INTEGER, startedAt));
  const durationMs = Math.min(
    SESSION_LIMITS.maxDurationMs,
    Math.max(0, endedAt - startedAt)
  );
  const pauseRaw = Number(data.pauseLimitMinutes);
  const pauseLimitMinutes: PauseLimitMinutes = isValidPauseLimit(pauseRaw) ? pauseRaw : 2;
  const mode = data.mode === 'reading' ? 'reading' : 'typing';
  const dateStr =
    typeof data.date === 'string' && SESSION_LIMITS.datePattern.test(data.date)
      ? data.date
      : getLocalDateKey(startedAt || Date.now());

  return {
    id:
      typeof data.id === 'string' && SESSION_LIMITS.idPattern.test(data.id)
        ? data.id
        : fallbackId,
    ownerId: typeof data.ownerId === 'string' ? data.ownerId : undefined,
    deviceId:
      typeof data.deviceId === 'string' && SESSION_LIMITS.idPattern.test(data.deviceId)
        ? data.deviceId.slice(0, SESSION_LIMITS.deviceIdMaxLength)
        : 'unknown',
    mode,
    date: dateStr,
    startedAt,
    endedAt,
    durationMs,
    pauseLimitMinutes,
    autoStopped: Boolean(data.autoStopped),
    stopReason:
      typeof data.stopReason === 'string'
        ? data.stopReason.slice(0, SESSION_LIMITS.stopReasonMaxLength)
        : '',
    syncDirty: false,
    createdAt: safeNumber(data.createdAt, 0, Number.MAX_SAFE_INTEGER, startedAt),
    updatedAt: safeNumber(data.updatedAt, 0, Number.MAX_SAFE_INTEGER, endedAt),
  };
}

function buildCreatePayload(uid: string, s: PracticeSession) {
  const safeStart = Math.max(0, Math.floor(s.startedAt));
  const safeEnd = Math.max(safeStart, Math.floor(s.endedAt));
  const durationMs = Math.min(SESSION_LIMITS.maxDurationMs, Math.max(0, safeEnd - safeStart));
  const date = SESSION_LIMITS.datePattern.test(s.date) ? s.date : getLocalDateKey(safeStart);
  const deviceId = SESSION_LIMITS.idPattern.test(s.deviceId)
    ? s.deviceId.slice(0, SESSION_LIMITS.deviceIdMaxLength)
    : 'device';
  const pauseLimitMinutes: PauseLimitMinutes = isValidPauseLimit(s.pauseLimitMinutes)
    ? s.pauseLimitMinutes
    : 2;

  return {
    id: s.id,
    ownerId: uid,
    deviceId,
    mode: s.mode === 'reading' ? 'reading' : 'typing',
    date,
    startedAt: safeStart,
    endedAt: safeEnd,
    durationMs,
    pauseLimitMinutes,
    autoStopped: Boolean(s.autoStopped),
    stopReason: (s.stopReason || '').slice(0, SESSION_LIMITS.stopReasonMaxLength),
    createdAt: Math.max(0, Math.floor(s.createdAt || safeStart)),
    updatedAt: Math.max(0, Math.floor(s.updatedAt || safeEnd)),
    cloudCreatedAt: serverTimestamp(),
    cloudUpdatedAt: serverTimestamp(),
  };
}

function buildUpdatePayload(s: PracticeSession) {
  const safeStart = Math.max(0, Math.floor(s.startedAt));
  const safeEnd = Math.max(safeStart, Math.floor(s.endedAt));
  const durationMs = Math.min(SESSION_LIMITS.maxDurationMs, Math.max(0, safeEnd - safeStart));

  return {
    endedAt: safeEnd,
    durationMs,
    autoStopped: Boolean(s.autoStopped),
    stopReason: (s.stopReason || '').slice(0, SESSION_LIMITS.stopReasonMaxLength),
    updatedAt: Math.max(0, Math.floor(s.updatedAt || Date.now())),
    cloudUpdatedAt: serverTimestamp(),
  };
}

export function subscribeToCloudSessions(
  uid: string,
  onSessions: (sessions: PracticeSession[]) => void,
  onError: (error: unknown) => void
): () => void {
  const path = `users/${uid}/sessions`;
  const q = query(
    collection(db, path),
    where('ownerId', '==', uid),
    limit(MAX_SYNC_SESSIONS)
  );

  return onSnapshot(
    q,
    (snap) => {
      const items = snap.docs
        .map((d) => docToPracticeSession(d.data(), d.id))
        .sort((a, b) => b.startedAt - a.startedAt);
      onSessions(items);
    },
    (error) => {
      if (isOfflineLikeError(error)) {
        onError(error);
        return;
      }
      onError(error);
      try {
        handleFirestoreError(error, OperationType.LIST, path);
      } catch {
        // Logged with context
      }
    }
  );
}

export async function pushDirtySessionsToCloud(
  uid: string,
  dirtySessions: PracticeSession[],
  knownRemoteIds: Set<string>
): Promise<PracticeSession[]> {
  const synced: PracticeSession[] = [];

  for (const s of dirtySessions) {
    if (!SESSION_LIMITS.idPattern.test(s.id)) continue;
    // Strict account isolation guard: never upload another account's session.
    if (s.ownerId && s.ownerId !== uid) continue;
    const docPath = `users/${uid}/sessions/${s.id}`;
    const docRef = doc(db, 'users', uid, 'sessions', s.id);
    const exists = knownRemoteIds.has(s.id);

    try {
      if (exists) {
        await updateDoc(docRef, buildUpdatePayload(s));
      } else {
        await setDoc(docRef, buildCreatePayload(uid, s));
      }
    } catch (error) {
      if (isOfflineLikeError(error)) throw error;
      if (
        error instanceof Error &&
        (error.message.includes('No document to update') || error.message.includes('not-found'))
      ) {
        await setDoc(docRef, buildCreatePayload(uid, s));
      } else {
        handleFirestoreError(
          error,
          exists ? OperationType.UPDATE : OperationType.CREATE,
          docPath
        );
      }
    }

    knownRemoteIds.add(s.id);
    synced.push({...s, ownerId: uid, syncDirty: false});
  }

  return synced;
}

export async function deleteCloudSession(uid: string, sessionId: string): Promise<void> {
  if (!SESSION_LIMITS.idPattern.test(sessionId)) return;
  const docPath = `users/${uid}/sessions/${sessionId}`;
  try {
    await deleteDoc(doc(db, 'users', uid, 'sessions', sessionId));
  } catch (error) {
    if (isOfflineLikeError(error)) throw error;
    handleFirestoreError(error, OperationType.DELETE, docPath);
  }
}

export function subscribeToTimerState(
  uid: string,
  onState: (state: {bookClosed: boolean; closedAt: number | null; stateUpdatedAt: number} | null) => void,
  onError: (error: unknown) => void
): () => void {
  const docPath = `users/${uid}/settings/timerState`;
  const docRef = doc(db, 'users', uid, 'settings', 'timerState');

  return onSnapshot(
    docRef,
    (snap) => {
      if (!snap.exists()) {
        onState(null);
        return;
      }
      const data = snap.data();
      const closedAt =
        typeof data.closedAt === 'number' && Number.isFinite(data.closedAt) && data.closedAt >= 0
          ? data.closedAt
          : null;
      const stateUpdatedAt = safeNumber(
        data.stateUpdatedAt,
        0,
        Number.MAX_SAFE_INTEGER,
        0
      );
      onState({
        bookClosed: Boolean(data.bookClosed),
        closedAt,
        stateUpdatedAt,
      });
    },
    (error) => {
      if (isOfflineLikeError(error)) {
        onError(error);
        return;
      }
      onError(error);
      try {
        handleFirestoreError(error, OperationType.GET, docPath);
      } catch {
        // Logged with context
      }
    }
  );
}

export async function pushTimerStateToCloud(
  uid: string,
  state: {bookClosed: boolean; closedAt: number | null; stateUpdatedAt: number},
  existsRemotely: boolean
): Promise<void> {
  const docPath = `users/${uid}/settings/timerState`;
  const docRef = doc(db, 'users', uid, 'settings', 'timerState');
  const payload = {
    bookClosed: Boolean(state.bookClosed),
    closedAt:
      typeof state.closedAt === 'number' && Number.isFinite(state.closedAt) && state.closedAt >= 0
        ? Math.floor(state.closedAt)
        : null,
    stateUpdatedAt: Math.max(0, Math.floor(state.stateUpdatedAt)),
    cloudUpdatedAt: serverTimestamp(),
  };

  try {
    if (existsRemotely) {
      await updateDoc(docRef, payload);
    } else {
      await setDoc(docRef, {
        ownerId: uid,
        ...payload,
      });
    }
  } catch (error) {
    if (isOfflineLikeError(error)) throw error;
    if (
      error instanceof Error &&
      (error.message.includes('No document to update') || error.message.includes('not-found'))
    ) {
      await setDoc(docRef, {
        ownerId: uid,
        ...payload,
      });
      return;
    }
    handleFirestoreError(
      error,
      existsRemotely ? OperationType.UPDATE : OperationType.CREATE,
      docPath
    );
  }
}
