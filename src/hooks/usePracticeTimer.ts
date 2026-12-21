import type {User} from 'firebase/auth';
import {useCallback, useEffect, useMemo, useRef, useState} from 'react';
import {
  deleteSessionById,
  loadAllSessions,
  loadMeta,
  saveMeta,
  saveSessions,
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
}

export function usePracticeTimer({
  user,
  authReady,
  isOnline,
}: UsePracticeTimerOptions) {
  const [loaded, setLoaded] = useState(false);
  const [nowMs, setNowMs] = useState(() => Date.now());
  const [pauseLimitMinutes, setPauseLimitState] = useState<PauseLimitMinutes>(2);
  const [activeTimer, setActiveTimer] = useState<ActiveTimerState | null>(null);
  const [breakSummary, setBreakSummary] = useState<BreakSummary | null>(null);
  const [bookState, setBookState] = useState<BookClosedState>(DEFAULT_BOOK_STATE);
  const [sessions, setSessions] = useState<PracticeSession[]>([]);
  const [sessionSyncError, setSessionSyncError] = useState(false);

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
  const syncInFlightRef = useRef(false);
  const syncTimerRef = useRef<number | null>(null);
  const lastActivePersistRef = useRef<number>(0);

  const persistActiveTimer = useCallback((state: ActiveTimerState | null) => {
    void saveMeta(META_ACTIVE_TIMER, state ? JSON.stringify(state) : '').catch(() => {});
  }, []);

  const persistBreakSummary = useCallback((summary: BreakSummary | null) => {
    void saveMeta(META_BREAK_SUMMARY, summary ? JSON.stringify(summary) : '').catch(() => {});
  }, []);

  const persistBookState = useCallback((state: BookClosedState) => {
    void saveMeta(META_BOOK_CLOSED, JSON.stringify(state)).catch(() => {});
  }, []);

  const flushSessionSync = useCallback(async () => {
    if (syncTimerRef.current !== null) {
      window.clearTimeout(syncTimerRef.current);
      syncTimerRef.current = null;
    }
    const currentUser = userRef.current;
    if (!currentUser || !onlineRef.current) return;

    if (syncInFlightRef.current) return;
    syncInFlightRef.current = true;
    try {
      // 1. Sync dirty practice sessions
      if (initialCloudSessionsLoadedRef.current) {
        const dirty = sessionsRef.current.filter((s) => s.syncDirty);
        if (dirty.length > 0) {
          const synced = await pushDirtySessionsToCloud(
            currentUser.uid,
            dirty,
            knownRemoteSessionIdsRef.current
          );
          const syncedById = new Map(synced.map((s) => [s.id, s]));
          const nextList = sessionsRef.current.map((s) => syncedById.get(s.id) ?? s);
          sessionsRef.current = nextList;
          setSessions(nextList);
          await saveSessions(synced);
        }
      }

      // 2. Sync dirty Close book state
      if (initialCloudTimerStateLoadedRef.current && bookStateRef.current.syncDirty) {
        const snapshot = bookStateRef.current;
        await pushTimerStateToCloud(
          currentUser.uid,
          {
            bookClosed: snapshot.bookClosed,
            closedAt: snapshot.closedAt,
            stateUpdatedAt: snapshot.stateUpdatedAt,
          },
          remoteTimerStateExistsRef.current
        );
        remoteTimerStateExistsRef.current = true;
        if (bookStateRef.current.stateUpdatedAt === snapshot.stateUpdatedAt) {
          const clean: BookClosedState = {...snapshot, syncDirty: false};
          bookStateRef.current = clean;
          setBookState(clean);
          persistBookState(clean);
        }
      }

      setSessionSyncError(false);
    } catch (error) {
      if (!isOfflineLikeError(error)) {
        setSessionSyncError(true);
      }
    } finally {
      syncInFlightRef.current = false;
    }
  }, [persistBookState]);

  const scheduleSessionSync = useCallback(
    (delayMs = 1500) => {
      if (!userRef.current) return;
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
    (session: PracticeSession, nextBreak: BreakSummary | null) => {
      activeTimerRef.current = null;
      setActiveTimer(null);
      persistActiveTimer(null);

      setBreakSummary(nextBreak);
      persistBreakSummary(nextBreak);

      const withoutDup = sessionsRef.current.filter((s) => s.id !== session.id);
      const nextSessions = [session, ...withoutDup].sort((a, b) => b.startedAt - a.startedAt);
      sessionsRef.current = nextSessions;
      setSessions(nextSessions);
      void saveSessions([session]).catch(() => {});

      scheduleSessionSync(1200);
    },
    [persistActiveTimer, persistBreakSummary, scheduleSessionSync]
  );

  const setBookOpen = useCallback(
    (now: number) => {
      if (!bookStateRef.current.bookClosed) return;
      const reopened: BookClosedState = {
        bookClosed: false,
        closedAt: null,
        stateUpdatedAt: now,
        syncDirty: true,
      };
      bookStateRef.current = reopened;
      setBookState(reopened);
      persistBookState(reopened);
      scheduleSessionSync(1000);
    },
    [persistBookState, scheduleSessionSync]
  );

  // Load saved timer timestamps, closed state & history from IndexedDB on boot
  useEffect(() => {
    let cancelled = false;

    async function init() {
      try {
        const [rawDevId, rawPause, rawActive, rawBreak, rawClosed, savedSessions] =
          await Promise.all([
            loadMeta(META_DEVICE_ID),
            loadMeta(META_PAUSE_LIMIT),
            loadMeta(META_ACTIVE_TIMER),
            loadMeta(META_BREAK_SUMMARY),
            loadMeta(META_BOOK_CLOSED),
            loadAllSessions(),
          ]);

        if (cancelled) return;

        let deviceId = rawDevId;
        if (!deviceId) {
          deviceId = createDeviceId();
          await saveMeta(META_DEVICE_ID, deviceId);
        }
        deviceIdRef.current = deviceId;

        const parsedPause = rawPause ? Number(rawPause) : 2;
        if (isValidPauseLimit(parsedPause)) {
          pauseLimitRef.current = parsedPause;
          setPauseLimitState(parsedPause);
        }

        const now = Date.now();
        setNowMs(now);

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
          const evalResult = evaluateActiveTimer(parsedActive, now);
          if (evalResult.expired && evalResult.finalizedSession && evalResult.breakSummary) {
            const finalized = evalResult.finalizedSession;
            await saveSessions([finalized]);
            await saveMeta(META_ACTIVE_TIMER, '');
            if (!restoredBookState.bookClosed) {
              await saveMeta(META_BREAK_SUMMARY, JSON.stringify(evalResult.breakSummary));
              nextBreak = evalResult.breakSummary;
            } else {
              await saveMeta(META_BREAK_SUMMARY, '');
              nextBreak = null;
            }
            initialSessions = [
              finalized,
              ...savedSessions.filter((s) => s.id !== finalized.id),
            ].sort((a, b) => b.startedAt - a.startedAt);
            nextActive = null;
          } else if (restoredBookState.bookClosed) {
            // If explicitly closed earlier, do not resume stale active timer
            nextActive = null;
            await saveMeta(META_ACTIVE_TIMER, '');
          } else {
            nextActive = parsedActive;
          }
        }

        if (cancelled) return;
        sessionsRef.current = initialSessions;
        setSessions(initialSessions);
        activeTimerRef.current = nextActive;
        setActiveTimer(nextActive);
        setBreakSummary(nextBreak);
        bookStateRef.current = restoredBookState;
        setBookState(restoredBookState);
      } finally {
        if (!cancelled) setLoaded(true);
      }
    }

    void init();
    return () => {
      cancelled = true;
    };
  }, []);

  // 1-second UI tick & timestamp-based auto-expiry check
  useEffect(() => {
    if (!loaded) return;

    const tick = () => {
      const now = Date.now();
      setNowMs(now);
      const current = activeTimerRef.current;
      if (!current) return;

      const evalResult = evaluateActiveTimer(current, now);
      if (evalResult.expired && evalResult.finalizedSession && evalResult.breakSummary) {
        commitFinalizedSession(evalResult.finalizedSession, evalResult.breakSummary);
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
  }, [loaded, commitFinalizedSession]);

  // Firestore session + Close book state sync listeners when signed in
  useEffect(() => {
    if (!authReady || !user || !loaded) {
      if (!user) {
        initialCloudSessionsLoadedRef.current = false;
        initialCloudTimerStateLoadedRef.current = false;
        knownRemoteSessionIdsRef.current.clear();
        remoteTimerStateExistsRef.current = false;
        setSessionSyncError(false);
      }
      return;
    }

    const uid = user.uid;
    initialCloudSessionsLoadedRef.current = false;
    initialCloudTimerStateLoadedRef.current = false;

    const unsubSessions = subscribeToCloudSessions(
      uid,
      (remoteSessions) => {
        const wasFirst = !initialCloudSessionsLoadedRef.current;
        initialCloudSessionsLoadedRef.current = true;

        const nextRemoteIds = new Set<string>();
        for (const r of remoteSessions) nextRemoteIds.add(r.id);
        knownRemoteSessionIdsRef.current = nextRemoteIds;

        const localList = sessionsRef.current;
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
            mergedMap.set(l.id, l.syncDirty ? l : {...l, syncDirty: true});
            if (!l.syncDirty) toSaveLocal.push({...l, syncDirty: true});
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
          void saveSessions(toSaveLocal).catch(() => {});
        }

        if (wasFirst && merged.some((s) => s.syncDirty) && onlineRef.current) {
          scheduleSessionSync(1000);
        }
      },
      () => {
        setSessionSyncError(true);
      }
    );

    const unsubTimerState = subscribeToTimerState(
      uid,
      (remote) => {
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
          persistBookState(nextState);

          if (remote.bookClosed) {
            // Another device tapped Close book — stop break counter and finalize older active session
            setBreakSummary(null);
            persistBreakSummary(null);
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
                'Closed book on another device'
              );
              commitFinalizedSession(finished, null);
            }
          }
        } else if (local.syncDirty && onlineRef.current) {
          scheduleSessionSync(800);
        }
      },
      () => {
        setSessionSyncError(true);
      }
    );

    return () => {
      unsubSessions();
      unsubTimerState();
    };
  }, [
    authReady,
    user,
    loaded,
    commitFinalizedSession,
    persistBookState,
    persistBreakSummary,
    scheduleSessionSync,
  ]);

  // Retry sync on reconnect
  useEffect(() => {
    if (isOnline && user) {
      if (sessionsRef.current.some((s) => s.syncDirty) || bookStateRef.current.syncDirty) {
        void flushSessionSync();
      }
    }
  }, [isOnline, user, flushSessionSync]);

  const setPauseLimit = useCallback((limit: PauseLimitMinutes) => {
    pauseLimitRef.current = limit;
    setPauseLimitState(limit);
    void saveMeta(META_PAUSE_LIMIT, String(limit)).catch(() => {});
  }, []);

  const recordTypingActivity = useCallback(() => {
    if (!loaded) return;
    const now = Date.now();
    setNowMs(now);
    const current = activeTimerRef.current;

    // Starting to type clears "Book closed" and begins a fresh session
    if (bookStateRef.current.bookClosed) {
      setBookOpen(now);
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
      persistActiveTimer(fresh);
      setBreakSummary(null);
      persistBreakSummary(null);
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
      persistActiveTimer(next);
      lastActivePersistRef.current = now;
      return;
    }

    if (current.mode === 'reading') {
      return;
    }

    const evalResult = evaluateActiveTimer(current, now);
    if (evalResult.expired && evalResult.finalizedSession && evalResult.breakSummary) {
      commitFinalizedSession(evalResult.finalizedSession, evalResult.breakSummary);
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
      persistActiveTimer(fresh);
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
      persistActiveTimer(updated);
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
    const now = Date.now();
    setNowMs(now);
    const current = activeTimerRef.current;

    if (bookStateRef.current.bookClosed) {
      setBookOpen(now);
      setBreakSummary(null);
      persistBreakSummary(null);
    }

    if (current?.mode === 'typing') {
      const evalResult = evaluateActiveTimer(current, now);
      const endTs = evalResult.expired ? current.lastActivityAt : now;
      const finished = buildPracticeSession(
        current,
        endTs,
        evalResult.expired,
        evalResult.expired ? `Paused over ${current.pauseLimitMinutes} min` : 'Switched to reading'
      );
      const withoutDup = sessionsRef.current.filter((s) => s.id !== finished.id);
      const nextSessions = [finished, ...withoutDup].sort((a, b) => b.startedAt - a.startedAt);
      sessionsRef.current = nextSessions;
      setSessions(nextSessions);
      void saveSessions([finished]).catch(() => {});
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
    persistActiveTimer(next);
  }, [persistActiveTimer, persistBreakSummary, scheduleSessionSync, setBookOpen]);

  const stopReading = useCallback(() => {
    const current = activeTimerRef.current;
    if (!current || current.mode !== 'reading') return;
    const now = Date.now();
    setNowMs(now);

    const evalResult = evaluateActiveTimer(current, now);
    if (evalResult.expired && evalResult.finalizedSession && evalResult.breakSummary) {
      commitFinalizedSession(evalResult.finalizedSession, evalResult.breakSummary);
      return;
    }

    const session = buildPracticeSession(current, now, false, 'Stopped');
    commitFinalizedSession(session, {
      lastPracticeDurationMs: session.durationMs,
      breakStartedAt: now,
      mode: 'reading',
      stopReason: 'Stopped',
    });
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
        // Typing: strictly end at last keystroke
        endTs = current.lastActivityAt;
      }

      const session = buildPracticeSession(current, endTs, autoStopped, reason);
      commitFinalizedSession(session, null);
    } else {
      // Clear any active break so closed time never counts as break
      setBreakSummary(null);
      persistBreakSummary(null);
    }

    const closed: BookClosedState = {
      bookClosed: true,
      closedAt: now,
      stateUpdatedAt: now,
      syncDirty: true,
    };
    bookStateRef.current = closed;
    setBookState(closed);
    persistBookState(closed);
    scheduleSessionSync(600);
  }, [commitFinalizedSession, persistBookState, persistBreakSummary, scheduleSessionSync]);

  const confirmStillStudying = useCallback(() => {
    const current = activeTimerRef.current;
    if (!current || current.mode !== 'reading') return;
    const now = Date.now();
    setNowMs(now);

    const evalResult = evaluateActiveTimer(current, now);
    if (evalResult.expired && evalResult.finalizedSession && evalResult.breakSummary) {
      commitFinalizedSession(evalResult.finalizedSession, evalResult.breakSummary);
      return;
    }

    const updated: ActiveTimerState = {
      ...current,
      lastActivityAt: now,
      lastConfirmedAt: now,
    };
    activeTimerRef.current = updated;
    setActiveTimer(updated);
    persistActiveTimer(updated);
  }, [commitFinalizedSession, persistActiveTimer]);

  const deleteSession = useCallback(async (sessionId: string) => {
    const nextList = sessionsRef.current.filter((s) => s.id !== sessionId);
    sessionsRef.current = nextList;
    setSessions(nextList);
    try {
      await deleteSessionById(sessionId);
      if (userRef.current && knownRemoteSessionIdsRef.current.has(sessionId) && onlineRef.current) {
        await deleteCloudSession(userRef.current.uid, sessionId);
        knownRemoteSessionIdsRef.current.delete(sessionId);
      }
    } catch {
      setSessionSyncError(true);
    }
  }, []);

  // Save active timer timestamps ONLY (never close the book on tab close or power off!)
  useEffect(() => {
    const flushActive = () => {
      if (activeTimerRef.current) {
        persistActiveTimer(activeTimerRef.current);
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
  };
}
