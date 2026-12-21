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
  subscribeToCloudSessions,
} from '../firebase/sessionSyncService';
import type {
  ActiveTimerState,
  BreakSummary,
  PauseLimitMinutes,
  PracticeSession,
} from '../types/notebook';
import {
  buildPracticeSession,
  createDeviceId,
  evaluateActiveTimer,
  isValidPauseLimit,
} from '../utils/timerUtils';

const META_DEVICE_ID = 'timer_device_id';
const META_PAUSE_LIMIT = 'timer_pause_limit_minutes';
const META_ACTIVE_TIMER = 'timer_active_state';
const META_BREAK_SUMMARY = 'timer_last_break_summary';

function safeParseJson<T>(raw: string | null): T | null {
  if (!raw) return null;
  try {
    return JSON.parse(raw) as T;
  } catch {
    return null;
  }
}

interface UsePracticeTimerOptions {
  user: User | null;
  authReady: boolean;
  isOnline: boolean;
  onSyncActivity?: () => void;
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
  const [sessions, setSessions] = useState<PracticeSession[]>([]);
  const [sessionSyncError, setSessionSyncError] = useState(false);

  const deviceIdRef = useRef<string>('');
  const activeTimerRef = useRef<ActiveTimerState | null>(null);
  activeTimerRef.current = activeTimer;
  const sessionsRef = useRef<PracticeSession[]>([]);
  sessionsRef.current = sessions;
  const pauseLimitRef = useRef<PauseLimitMinutes>(2);
  pauseLimitRef.current = pauseLimitMinutes;
  const userRef = useRef<User | null>(user);
  userRef.current = user;
  const onlineRef = useRef<boolean>(isOnline);
  onlineRef.current = isOnline;

  const knownRemoteSessionIdsRef = useRef<Set<string>>(new Set());
  const initialCloudSessionsLoadedRef = useRef(false);
  const syncInFlightRef = useRef(false);
  const syncTimerRef = useRef<number | null>(null);
  const lastActivePersistRef = useRef<number>(0);

  const persistActiveTimer = useCallback((state: ActiveTimerState | null) => {
    void saveMeta(META_ACTIVE_TIMER, state ? JSON.stringify(state) : '').catch(() => {});
  }, []);

  const persistBreakSummary = useCallback((summary: BreakSummary | null) => {
    void saveMeta(META_BREAK_SUMMARY, summary ? JSON.stringify(summary) : '').catch(() => {});
  }, []);

  const flushSessionSync = useCallback(async () => {
    if (syncTimerRef.current !== null) {
      window.clearTimeout(syncTimerRef.current);
      syncTimerRef.current = null;
    }
    const currentUser = userRef.current;
    if (!currentUser || !onlineRef.current || !initialCloudSessionsLoadedRef.current) {
      return;
    }
    const dirty = sessionsRef.current.filter((s) => s.syncDirty);
    if (dirty.length === 0 || syncInFlightRef.current) return;

    syncInFlightRef.current = true;
    try {
      const synced = await pushDirtySessionsToCloud(
        currentUser.uid,
        dirty,
        knownRemoteSessionIdsRef.current
      );
      const syncedById = new Map(synced.map((s) => [s.id, s]));
      const nextList = sessionsRef.current.map((s) => syncedById.get(s.id) ?? s);
      sessionsRef.current = nextList;
      setSessions(nextList);
      setSessionSyncError(false);
      await saveSessions(synced);
    } catch (error) {
      if (!isOfflineLikeError(error)) {
        setSessionSyncError(true);
      }
    } finally {
      syncInFlightRef.current = false;
    }
  }, []);

