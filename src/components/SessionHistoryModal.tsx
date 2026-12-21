import {Trash2, X} from 'lucide-react';
import {useEffect, useMemo, useState} from 'react';
import type {PracticeSession} from '../types/notebook';
import {formatShortDate} from '../utils/dateFormat';
import {
  calculateMergedDurationMs,
  findOverlappingSessionIds,
  formatClockTime,
  formatDurationCompact,
  getLocalDateKey,
} from '../utils/timerUtils';

interface SessionHistoryModalProps {
  isOpen: boolean;
  sessions: PracticeSession[];
  onClose: () => void;
  onDeleteSession: (sessionId: string) => void;
}

export function SessionHistoryModal({
  isOpen,
  sessions,
  onClose,
  onDeleteSession,
}: SessionHistoryModalProps) {
  const [confirmDeleteId, setConfirmDeleteId] = useState<string | null>(null);

  useEffect(() => {
    if (!isOpen) {
      setConfirmDeleteId(null);
      return;
    }
    const handleKey = (e: KeyboardEvent) => {
      if (e.key === 'Escape') onClose();
    };
    window.addEventListener('keydown', handleKey);
    return () => window.removeEventListener('keydown', handleKey);
  }, [isOpen, onClose]);

  const stats = useMemo(() => {
    const todayKey = getLocalDateKey(Date.now());
    const todaySessions = sessions.filter((s) => s.date === todayKey);
    const overlappingIds = findOverlappingSessionIds(sessions);
    return {
      todayMs: calculateMergedDurationMs(todaySessions),
      totalMs: calculateMergedDurationMs(sessions),
      overlappingIds,
    };
  }, [sessions]);

  if (!isOpen) return null;

  return (
    <div
      className="no-print fixed inset-0 z-50 flex items-center justify-center bg-slate-900/40 p-4"
      role="dialog"
      aria-modal="true"
      aria-label="Practice session history"
    >
      <button
        type="button"
        aria-label="Close session history"
        onClick={onClose}
        className="fixed inset-0 cursor-default"
      />

      <div className="relative z-10 flex max-h-[82vh] w-full max-w-2xl flex-col overflow-hidden rounded-xl bg-white shadow-2xl">
        <div className="flex items-start justify-between gap-4 border-b border-slate-200 px-5 py-4">
          <div>
            <h2 className="text-base font-semibold text-slate-900">Practice history</h2>
            <p className="mt-1 flex flex-wrap items-center gap-x-2 text-xs text-slate-500 tabular-nums">
              <span>Today: {formatDurationCompact(stats.todayMs)}</span>
              <span aria-hidden="true">·</span>
              <span>Total: {formatDurationCompact(stats.totalMs)}</span>
              <span aria-hidden="true">·</span>
              <span>{sessions.length} {sessions.length === 1 ? 'session' : 'sessions'}</span>
            </p>
            {stats.overlappingIds.size > 0 && (
              <p className="mt-1 text-[11px] text-slate-500">
                Overlapping sessions from multiple devices are counted once in totals.
              </p>
            )}
          </div>
          <button
            type="button"
            onClick={onClose}
            aria-label="Close session history"
            className="inline-flex h-9 w-9 shrink-0 items-center justify-center rounded-lg text-slate-500 hover:bg-slate-100 hover:text-slate-900 cursor-pointer"
          >
            <X className="h-4 w-4" />
          </button>
        </div>

        <div className="flex-1 overflow-y-auto">
          {sessions.length === 0 ? (
            <div className="px-6 py-12 text-center">
              <p className="text-sm font-medium text-slate-700">No sessions recorded yet</p>
              <p className="mt-1 text-xs text-slate-500">
                Start typing on any page or tap &ldquo;Study without writing&rdquo; to track practice time.
              </p>
            </div>
          ) : (
            <div className="overflow-x-auto">
              <table className="w-full text-left text-sm">
                <thead className="border-b border-slate-200 bg-slate-50 text-xs font-medium text-slate-500">
                  <tr>
                    <th className="px-5 py-2.5">Date</th>
                    <th className="px-3 py-2.5">Start</th>
                    <th className="px-3 py-2.5">End</th>
                    <th className="px-3 py-2.5">Duration</th>
                    <th className="px-3 py-2.5">Type</th>
                    <th className="px-4 py-2.5 text-right" aria-label="Actions" />
                  </tr>
                </thead>
                <tbody className="divide-y divide-slate-100">
                  {sessions.map((session) => {
                    const isOverlapping = stats.overlappingIds.has(session.id);
                    const isConfirming = confirmDeleteId === session.id;
                    return (
                      <tr key={session.id} className="hover:bg-slate-50/70">
                        <td className="px-5 py-3 text-xs font-medium text-slate-800 whitespace-nowrap tabular-nums">
                          <div>{formatShortDate(session.date)}</div>
                          {isOverlapping && (
                            <div className="mt-0.5 text-[11px] font-normal text-slate-400">
                              overlaps · counted once
                            </div>
                          )}
                        </td>
                        <td className="px-3 py-3 text-xs text-slate-600 whitespace-nowrap tabular-nums">
                          {formatClockTime(session.startedAt)}
                        </td>
                        <td className="px-3 py-3 text-xs text-slate-600 whitespace-nowrap tabular-nums">
                          {formatClockTime(session.endedAt)}
                        </td>
                        <td className="px-3 py-3 text-xs font-semibold text-slate-900 whitespace-nowrap tabular-nums">
                          {formatDurationCompact(session.durationMs)}
                        </td>
                        <td className="px-3 py-3 text-xs text-slate-600 whitespace-nowrap">
                          <div>{session.mode === 'reading' ? 'Reading' : 'Typing'}</div>
                          {session.stopReason && session.autoStopped && (
                            <div className="mt-0.5 text-[11px] text-slate-400">
                              {session.stopReason}
                            </div>
                          )}
                        </td>
                        <td className="px-4 py-3 text-right whitespace-nowrap">
                          {isConfirming ? (
                            <div className="inline-flex items-center gap-1.5 text-xs">
                              <button
                                type="button"
                                onClick={() => setConfirmDeleteId(null)}
                                className="rounded px-2 py-1 text-slate-600 hover:bg-slate-200 cursor-pointer"
                              >
                                Cancel
                              </button>
                              <button
                                type="button"
                                onClick={() => {
                                  onDeleteSession(session.id);
                                  setConfirmDeleteId(null);
                                }}
                                className="rounded bg-red-600 px-2 py-1 font-medium text-white hover:bg-red-700 cursor-pointer"
                              >
                                Delete
                              </button>
                            </div>
                          ) : (
                            <button
                              type="button"
                              onClick={() => setConfirmDeleteId(session.id)}
                              aria-label="Delete session"
                              className="inline-flex h-7 w-7 items-center justify-center rounded-md text-slate-400 hover:bg-red-50 hover:text-red-600 cursor-pointer"
                            >
                              <Trash2 className="h-3.5 w-3.5" />
                            </button>
                          )}
                        </td>
                      </tr>
                    );
                  })}
                </tbody>
              </table>
            </div>
          )}
        </div>
      </div>
    </div>
  );
}
