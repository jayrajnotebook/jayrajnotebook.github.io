import type {NotebookPage} from '../types/notebook';
import {ensureNotebookHtml, htmlToPlainText, sanitizeNotebookHtml} from './htmlSanitizer';

export type PrintRangeMode = 'current' | 'all' | 'custom';

export interface PrintRangeConfig {
  mode: PrintRangeMode;
  from: number;
  to: number;
}

export interface NumberedNotebookPage {
  page: NotebookPage;
  pageNumber: number;
}

export function resolveSelectedPages(
  activePages: NotebookPage[],
  activePageId: string,
  range: PrintRangeConfig
): {pages: NumberedNotebookPage[]; label: string} {
  if (activePages.length === 0) {
    return {pages: [], label: 'No pages'};
  }

  if (range.mode === 'all') {
    return {
      pages: activePages.map((page, idx) => ({page, pageNumber: idx + 1})),
      label:
        activePages.length === 1 ? 'Page 1' : `All pages (1–${activePages.length})`,
    };
  }

  if (range.mode === 'custom') {
    const startNum = Math.max(1, Math.min(activePages.length, Math.floor(range.from) || 1));
    const endNum = Math.max(
      startNum,
      Math.min(activePages.length, Math.floor(range.to) || activePages.length)
    );
    const sliced = activePages.slice(startNum - 1, endNum).map((page, offset) => ({
      page,
      pageNumber: startNum + offset,
    }));
    return {
      pages: sliced,
      label: startNum === endNum ? `Page ${startNum}` : `Pages ${startNum}–${endNum}`,
    };
  }

  const activeIdx = Math.max(
    0,
    activePages.findIndex((p) => p.id === activePageId)
  );
  return {
    pages: [{page: activePages[activeIdx], pageNumber: activeIdx + 1}],
    label: `Page ${activeIdx + 1}`,
  };
}

export function buildShareTitle(selected: NumberedNotebookPage[]): string {
  if (selected.length === 0) return 'Jayraj Notebook';
  if (selected.length === 1) {
    const heading = selected[0].page.heading.trim();
    return heading ? `${heading} — Jayraj Notebook` : `Page ${selected[0].pageNumber} — Jayraj Notebook`;
  }
  return `Jayraj Notebook (Pages ${selected[0].pageNumber}–${selected[selected.length - 1].pageNumber})`;
}

export function buildShareText(selected: NumberedNotebookPage[]): string {
  return selected
    .map(({page, pageNumber}) => {
      const lines: string[] = [];
      const title = page.heading.trim() || `Page ${pageNumber}`;
      lines.push(title);

      const metaParts = [page.date, page.day, page.time].filter(Boolean);
      if (metaParts.length > 0) lines.push(metaParts.join(' · '));
      if (page.subheading.trim()) lines.push(page.subheading.trim());
      if (page.note.trim()) lines.push(`Note: ${page.note.trim()}`);

      const bodyText = htmlToPlainText(page.body).trim();
      if (bodyText) {
        lines.push('');
        lines.push(bodyText);
      }
      return lines.join('\n');
    })
    .join('\n\n────────────────────\n\n');
}

export function getPdfFilename(selected: NumberedNotebookPage[]): string {
  const base =
    selected.length === 1 && selected[0].page.heading.trim()
      ? selected[0].page.heading.trim()
      : selected.length === 1
        ? `jayraj-notebook-page-${selected[0].pageNumber}`
        : `jayraj-notebook-pages-${selected[0]?.pageNumber ?? 1}-${selected[selected.length - 1]?.pageNumber ?? 1}`;
  const safe = base
    .replace(/[^\p{L}\p{N}\s_-]+/gu, '')
    .trim()
    .replace(/\s+/g, '-')
    .slice(0, 60);
  return `${safe || 'jayraj-notebook'}.pdf`;
}

export async function safeCopyText(text: string): Promise<boolean> {
  if (navigator.clipboard && typeof navigator.clipboard.writeText === 'function') {
    try {
      await navigator.clipboard.writeText(text);
      return true;
    } catch {
      // Fall through to execCommand fallback
    }
  }
  try {
    const textarea = document.createElement('textarea');
    textarea.value = text;
    textarea.setAttribute('readonly', '');
    textarea.style.position = 'fixed';
    textarea.style.left = '-9999px';
    textarea.style.top = '0';
    document.body.appendChild(textarea);
    textarea.select();
    textarea.setSelectionRange(0, text.length);
    const ok = document.execCommand('copy');
    document.body.removeChild(textarea);
    return ok;
  } catch {
    return false;
  }
}

export function downloadBlob(blob: Blob, filename: string): void {
  const url = URL.createObjectURL(blob);
  const anchor = document.createElement('a');
  anchor.href = url;
  anchor.download = filename;
  anchor.style.display = 'none';
  document.body.appendChild(anchor);
  anchor.click();
  document.body.removeChild(anchor);
  window.setTimeout(() => URL.revokeObjectURL(url), 4000);
}

