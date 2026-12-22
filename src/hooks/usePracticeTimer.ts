import type {User} from 'firebase/auth';
import {useCallback, useEffect, useMemo, useRef, useState} from 'react';
import {
  deleteSessionById,
  LOCAL_DB_SCOPE,
  loadAllSessions,
  loadMeta,
  migrateOwnedLegacyDataOnce,
  saveMeta,
  saveSessions,
  type DbScope,
} from '../db/notebookDb';
import {isOfflineLikeError} from '../firebase/config';
import {
  deleteCloudSession,
  pushDirtySessionsToCloud,
  pushTimerStateToCloud,
  subscribeToCloudSessions,
  subscribeToTimerState,
} from '../firebase/sessionSyncService';
import type {
  ActiveTimerState,
  BookClosedState,
  BreakSummary,
  PauseLimitMinutes,
  PracticeSession,
} from '../types/notebook';
import {
  buildPracticeSession,
  createDeviceId,
  evaluateActiveTimer,
  getBreakElapsedInfo,
  isValidPauseLimit,
} from '../utils/timerUtils';

const META_DEVICE_ID = 'timer_device_id';
const META_PAUSE_LIMIT = 'timer_pause_limit_minutes';
const META_ACTIVE_TIMER = 'timer_active_state';
const META_BREAK_SUMMARY = 'timer_last_break_summary';
const META_BOOK_CLOSED = 'timer_book_closed_state';

function safeParseJson<T>(raw: string | null): T | null {
  if (!raw) return null;
  try {
    return JSON.parse(raw) as T;
  } catch {
    return null;
  }
}

function ownerIdForScope(scope: DbScope): string | undefined {
  return scope !== LOCAL_DB_SCOPE ? scope : undefined;
}

function stampSessionOwner(session: PracticeSession, scope: DbScope): PracticeSession {
  const ownerId = ownerIdForScope(scope);
  if (!ownerId) {
    if (!session.ownerId) return session;
    const copy = {...session};
    delete copy.ownerId;
    return copy;
  }
  return session.ownerId === ownerId ? session : {...session, ownerId};
}

const DEFAULT_BOOK_STATE: BookClosedState = {
  bookClosed: false,
  closedAt: null,
  stateUpdatedAt: 0,
  syncDirty: false,
};

interface UsePracticeTimerOptions {
  user: User | null;
  authReady: boolean;
  isOnline: boolean;
  isLocked?: boolean;
}

