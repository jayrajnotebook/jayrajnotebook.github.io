import {type ChangeEvent, type KeyboardEvent, useEffect, useRef} from 'react';
import {
  A4_HEIGHT_PX,
  A4_WIDTH_PX,
  FOOTER_HEIGHT_PX,
  HEADER_HEIGHT_PX,
  TEXT_LEFT_PX,
  TEXT_RIGHT_PX,
  WRITING_AREA_HEIGHT_PX,
  WRITING_AREA_WIDTH_PX,
  type NotebookPage,
} from '../types/notebook';

interface A4LinedPageProps {
  page: NotebookPage;
  pageNumber: number;
  previousPageNumber: number | null;
  scale: number;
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
  scale,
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

  // Move cursor cleanly when overflow or backspace transfers focus to this page.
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

  const scaledWidth = Math.round(A4_WIDTH_PX * scale);
  const scaledHeight = Math.round(A4_HEIGHT_PX * scale);
  const animationClass =
    turnDirection === 'next'
      ? 'animate-page-next'
      : turnDirection === 'prev'
        ? 'animate-page-prev'
        : '';

  return (
    <div
      className={`a4-scale-wrapper relative shrink-0 ${animationClass}`}
      style={{width: `${scaledWidth}px`, height: `${scaledHeight}px`}}
    >
      <div
        className="a4-sheet origin-top-left select-text"
        style={{
          transform: scale === 1 ? 'none' : `scale(${scale})`,
          width: `${A4_WIDTH_PX}px`,
          height: `${A4_HEIGHT_PX}px`,
        }}
      >
        {/* Classic notebook vertical rose double margin lines */}
        <div className="a4-margin-line-outer" aria-hidden="true" />
        <div className="a4-margin-line" aria-hidden="true" />

        {/* Subtle three-hole punch marks along left margin for authentic paper feel */}
        <div
          className="pointer-events-none absolute left-[24px] top-0 bottom-0 z-[2] flex flex-col justify-between py-[165px]"
          aria-hidden="true"
        >
          <span className="h-[18px] w-[18px] rounded-full border border-slate-300/80 bg-[#e6eaef]/75 shadow-[inset_0_1px_2px_rgba(15,23,42,0.12)]" />
          <span className="h-[18px] w-[18px] rounded-full border border-slate-300/80 bg-[#e6eaef]/75 shadow-[inset_0_1px_2px_rgba(15,23,42,0.12)]" />
          <span className="h-[18px] w-[18px] rounded-full border border-slate-300/80 bg-[#e6eaef]/75 shadow-[inset_0_1px_2px_rgba(15,23,42,0.12)]" />
        </div>

        {/* Fixed A4 Page Header (238px height) */}
        <div
          className="absolute top-0 right-0 left-0 flex flex-col justify-end"
          style={{
            height: `${HEADER_HEIGHT_PX}px`,
            paddingLeft: `${TEXT_LEFT_PX}px`,
            paddingRight: `${TEXT_RIGHT_PX}px`,
          }}
        >
          {/* Row 1: Heading + automatic editable Date / Day / Time */}
          <div className="flex items-end justify-between gap-6 pb-2.5">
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
                className="w-full bg-transparent text-[22px] font-semibold leading-tight text-[#162033] placeholder:text-slate-400/80 focus:outline-none"
              />
            </div>

            <div className="grid shrink-0 grid-cols-[40px_118px] gap-x-2 gap-y-1 text-[12px] leading-tight text-slate-600">
              <label htmlFor={`date-${page.id}`} className="self-center text-slate-500">
                Date
              </label>
              <input
                id={`date-${page.id}`}
                type="date"
                readOnly={readOnly}
                value={page.date}
                onChange={(e) => onFieldChange(page.id, 'date', e.target.value)}
                className="paper-meta-input w-full border-b border-slate-300/80 bg-transparent pb-0.5 text-[12px] font-medium text-[#1e293b] tabular-nums focus:border-[#2563EB] focus:outline-none"
              />

              <label htmlFor={`day-${page.id}`} className="self-center text-slate-500">
                Day
              </label>
              <input
                id={`day-${page.id}`}
                type="text"
                readOnly={readOnly}
                value={page.day}
                onChange={(e) => onFieldChange(page.id, 'day', e.target.value)}
                placeholder="Day"
                className="w-full border-b border-slate-300/80 bg-transparent pb-0.5 text-[12px] font-medium text-[#1e293b] placeholder:text-slate-400 focus:border-[#2563EB] focus:outline-none"
              />

              <label htmlFor={`time-${page.id}`} className="self-center text-slate-500">
                Time
              </label>
              <input
                id={`time-${page.id}`}
                type="time"
                readOnly={readOnly}
                value={page.time}
                onChange={(e) => onFieldChange(page.id, 'time', e.target.value)}
                className="paper-meta-input w-full border-b border-slate-300/80 bg-transparent pb-0.5 text-[12px] font-medium text-[#1e293b] tabular-nums focus:border-[#2563EB] focus:outline-none"
              />
            </div>
          </div>

          {/* Row 2: Subheading */}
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
              className="w-full bg-transparent text-[15px] leading-snug text-slate-700 placeholder:text-slate-400/80 focus:outline-none"
            />
          </div>

          {/* Row 3: Note field */}
          <div className="flex items-baseline gap-2.5 pt-2 pb-3">
            <label
              htmlFor={`note-${page.id}`}
              className="shrink-0 text-[12px] font-medium text-slate-500"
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
              className="w-full bg-transparent text-[13.5px] italic text-slate-700 placeholder:text-slate-400/75 placeholder:not-italic focus:outline-none"
            />
          </div>

          {/* Classic double rule marking start of ruled writing lines */}
          <div
            className="absolute right-0 bottom-0 left-0 h-[4px] border-t border-b border-[#d6808c]/65"
            aria-hidden="true"
          />
        </div>

        {/* Fixed 27-Line Ruled Writing Area (810px exact height) */}
        <div
          className="a4-ruled-area absolute right-0 left-0"
          style={{
            top: `${HEADER_HEIGHT_PX}px`,
            height: `${WRITING_AREA_HEIGHT_PX}px`,
          }}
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
            placeholder="Start writing here..."
            className="a4-writing-text absolute m-0 resize-none overflow-hidden border-0 bg-transparent p-0 placeholder:text-slate-400/70 focus:outline-none"
            style={{
              top: 0,
              left: `${TEXT_LEFT_PX}px`,
              width: `${WRITING_AREA_WIDTH_PX}px`,
              height: `${WRITING_AREA_HEIGHT_PX}px`,
              transform: 'translateY(1px)',
            }}
          />
        </div>

        {/* Fixed A4 Footer (75px height) with page number in bottom-right corner */}
        <div
          className="absolute right-0 bottom-0 left-0 flex items-center justify-between"
          style={{
            height: `${FOOTER_HEIGHT_PX}px`,
            paddingLeft: `${TEXT_LEFT_PX}px`,
            paddingRight: `${TEXT_RIGHT_PX}px`,
          }}
        >
          <div className="text-[12px] text-slate-400">
            {previousPageNumber !== null ? `Continued from page ${previousPageNumber}` : ''}
          </div>
          <div
            className="text-[13px] font-medium text-slate-600 tabular-nums"
            style={{fontFamily: 'var(--font-paper)'}}
            aria-label={`Page ${pageNumber}`}
          >
            {pageNumber}
          </div>
        </div>
      </div>
    </div>
  );
}
