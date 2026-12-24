import {type ChangeEvent, type KeyboardEvent, useCallback, useEffect, useLayoutEffect, useRef} from 'react';
import type {NotebookPage} from '../types/notebook';

const FLUID_LINE_HEIGHT_PX = 32;
const MIN_WRITING_LINES_MOBILE = 14; // 448px
const MIN_WRITING_LINES_DESKTOP = 18; // 576px
const MIN_WRITING_LINES_PRINT_LAYOUT = 25; // 800px (classic A4 preview height)

interface A4LinedPageProps {
  page: NotebookPage;
  pageNumber: number;
  previousPageNumber: number | null;
  printLayout: boolean;
  turnDirection: 'next' | 'prev' | null;
  pendingCaretOffset: number | null;
  onPendingCaretApplied: () => void;
  onFieldChange: (
    pageId: string,
    field: 'heading' | 'subheading' | 'date' | 'day' | 'time' | 'note',
    value: string
  ) => void;
  onBodyChange: (pageId: string, value: string, caretOffset: number | null) => void;
  onBackspaceAtStart: (pageId: string) => void;
  onTypingActivity?: () => void;
  readOnly?: boolean;
}

export function A4LinedPage({
  page,
  pageNumber,
  previousPageNumber,
  printLayout,
  turnDirection,
  pendingCaretOffset,
  onPendingCaretApplied,
  onFieldChange,
  onBodyChange,
  onBackspaceAtStart,
  onTypingActivity,
  readOnly = false,
}: A4LinedPageProps) {
  const textareaRef = useRef<HTMLTextAreaElement | null>(null);
  const pasteGuardUntilRef = useRef<number>(0);

  const markPasteOrDrop = () => {
    pasteGuardUntilRef.current = Date.now() + 250;
  };

  const notifyRealTyping = (nativeEvent: Event) => {
    if (!onTypingActivity || readOnly) return;
    if (Date.now() < pasteGuardUntilRef.current) return;
    const inputType = (nativeEvent as InputEvent).inputType ?? '';
    if (
      inputType.startsWith('insertFromPaste') ||
      inputType === 'insertFromDrop' ||
      inputType === 'insertFromYank'
    ) {
      return;
    }
    onTypingActivity();
  };

  // Auto-grow the writing textarea vertically as the user writes or resizes/rotates the screen.
  const resizeTextarea = useCallback(() => {
    const el = textareaRef.current;
    if (!el) return;
    const isDesktop = typeof window !== 'undefined' && window.innerWidth >= 640;
    const minLines = printLayout
      ? MIN_WRITING_LINES_PRINT_LAYOUT
      : isDesktop
        ? MIN_WRITING_LINES_DESKTOP
        : MIN_WRITING_LINES_MOBILE;
    const minHeight = minLines * FLUID_LINE_HEIGHT_PX;

    el.style.height = 'auto';
    const rawHeight = Math.max(minHeight, el.scrollHeight);
    // Snap upward to a full ruled-line pitch so bottom margin aligns cleanly with the last rule.
    const snappedHeight = Math.ceil(rawHeight / FLUID_LINE_HEIGHT_PX) * FLUID_LINE_HEIGHT_PX;
    el.style.height = `${snappedHeight}px`;
  }, [printLayout]);

  useLayoutEffect(() => {
    resizeTextarea();
  }, [page.body, page.id, printLayout, resizeTextarea]);

  useEffect(() => {
    const el = textareaRef.current;
    if (!el) return;
    const ro = new ResizeObserver(() => resizeTextarea());
    ro.observe(el);
    window.addEventListener('orientationchange', resizeTextarea);
    return () => {
      ro.disconnect();
      window.removeEventListener('orientationchange', resizeTextarea);
    };
  }, [resizeTextarea]);

  // Move cursor cleanly when backspace or page navigation transfers focus to this page.
  useEffect(() => {
    if (pendingCaretOffset === null || readOnly) return;
    const el = textareaRef.current;
    if (!el) return;
    const safePos = Math.max(0, Math.min(pendingCaretOffset, el.value.length));
    el.focus();
    el.setSelectionRange(safePos, safePos);
    onPendingCaretApplied();
  }, [pendingCaretOffset, page.id, readOnly, onPendingCaretApplied]);

  const handleBodyInput = (e: ChangeEvent<HTMLTextAreaElement>) => {
    notifyRealTyping(e.nativeEvent);
    onBodyChange(page.id, e.target.value, e.target.selectionStart);
  };

  const handleBodyKeyDown = (e: KeyboardEvent<HTMLTextAreaElement>) => {
    if (
      e.key === 'Backspace' &&
      previousPageNumber !== null &&
      e.currentTarget.selectionStart === 0 &&
      e.currentTarget.selectionEnd === 0
    ) {
      e.preventDefault();
      onBackspaceAtStart(page.id);
    }
  };

  const animationClass =
    turnDirection === 'next'
      ? 'animate-page-next'
      : turnDirection === 'prev'
        ? 'animate-page-prev'
        : '';

  return (
    <article
      className={`notebook-page-card relative mx-auto w-full min-w-0 max-w-[800px] shrink-0 overflow-x-hidden rounded-sm bg-white select-text ${
        printLayout ? 'notebook-page-print-layout lg:max-w-[794px] lg:min-h-[1123px]' : ''
      } ${animationClass}`}
    >
      {/* Classic vertical rose double margin lines (narrower on phones so text fills width) */}
      <div
        className={`notebook-margin-line-outer ${
          printLayout ? 'lg:left-[68px]' : ''
        }`}
        aria-hidden="true"
      />
      <div
        className={`notebook-margin-line ${
          printLayout ? 'lg:left-[72px]' : ''
        }`}
        aria-hidden="true"
      />

      {/* Subtle hole-punch accents on larger screens / desktop print layout */}
      <div
        className={`pointer-events-none absolute top-0 bottom-0 left-[22px] z-[2] flex-col justify-between py-[165px] ${
          printLayout ? 'hidden lg:flex' : 'hidden md:flex'
        }`}
        aria-hidden="true"
      >
        <span className="h-[16px] w-[16px] rounded-full border border-slate-300/80 bg-[#e6eaef]/75 shadow-[inset_0_1px_2px_rgba(15,23,42,0.12)]" />
        <span className="h-[16px] w-[16px] rounded-full border border-slate-300/80 bg-[#e6eaef]/75 shadow-[inset_0_1px_2px_rgba(15,23,42,0.12)]" />
        <span className="h-[16px] w-[16px] rounded-full border border-slate-300/80 bg-[#e6eaef]/75 shadow-[inset_0_1px_2px_rgba(15,23,42,0.12)]" />
      </div>

      {/* Top Page Header: Heading, Subheading, Date, Day, Time, Note */}
      <div
        className={`relative flex flex-col justify-end pt-5 pb-3 pl-[30px] pr-3.5 sm:pt-7 sm:pl-[68px] sm:pr-7 md:pl-[86px] md:pr-10 ${
          printLayout ? 'lg:min-h-[238px] lg:pt-8 lg:pl-[86px] lg:pr-[54px]' : ''
        }`}
      >
        {/* Heading + Date/Day/Time (stacked on phones for comfortable editing, side-by-side on sm+) */}
        <div className="flex flex-col gap-3 pb-2.5 sm:flex-row sm:items-end sm:justify-between sm:gap-5">
          <div className="min-w-0 flex-1 border-b border-slate-300/90 pb-1">
            <label htmlFor={`heading-${page.id}`} className="sr-only">
              Page heading
            </label>
            <input
              id={`heading-${page.id}`}
              type="text"
              readOnly={readOnly}
              value={page.heading}
              onPaste={markPasteOrDrop}
              onDrop={markPasteOrDrop}
              onChange={(e) => {
                notifyRealTyping(e.nativeEvent);
                onFieldChange(page.id, 'heading', e.target.value);
              }}
              placeholder="Heading"
              style={{fontFamily: 'var(--font-paper)'}}
              className="w-full min-w-0 bg-transparent text-[20px] font-semibold leading-snug text-[#162033] placeholder:text-slate-400/80 focus:outline-none sm:text-[22px]"
            />
          </div>

          {/* Date, Day, Time metadata */}
          <div className="grid w-full min-w-0 grid-cols-1 gap-x-3 gap-y-2 text-[13px] leading-tight text-slate-600 min-[420px]:grid-cols-2 sm:w-auto sm:shrink-0 sm:grid-cols-[40px_124px] sm:gap-x-2 sm:gap-y-1 sm:text-[12px]">
            <label className="flex min-w-0 flex-col gap-0.5 sm:contents">
              <span className="text-[11px] text-slate-500 sm:self-center sm:text-[12px]">
                Date
              </span>
              <input
                id={`date-${page.id}`}
                type="date"
                readOnly={readOnly}
                value={page.date}
                onChange={(e) => onFieldChange(page.id, 'date', e.target.value)}
                className="paper-meta-input w-full min-w-0 border-b border-slate-300/80 bg-transparent pb-0.5 text-[16px] font-medium text-[#1e293b] tabular-nums focus:border-[#2563EB] focus:outline-none sm:text-[12px]"
              />
            </label>

            <label className="flex min-w-0 flex-col gap-0.5 sm:contents">
              <span className="text-[11px] text-slate-500 sm:self-center sm:text-[12px]">
                Time
              </span>
              <input
                id={`time-${page.id}`}
                type="time"
                readOnly={readOnly}
                value={page.time}
                onChange={(e) => onFieldChange(page.id, 'time', e.target.value)}
                className="paper-meta-input w-full min-w-0 border-b border-slate-300/80 bg-transparent pb-0.5 text-[16px] font-medium text-[#1e293b] tabular-nums focus:border-[#2563EB] focus:outline-none sm:text-[12px]"
              />
            </label>

            <label className="flex min-w-0 flex-col gap-0.5 min-[420px]:col-span-2 sm:contents">
              <span className="text-[11px] text-slate-500 sm:self-center sm:text-[12px]">
                Day
              </span>
              <input
                id={`day-${page.id}`}
                type="text"
                readOnly={readOnly}
                value={page.day}
                onChange={(e) => onFieldChange(page.id, 'day', e.target.value)}
                placeholder="Day"
                className="w-full min-w-0 border-b border-slate-300/80 bg-transparent pb-0.5 text-[16px] font-medium text-[#1e293b] placeholder:text-slate-400 focus:border-[#2563EB] focus:outline-none sm:text-[12px]"
              />
            </label>
          </div>
        </div>

        {/* Subheading */}
        <div className="border-b border-slate-200/95 py-1.5">
          <label htmlFor={`subheading-${page.id}`} className="sr-only">
            Subheading
          </label>
          <input
            id={`subheading-${page.id}`}
            type="text"
            readOnly={readOnly}
            value={page.subheading}
            onPaste={markPasteOrDrop}
            onDrop={markPasteOrDrop}
            onChange={(e) => {
              notifyRealTyping(e.nativeEvent);
              onFieldChange(page.id, 'subheading', e.target.value);
            }}
            placeholder="Subheading"
            style={{fontFamily: 'var(--font-paper)'}}
            className="w-full min-w-0 bg-transparent text-[16px] leading-snug text-slate-700 placeholder:text-slate-400/80 focus:outline-none"
          />
        </div>

        {/* Note */}
        <div className="flex items-baseline gap-2 pt-2 pb-1">
          <label
            htmlFor={`note-${page.id}`}
            className="shrink-0 text-[13px] font-medium text-slate-500"
          >
            Note:
          </label>
          <input
            id={`note-${page.id}`}
            type="text"
            readOnly={readOnly}
            value={page.note}
            onPaste={markPasteOrDrop}
            onDrop={markPasteOrDrop}
            onChange={(e) => {
              notifyRealTyping(e.nativeEvent);
              onFieldChange(page.id, 'note', e.target.value);
            }}
            placeholder="Short reminder, topic, or reference"
            className="w-full min-w-0 bg-transparent text-[16px] italic text-slate-700 placeholder:text-slate-400/75 placeholder:not-italic focus:outline-none sm:text-[14px]"
          />
        </div>

        {/* Classic double rule marking start of ruled writing lines */}
        <div
          className="absolute right-0 bottom-0 left-0 h-[4px] border-t border-b border-[#d6808c]/65"
          aria-hidden="true"
        />
      </div>

      {/* Fluid Ruled Writing Area (wraps to screen width, grows taller as you write) */}
      <div
        className={`notebook-ruled-area relative w-full pl-[30px] pr-3.5 sm:pl-[68px] sm:pr-7 md:pl-[86px] md:pr-10 ${
          printLayout ? 'lg:pl-[86px] lg:pr-[54px]' : ''
        }`}
      >
        <label htmlFor={`body-${page.id}`} className="sr-only">
          Page {pageNumber} writing area
        </label>
        <textarea
          ref={textareaRef}
          id={`body-${page.id}`}
          readOnly={readOnly}
          value={page.body}
          onPaste={markPasteOrDrop}
          onDrop={markPasteOrDrop}
          onChange={handleBodyInput}
          onKeyDown={handleBodyKeyDown}
          spellCheck={true}
          rows={MIN_WRITING_LINES_MOBILE}
          placeholder="Start writing here..."
          className="notebook-writing-text block w-full min-w-0 resize-none overflow-hidden border-0 bg-transparent p-0 placeholder:text-slate-400/70 focus:outline-none"
        />
      </div>

      {/* Page Footer with page number in bottom-right corner */}
      <footer
        className={`flex min-h-[56px] w-full items-center justify-between gap-2 pt-3 pb-4 pl-[30px] pr-3.5 sm:min-h-[68px] sm:pl-[68px] sm:pr-7 md:pl-[86px] md:pr-10 ${
          printLayout ? 'lg:min-h-[75px] lg:pl-[86px] lg:pr-[54px]' : ''
        }`}
      >
        <div className="min-w-0 truncate text-[12px] text-slate-400">
          {previousPageNumber !== null ? `Continued from page ${previousPageNumber}` : ''}
        </div>
        <div
          className="shrink-0 text-[14px] font-medium text-slate-600 tabular-nums"
          style={{fontFamily: 'var(--font-paper)'}}
          aria-label={`Page ${pageNumber}`}
        >
          {pageNumber}
        </div>
      </footer>
    </article>
  );
}
