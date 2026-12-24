import Color from '@tiptap/extension-color';
import FontFamily from '@tiptap/extension-font-family';
import Highlight from '@tiptap/extension-highlight';
import Link from '@tiptap/extension-link';
import Placeholder from '@tiptap/extension-placeholder';
import Subscript from '@tiptap/extension-subscript';
import Superscript from '@tiptap/extension-superscript';
import {Table, TableCell, TableHeader, TableRow} from '@tiptap/extension-table';
import TaskItem from '@tiptap/extension-task-item';
import TaskList from '@tiptap/extension-task-list';
import TextAlign from '@tiptap/extension-text-align';
import {FontSize, TextStyle} from '@tiptap/extension-text-style';
import Underline from '@tiptap/extension-underline';
import {EditorContent, useEditor} from '@tiptap/react';
import StarterKit from '@tiptap/starter-kit';
import {AlertTriangle} from 'lucide-react';
import {useCallback, useEffect, useMemo, useRef, useState} from 'react';
import {BlockIndent, BlockLineHeight} from '../editor/NotebookFormattingExtensions';
import type {NotebookPage} from '../types/notebook';
import {
  countWords,
  ensureNotebookHtml,
  getBodySizeStatus,
  htmlToPlainText,
  sanitizeNotebookHtml,
} from '../utils/htmlSanitizer';
import {FindReplacePanel} from './FindReplacePanel';
import {RichTextToolbar} from './RichTextToolbar';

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

