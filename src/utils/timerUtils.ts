import {
  PAUSE_LIMIT_OPTIONS,
  SESSION_LIMITS,
  type ActiveTimerState,
  type BreakSummary,
  type PauseLimitMinutes,
  type PracticeSession,
} from '../types/notebook';

export const READING_CHECKIN_INTERVAL_MS = 30 * 60 * 1000; // 30 minutes
export const READING_CHECKIN_GRACE_MS = 2 * 60 * 1000; // 2 minutes to answer

function pad2(n: number): string {
  return String(n).padStart(2, '0');
}

export function getLocalDateKey(timestampMs: number): string {
  const d = new Date(timestampMs);
  return `${d.getFullYear()}-${pad2(d.getMonth() + 1)}-${pad2(d.getDate())}`;
}

/**
 * Returns local 00:00:00.000 of the calendar day immediately after `timestampMs`.
 * Forgotten breaks automatically stop counting at this boundary.
 */
export function getMidnightAfter(timestampMs: number): number {
  const d = new Date(timestampMs);
  return new Date(d.getFullYear(), d.getMonth(), d.getDate() + 1, 0, 0, 0, 0).getTime();
}

export function getBreakElapsedInfo(
  breakStartedAt: number,
  nowMs: number
): {breakDurationMs: number; cappedAtMidnight: boolean} {
  const midnightCutoff = getMidnightAfter(breakStartedAt);
  const cappedAtMidnight = nowMs >= midnightCutoff;
  const effectiveEnd = cappedAtMidnight ? midnightCutoff : nowMs;
  return {
    breakDurationMs: Math.max(0, effectiveEnd - breakStartedAt),
    cappedAtMidnight,
  };
}

export function formatClockTime(timestampMs: number): string {
  const d = new Date(timestampMs);
  return `${pad2(d.getHours())}:${pad2(d.getMinutes())}`;
}

export function formatDurationCompact(durationMs: number): string {
  const totalSeconds = Math.max(0, Math.floor(durationMs / 1000));
  const hours = Math.floor(totalSeconds / 3600);
  const minutes = Math.floor((totalSeconds % 3600) / 60);
  const seconds = totalSeconds % 60;

  if (hours > 0) {
    return `${hours}h ${pad2(minutes)}m ${pad2(seconds)}s`;
  }
  if (minutes > 0) {
    return `${minutes}m ${pad2(seconds)}s`;
  }
  return `${seconds}s`;
}

export function formatTimerClock(durationMs: number): string {
  const totalSeconds = Math.max(0, Math.floor(durationMs / 1000));
  const hours = Math.floor(totalSeconds / 3600);
  const minutes = Math.floor((totalSeconds % 3600) / 60);
  const seconds = totalSeconds % 60;
  if (hours > 0) {
    return `${hours}:${pad2(minutes)}:${pad2(seconds)}`;
  }
  return `${pad2(minutes)}:${pad2(seconds)}`;
}

export function isValidPauseLimit(value: number): value is PauseLimitMinutes {
  return (PAUSE_LIMIT_OPTIONS as readonly number[]).includes(value);
}

export function createDeviceId(): string {
  if (typeof crypto !== 'undefined' && typeof crypto.randomUUID === 'function') {
    return `dev_${crypto.randomUUID().replace(/-/g, '').slice(0, 16)}`;
  }
  return `dev_${Date.now().toString(36)}_${Math.random().toString(36).slice(2, 10)}`;
}

export function buildPracticeSession(
  active: ActiveTimerState,
  endedAt: number,
  autoStopped: boolean,
  stopReason: string,
  ownerId?: string
): PracticeSession {
  const safeEnd = Math.max(active.startedAt, endedAt);
  const durationMs = Math.min(SESSION_LIMITS.maxDurationMs, Math.max(0, safeEnd - active.startedAt));
  const now = Date.now();
  return {
    id: `${active.deviceId}_${active.startedAt}`,
    ...(ownerId ? {ownerId} : {}),
    deviceId: active.deviceId,
    mode: active.mode,
    date: getLocalDateKey(active.startedAt),
    startedAt: active.startedAt,
    endedAt: active.startedAt + durationMs,
    durationMs,
    pauseLimitMinutes: active.pauseLimitMinutes,
    autoStopped,
    stopReason: stopReason.slice(0, SESSION_LIMITS.stopReasonMaxLength),
    syncDirty: true,
    createdAt: now,
    updatedAt: now,
  };
}

