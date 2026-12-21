import {Book, BookOpen, History, Square} from 'lucide-react';
import {
  PAUSE_LIMIT_OPTIONS,
  type ActiveTimerState,
  type BreakSummary,
  type PauseLimitMinutes,
} from '../types/notebook';
import {formatDurationCompact, formatTimerClock} from '../utils/timerUtils';

interface PracticeTimerBarProps {
  activeTimer: ActiveTimerState | null;
  elapsedPracticeMs: number;
  needsCheckIn: boolean;
  checkInRemainingSeconds: number;
  breakSummary: BreakSummary | null;
  breakDurationMs: number;
  breakCappedAtMidnight: boolean;
  bookClosed: boolean;
  lastPracticeDurationMs: number | null;
  pauseLimitMinutes: PauseLimitMinutes;
  sessionCount: number;
  onPauseLimitChange: (limit: PauseLimitMinutes) => void;
  onStartReading: () => void;
  onStopReading: () => void;
  onCloseBook: () => void;
  onConfirmStillStudying: () => void;
  onOpenHistory: () => void;
}

export function PracticeTimerBar({
  activeTimer,
  elapsedPracticeMs,
  needsCheckIn,
  checkInRemainingSeconds,
  breakSummary,
  breakDurationMs,
  breakCappedAtMidnight,
  bookClosed,
  lastPracticeDurationMs,
  pauseLimitMinutes,
  sessionCount,
  onPauseLimitChange,
  onStartReading,
  onStopReading,
  onCloseBook,
  onConfirmStillStudying,
  onOpenHistory,
}: PracticeTimerBarProps) {
  const isPractising = activeTimer !== null;
  const isReading = activeTimer?.mode === 'reading';

  return (
    <section
      aria-label="Practice timer"
      className="no-print w-full max-w-[794px] rounded-xl border border-slate-300/80 bg-white px-4 py-2.5 shadow-sm"
    >
      <div className="flex flex-wrap items-center justify-between gap-x-4 gap-y-2.5">
        {/* Live status & last practice / break summary */}
        <div className="flex min-w-0 flex-wrap items-center gap-x-2.5 gap-y-0.5 text-sm">
          {isPractising ? (
            <>
              <span className="font-semibold text-emerald-700 whitespace-nowrap">
                Practising
              </span>
              <span className="font-mono text-sm font-semibold text-slate-900 tabular-nums whitespace-nowrap">
                {formatTimerClock(elapsedPracticeMs)}
              </span>
              <span aria-hidden="true" className="text-slate-300">
                ·
              </span>
              <span className="text-xs text-slate-500 whitespace-nowrap">
                {isReading ? 'Reading / reciting' : 'Typing'}
              </span>
            </>
          ) : bookClosed ? (
            <>
              <span className="font-semibold text-slate-700 whitespace-nowrap">
                Book closed
              </span>
              {lastPracticeDurationMs !== null && (
                <>
                  <span aria-hidden="true" className="text-slate-300">
                    ·
                  </span>
                  <span className="text-xs text-slate-500 tabular-nums">
                    Last practice: {formatDurationCompact(lastPracticeDurationMs)}
                  </span>
                </>
              )}
            </>
          ) : breakSummary ? (
            <>
              <span className="font-semibold text-amber-700 whitespace-nowrap">
                On break
              </span>
              <span className="font-mono text-sm font-semibold text-slate-900 tabular-nums whitespace-nowrap">
                {formatTimerClock(breakDurationMs)}
              </span>
              {breakCappedAtMidnight && (
                <span className="text-xs text-slate-500 whitespace-nowrap">
                  (stopped at midnight)
                </span>
              )}
              <span aria-hidden="true" className="text-slate-300">
                ·
              </span>
              <span className="text-xs text-slate-600 tabular-nums">
                Last practice: {formatDurationCompact(breakSummary.lastPracticeDurationMs)}
              </span>
              <span aria-hidden="true" className="hidden text-slate-300 sm:inline">
                ·
              </span>
              <span className="hidden text-xs text-slate-500 tabular-nums sm:inline">
                Break: {formatDurationCompact(breakDurationMs)}
              </span>
            </>
          ) : (
            <span className="text-xs text-slate-500">
              Timer starts automatically when you type
            </span>
          )}
        </div>

        {/* Controls: Pause limit, Study without writing / Stop, Close book, History */}
        <div className="flex flex-wrap items-center gap-2">
          <label className="flex items-center gap-1.5 text-xs text-slate-500 whitespace-nowrap">
            <span>Pause</span>
            <select
              aria-label="Pause limit in minutes"
              value={pauseLimitMinutes}
              disabled={isPractising && activeTimer.mode === 'typing'}
              onChange={(e) =>
                onPauseLimitChange(Number(e.target.value) as PauseLimitMinutes)
              }
              className="h-8 rounded-md border border-slate-300 bg-slate-50 px-2 text-xs font-medium text-slate-800 focus:border-[#2563EB] focus:bg-white focus:outline-none disabled:opacity-60 cursor-pointer"
            >
              {PAUSE_LIMIT_OPTIONS.map((mins) => (
                <option key={mins} value={mins}>
                  {mins} min
                </option>
              ))}
            </select>
          </label>

          {isReading ? (
            <button
              type="button"
              onClick={onStopReading}
              className="inline-flex h-8 items-center gap-1.5 rounded-md bg-red-600 px-3 text-xs font-medium text-white transition-colors hover:bg-red-700 whitespace-nowrap shrink-0 cursor-pointer"
            >
              <Square className="h-3 w-3 fill-current" aria-hidden="true" />
              <span>Stop</span>
            </button>
          ) : (
            <button
              type="button"
              onClick={onStartReading}
              className="inline-flex h-8 items-center gap-1.5 rounded-md border border-slate-300 bg-white px-2.5 text-xs font-medium text-slate-800 transition-colors hover:bg-slate-50 whitespace-nowrap shrink-0 cursor-pointer"
            >
              <BookOpen className="h-3.5 w-3.5" aria-hidden="true" />
              <span>Study without writing</span>
            </button>
          )}

          {!bookClosed && (
            <button
              type="button"
              onClick={onCloseBook}
              className="inline-flex h-8 items-center gap-1.5 rounded-md border border-slate-300 bg-slate-50 px-2.5 text-xs font-medium text-slate-700 transition-colors hover:bg-slate-100 whitespace-nowrap shrink-0 cursor-pointer"
            >
              <Book className="h-3.5 w-3.5" aria-hidden="true" />
              <span>Close book</span>
            </button>
          )}

          <button
            type="button"
            onClick={onOpenHistory}
            aria-label="Open practice session history"
            className="inline-flex h-8 items-center gap-1.5 rounded-md px-2 text-xs font-medium text-slate-700 transition-colors hover:bg-slate-100 whitespace-nowrap shrink-0 cursor-pointer"
          >
            <History className="h-3.5 w-3.5" aria-hidden="true" />
            <span className="tabular-nums">History{sessionCount > 0 ? ` (${sessionCount})` : ''}</span>
          </button>
        </div>
      </div>

      {/* Every 30 minutes check-in for "Study without writing" */}
      {isReading && needsCheckIn && (
        <div
          role="alert"
          className="mt-2.5 flex flex-wrap items-center justify-between gap-3 rounded-lg border border-amber-200 bg-amber-50 px-3.5 py-2.5 text-xs text-amber-900"
        >
          <div>
            <span className="font-semibold">Still studying?</span>{' '}
            <span className="tabular-nums text-amber-800">
              Confirm within {formatTimerClock(checkInRemainingSeconds * 1000)} or time counts only up to your last confirmation.
            </span>
          </div>
          <div className="flex items-center gap-2">
            <button
              type="button"
              onClick={onConfirmStillStudying}
              className="rounded-md bg-[#1E293B] px-3 py-1.5 text-xs font-medium text-white hover:bg-[#334155] whitespace-nowrap cursor-pointer"
            >
              Yes, still studying
            </button>
            <button
              type="button"
              onClick={onStopReading}
              className="rounded-md border border-amber-300 bg-white px-2.5 py-1.5 text-xs font-medium text-amber-900 hover:bg-amber-100 whitespace-nowrap cursor-pointer"
            >
              Stop now
            </button>
          </div>
        </div>
      )}
    </section>
  );
}