const TYPING_INPUT_TYPES = new Set([
  'insertText',
  'insertCompositionText',
  'insertParagraph',
  'insertLineBreak',
  'deleteContentBackward',
  'deleteContentForward',
]);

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
  const pasteGuardUntilRef = useRef<number>(0);
  const formattingGuardUntilRef = useRef<number>(0);
  const lastEmittedHtmlRef = useRef<string>('');
  const pageIdRef = useRef<string>(page.id);
  pageIdRef.current = page.id;

  const onBodyChangeRef = useRef(onBodyChange);
  onBodyChangeRef.current = onBodyChange;
  const onTypingActivityRef = useRef(onTypingActivity);
  onTypingActivityRef.current = onTypingActivity;
  const onBackspaceAtStartRef = useRef(onBackspaceAtStart);
  onBackspaceAtStartRef.current = onBackspaceAtStart;
  const previousPageNumberRef = useRef(previousPageNumber);
  previousPageNumberRef.current = previousPageNumber;

  const [findOpen, setFindOpen] = useState(false);

  const initialHtml = useMemo(() => {
    const html = ensureNotebookHtml(page.body);
    lastEmittedHtmlRef.current = html;
    return html;
    // Only compute initial content per mounted page key
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, []);

  const [wordCount, setWordCount] = useState(() => countWords(htmlToPlainText(page.body)));

  const markPasteOrDrop = useCallback(() => {
    pasteGuardUntilRef.current = Date.now() + 350;
  }, []);

  const markFormattingAction = useCallback(() => {
    formattingGuardUntilRef.current = Date.now() + 250;
  }, []);

  const triggerTypingIfAllowed = useCallback(() => {
    if (readOnly || !onTypingActivityRef.current) return;
    const now = Date.now();
    if (now < pasteGuardUntilRef.current || now < formattingGuardUntilRef.current) return;
    onTypingActivityRef.current();
  }, [readOnly]);

  const notifyHeaderFieldTyping = (nativeEvent: Event) => {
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

  const editor = useEditor({
    editable: !readOnly,
    content: initialHtml,
    extensions: [
      StarterKit.configure({
        link: false,
        underline: false,
        heading: {levels: [1, 2, 3]},
      }),
      Underline,
      Superscript,
      Subscript,
      TextStyle,
      Color,
      FontFamily,
      FontSize,
      Highlight.configure({multicolor: true}),
      TextAlign.configure({types: ['heading', 'paragraph']}),
      TaskList,
      TaskItem.configure({nested: true}),
      Link.configure({
        openOnClick: false,
        autolink: true,
        protocols: ['http', 'https', 'mailto', 'tel'],
        HTMLAttributes: {
          target: '_blank',
          rel: 'noopener noreferrer',
        },
      }),
      Table.configure({resizable: false}),
      TableRow,
      TableHeader,
      TableCell,
      Placeholder.configure({
        placeholder: 'Start writing here...',
      }),
      BlockIndent,
      BlockLineHeight,
    ],
    editorProps: {
      attributes: {
        class: 'notebook-richtext-editor',
        spellcheck: 'true',
        'aria-label': `Page ${pageNumber} writing area`,
      },
      // Paste handling: allow rich formatting/text safely via DOMPurify, strip scripts/images, never count as practice.
      transformPastedHTML(html) {
        markPasteOrDrop();
        return sanitizeNotebookHtml(html);
      },
      handleDOMEvents: {
        paste: () => {
          markPasteOrDrop();
          return false;
        },
        drop: () => {
          markPasteOrDrop();
          return false;
        },
        beforeinput: (_view, event) => {
          const inputType = (event as InputEvent).inputType ?? '';
          if (
            inputType.startsWith('insertFromPaste') ||
            inputType === 'insertFromDrop' ||
            inputType === 'insertFromYank'
          ) {
            markPasteOrDrop();
            return false;
          }
          if (inputType === 'historyUndo' || inputType === 'historyRedo') {
            markFormattingAction();
            return false;
          }
          if (inputType.startsWith('format')) {
            markFormattingAction();
            return false;
          }
          if (TYPING_INPUT_TYPES.has(inputType)) {
            triggerTypingIfAllowed();
          }
          return false;
        },
        compositionend: () => {
          // Ensures Gujarati / IME mobile keyboards count composed words as real typing
          triggerTypingIfAllowed();
          return false;
        },
      },
      handleKeyDown: (view, event) => {
        // Ctrl/Cmd+H opens Find & Replace inside the editor
        if ((event.metaKey || event.ctrlKey) && event.key.toLowerCase() === 'h') {
          event.preventDefault();
          setFindOpen(true);
          return true;
        }
        // Formatting & undo/redo shortcuts must never count as practice typing
        if (event.metaKey || event.ctrlKey) {
          const key = event.key.toLowerCase();
          if (['b', 'i', 'u', 'z', 'y'].includes(key)) {
            markFormattingAction();
            return false;
          }
        }
        // Backspace at very start of a continuation page moves back cleanly
        if (
          event.key === 'Backspace' &&
          previousPageNumberRef.current !== null &&
          view.state.selection.empty &&
          view.state.selection.from === 1
        ) {
          event.preventDefault();
          onBackspaceAtStartRef.current(pageIdRef.current);
          return true;
        }
        return false;
      },
    },
    onUpdate: ({editor: ed}) => {
      const rawHtml = ed.isEmpty ? '' : ed.getHTML();
      const sanitized = sanitizeNotebookHtml(rawHtml);
      lastEmittedHtmlRef.current = sanitized;
      setWordCount(countWords(ed.getText({blockSeparator: '\n'})));
      onBodyChangeRef.current(pageIdRef.current, sanitized, ed.state.selection.from);
    },
  });

  // Sync external page updates (e.g. cloud sync from another device) without clobbering active typing
  useEffect(() => {
    if (!editor || editor.isDestroyed) return;
    const normalized = ensureNotebookHtml(page.body);
    if (normalized === lastEmittedHtmlRef.current) return;
    lastEmittedHtmlRef.current = normalized;
    markFormattingAction();
    editor.commands.setContent(normalized, {emitUpdate: false});
    setWordCount(countWords(editor.getText({blockSeparator: '\n'})));
  }, [editor, page.body, markFormattingAction]);

  // Apply pending focus/caret transfers (e.g., new page or backspace jump from next page)
  useEffect(() => {
    if (!editor || editor.isDestroyed || pendingCaretOffset === null || readOnly) return;
    const targetPos =
      pendingCaretOffset > 0 ? editor.state.doc.content.size : 'start';
    markFormattingAction();
    editor.commands.focus(targetPos);
    onPendingCaretApplied();
  }, [editor, pendingCaretOffset, readOnly, onPendingCaretApplied, markFormattingAction]);

  const sizeStatus = useMemo(() => getBodySizeStatus(page.body), [page.body]);

  const animationClass =
    turnDirection === 'next'
      ? 'animate-page-next'
      : turnDirection === 'prev'
        ? 'animate-page-prev'
        : '';

  return (
    <article
      className={`notebook-page-card relative mx-auto box-border w-full min-w-0 max-w-[800px] shrink-0 rounded-sm bg-white select-text ${
        printLayout ? 'notebook-page-print-layout' : ''
      } ${animationClass}`}
    >
      {/* Classic vertical rose double margin lines (narrower on phones so text fills width) */}
      <div
        className={`notebook-margin-line-outer ${printLayout ? 'lg:left-[68px]' : ''}`}
        aria-hidden="true"
      />
      <div
        className={`notebook-margin-line ${printLayout ? 'lg:left-[72px]' : ''}`}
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
        className={`relative box-border flex w-full min-w-0 flex-col justify-end pt-5 pb-3 pl-[30px] pr-3.5 sm:pt-7 sm:pl-[68px] sm:pr-7 md:pl-[86px] md:pr-10 ${
          printLayout ? 'lg:pt-8 lg:pl-[86px] lg:pr-[54px]' : ''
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
                notifyHeaderFieldTyping(e.nativeEvent);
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
              notifyHeaderFieldTyping(e.nativeEvent);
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
              notifyHeaderFieldTyping(e.nativeEvent);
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

      {/* Firestore free-limit page size warning */}
      {sizeStatus.level !== 'none' && (
        <div
          role="alert"
          className={`no-print flex items-start gap-2 border-b px-3 py-2 text-xs ${
            sizeStatus.level === 'critical'
              ? 'border-red-200 bg-red-50 text-red-800'
              : 'border-amber-200 bg-amber-50 text-amber-900'
          }`}
        >
          <AlertTriangle className="mt-0.5 h-3.5 w-3.5 shrink-0" aria-hidden="true" />
          <span>{sizeStatus.message}</span>
        </div>
      )}

      {/* Rich text formatting toolbar (wrapped ribbon on desktop, keyboard-docked scrolling row on phone) */}
      {!readOnly && (
        <RichTextToolbar
          editor={editor}
          wordCount={wordCount}
          findOpen={findOpen}
          onToggleFind={() => setFindOpen((v) => !v)}
          onFormattingAction={markFormattingAction}
        />
      )}

      {/* Non-blocking Find & Replace panel */}
      <FindReplacePanel
        editor={editor}
        isOpen={findOpen && !readOnly}
        onClose={() => {
          setFindOpen(false);
          editor?.commands.focus();
        }}
        onProgrammaticEdit={markFormattingAction}
      />

      {/* Fluid Ruled Rich Text Writing Area (wraps to screen width, grows taller as you write) */}
      <div
        className={`notebook-ruled-area relative box-border w-full min-w-0 pl-[30px] pr-3.5 sm:pl-[68px] sm:pr-7 md:pl-[86px] md:pr-10 ${
          printLayout ? 'lg:pl-[86px] lg:pr-[54px]' : ''
        }`}
        onClick={(e) => {
          if (e.target === e.currentTarget && editor && !readOnly) {
            markFormattingAction();
            editor.commands.focus('end');
          }
        }}
      >
        <EditorContent editor={editor} />
      </div>

      {/* Page Footer with page number in bottom-right corner */}
      <footer
        className={`box-border flex min-h-[56px] w-full min-w-0 items-center justify-between gap-2 pt-3 pb-4 pl-[30px] pr-3.5 sm:min-h-[68px] sm:pl-[68px] sm:pr-7 md:pl-[86px] md:pr-10 ${
          printLayout ? 'lg:min-h-[75px] lg:pl-[86px] lg:pr-[54px]' : ''
        }`}
      >
        <div className="min-w-0 truncate text-[12px] text-slate-400">
          {previousPageNumber !== null ? `Continued from page ${previousPageNumber}` : ''}
        </div>
        <div
          className="flex shrink-0 items-center gap-3 text-[13px] text-slate-500 tabular-nums"
          style={{fontFamily: 'var(--font-paper)'}}
        >
          <span className="text-[11px] font-sans text-slate-400 md:hidden">
            {wordCount} {wordCount === 1 ? 'word' : 'words'}
          </span>
          <span className="font-medium text-slate-600" aria-label={`Page ${pageNumber}`}>
            {pageNumber}
          </span>
        </div>
      </footer>
    </article>
  );
}
