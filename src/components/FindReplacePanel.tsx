import type {Editor} from '@tiptap/react';
import {ChevronDown, ChevronUp, X} from 'lucide-react';
import {useCallback, useEffect, useMemo, useRef, useState} from 'react';

interface TextMatch {
  from: number;
  to: number;
}

function collectMatches(editor: Editor, query: string, caseSensitive: boolean): TextMatch[] {
  if (!query) return [];
  const needle = caseSensitive ? query : query.toLowerCase();
  const matches: TextMatch[] = [];

  editor.state.doc.descendants((node, pos) => {
    if (!node.isText || !node.text) return;
    const haystack = caseSensitive ? node.text : node.text.toLowerCase();
    let startIdx = 0;
    while (startIdx < haystack.length) {
      const idx = haystack.indexOf(needle, startIdx);
      if (idx === -1) break;
      matches.push({from: pos + idx, to: pos + idx + query.length});
      startIdx = idx + Math.max(1, needle.length);
    }
  });

  return matches;
}

interface FindReplacePanelProps {
  editor: Editor | null;
  isOpen: boolean;
  onClose: () => void;
  onProgrammaticEdit: () => void;
}

export function FindReplacePanel({
  editor,
  isOpen,
  onClose,
  onProgrammaticEdit,
}: FindReplacePanelProps) {
  const [findText, setFindText] = useState('');
  const [replaceText, setReplaceText] = useState('');
  const [caseSensitive, setCaseSensitive] = useState(false);
  const [activeMatchIdx, setActiveMatchIdx] = useState(0);
  const [docTick, setDocTick] = useState(0);
  const findInputRef = useRef<HTMLInputElement | null>(null);

  useEffect(() => {
    if (isOpen) {
      window.setTimeout(() => findInputRef.current?.focus(), 20);
    }
  }, [isOpen]);

  useEffect(() => {
    if (!editor || !isOpen) return;
    const onUpdate = () => setDocTick((t) => t + 1);
    editor.on('update', onUpdate);
    return () => {
      editor.off('update', onUpdate);
    };
  }, [editor, isOpen]);

  const matches = useMemo(() => {
    if (!editor || !isOpen || !findText) return [];
    // Include docTick to refresh match offsets after edits
    void docTick;
    return collectMatches(editor, findText, caseSensitive);
  }, [editor, isOpen, findText, caseSensitive, docTick]);

  useEffect(() => {
    if (matches.length === 0) {
      setActiveMatchIdx(0);
    } else if (activeMatchIdx >= matches.length) {
      setActiveMatchIdx(0);
    }
  }, [matches.length, activeMatchIdx]);

  const selectMatch = useCallback(
    (index: number) => {
      if (!editor || matches.length === 0) return;
      const clamped = ((index % matches.length) + matches.length) % matches.length;
      const match = matches[clamped];
      setActiveMatchIdx(clamped);
      onProgrammaticEdit();
      editor.chain().focus().setTextSelection({from: match.from, to: match.to}).run();
      try {
        const coords = editor.view.coordsAtPos(match.from);
        if (coords.top < 80 || coords.bottom > window.innerHeight - 120) {
          const domNode = editor.view.nodeDOM(match.from);
          if (domNode instanceof HTMLElement) {
            domNode.scrollIntoView({block: 'center', behavior: 'smooth'});
          }
        }
      } catch {
        // Ignore coordinate lookup errors on detached nodes
      }
    },
    [editor, matches, onProgrammaticEdit]
  );

  const handleReplaceCurrent = () => {
    if (!editor || matches.length === 0) return;
    const match = matches[activeMatchIdx] ?? matches[0];
    onProgrammaticEdit();
    editor
      .chain()
      .focus()
      .insertContentAt({from: match.from, to: match.to}, replaceText)
      .run();
  };

  const handleReplaceAll = () => {
    if (!editor || matches.length === 0) return;
    onProgrammaticEdit();
    // Apply from end to start so earlier positions remain valid
    const tr = editor.state.tr;
    for (let i = matches.length - 1; i >= 0; i -= 1) {
      const m = matches[i];
      if (replaceText.length > 0) {
        tr.insertText(replaceText, m.from, m.to);
      } else {
        tr.delete(m.from, m.to);
      }
    }
    editor.view.dispatch(tr);
    editor.view.focus();
  };

  if (!isOpen) return null;

  return (
    <div
      role="region"
      aria-label="Find and replace"
      className="no-print border-b border-slate-200 bg-slate-50 px-2.5 py-2 text-xs text-slate-800 sm:px-4"
    >
      <div className="flex flex-wrap items-center gap-2">
        <input
          ref={findInputRef}
          type="text"
          value={findText}
          onChange={(e) => {
            setFindText(e.target.value);
            setActiveMatchIdx(0);
          }}
          onKeyDown={(e) => {
            if (e.key === 'Enter') {
              e.preventDefault();
              selectMatch(e.shiftKey ? activeMatchIdx - 1 : activeMatchIdx + 1);
            } else if (e.key === 'Escape') {
              e.preventDefault();
              onClose();
            }
          }}
          placeholder="Find text..."
          className="h-8 min-w-[130px] flex-1 rounded-md border border-slate-300 bg-white px-2.5 text-[16px] text-slate-900 placeholder:text-slate-400 focus:border-[#2563EB] focus:outline-none sm:max-w-[190px] sm:text-xs"
        />

        <input
          type="text"
          value={replaceText}
          onChange={(e) => setReplaceText(e.target.value)}
          onKeyDown={(e) => {
            if (e.key === 'Enter') {
              e.preventDefault();
              handleReplaceCurrent();
            } else if (e.key === 'Escape') {
              e.preventDefault();
              onClose();
            }
          }}
          placeholder="Replace with..."
          className="h-8 min-w-[130px] flex-1 rounded-md border border-slate-300 bg-white px-2.5 text-[16px] text-slate-900 placeholder:text-slate-400 focus:border-[#2563EB] focus:outline-none sm:max-w-[190px] sm:text-xs"
        />

        <label className="flex items-center gap-1 text-xs text-slate-600 whitespace-nowrap cursor-pointer">
          <input
            type="checkbox"
            checked={caseSensitive}
            onChange={(e) => setCaseSensitive(e.target.checked)}
            className="h-3.5 w-3.5 accent-[#2563EB]"
          />
          <span>Aa</span>
        </label>

        <span className="min-w-[60px] text-center text-[11px] font-medium text-slate-500 tabular-nums whitespace-nowrap">
          {findText
            ? matches.length > 0
              ? `${activeMatchIdx + 1} of ${matches.length}`
              : 'No match'
            : ''}
        </span>

        <div className="flex items-center gap-1">
          <button
            type="button"
            disabled={matches.length === 0}
            onClick={() => selectMatch(activeMatchIdx - 1)}
            aria-label="Previous match"
            className="inline-flex h-8 w-8 items-center justify-center rounded-md border border-slate-300 bg-white text-slate-700 hover:bg-slate-100 disabled:opacity-40 cursor-pointer"
          >
            <ChevronUp className="h-3.5 w-3.5" aria-hidden="true" />
          </button>
          <button
            type="button"
            disabled={matches.length === 0}
            onClick={() => selectMatch(activeMatchIdx + 1)}
            aria-label="Next match"
            className="inline-flex h-8 w-8 items-center justify-center rounded-md border border-slate-300 bg-white text-slate-700 hover:bg-slate-100 disabled:opacity-40 cursor-pointer"
          >
            <ChevronDown className="h-3.5 w-3.5" aria-hidden="true" />
          </button>
          <button
            type="button"
            disabled={matches.length === 0}
            onClick={handleReplaceCurrent}
            className="h-8 rounded-md border border-slate-300 bg-white px-2.5 text-xs font-medium text-slate-800 hover:bg-slate-100 disabled:opacity-40 whitespace-nowrap cursor-pointer"
          >
            Replace
          </button>
          <button
            type="button"
            disabled={matches.length === 0}
            onClick={handleReplaceAll}
            className="h-8 rounded-md bg-[#1E293B] px-2.5 text-xs font-medium text-white hover:bg-[#334155] disabled:opacity-40 whitespace-nowrap cursor-pointer"
          >
            All
          </button>
          <button
            type="button"
            onClick={onClose}
            aria-label="Close find and replace"
            className="inline-flex h-8 w-8 items-center justify-center rounded-md text-slate-500 hover:bg-slate-200 hover:text-slate-900 cursor-pointer"
          >
            <X className="h-4 w-4" aria-hidden="true" />
          </button>
        </div>
      </div>
    </div>
  );
}
