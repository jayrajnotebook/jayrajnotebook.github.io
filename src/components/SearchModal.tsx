import {Search, X} from 'lucide-react';
import {useEffect, useMemo, useRef, useState} from 'react';
import type {NotebookPage, PageSearchResult} from '../types/notebook';
import {formatShortDate} from '../utils/dateFormat';
import {htmlToPlainText} from '../utils/htmlSanitizer';

interface SearchModalProps {
  isOpen: boolean;
  pages: NotebookPage[];
  onClose: () => void;
  onSelectPage: (pageId: string) => void;
}

function buildSnippet(text: string, queryLower: string): string {
  const normalized = text.replace(/\s+/g, ' ').trim();
  const idx = normalized.toLowerCase().indexOf(queryLower);
  if (idx === -1) return normalized.slice(0, 110);
  const start = Math.max(0, idx - 34);
  const end = Math.min(normalized.length, idx + queryLower.length + 62);
  const prefix = start > 0 ? '…' : '';
  const suffix = end < normalized.length ? '…' : '';
  return `${prefix}${normalized.slice(start, end)}${suffix}`;
}

export function SearchModal({isOpen, pages, onClose, onSelectPage}: SearchModalProps) {
  const [query, setQuery] = useState('');
  const inputRef = useRef<HTMLInputElement | null>(null);

  useEffect(() => {
    if (isOpen) {
      setTimeout(() => inputRef.current?.focus(), 20);
    } else {
      setQuery('');
    }
  }, [isOpen]);

  useEffect(() => {
    if (!isOpen) return;
    const handleKey = (e: KeyboardEvent) => {
      if (e.key === 'Escape') onClose();
    };
    window.addEventListener('keydown', handleKey);
    return () => window.removeEventListener('keydown', handleKey);
  }, [isOpen, onClose]);

  const results = useMemo<PageSearchResult[]>(() => {
    const trimmed = query.trim();
    if (!trimmed) return [];
    const q = trimmed.toLowerCase();

    const matches: PageSearchResult[] = [];
    pages.forEach((page, index) => {
      const checks: Array<{field: PageSearchResult['matchedField']; value: string}> = [
        {field: 'Heading', value: page.heading},
        {field: 'Subheading', value: page.subheading},
        {field: 'Note', value: page.note},
        {field: 'Writing', value: htmlToPlainText(page.body)},
        {field: 'Date', value: `${page.date} ${formatShortDate(page.date)}`},
        {field: 'Day', value: page.day},
      ];

      for (const check of checks) {
        if (check.value && check.value.toLowerCase().includes(q)) {
          matches.push({
            pageId: page.id,
            pageNumber: index + 1,
            heading: page.heading.trim() || 'Untitled page',
            date: formatShortDate(page.date),
            matchedField: check.field,
            snippet: buildSnippet(check.value, q),
          });
          break;
        }
      }
    });

    return matches;
  }, [pages, query]);

  if (!isOpen) return null;

  return (
    <div
      className="no-print fixed inset-0 z-50 flex items-start justify-center bg-slate-900/40 px-4 pt-[12vh]"
      role="dialog"
      aria-modal="true"
      aria-label="Search notebook pages"
    >
      <button
        type="button"
        aria-label="Close search"
        onClick={onClose}
        className="fixed inset-0 cursor-default"
      />
      <div className="relative z-10 w-full max-w-lg overflow-hidden rounded-xl bg-white shadow-2xl">
        <div className="flex items-center gap-3 border-b border-slate-200 px-4 py-3">
          <Search className="h-4 w-4 shrink-0 text-slate-400" aria-hidden="true" />
          <input
            ref={inputRef}
            type="search"
            value={query}
            onChange={(e) => setQuery(e.target.value)}
            placeholder="Search heading, note, date, or writing..."
            className="min-w-0 flex-1 bg-transparent text-[15px] text-slate-900 placeholder:text-slate-400 focus:outline-none"
          />
          <button
            type="button"
            onClick={onClose}
            aria-label="Close search"
            className="inline-flex h-8 w-8 shrink-0 items-center justify-center rounded-md text-slate-400 hover:bg-slate-100 hover:text-slate-800 cursor-pointer"
          >
            <X className="h-4 w-4" />
          </button>
        </div>

        <div className="max-h-[55vh] overflow-y-auto">
          {query.trim() === '' ? (
            <p className="px-5 py-8 text-center text-sm text-slate-500">
              Type a word, heading, or date to search all {pages.length}{' '}
              {pages.length === 1 ? 'page' : 'pages'}.
            </p>
          ) : results.length === 0 ? (
            <p className="px-5 py-8 text-center text-sm text-slate-500">
              No pages match &ldquo;{query.trim()}&rdquo;.
            </p>
          ) : (
            <ul className="divide-y divide-slate-100">
              {results.map((result) => (
                <li key={result.pageId}>
                  <button
                    type="button"
                    onClick={() => {
                      onSelectPage(result.pageId);
                      onClose();
                    }}
                    className="flex w-full flex-col gap-1 px-5 py-3.5 text-left transition-colors hover:bg-slate-50 cursor-pointer"
                  >
                    <div className="flex items-baseline justify-between gap-3">
                      <span className="truncate text-sm font-semibold text-slate-900">
                        {result.heading}
                      </span>
                      <span className="shrink-0 text-xs font-medium text-[#2563EB] tabular-nums">
                        Page {result.pageNumber}
                      </span>
                    </div>
                    <p className="text-xs text-slate-500">
                      {result.matchedField} · {result.date}
                    </p>
                    <p className="line-clamp-2 text-xs leading-relaxed text-slate-600">
                      {result.snippet}
                    </p>
                  </button>
                </li>
              ))}
            </ul>
          )}
        </div>
      </div>
    </div>
  );
}