export interface EvaluatedTimer {
  expired: boolean;
  finalizedSession: PracticeSession | null;
  breakSummary: BreakSummary | null;
  elapsedPracticeMs: number;
  needsCheckIn: boolean;
  checkInRemainingSeconds: number;
}

/**
 * Pure timestamp calculation: stays 100% accurate even after closing the app,
 * refreshing the browser, or switching off the device.
 */
export function evaluateActiveTimer(
  active: ActiveTimerState,
  now: number
): EvaluatedTimer {
  if (active.mode === 'typing') {
    const gapMs = Math.max(0, now - active.lastActivityAt);
    const limitMs = active.pauseLimitMinutes * 60 * 1000;

    if (gapMs > limitMs) {
      // Practice ended at the LAST keystroke; break started right there.
      const session = buildPracticeSession(
        active,
        active.lastActivityAt,
        true,
        `Paused over ${active.pauseLimitMinutes} min`
      );
      return {
        expired: true,
        finalizedSession: session,
        breakSummary: {
          lastPracticeDurationMs: session.durationMs,
          breakStartedAt: active.lastActivityAt,
          mode: 'typing',
          stopReason: session.stopReason,
        },
        elapsedPracticeMs: session.durationMs,
        needsCheckIn: false,
        checkInRemainingSeconds: 0,
      };
    }

    return {
      expired: false,
      finalizedSession: null,
      breakSummary: null,
      elapsedPracticeMs: Math.max(0, now - active.startedAt),
      needsCheckIn: false,
      checkInRemainingSeconds: 0,
    };
  }

  // Reading / reciting mode ("Study without writing")
  const checkInDueAt = active.lastConfirmedAt + READING_CHECKIN_INTERVAL_MS;
  const checkInDeadlineAt = checkInDueAt + READING_CHECKIN_GRACE_MS;

  if (now > checkInDeadlineAt) {
    // Missed the 2-minute confirmation window: count ONLY up to last confirmation.
    const session = buildPracticeSession(
      active,
      active.lastConfirmedAt,
      true,
      'Missed check-in — counted to last confirm'
    );
    return {
      expired: true,
      finalizedSession: session,
      breakSummary: {
        lastPracticeDurationMs: session.durationMs,
        breakStartedAt: active.lastConfirmedAt,
        mode: 'reading',
        stopReason: session.stopReason,
      },
      elapsedPracticeMs: session.durationMs,
      needsCheckIn: false,
      checkInRemainingSeconds: 0,
    };
  }

  const needsCheckIn = now >= checkInDueAt;
  const checkInRemainingSeconds = needsCheckIn
    ? Math.max(0, Math.ceil((checkInDeadlineAt - now) / 1000))
    : 0;

  return {
    expired: false,
    finalizedSession: null,
    breakSummary: null,
    elapsedPracticeMs: Math.max(0, now - active.startedAt),
    needsCheckIn,
    checkInRemainingSeconds,
  };
}

export interface TimeInterval {
  start: number;
  end: number;
}

/**
 * Merges overlapping practice intervals so simultaneous sessions across
 * multiple devices are NEVER counted twice.
 */
export function mergeTimeIntervals(sessions: PracticeSession[]): TimeInterval[] {
  const valid = sessions
    .filter((s) => s.endedAt > s.startedAt && s.durationMs > 0)
    .map((s) => ({start: s.startedAt, end: s.endedAt}))
    .sort((a, b) => a.start - b.start || a.end - b.end);

  const merged: TimeInterval[] = [];
  for (const interval of valid) {
    const last = merged[merged.length - 1];
    if (!last || interval.start > last.end) {
      merged.push({...interval});
    } else if (interval.end > last.end) {
      last.end = interval.end;
    }
  }
  return merged;
}

export function calculateMergedDurationMs(sessions: PracticeSession[]): number {
  return mergeTimeIntervals(sessions).reduce((sum, iv) => sum + (iv.end - iv.start), 0);
}

/**
 * Returns session IDs that overlap in time with at least one other session
 * (so the history list can transparently explain deduplication).
 */
export function findOverlappingSessionIds(sessions: PracticeSession[]): Set<string> {
  const overlapping = new Set<string>();
  const sorted = [...sessions]
    .filter((s) => s.endedAt > s.startedAt)
    .sort((a, b) => a.startedAt - b.startedAt);

  for (let i = 0; i < sorted.length; i++) {
    for (let j = i + 1; j < sorted.length; j++) {
      if (sorted[j].startedAt < sorted[i].endedAt) {
        overlapping.add(sorted[i].id);
        overlapping.add(sorted[j].id);
      } else {
        break;
      }
    }
  }
  return overlapping;
}