export function usePracticeTimer({
  user,
  authReady,
  isOnline,
  isLocked = false,
}: UsePracticeTimerOptions) {
  const scope: DbScope = user?.uid ?? LOCAL_DB_SCOPE;
  const isLockedRef = useRef<boolean>(isLocked);
  isLockedRef.current = isLocked;
  const pendingLockShiftMsRef = useRef<number>(0);

  const [loaded, setLoaded] = useState(false);
  const [nowMs, setNowMs] = useState(() => Date.now());
  const [pauseLimitMinutes, setPauseLimitState] = useState<PauseLimitMinutes>(2);
  const [activeTimer, setActiveTimer] = useState<ActiveTimerState | null>(null);
  const [breakSummary, setBreakSummary] = useState<BreakSummary | null>(null);
  const [bookState, setBookState] = useState<BookClosedState>(DEFAULT_BOOK_STATE);
  const [sessions, setSessions] = useState<PracticeSession[]>([]);
  const [sessionSyncError, setSessionSyncError] = useState(false);

  const activeScopeRef = useRef<DbScope | null>(null);
  const loadTokenRef = useRef<number>(0);

  const deviceIdRef = useRef<string>('');
  const activeTimerRef = useRef<ActiveTimerState | null>(null);
  activeTimerRef.current = activeTimer;
  const sessionsRef = useRef<PracticeSession[]>([]);
  sessionsRef.current = sessions;
  const pauseLimitRef = useRef<PauseLimitMinutes>(2);
  pauseLimitRef.current = pauseLimitMinutes;
  const bookStateRef = useRef<BookClosedState>(DEFAULT_BOOK_STATE);
  bookStateRef.current = bookState;
  const userRef = useRef<User | null>(user);
  userRef.current = user;
  const onlineRef = useRef<boolean>(isOnline);
  onlineRef.current = isOnline;

  const knownRemoteSessionIdsRef = useRef<Set<string>>(new Set());
  const remoteTimerStateExistsRef = useRef<boolean>(false);
  const initialCloudSessionsLoadedRef = useRef(false);
  const initialCloudTimerStateLoadedRef = useRef(false);
  const syncInFlightTokenRef = useRef<number | null>(null);
  const syncTimerRef = useRef<number | null>(null);
  const lastActivePersistRef = useRef<number>(0);

  const persistActiveTimer = useCallback(
    (state: ActiveTimerState | null, targetScope: DbScope | null = activeScopeRef.current) => {
      if (!targetScope) return;
      void saveMeta(META_ACTIVE_TIMER, state ? JSON.stringify(state) : '', targetScope).catch(
        () => {}
      );
    },
    []
  );

  const persistBreakSummary = useCallback(
    (summary: BreakSummary | null, targetScope: DbScope | null = activeScopeRef.current) => {
      if (!targetScope) return;
      void saveMeta(
        META_BREAK_SUMMARY,
        summary ? JSON.stringify(summary) : '',
        targetScope
      ).catch(() => {});
    },
    []
  );

  const persistBookState = useCallback(
    (state: BookClosedState, targetScope: DbScope | null = activeScopeRef.current) => {
      if (!targetScope) return;
      void saveMeta(META_BOOK_CLOSED, JSON.stringify(state), targetScope).catch(() => {});
    },
    []
  );

  const flushLocalTimerState = useCallback(() => {
    const targetScope = activeScopeRef.current;
    if (!targetScope) return;
    if (activeTimerRef.current) {
      persistActiveTimer(activeTimerRef.current, targetScope);
    }
  }, [persistActiveTimer]);

  const shiftActiveTimerAfterLock = useCallback(
    (lockedDurationMs: number) => {
      if (!Number.isFinite(lockedDurationMs) || lockedDurationMs <= 0) return;
      const targetScope = activeScopeRef.current;
      const current = activeTimerRef.current;
      // While locked (or before DB finishes reloading), queue the shift so init() applies it atomically.
      if (isLockedRef.current || !targetScope || !current) {
        pendingLockShiftMsRef.current += lockedDurationMs;
        return;
      }
      const shifted: ActiveTimerState = {
        ...current,
        startedAt: current.startedAt + lockedDurationMs,
        lastActivityAt: current.lastActivityAt + lockedDurationMs,
        lastConfirmedAt: current.lastConfirmedAt + lockedDurationMs,
      };
      activeTimerRef.current = shifted;
      setActiveTimer(shifted);
      persistActiveTimer(shifted, targetScope);
      setNowMs(Date.now());
    },
    [persistActiveTimer]
  );

  const flushSessionSync = useCallback(async () => {
    if (syncTimerRef.current !== null) {
      window.clearTimeout(syncTimerRef.current);
      syncTimerRef.current = null;
    }
    const currentUser = userRef.current;
    const targetUid = currentUser?.uid;
    const token = loadTokenRef.current;
    if (!currentUser || !targetUid || !onlineRef.current) return;
    if (activeScopeRef.current !== targetUid) return;

    if (syncInFlightTokenRef.current === token) return;
    syncInFlightTokenRef.current = token;
    try {
      // 1. Sync dirty practice sessions strictly belonging to targetUid
      if (initialCloudSessionsLoadedRef.current) {
        const dirty = sessionsRef.current.filter(
          (s) => s.syncDirty && (!s.ownerId || s.ownerId === targetUid)
        );
        if (dirty.length > 0) {
          const synced = await pushDirtySessionsToCloud(
            targetUid,
            dirty,
            knownRemoteSessionIdsRef.current
          );
          if (synced.length > 0) {
            await saveSessions(synced, targetUid);
          }
          if (
            loadTokenRef.current === token &&
            userRef.current?.uid === targetUid &&
            activeScopeRef.current === targetUid
          ) {
            const syncedById = new Map(synced.map((s) => [s.id, s]));
            const nextList = sessionsRef.current.map((s) => syncedById.get(s.id) ?? s);
            sessionsRef.current = nextList;
            setSessions(nextList);
          }
        }
      }

      // 2. Sync dirty Close book state strictly for targetUid
      if (
        loadTokenRef.current === token &&
        userRef.current?.uid === targetUid &&
        activeScopeRef.current === targetUid &&
        initialCloudTimerStateLoadedRef.current &&
        bookStateRef.current.syncDirty
      ) {
        const snapshot = bookStateRef.current;
        await pushTimerStateToCloud(
          targetUid,
          {
            bookClosed: snapshot.bookClosed,
            closedAt: snapshot.closedAt,
            stateUpdatedAt: snapshot.stateUpdatedAt,
          },
          remoteTimerStateExistsRef.current
        );
        const clean: BookClosedState = {...snapshot, syncDirty: false};
        persistBookState(clean, targetUid);
        if (
          loadTokenRef.current === token &&
          userRef.current?.uid === targetUid &&
          activeScopeRef.current === targetUid
        ) {
          remoteTimerStateExistsRef.current = true;
          if (bookStateRef.current.stateUpdatedAt === snapshot.stateUpdatedAt) {
            bookStateRef.current = clean;
            setBookState(clean);
          }
        }
      }

      if (loadTokenRef.current === token && activeScopeRef.current === targetUid) {
        setSessionSyncError(false);
      }
    } catch (error) {
      if (
        !isOfflineLikeError(error) &&
        loadTokenRef.current === token &&
        activeScopeRef.current === targetUid
      ) {
        setSessionSyncError(true);
      }
    } finally {
      if (syncInFlightTokenRef.current === token) {
        syncInFlightTokenRef.current = null;
      }
    }
  }, [persistBookState]);

  const scheduleSessionSync = useCallback(
    (delayMs = 1500) => {
      const targetUid = userRef.current?.uid;
      if (!targetUid || activeScopeRef.current !== targetUid) return;
      if (syncTimerRef.current !== null) {
        window.clearTimeout(syncTimerRef.current);
      }
      syncTimerRef.current = window.setTimeout(() => {
        void flushSessionSync();
      }, delayMs);
    },
    [flushSessionSync]
  );

  const commitFinalizedSession = useCallback(
    (
      session: PracticeSession,
      nextBreak: BreakSummary | null,
      explicitScope?: DbScope
    ) => {
      const targetScope = explicitScope ?? activeScopeRef.current;
      if (!targetScope) return;
      const ownedSession = stampSessionOwner(session, targetScope);

      void saveSessions([ownedSession], targetScope).catch(() => {});
      persistActiveTimer(null, targetScope);
      persistBreakSummary(nextBreak, targetScope);

      if (activeScopeRef.current !== targetScope) return;

      activeTimerRef.current = null;
      setActiveTimer(null);
      setBreakSummary(nextBreak);

      const withoutDup = sessionsRef.current.filter((s) => s.id !== ownedSession.id);
      const nextSessions = [ownedSession, ...withoutDup].sort(
        (a, b) => b.startedAt - a.startedAt
      );
      sessionsRef.current = nextSessions;
      setSessions(nextSessions);

      scheduleSessionSync(1200);
    },
    [persistActiveTimer, persistBreakSummary, scheduleSessionSync]
  );

  const setBookOpen = useCallback(
    (now: number, explicitScope?: DbScope) => {
      const targetScope = explicitScope ?? activeScopeRef.current;
      if (!targetScope || !bookStateRef.current.bookClosed) return;
      const reopened: BookClosedState = {
        bookClosed: false,
        closedAt: null,
        stateUpdatedAt: now,
        syncDirty: true,
      };
      bookStateRef.current = reopened;
      setBookState(reopened);
      persistBookState(reopened, targetScope);
      scheduleSessionSync(1000);
    },
    [persistBookState, scheduleSessionSync]
  );

  // Load saved timer timestamps, closed state & history strictly from the active account's DB
  useEffect(() => {
    if (!authReady || isLocked) return;

    let cancelled = false;
    loadTokenRef.current += 1;
    const token = loadTokenRef.current;
    const targetScope = scope;

    if (syncTimerRef.current !== null) {
      window.clearTimeout(syncTimerRef.current);
      syncTimerRef.current = null;
    }

    // Immediately wipe previous account's in-memory timer state before loading new scope
    activeScopeRef.current = null;
    setLoaded(false);
    sessionsRef.current = [];
    setSessions([]);
    activeTimerRef.current = null;
    setActiveTimer(null);
    setBreakSummary(null);
    bookStateRef.current = DEFAULT_BOOK_STATE;
    setBookState(DEFAULT_BOOK_STATE);
    pauseLimitRef.current = 2;
    setPauseLimitState(2);
    deviceIdRef.current = '';
    lastActivePersistRef.current = 0;
    knownRemoteSessionIdsRef.current.clear();
    remoteTimerStateExistsRef.current = false;
    initialCloudSessionsLoadedRef.current = false;
    initialCloudTimerStateLoadedRef.current = false;
    syncInFlightTokenRef.current = null;
    setSessionSyncError(false);

    async function init() {
      try {
        if (targetScope !== LOCAL_DB_SCOPE) {
          await migrateOwnedLegacyDataOnce(targetScope);
        }
        if (cancelled || loadTokenRef.current !== token) return;

        const [rawDevId, rawPause, rawActive, rawBreak, rawClosed, savedSessions] =
          await Promise.all([
            loadMeta(META_DEVICE_ID, targetScope),
            loadMeta(META_PAUSE_LIMIT, targetScope),
            loadMeta(META_ACTIVE_TIMER, targetScope),
            loadMeta(META_BREAK_SUMMARY, targetScope),
            loadMeta(META_BOOK_CLOSED, targetScope),
            loadAllSessions(targetScope),
          ]);

        if (cancelled || loadTokenRef.current !== token) return;

        let deviceId = rawDevId;
        if (!deviceId) {
          deviceId = createDeviceId();
          await saveMeta(META_DEVICE_ID, deviceId, targetScope);
        }
        if (cancelled || loadTokenRef.current !== token) return;

        const parsedPause = rawPause ? Number(rawPause) : 2;
        const resolvedPause: PauseLimitMinutes = isValidPauseLimit(parsedPause)
          ? parsedPause
          : 2;

        const now = Date.now();
        const parsedClosed = safeParseJson<BookClosedState>(rawClosed);
        const restoredBookState: BookClosedState =
          parsedClosed && typeof parsedClosed.bookClosed === 'boolean'
            ? {
                bookClosed: parsedClosed.bookClosed,
                closedAt: parsedClosed.closedAt ?? null,
                stateUpdatedAt: parsedClosed.stateUpdatedAt ?? 0,
                syncDirty: Boolean(parsedClosed.syncDirty),
              }
            : DEFAULT_BOOK_STATE;

        const parsedBreak = safeParseJson<BreakSummary>(rawBreak);
        const parsedActive = safeParseJson<ActiveTimerState>(rawActive);

        let initialSessions = savedSessions;
        let nextActive: ActiveTimerState | null = null;
        let nextBreak: BreakSummary | null = restoredBookState.bookClosed ? null : parsedBreak;

        if (parsedActive && typeof parsedActive.startedAt === 'number') {
          let candidateActive = parsedActive;
          if (!isLockedRef.current && pendingLockShiftMsRef.current > 0) {
            const shift = pendingLockShiftMsRef.current;
            pendingLockShiftMsRef.current = 0;
            candidateActive = {
              ...parsedActive,
              startedAt: parsedActive.startedAt + shift,
              lastActivityAt: parsedActive.lastActivityAt + shift,
              lastConfirmedAt: parsedActive.lastConfirmedAt + shift,
            };
            await saveMeta(META_ACTIVE_TIMER, JSON.stringify(candidateActive), targetScope);
          }

          if (isLockedRef.current) {
            // Do NOT expire or modify active sessions while the screen is locked.
            nextActive = restoredBookState.bookClosed ? null : candidateActive;
          } else {
            const evalResult = evaluateActiveTimer(candidateActive, now);
            if (evalResult.expired && evalResult.finalizedSession && evalResult.breakSummary) {
              const finalized = stampSessionOwner(evalResult.finalizedSession, targetScope);
              await saveSessions([finalized], targetScope);
              await saveMeta(META_ACTIVE_TIMER, '', targetScope);
              if (!restoredBookState.bookClosed) {
                await saveMeta(
                  META_BREAK_SUMMARY,
                  JSON.stringify(evalResult.breakSummary),
                  targetScope
                );
                nextBreak = evalResult.breakSummary;
              } else {
                await saveMeta(META_BREAK_SUMMARY, '', targetScope);
                nextBreak = null;
              }
              initialSessions = [
                finalized,
                ...savedSessions.filter((s) => s.id !== finalized.id),
              ].sort((a, b) => b.startedAt - a.startedAt);
              nextActive = null;
            } else if (restoredBookState.bookClosed) {
              nextActive = null;
              await saveMeta(META_ACTIVE_TIMER, '', targetScope);
            } else {
              nextActive = candidateActive;
            }
          }
        } else if (!isLockedRef.current && pendingLockShiftMsRef.current > 0) {
          pendingLockShiftMsRef.current = 0;
        }

        if (cancelled || loadTokenRef.current !== token) return;

        deviceIdRef.current = deviceId;
        pauseLimitRef.current = resolvedPause;
        setPauseLimitState(resolvedPause);
        setNowMs(now);
        sessionsRef.current = initialSessions;
        setSessions(initialSessions);
        activeTimerRef.current = nextActive;
        setActiveTimer(nextActive);
        setBreakSummary(nextBreak);
        bookStateRef.current = restoredBookState;
        setBookState(restoredBookState);
        activeScopeRef.current = targetScope;
      } finally {
        if (!cancelled && loadTokenRef.current === token) {
          setLoaded(true);
        }
      }
    }

    void init();
    return () => {
      cancelled = true;
      if (activeScopeRef.current === targetScope && activeTimerRef.current) {
        void saveMeta(
          META_ACTIVE_TIMER,
          JSON.stringify(activeTimerRef.current),
          targetScope
        ).catch(() => {});
      }
    };
  }, [authReady, scope, isLocked]);

  // 1-second UI tick & timestamp-based auto-expiry check (paused while passcode-locked)
  useEffect(() => {
    if (!loaded || isLocked) return;

    const tick = () => {
      const targetScope = activeScopeRef.current;
      if (!targetScope || isLockedRef.current) return;
      const now = Date.now();
      setNowMs(now);
      const current = activeTimerRef.current;
      if (!current) return;

      const evalResult = evaluateActiveTimer(current, now);
      if (evalResult.expired && evalResult.finalizedSession && evalResult.breakSummary) {
        commitFinalizedSession(evalResult.finalizedSession, evalResult.breakSummary, targetScope);
      }
    };

    const intervalId = window.setInterval(tick, 1000);
    const handleVisibility = () => {
      if (document.visibilityState === 'visible') {
        tick();
      }
    };
    document.addEventListener('visibilitychange', handleVisibility);

    return () => {
      window.clearInterval(intervalId);
      document.removeEventListener('visibilitychange', handleVisibility);
    };
  }, [loaded, isLocked, commitFinalizedSession]);

  // Firestore session + Close book state sync listeners when signed in and unlocked
  useEffect(() => {
    if (!authReady || !user || !loaded || isLocked || activeScopeRef.current !== user.uid) {
      if (!user || isLocked) {
        initialCloudSessionsLoadedRef.current = false;
        initialCloudTimerStateLoadedRef.current = false;
        knownRemoteSessionIdsRef.current.clear();
        remoteTimerStateExistsRef.current = false;
        setSessionSyncError(false);
      }
      return;
    }

    let cancelled = false;
    const uid = user.uid;
    const token = loadTokenRef.current;
    initialCloudSessionsLoadedRef.current = false;
    initialCloudTimerStateLoadedRef.current = false;

    const isStillActive = () =>
      !cancelled &&
      loadTokenRef.current === token &&
      userRef.current?.uid === uid &&
      activeScopeRef.current === uid;

    const unsubSessions = subscribeToCloudSessions(
      uid,
      (remoteSessionsRaw) => {
        if (!isStillActive()) return;
        const remoteSessions = remoteSessionsRaw.filter((r) => !r.ownerId || r.ownerId === uid);

        const wasFirst = !initialCloudSessionsLoadedRef.current;
        initialCloudSessionsLoadedRef.current = true;

        const nextRemoteIds = new Set<string>();
        for (const r of remoteSessions) nextRemoteIds.add(r.id);
        knownRemoteSessionIdsRef.current = nextRemoteIds;

        const localList = sessionsRef.current.filter((l) => !l.ownerId || l.ownerId === uid);
        const mergedMap = new Map<string, PracticeSession>();
        const toSaveLocal: PracticeSession[] = [];

        for (const r of remoteSessions) {
          mergedMap.set(r.id, r);
          const local = localList.find((l) => l.id === r.id);
          if (!local || (!local.syncDirty && local.updatedAt !== r.updatedAt)) {
            toSaveLocal.push(r);
          }
        }
        for (const l of localList) {
          if (!mergedMap.has(l.id)) {
            const prepared = l.syncDirty ? l : {...l, ownerId: uid, syncDirty: true};
            mergedMap.set(l.id, prepared);
            if (!l.syncDirty) toSaveLocal.push(prepared);
          } else {
            const existing = mergedMap.get(l.id)!;
            if (l.syncDirty && l.updatedAt > existing.updatedAt) {
              mergedMap.set(l.id, l);
            }
          }
        }

        const merged = Array.from(mergedMap.values()).sort(
          (a, b) => b.startedAt - a.startedAt
        );
        sessionsRef.current = merged;
        setSessions(merged);
        setSessionSyncError(false);

        if (toSaveLocal.length > 0) {
          void saveSessions(toSaveLocal, uid).catch(() => {});
        }

        if (wasFirst && merged.some((s) => s.syncDirty) && onlineRef.current) {
          scheduleSessionSync(1000);
        }
      },
      () => {
        if (!isStillActive()) return;
        setSessionSyncError(true);
      }
    );

    const unsubTimerState = subscribeToTimerState(
      uid,
      (remote) => {
        if (!isStillActive()) return;
        const wasFirst = !initialCloudTimerStateLoadedRef.current;
        initialCloudTimerStateLoadedRef.current = true;

        if (!remote) {
          remoteTimerStateExistsRef.current = false;
          if (wasFirst && bookStateRef.current.syncDirty && onlineRef.current) {
            scheduleSessionSync(800);
          }
          return;
        }

        remoteTimerStateExistsRef.current = true;
        const local = bookStateRef.current;

        if (remote.stateUpdatedAt >= local.stateUpdatedAt) {
          const nextState: BookClosedState = {
            bookClosed: remote.bookClosed,
            closedAt: remote.closedAt,
            stateUpdatedAt: remote.stateUpdatedAt,
            syncDirty: false,
          };
          bookStateRef.current = nextState;
          setBookState(nextState);
          persistBookState(nextState, uid);

          if (remote.bookClosed) {
            setBreakSummary(null);
            persistBreakSummary(null, uid);
            const cur = activeTimerRef.current;
            if (cur && cur.startedAt <= (remote.closedAt ?? remote.stateUpdatedAt)) {
              const endTs =
                cur.mode === 'typing'
                  ? cur.lastActivityAt
                  : Math.min(cur.lastActivityAt, remote.closedAt ?? remote.stateUpdatedAt);
              const finished = buildPracticeSession(
                cur,
                Math.max(cur.startedAt, endTs),
                true,
                'Closed book on another device',
                uid
              );
              commitFinalizedSession(finished, null, uid);
            }
          }
        } else if (local.syncDirty && onlineRef.current) {
          scheduleSessionSync(800);
        }
      },
      () => {
        if (!isStillActive()) return;
        setSessionSyncError(true);
      }
    );

    return () => {
      cancelled = true;
      unsubSessions();
      unsubTimerState();
    };
  }, [
    authReady,
    user,
    loaded,
    isLocked,
    commitFinalizedSession,
    persistBookState,
    persistBreakSummary,
    scheduleSessionSync,
  ]);

  // Retry sync on reconnect
  useEffect(() => {
    if (isOnline && user && loaded && activeScopeRef.current === user.uid) {
      if (sessionsRef.current.some((s) => s.syncDirty) || bookStateRef.current.syncDirty) {
        void flushSessionSync();
      }
    }
  }, [isOnline, user, loaded, flushSessionSync]);

  const setPauseLimit = useCallback((limit: PauseLimitMinutes) => {
    const targetScope = activeScopeRef.current;
    if (!targetScope) return;
    pauseLimitRef.current = limit;
    setPauseLimitState(limit);
    void saveMeta(META_PAUSE_LIMIT, String(limit), targetScope).catch(() => {});
  }, []);

  const recordTypingActivity = useCallback(() => {
    const targetScope = activeScopeRef.current;
    if (!loaded || !targetScope || isLockedRef.current) return;
    const now = Date.now();
    setNowMs(now);
    const current = activeTimerRef.current;

    if (bookStateRef.current.bookClosed) {
      setBookOpen(now, targetScope);
      const fresh: ActiveTimerState = {
        mode: 'typing',
        startedAt: now,
        lastActivityAt: now,
        lastConfirmedAt: now,
        pauseLimitMinutes: pauseLimitRef.current,
        deviceId: deviceIdRef.current || createDeviceId(),
      };
      activeTimerRef.current = fresh;
      setActiveTimer(fresh);
      persistActiveTimer(fresh, targetScope);
      setBreakSummary(null);
      persistBreakSummary(null, targetScope);
      lastActivePersistRef.current = now;
      return;
    }

    if (!current) {
      const next: ActiveTimerState = {
        mode: 'typing',
        startedAt: now,
        lastActivityAt: now,
        lastConfirmedAt: now,
        pauseLimitMinutes: pauseLimitRef.current,
        deviceId: deviceIdRef.current || createDeviceId(),
      };
      activeTimerRef.current = next;
      setActiveTimer(next);
      persistActiveTimer(next, targetScope);
      lastActivePersistRef.current = now;
      return;
    }

    if (current.mode === 'reading') {
      return;
    }

    const evalResult = evaluateActiveTimer(current, now);
    if (evalResult.expired && evalResult.finalizedSession && evalResult.breakSummary) {
      commitFinalizedSession(evalResult.finalizedSession, evalResult.breakSummary, targetScope);
      const fresh: ActiveTimerState = {
        mode: 'typing',
        startedAt: now,
        lastActivityAt: now,
        lastConfirmedAt: now,
        pauseLimitMinutes: pauseLimitRef.current,
        deviceId: deviceIdRef.current || createDeviceId(),
      };
      activeTimerRef.current = fresh;
      setActiveTimer(fresh);
      persistActiveTimer(fresh, targetScope);
      lastActivePersistRef.current = now;
      return;
    }

    const updated: ActiveTimerState = {
      ...current,
      lastActivityAt: now,
    };
    activeTimerRef.current = updated;
    setActiveTimer(updated);
    if (now - lastActivePersistRef.current >= 1000) {
      persistActiveTimer(updated, targetScope);
      lastActivePersistRef.current = now;
    }
  }, [
    commitFinalizedSession,
    loaded,
    persistActiveTimer,
    persistBreakSummary,
    setBookOpen,
  ]);

  const startReading = useCallback(() => {
    const targetScope = activeScopeRef.current;
    if (!loaded || !targetScope) return;
    const now = Date.now();
    setNowMs(now);
    const current = activeTimerRef.current;

    if (bookStateRef.current.bookClosed) {
      setBookOpen(now, targetScope);
      setBreakSummary(null);
      persistBreakSummary(null, targetScope);
    }

    if (current?.mode === 'typing') {
      const evalResult = evaluateActiveTimer(current, now);
      const endTs = evalResult.expired ? current.lastActivityAt : now;
      const finished = buildPracticeSession(
        current,
        endTs,
        evalResult.expired,
        evalResult.expired ? `Paused over ${current.pauseLimitMinutes} min` : 'Switched to reading',
        ownerIdForScope(targetScope)
      );
      const withoutDup = sessionsRef.current.filter((s) => s.id !== finished.id);
      const nextSessions = [finished, ...withoutDup].sort((a, b) => b.startedAt - a.startedAt);
      sessionsRef.current = nextSessions;
      setSessions(nextSessions);
      void saveSessions([finished], targetScope).catch(() => {});
      scheduleSessionSync(1500);
    }

    const next: ActiveTimerState = {
      mode: 'reading',
      startedAt: now,
      lastActivityAt: now,
      lastConfirmedAt: now,
      pauseLimitMinutes: pauseLimitRef.current,
      deviceId: deviceIdRef.current || createDeviceId(),
    };
    activeTimerRef.current = next;
    setActiveTimer(next);
    persistActiveTimer(next, targetScope);
  }, [loaded, persistActiveTimer, persistBreakSummary, scheduleSessionSync, setBookOpen]);

  const stopReading = useCallback(() => {
    const targetScope = activeScopeRef.current;
    const current = activeTimerRef.current;
    if (!targetScope || !current || current.mode !== 'reading') return;
    const now = Date.now();
    setNowMs(now);

    const evalResult = evaluateActiveTimer(current, now);
    if (evalResult.expired && evalResult.finalizedSession && evalResult.breakSummary) {
      commitFinalizedSession(evalResult.finalizedSession, evalResult.breakSummary, targetScope);
      return;
    }

    const session = buildPracticeSession(
      current,
      now,
      false,
      'Stopped',
      ownerIdForScope(targetScope)
    );
    commitFinalizedSession(
      session,
      {
        lastPracticeDurationMs: session.durationMs,
        breakStartedAt: now,
        mode: 'reading',
        stopReason: 'Stopped',
      },
      targetScope
    );
  }, [commitFinalizedSession]);

  /**
   * Explicit "Close book" action:
   * - Typing session ends at lastActivityAt (last keystroke).
   * - Reading session stops now (or at lastConfirmedAt if already past check-in deadline).
   * - Break counter stops immediately and closed time is NOT counted as break anywhere.
   * - Syncs closed state across devices.
   * NOTE: Closing the browser tab or powering off the device NEVER calls this function.
   */
  const closeBook = useCallback(() => {
    const targetScope = activeScopeRef.current;
    if (!loaded || !targetScope) return;
    const now = Date.now();
    setNowMs(now);
    const current = activeTimerRef.current;

    if (current) {
      let endTs = current.lastActivityAt;
      let reason = 'Closed book';
      let autoStopped = false;

      if (current.mode === 'reading') {
        const evalResult = evaluateActiveTimer(current, now);
        if (evalResult.expired && evalResult.finalizedSession) {
          endTs = evalResult.finalizedSession.endedAt;
          reason = evalResult.finalizedSession.stopReason;
          autoStopped = true;
        } else {
          endTs = now;
        }
      } else {
        endTs = current.lastActivityAt;
      }

      const session = buildPracticeSession(
        current,
        endTs,
        autoStopped,
        reason,
        ownerIdForScope(targetScope)
      );
      commitFinalizedSession(session, null, targetScope);
    } else {
      setBreakSummary(null);
      persistBreakSummary(null, targetScope);
    }

    const closed: BookClosedState = {
      bookClosed: true,
      closedAt: now,
      stateUpdatedAt: now,
      syncDirty: true,
    };
    bookStateRef.current = closed;
    setBookState(closed);
    persistBookState(closed, targetScope);
    scheduleSessionSync(600);
  }, [commitFinalizedSession, loaded, persistBookState, persistBreakSummary, scheduleSessionSync]);

  const confirmStillStudying = useCallback(() => {
    const targetScope = activeScopeRef.current;
    const current = activeTimerRef.current;
    if (!targetScope || !current || current.mode !== 'reading') return;
    const now = Date.now();
    setNowMs(now);

    const evalResult = evaluateActiveTimer(current, now);
    if (evalResult.expired && evalResult.finalizedSession && evalResult.breakSummary) {
      commitFinalizedSession(evalResult.finalizedSession, evalResult.breakSummary, targetScope);
      return;
    }

    const updated: ActiveTimerState = {
      ...current,
      lastActivityAt: now,
      lastConfirmedAt: now,
    };
    activeTimerRef.current = updated;
    setActiveTimer(updated);
    persistActiveTimer(updated, targetScope);
  }, [commitFinalizedSession, persistActiveTimer]);

  const deleteSession = useCallback(async (sessionId: string) => {
    const targetScope = activeScopeRef.current;
    if (!targetScope) return;
    const token = loadTokenRef.current;
    const targetUid = userRef.current?.uid;

    const nextList = sessionsRef.current.filter((s) => s.id !== sessionId);
    sessionsRef.current = nextList;
    setSessions(nextList);
    try {
      await deleteSessionById(sessionId, targetScope);
      if (
        targetScope !== LOCAL_DB_SCOPE &&
        targetUid === targetScope &&
        knownRemoteSessionIdsRef.current.has(sessionId) &&
        onlineRef.current
      ) {
        await deleteCloudSession(targetUid, sessionId);
        if (loadTokenRef.current === token) {
          knownRemoteSessionIdsRef.current.delete(sessionId);
        }
      }
    } catch {
      if (loadTokenRef.current === token) {
        setSessionSyncError(true);
      }
    }
  }, []);

  // Save active timer timestamps ONLY (never close the book on tab close or power off!)
  useEffect(() => {
    const flushActive = () => {
      if (activeTimerRef.current && activeScopeRef.current) {
        persistActiveTimer(activeTimerRef.current, activeScopeRef.current);
      }
    };
    const handleVisibility = () => {
      if (document.visibilityState === 'hidden') flushActive();
    };
    document.addEventListener('visibilitychange', handleVisibility);
    window.addEventListener('beforeunload', flushActive);
    return () => {
      document.removeEventListener('visibilitychange', handleVisibility);
      window.removeEventListener('beforeunload', flushActive);
    };
  }, [persistActiveTimer]);

  const liveEval = useMemo(() => {
    if (!activeTimer) {
      return {
        elapsedPracticeMs: 0,
        needsCheckIn: false,
        checkInRemainingSeconds: 0,
      };
    }
    const r = evaluateActiveTimer(activeTimer, nowMs);
    return {
      elapsedPracticeMs: r.elapsedPracticeMs,
      needsCheckIn: r.needsCheckIn,
      checkInRemainingSeconds: r.checkInRemainingSeconds,
    };
  }, [activeTimer, nowMs]);

  const breakInfo = useMemo(() => {
    if (!breakSummary || bookState.bookClosed || activeTimer) {
      return {breakDurationMs: 0, cappedAtMidnight: false};
    }
    return getBreakElapsedInfo(breakSummary.breakStartedAt, nowMs);
  }, [activeTimer, bookState.bookClosed, breakSummary, nowMs]);

  const lastPracticeDurationMs = useMemo(() => {
    if (breakSummary) return breakSummary.lastPracticeDurationMs;
    return sessions[0]?.durationMs ?? null;
  }, [breakSummary, sessions]);

  const hasUnsyncedSessions = useMemo(
    () =>
      sessions.some((s) => s.syncDirty) ||
      Boolean(bookState.syncDirty) ||
      sessionSyncError,
    [bookState.syncDirty, sessions, sessionSyncError]
  );

  return {
    activeTimer,
    elapsedPracticeMs: liveEval.elapsedPracticeMs,
    needsCheckIn: liveEval.needsCheckIn,
    checkInRemainingSeconds: liveEval.checkInRemainingSeconds,
    breakSummary,
    breakDurationMs: breakInfo.breakDurationMs,
    breakCappedAtMidnight: breakInfo.cappedAtMidnight,
    bookClosed: bookState.bookClosed,
    lastPracticeDurationMs,
    pauseLimitMinutes,
    sessions,
    hasUnsyncedSessions,
    setPauseLimit,
    recordTypingActivity,
    startReading,
    stopReading,
    closeBook,
    confirmStillStudying,
    deleteSession,
    flushSessionSync,
    flushLocalTimerState,
    shiftActiveTimerAfterLock,
  };
}
