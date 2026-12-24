import {Check, Copy, Download, FileDown, Printer, Share2, X} from 'lucide-react';
import {useEffect, useState} from 'react';
import type {PrintRangeConfig, PrintRangeMode} from '../utils/exportPdf';

export type ExportModalMode = null | 'page-range' | 'share-fallback' | 'print-unavailable';

interface ExportOptionsModalProps {
  mode: ExportModalMode;
  totalPages: number;
  activePageNumber: number;
  range: PrintRangeConfig;
  rangeLabel: string;
  pdfBusy: boolean;
  onClose: () => void;
  onRangeChange: (next: PrintRangeConfig) => void;
  onPrintDirect: () => void;
  onSavePdf: () => void;
  onShareText: () => void;
  onSharePdf: () => void;
  onCopyText: () => Promise<boolean>;
}

export function ExportOptionsModal({
  mode,
  totalPages,
  activePageNumber,
  range,
  rangeLabel,
  pdfBusy,
  onClose,
  onRangeChange,
  onPrintDirect,
  onSavePdf,
  onShareText,
  onSharePdf,
  onCopyText,
}: ExportOptionsModalProps) {
  const [copied, setCopied] = useState(false);

  useEffect(() => {
    setCopied(false);
  }, [mode]);

  useEffect(() => {
    if (!mode) return;
    const onKey = (e: KeyboardEvent) => {
      if (e.key === 'Escape') onClose();
    };
    window.addEventListener('keydown', onKey);
    return () => window.removeEventListener('keydown', onKey);
  }, [mode, onClose]);

  if (!mode) return null;

  const setRangeMode = (nextMode: PrintRangeMode) => {
    onRangeChange({...range, mode: nextMode});
  };

  const handleCopy = async () => {
    const ok = await onCopyText();
    if (ok) {
      setCopied(true);
      window.setTimeout(() => setCopied(false), 2000);
    }
  };

  return (
    <div
      className="no-print fixed inset-0 z-50 flex items-center justify-center bg-slate-900/45 px-4 py-6"
      role="dialog"
      aria-modal="true"
      aria-label={
        mode === 'page-range'
          ? 'Print and export page range'
          : mode === 'print-unavailable'
            ? 'Printing unavailable'
            : 'Share notebook page'
      }
    >
      <button
        type="button"
        aria-label="Close dialog"
        onClick={onClose}
        className="fixed inset-0 cursor-default"
      />

      <div className="relative z-10 w-full max-w-sm rounded-2xl border border-slate-200 bg-white p-5 shadow-2xl">
        <div className="mb-4 flex items-start justify-between gap-3">
          <div>
            <h2 className="text-base font-semibold text-slate-900">
              {mode === 'page-range'
                ? 'Page range'
                : mode === 'print-unavailable'
                  ? 'Printing unavailable'
                  : 'Share options'}
            </h2>
            <p className="mt-0.5 text-xs text-slate-500">
              {mode === 'page-range'
                ? `Choose which pages to print, share, or save as PDF (${totalPages} total).`
                : mode === 'print-unavailable'
                  ? 'This browser cannot open the print dialog directly. Save or share a PDF instead.'
                  : `Share ${rangeLabel.toLowerCase()} by copying text or downloading a PDF.`}
            </p>
          </div>
          <button
            type="button"
            onClick={onClose}
            aria-label="Close"
            className="inline-flex h-9 w-9 shrink-0 items-center justify-center rounded-lg text-slate-500 hover:bg-slate-100 hover:text-slate-900 cursor-pointer"
          >
            <X className="h-4 w-4" aria-hidden="true" />
          </button>
        </div>

        {mode === 'page-range' && (
          <div className="space-y-4">
            <div className="space-y-2">
              <label className="flex min-h-[44px] items-center gap-3 rounded-lg border border-slate-200 px-3 py-2 text-sm text-slate-800 hover:bg-slate-50 cursor-pointer">
                <input
                  type="radio"
                  name="export-range"
                  checked={range.mode === 'current'}
                  onChange={() => setRangeMode('current')}
                  className="h-4 w-4 accent-[#1E293B]"
                />
                <span>Current page (Page {activePageNumber})</span>
              </label>

              <label className="flex min-h-[44px] items-center gap-3 rounded-lg border border-slate-200 px-3 py-2 text-sm text-slate-800 hover:bg-slate-50 cursor-pointer">
                <input
                  type="radio"
                  name="export-range"
                  checked={range.mode === 'all'}
                  onChange={() => setRangeMode('all')}
                  className="h-4 w-4 accent-[#1E293B]"
                />
                <span>
                  All pages ({totalPages === 1 ? 'Page 1' : `1–${totalPages}`})
                </span>
              </label>

              <label className="flex min-h-[44px] items-center gap-3 rounded-lg border border-slate-200 px-3 py-2 text-sm text-slate-800 hover:bg-slate-50 cursor-pointer">
                <input
                  type="radio"
                  name="export-range"
                  checked={range.mode === 'custom'}
                  onChange={() => setRangeMode('custom')}
                  className="h-4 w-4 accent-[#1E293B]"
                />
                <span>Custom range</span>
              </label>

              {range.mode === 'custom' && (
                <div className="flex items-center gap-2 pl-7 pt-1 text-sm text-slate-700">
                  <label className="flex items-center gap-1.5">
                    <span className="text-xs text-slate-500">From</span>
                    <input
                      type="number"
                      min={1}
                      max={totalPages}
                      value={range.from}
                      onChange={(e) => {
                        const val = Math.max(1, Math.min(totalPages, Number(e.target.value) || 1));
                        onRangeChange({
                          ...range,
                          mode: 'custom',
                          from: val,
                          to: Math.max(val, range.to),
                        });
                      }}
                      className="h-10 w-16 rounded-lg border border-slate-300 bg-slate-50 px-2 text-center text-[16px] tabular-nums focus:border-[#2563EB] focus:bg-white focus:outline-none"
                    />
                  </label>
                  <label className="flex items-center gap-1.5">
                    <span className="text-xs text-slate-500">To</span>
                    <input
                      type="number"
                      min={1}
                      max={totalPages}
                      value={range.to}
                      onChange={(e) => {
                        const val = Math.max(
                          1,
                          Math.min(totalPages, Number(e.target.value) || totalPages)
                        );
                        onRangeChange({
                          ...range,
                          mode: 'custom',
                          from: Math.min(range.from, val),
                          to: val,
                        });
                      }}
                      className="h-10 w-16 rounded-lg border border-slate-300 bg-slate-50 px-2 text-center text-[16px] tabular-nums focus:border-[#2563EB] focus:bg-white focus:outline-none"
                    />
                  </label>
                </div>
              )}
            </div>

            <div className="grid grid-cols-1 gap-2 border-t border-slate-100 pt-3">
              <button
                type="button"
                onClick={onPrintDirect}
                className="inline-flex min-h-[44px] w-full items-center justify-center gap-2 rounded-lg bg-[#1E293B] px-4 text-sm font-medium text-white hover:bg-[#334155] cursor-pointer"
              >
                <Printer className="h-4 w-4" aria-hidden="true" />
                <span>Print {rangeLabel}</span>
              </button>

              <div className="grid grid-cols-2 gap-2">
                <button
                  type="button"
                  disabled={pdfBusy}
                  onClick={onSavePdf}
                  className="inline-flex min-h-[44px] items-center justify-center gap-1.5 rounded-lg border border-slate-300 bg-white px-3 text-sm font-medium text-slate-800 hover:bg-slate-50 disabled:opacity-50 cursor-pointer"
                >
                  <FileDown className="h-4 w-4" aria-hidden="true" />
                  <span>{pdfBusy ? 'Creating…' : 'Save PDF'}</span>
                </button>
                <button
                  type="button"
                  onClick={onShareText}
                  className="inline-flex min-h-[44px] items-center justify-center gap-1.5 rounded-lg border border-slate-300 bg-white px-3 text-sm font-medium text-slate-800 hover:bg-slate-50 cursor-pointer"
                >
                  <Share2 className="h-4 w-4" aria-hidden="true" />
                  <span>Share</span>
                </button>
              </div>
            </div>
          </div>
        )}

        {mode === 'share-fallback' && (
          <div className="space-y-2.5">
            <button
              type="button"
              onClick={() => void handleCopy()}
              className="inline-flex min-h-[46px] w-full items-center justify-center gap-2 rounded-lg bg-[#1E293B] px-4 text-sm font-medium text-white hover:bg-[#334155] cursor-pointer"
            >
              {copied ? (
                <>
                  <Check className="h-4 w-4" aria-hidden="true" />
                  <span>Copied text</span>
                </>
              ) : (
                <>
                  <Copy className="h-4 w-4" aria-hidden="true" />
                  <span>Copy text</span>
                </>
              )}
            </button>

            <button
              type="button"
              disabled={pdfBusy}
              onClick={onSavePdf}
              className="inline-flex min-h-[46px] w-full items-center justify-center gap-2 rounded-lg border border-slate-300 bg-white px-4 text-sm font-medium text-slate-800 hover:bg-slate-50 disabled:opacity-50 cursor-pointer"
            >
              <Download className="h-4 w-4" aria-hidden="true" />
              <span>{pdfBusy ? 'Preparing PDF…' : 'Download PDF'}</span>
            </button>

            <button
              type="button"
              disabled={pdfBusy}
              onClick={onSharePdf}
              className="inline-flex min-h-[46px] w-full items-center justify-center gap-2 rounded-lg border border-slate-300 bg-slate-50 px-4 text-sm font-medium text-slate-700 hover:bg-slate-100 disabled:opacity-50 cursor-pointer"
            >
              <Share2 className="h-4 w-4" aria-hidden="true" />
              <span>{pdfBusy ? 'Preparing PDF…' : 'Share as PDF'}</span>
            </button>
          </div>
        )}

        {mode === 'print-unavailable' && (
          <div className="space-y-2.5">
            <button
              type="button"
              disabled={pdfBusy}
              onClick={onSavePdf}
              className="inline-flex min-h-[46px] w-full items-center justify-center gap-2 rounded-lg bg-[#1E293B] px-4 text-sm font-medium text-white hover:bg-[#334155] disabled:opacity-50 cursor-pointer"
            >
              <FileDown className="h-4 w-4" aria-hidden="true" />
              <span>{pdfBusy ? 'Preparing PDF…' : 'Save as PDF'}</span>
            </button>

            <button
              type="button"
              disabled={pdfBusy}
              onClick={onSharePdf}
              className="inline-flex min-h-[46px] w-full items-center justify-center gap-2 rounded-lg border border-slate-300 bg-white px-4 text-sm font-medium text-slate-800 hover:bg-slate-50 disabled:opacity-50 cursor-pointer"
            >
              <Share2 className="h-4 w-4" aria-hidden="true" />
              <span>{pdfBusy ? 'Preparing PDF…' : 'Share as PDF'}</span>
            </button>
          </div>
        )}
      </div>
    </div>
  );
}
