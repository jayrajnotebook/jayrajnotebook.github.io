import {Plus, Printer, RotateCcw, Share2, Trash2, X} from 'lucide-react';
import {useState} from 'react';
import type {NotebookPage} from '../types/notebook';
import {formatShortDate} from '../utils/dateFormat';
import {htmlToPlainText} from '../utils/htmlSanitizer';

interface PageIndexDrawerProps {
  isOpen: boolean;
  pages: NotebookPage[];
  trashedPages: NotebookPage[];
  activePageId: string;
  onClose: () => void;
  onSelectPage: (pageId: string) => void;
  onAddPage: () => void;
  onTrashPage: (pageId: string) => void;
  onRestorePage: (pageId: string) => void;
  onDeleteForever: (pageId: string) => void;
  onPrint: () => void;
  onShare: () => void;
}

export function PageIndexDrawer({
  isOpen,
  pages,
  trashedPages,
  activePageId,
  onClose,
  onSelectPage,
  onAddPage,
  onTrashPage,
  onRestorePage,
  onDeleteForever,
  onPrint,
  onShare,
}: PageIndexDrawerProps) {
  const [tab, setTab] = useState<'pages' | 'trash'>('pages');
  const [confirmTrashId, setConfirmTrashId] = useState<string | null>(null);
  const [confirmForeverId, setConfirmForeverId] = useState<string | null>(null);

  if (!isOpen) return null;

  const closeDrawer = () => {
    setConfirmTrashId(null);
    setConfirmForeverId(null);
    onClose();
  };

  return (
    <div
      className="no-print fixed inset-0 z-40 flex"
      role="dialog"
      aria-modal="true"
      aria-label="Pages and Trash"
    >
      {/* Backdrop */}
      <button
        type="button"
        aria-label="Close pages list"
        onClick={closeDrawer}
        className="flex-1 bg-slate-900/35 transition-opacity cursor-default"
      />

      {/* Side panel */}
      <aside className="order-first flex h-full w-full max-w-xs flex-col border-r border-slate-200 bg-white shadow-xl sm:max-w-[336px]">
        <div className="border-b border-slate-200 px-5 pt-4 pb-3">
          <div className="flex items-center justify-between gap-2">
            <div>
              <h2 className="text-[15px] font-semibold text-slate-900">Jayraj Notebook</h2>
              <p className="text-xs text-slate-500 tabular-nums">
                {pages.length} {pages.length === 1 ? 'page' : 'pages'}
                {trashedPages.length > 0 ? ` · ${trashedPages.length} in Trash` : ''}
              </p>
            </div>
            <button
              type="button"
              onClick={closeDrawer}
              aria-label="Close pages list"
              className="inline-flex h-10 w-10 items-center justify-center rounded-lg text-slate-500 transition-colors hover:bg-slate-100 hover:text-slate-900 cursor-pointer"
            >
              <X className="h-4 w-4" />
            </button>
          </div>

          {/* Segmented filter tabs: Pages / Trash */}
          <div className="mt-3 grid grid-cols-2 gap-1 rounded-lg bg-slate-100 p-1">
            <button
              type="button"
              onClick={() => {
                setTab('pages');
                setConfirmForeverId(null);
              }}
              className={`rounded-md py-1.5 text-xs font-medium transition-colors cursor-pointer ${
                tab === 'pages'
                  ? 'bg-white text-slate-900 shadow-sm'
                  : 'text-slate-600 hover:text-slate-900'
              }`}
            >
              Pages ({pages.length})
            </button>
            <button
              type="button"
              onClick={() => {
                setTab('trash');
                setConfirmTrashId(null);
              }}
              className={`rounded-md py-1.5 text-xs font-medium transition-colors cursor-pointer ${
                tab === 'trash'
                  ? 'bg-white text-slate-900 shadow-sm'
                  : 'text-slate-600 hover:text-slate-900'
              }`}
            >
              Trash ({trashedPages.length})
            </button>
          </div>
        </div>

        <div className="flex-1 overflow-y-auto divide-y divide-slate-100">
          {tab === 'pages' ? (
            pages.map((page, index) => {
              const pageNum = index + 1;
              const isActive = page.id === activePageId;
              const isConfirming = confirmTrashId === page.id;
              const preview = htmlToPlainText(page.body).trim().replace(/\s+/g, ' ').slice(0, 72);
              const title = page.heading.trim() || 'Untitled page';

              return (
                <div
                  key={page.id}
                  className={`group relative px-4 py-3.5 transition-colors ${
                    isActive ? 'bg-slate-100/90' : 'hover:bg-slate-50'
                  }`}
                >
                  <div className="flex items-start gap-3">
                    <button
                      type="button"
                      onClick={() => {
                        onSelectPage(page.id);
                        closeDrawer();
                      }}
                      className="flex min-w-0 flex-1 items-start gap-3 text-left cursor-pointer"
                    >
                      <span
                        className={`mt-0.5 w-7 shrink-0 text-right text-xs font-medium tabular-nums ${
                          isActive ? 'text-[#2563EB]' : 'text-slate-400'
                        }`}
                      >
                        {pageNum}
                      </span>
                      <div className="min-w-0 flex-1">
                        <p
                          className={`truncate text-sm ${
                            isActive ? 'font-semibold text-slate-900' : 'font-medium text-slate-800'
                          }`}
                        >
                          {title}
                        </p>
                        <p className="mt-0.5 text-xs text-slate-500 tabular-nums">
                          {formatShortDate(page.date)}
                          {page.day ? ` · ${page.day}` : ''}
                          {page.continuedFromPageId ? ' · cont.' : ''}
                          {page.conflictFromPageId ? ' · conflict copy' : ''}
                        </p>
                        {preview && (
                          <p className="mt-1 truncate text-xs text-slate-400">{preview}</p>
                        )}
                      </div>
                    </button>

                    {!isConfirming && (
                      <button
                        type="button"
                        onClick={() => setConfirmTrashId(page.id)}
                        aria-label={`Move page ${pageNum} to Trash`}
                        className="inline-flex h-8 w-8 shrink-0 items-center justify-center rounded-md text-slate-400 opacity-75 transition-colors hover:bg-red-50 hover:text-red-600 sm:opacity-0 sm:group-hover:opacity-100 sm:focus:opacity-100 cursor-pointer"
                      >
                        <Trash2 className="h-3.5 w-3.5" />
                      </button>
                    )}
                  </div>

                  {isConfirming && (
                    <div className="mt-2.5 flex items-center justify-between gap-2 pl-10 text-xs">
                      <span className="text-slate-700">Move page {pageNum} to Trash?</span>
                      <div className="flex items-center gap-1.5">
                        <button
                          type="button"
                          onClick={() => setConfirmTrashId(null)}
                          className="rounded-md px-2.5 py-1 text-slate-600 hover:bg-slate-200 cursor-pointer"
                        >
                          Cancel
                        </button>
                        <button
                          type="button"
                          onClick={() => {
                            onTrashPage(page.id);
                            setConfirmTrashId(null);
                          }}
                          className="rounded-md bg-red-600 px-2.5 py-1 font-medium text-white hover:bg-red-700 cursor-pointer"
                        >
                          Move
                        </button>
                      </div>
                    </div>
                  )}
                </div>
              );
            })
          ) : trashedPages.length === 0 ? (
            <div className="px-6 py-12 text-center">
              <p className="text-sm font-medium text-slate-700">Trash is empty</p>
              <p className="mt-1 text-xs text-slate-500">
                Deleted pages stay here so you can restore them anytime.
              </p>
            </div>
          ) : (
            trashedPages.map((page) => {
              const title = page.heading.trim() || 'Untitled page';
              const preview = htmlToPlainText(page.body).trim().replace(/\s+/g, ' ').slice(0, 72);
              const isConfirming = confirmForeverId === page.id;

              return (
                <div key={page.id} className="px-4 py-3.5 hover:bg-slate-50">
                  <div className="min-w-0">
                    <p className="truncate text-sm font-medium text-slate-800">{title}</p>
                    <p className="mt-0.5 text-xs text-slate-500 tabular-nums">
                      {page.date ? formatShortDate(page.date) : 'No date'}
                      {page.deletedAt
                        ? ` · deleted ${new Date(page.deletedAt).toLocaleDateString()}`
                        : ''}
                    </p>
                    {preview && (
                      <p className="mt-1 truncate text-xs text-slate-400">{preview}</p>
                    )}
                  </div>

                  {!isConfirming ? (
                    <div className="mt-2.5 flex items-center gap-2">
                      <button
                        type="button"
                        onClick={() => {
                          onRestorePage(page.id);
                          setTab('pages');
                        }}
                        className="inline-flex items-center gap-1.5 rounded-md border border-slate-300 bg-white px-2.5 py-1 text-xs font-medium text-slate-700 transition-colors hover:bg-slate-100 cursor-pointer"
                      >
                        <RotateCcw className="h-3.5 w-3.5" aria-hidden="true" />
                        <span>Restore</span>
                      </button>

                      <button
                        type="button"
                        onClick={() => setConfirmForeverId(page.id)}
                        className="inline-flex items-center gap-1 rounded-md px-2.5 py-1 text-xs font-medium text-red-600 transition-colors hover:bg-red-50 cursor-pointer"
                      >
                        <Trash2 className="h-3.5 w-3.5" aria-hidden="true" />
                        <span>Delete forever</span>
                      </button>
                    </div>
                  ) : (
                    <div className="mt-2.5 flex items-center justify-between gap-2 text-xs">
                      <span className="text-red-700">Delete permanently?</span>
                      <div className="flex items-center gap-1.5">
                        <button
                          type="button"
                          onClick={() => setConfirmForeverId(null)}
                          className="rounded-md px-2.5 py-1 text-slate-600 hover:bg-slate-200 cursor-pointer"
                        >
                          Cancel
                        </button>
                        <button
                          type="button"
                          onClick={() => {
                            onDeleteForever(page.id);
                            setConfirmForeverId(null);
                          }}
                          className="rounded-md bg-red-600 px-2.5 py-1 font-medium text-white hover:bg-red-700 cursor-pointer"
                        >
                          Delete
                        </button>
                      </div>
                    </div>
                  )}
                </div>
              );
            })
          )}
        </div>

        <div className="space-y-2 border-t border-slate-200 p-4">
          <div className="grid grid-cols-2 gap-2">
            <button
              type="button"
              onClick={() => {
                closeDrawer();
                onPrint();
              }}
              className="flex min-h-[44px] items-center justify-center gap-2 rounded-lg border border-slate-300 bg-white px-3 text-sm font-medium text-slate-800 transition-colors hover:bg-slate-50 cursor-pointer"
            >
              <Printer className="h-4 w-4" aria-hidden="true" />
              <span>Print</span>
            </button>
            <button
              type="button"
              onClick={() => {
                closeDrawer();
                onShare();
              }}
              className="flex min-h-[44px] items-center justify-center gap-2 rounded-lg border border-slate-300 bg-white px-3 text-sm font-medium text-slate-800 transition-colors hover:bg-slate-50 cursor-pointer"
            >
              <Share2 className="h-4 w-4" aria-hidden="true" />
              <span>Share</span>
            </button>
          </div>
          <button
            type="button"
            onClick={() => {
              onAddPage();
              closeDrawer();
            }}
            className="flex min-h-[44px] w-full items-center justify-center gap-2 rounded-lg bg-[#1E293B] px-4 py-2.5 text-sm font-medium text-white transition-colors hover:bg-[#334155] cursor-pointer"
          >
            <Plus className="h-4 w-4" aria-hidden="true" />
            <span>Add new page</span>
          </button>
        </div>
      </aside>
    </div>
  );
}