/**
 * Generates a real A4 PDF blob from the selected notebook pages using html2canvas-pro + jsPDF.
 * Preserves Gujarati & English Google Fonts, rich text formatting, lists, tables, colors, and
 * highlights, slicing tall pages cleanly across multiple A4 sheets with bottom-right sheet numbers.
 */
export async function generateNotebookPdfBlob(
  selected: NumberedNotebookPage[],
  allPages: NotebookPage[]
): Promise<{blob: Blob; filename: string}> {
  if (selected.length === 0) {
    throw new Error('No pages selected.');
  }

  // Dynamic imports keep initial load fast on phones
  const [{default: html2canvas}, {jsPDF}] = await Promise.all([
    import('html2canvas-pro'),
    import('jspdf'),
  ]);

  if (document.fonts && document.fonts.ready) {
    await document.fonts.ready.catch(() => {});
  }

  const PDF_PAGE_W_MM = 210;
  const PDF_PAGE_H_MM = 297;
  const MARGIN_X_MM = 12;
  const MARGIN_TOP_MM = 12;
  const MARGIN_BOTTOM_MM = 15;
  const CONTENT_W_MM = PDF_PAGE_W_MM - MARGIN_X_MM * 2; // 186mm
  const CONTENT_H_MM = PDF_PAGE_H_MM - MARGIN_TOP_MM - MARGIN_BOTTOM_MM; // 270mm
  const RENDER_WIDTH_PX = 720;

  const pdf = new jsPDF({
    orientation: 'portrait',
    unit: 'mm',
    format: 'a4',
    compress: true,
  });

  const sandbox = document.createElement('div');
  sandbox.setAttribute('aria-hidden', 'true');
  sandbox.style.position = 'fixed';
  sandbox.style.left = '-10000px';
  sandbox.style.top = '0';
  sandbox.style.width = `${RENDER_WIDTH_PX}px`;
  sandbox.style.backgroundColor = '#ffffff';
  sandbox.style.color = '#162033';
  sandbox.style.zIndex = '-1';
  sandbox.style.pointerEvents = 'none';
  document.body.appendChild(sandbox);

  let printedSheetCount = 0;

  try {
    for (const item of selected) {
      const {page, pageNumber} = item;
      const prevIdx = page.continuedFromPageId
        ? allPages.findIndex((p) => p.id === page.continuedFromPageId)
        : -1;
      const prevNum = prevIdx >= 0 ? prevIdx + 1 : null;

      sandbox.replaceChildren();

      const sheet = document.createElement('div');
      sheet.style.boxSizing = 'border-box';
      sheet.style.width = `${RENDER_WIDTH_PX}px`;
      sheet.style.backgroundColor = '#ffffff';
      sheet.style.color = '#162033';
      sheet.style.padding = '8px 12px 16px 26px';
      sheet.style.borderLeft = '2px solid rgba(214, 128, 140, 0.55)';
      sheet.style.fontFamily = '"Lora", "Noto Serif Gujarati", Georgia, serif';

      // Header block (safe textContent bindings only)
      const header = document.createElement('div');
      header.style.borderBottom = '2px double rgba(214, 128, 140, 0.7)';
      header.style.paddingBottom = '10px';
      header.style.marginBottom = '10px';

      const headerTop = document.createElement('div');
      headerTop.style.display = 'flex';
      headerTop.style.justifyContent = 'space-between';
      headerTop.style.alignItems = 'flex-end';
      headerTop.style.gap = '20px';
      headerTop.style.paddingBottom = '6px';
      headerTop.style.borderBottom = '1px solid #cbd5e1';

      const headingEl = document.createElement('div');
      headingEl.textContent = page.heading.trim() || '\u00A0';
      headingEl.style.flex = '1';
      headingEl.style.minWidth = '0';
      headingEl.style.fontSize = '21px';
      headingEl.style.fontWeight = '600';
      headingEl.style.lineHeight = '1.3';
      headingEl.style.color = '#162033';
      headingEl.style.overflowWrap = 'anywhere';

      const metaEl = document.createElement('div');
      metaEl.style.flexShrink = '0';
      metaEl.style.fontFamily = '"DM Sans", system-ui, sans-serif';
      metaEl.style.fontSize = '12px';
      metaEl.style.lineHeight = '1.45';
      metaEl.style.textAlign = 'right';
      metaEl.style.color = '#334155';

      for (const [label, value] of [
        ['Date', page.date],
        ['Day', page.day],
        ['Time', page.time],
      ]) {
        if (!value) continue;
        const row = document.createElement('div');
        row.textContent = `${label}: ${value}`;
        metaEl.appendChild(row);
      }

      headerTop.appendChild(headingEl);
      headerTop.appendChild(metaEl);
      header.appendChild(headerTop);

      if (page.subheading.trim()) {
        const subEl = document.createElement('div');
        subEl.textContent = page.subheading;
        subEl.style.fontSize = '15px';
        subEl.style.lineHeight = '1.4';
        subEl.style.color = '#334155';
        subEl.style.padding = '6px 0';
        subEl.style.borderBottom = '1px solid #e2e8f0';
        subEl.style.overflowWrap = 'anywhere';
        header.appendChild(subEl);
      }

      if (page.note.trim()) {
        const noteEl = document.createElement('div');
        noteEl.textContent = `Note: ${page.note}`;
        noteEl.style.fontFamily = '"DM Sans", system-ui, sans-serif';
        noteEl.style.fontSize = '13px';
        noteEl.style.fontStyle = 'italic';
        noteEl.style.color = '#475569';
        noteEl.style.paddingTop = '6px';
        noteEl.style.overflowWrap = 'anywhere';
        header.appendChild(noteEl);
      }

      sheet.appendChild(header);

      // Rich body HTML (strictly sanitized with DOMPurify allowlist)
      const bodyEl = document.createElement('div');
      bodyEl.className = 'rich-content-styles';
      bodyEl.style.fontSize = '16px';
      bodyEl.style.lineHeight = '32px';
      bodyEl.style.color = '#162033';
      bodyEl.style.minHeight = '480px';
      bodyEl.style.overflowWrap = 'anywhere';
      bodyEl.style.wordBreak = 'break-word';
      bodyEl.style.backgroundImage =
        'repeating-linear-gradient(to bottom, transparent 0px, transparent 31px, #c6d5e6 31px, #c6d5e6 32px)';
      bodyEl.style.backgroundSize = '100% 32px';
      const safeHtml = sanitizeNotebookHtml(ensureNotebookHtml(page.body));
      bodyEl.innerHTML = safeHtml || '<p>&nbsp;</p>';
      sheet.appendChild(bodyEl);

      // Footer label
      const footerEl = document.createElement('div');
      footerEl.style.display = 'flex';
      footerEl.style.justifyContent = 'space-between';
      footerEl.style.alignItems = 'center';
      footerEl.style.paddingTop = '12px';
      footerEl.style.fontSize = '12px';
      footerEl.style.color = '#64748b';

      const contSpan = document.createElement('span');
      contSpan.style.fontStyle = 'italic';
      contSpan.textContent = prevNum !== null ? `Continued from page ${prevNum}` : '';
      const numSpan = document.createElement('span');
      numSpan.textContent = `Notebook page ${pageNumber}`;

      footerEl.appendChild(contSpan);
      footerEl.appendChild(numSpan);
      sheet.appendChild(footerEl);

      sandbox.appendChild(sheet);

      const canvas = await html2canvas(sheet, {
        scale: 2,
        backgroundColor: '#ffffff',
        useCORS: true,
        logging: false,
        windowWidth: RENDER_WIDTH_PX,
      });

      const pxPerMm = canvas.width / CONTENT_W_MM;
      const sliceHeightPx = Math.max(1, Math.floor(CONTENT_H_MM * pxPerMm));
      let offsetY = 0;

      while (offsetY < canvas.height) {
        if (printedSheetCount > 0) {
          pdf.addPage('a4', 'portrait');
        }
        printedSheetCount += 1;

        const remainingPx = canvas.height - offsetY;
        const currentSlicePx = Math.min(sliceHeightPx, remainingPx);
        const sliceCanvas = document.createElement('canvas');
        sliceCanvas.width = canvas.width;
        sliceCanvas.height = currentSlicePx;
        const ctx = sliceCanvas.getContext('2d');
        if (ctx) {
          ctx.fillStyle = '#ffffff';
          ctx.fillRect(0, 0, sliceCanvas.width, sliceCanvas.height);
          ctx.drawImage(
            canvas,
            0,
            offsetY,
            canvas.width,
            currentSlicePx,
            0,
            0,
            canvas.width,
            currentSlicePx
          );
        }

        const sliceHeightMm = currentSlicePx / pxPerMm;
        const imgData = sliceCanvas.toDataURL('image/jpeg', 0.92);
        pdf.addImage(imgData, 'JPEG', MARGIN_X_MM, MARGIN_TOP_MM, CONTENT_W_MM, sliceHeightMm);

        // Bottom-right physical sheet number
        pdf.setFont('times', 'normal');
        pdf.setFontSize(10);
        pdf.setTextColor(71, 85, 105);
        pdf.text(String(printedSheetCount), PDF_PAGE_W_MM - MARGIN_X_MM, PDF_PAGE_H_MM - 7, {
          align: 'right',
        });

        offsetY += currentSlicePx;
      }
    }
  } finally {
    if (sandbox.parentNode) {
      sandbox.parentNode.removeChild(sandbox);
    }
  }

  const blob = pdf.output('blob');
  return {blob, filename: getPdfFilename(selected)};
}

export function canSharePdfFile(filename: string): boolean {
  if (typeof navigator === 'undefined' || typeof navigator.share !== 'function') return false;
  if (typeof navigator.canShare !== 'function' || typeof File === 'undefined') return false;
  try {
    const testFile = new File([''], filename, {type: 'application/pdf'});
    return navigator.canShare({files: [testFile]});
  } catch {
    return false;
  }
}