  const scheduleSessionSync = useCallback(
    (delayMs = 1800) => {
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
    (session: PracticeSession, nextBreak: BreakSummary) => {
      activeTimerRef.current = null;
      setActiveTimer(null);
      persistActiveTimer(null);

      setBreakSummary(nextBreak);
      persistBreakSummary(nextBreak);

      // Save session locally right away (skip duplicate ID collisions)
      const withoutDup = sessionsRef.current.filter((s) => s.id !== session.id);
      const nextSessions = [session, ...withoutDup].sort((a, b) => b.startedAt - a.startedAt);
      sessionsRef.current = nextSessions;
      setSessions(nextSessions);
      void saveSessions([session]).catch(() => {});

      scheduleSessionSync(1500);
    },
    [persistActiveTimer, persistBreakSummary, scheduleSessionSync]
  );

  // Load saved timer timestamps & history from IndexedDB on boot
  useEffect(() => {
    let cancelled = false;

    async function init() {
      try {
        const [rawDevId, rawPause, rawActive, rawBreak, savedSessions] =
          await Promise.all([
            loadMeta(META_DEVICE_ID),
            loadMeta(META_PAUSE_LIMIT),
            loadMeta(META_ACTIVE_TIMER),
            loadMeta(META_BREAK_SUMMARY),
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

        const parsedBreak = safeParseJson<BreakSummary>(rawBreak);
        const parsedActive = safeParseJson<ActiveTimerState>(rawActive);

        let initialSessions = savedSessions;
        let nextActive: ActiveTimerState | null = null;
        let nextBreak: BreakSummary | null = parsedBreak;

        if (parsedActive && typeof parsedActive.startedAt === 'number') {
          const evalResult = evaluateActiveTimer(parsedActive, now);
          if (evalResult.expired && evalResult.finalizedSession && evalResult.breakSummary) {
            // App was closed past the pause limit or check-in deadline!
            const finalized = evalResult.finalizedSession;
            await saveSessions([finalized]);
            await saveMeta(META_ACTIVE_TIMER, '');
            await saveMeta(META_BREAK_SUMMARY, JSON.stringify(evalResult.breakSummary));
            initialSessions = [
              finalized,
              ...savedSessions.filter((s) => s.id !== finalized.id),
            ].sort((a, b) => b.startedAt - a.startedAt);
            nextActive = null;
            nextBreak = evalResult.breakSummary;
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

  // Firestore session sync listener when signed in
  useEffect(() => {
    if (!authReady || !user || !loaded) {
      if (!user) {
        initialCloudSessionsLoadedRef.current = false;
        knownRemoteSessionIdsRef.current.clear();
        setSessionSyncError(false);
      }
      return;
    }

    const uid = user.uid;
    initialCloudSessionsLoadedRef.current = false;

    const unsubscribe = subscribeToCloudSessions(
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

    return unsubscribe;
  }, [authReady, user, loaded, scheduleSessionSync]);

  // Retry session sync on reconnect
  useEffect(() => {
    if (isOnline && user && initialCloudSessionsLoadedRef.current) {
      if (sessionsRef.current.some((s) => s.syncDirty)) {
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

    if (!current) {
      // Start a brand-new typing session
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
      // User is in manual "Study without writing" mode; keep that running undisturbed
      return;
    }

    // Check if the previous gap exceeded the pause limit
    const evalResult = evaluateActiveTimer(current, now);
    if (evalResult.expired && evalResult.finalizedSession && evalResult.breakSummary) {
      // Close old session at its last keystroke, then immediately start a new session at `now`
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

    // Gap within pause limit: extend session seamlessly
    const updated: ActiveTimerState = {
      ...current,
      lastActivityAt: now,
    };
    activeTimerRef.current = updated;
    setActiveTimer(updated);
    // Persist timestamp to IndexedDB at most every 1s so rapid typing stays effortless
    if (now - lastActivePersistRef.current >= 1000) {
      persistActiveTimer(updated);
      lastActivePersistRef.current = now;
    }
  }, [commitFinalizedSession, loaded, persistActiveTimer]);

  const startReading = useCallback(() => {
    const now = Date.now();
    setNowMs(now);
    const current = activeTimerRef.current;

    if (current?.mode === 'typing') {
      // Finalize typing cleanly before switching to reading mode (no overlapping time)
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
  }, [persistActiveTimer, scheduleSessionSync]);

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

  // Ensure active timer timestamp is persisted immediately when hiding/closing tab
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

  const hasUnsyncedSessions = useMemo(
    () => sessions.some((s) => s.syncDirty) || sessionSyncError,
    [sessions, sessionSyncError]
  );

  return {
    activeTimer,
    elapsedPracticeMs: liveEval.elapsedPracticeMs,
    needsCheckIn: liveEval.needsCheckIn,
    checkInRemainingSeconds: liveEval.checkInRemainingSeconds,
    breakSummary,
    pauseLimitMinutes,
    sessions,
    nowMs,
    hasUnsyncedSessions,
    setPauseLimit,
    recordTypingActivity,
    startReading,
    stopReading,
    confirmStillStudying,
    deleteSession,
    flushSessionSync,
  };
}
