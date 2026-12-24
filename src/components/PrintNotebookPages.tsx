import type {NotebookPage} from '../types/notebook';
import type {NumberedNotebookPage} from '../utils/exportPdf';
import {ensureNotebookHtml, sanitizeNotebookHtml} from '../utils/htmlSanitizer';

interface PrintNotebookPagesProps {
  items: NumberedNotebookPage[];
  allPages: NotebookPage[];
}

/**
 * Print-only representation of the selected notebook pages (honors Page range).
 * Renders DOMPurify-sanitized rich HTML so bold, italic, fonts, colors, highlights,
 * headings, lists, checklists, tables, links, blockquotes, and line spacing print faithfully
 * across A4 sheets with each notebook page starting on a new sheet.
 */
export function PrintNotebookPages({items, allPages}: PrintNotebookPagesProps) {
  return (
    <div className="print-only-book" aria-hidden="true">
      {items.map(({page, pageNumber}) => {
        const prevIdx = page.continuedFromPageId
          ? allPages.findIndex((p) => p.id === page.continuedFromPageId)
          : -1;
        const prevNumber = prevIdx >= 0 ? prevIdx + 1 : null;
        const safeHtml = sanitizeNotebookHtml(ensureNotebookHtml(page.body));

        return (
          <section key={page.id} className="print-notebook-sheet">
            <div className="print-sheet-header">
              <div className="print-sheet-header-top">
                <div className="print-sheet-heading">{page.heading || '\u00A0'}</div>
                <div className="print-sheet-meta">
                  {page.date && (
                    <div className="print-sheet-meta-row">
                      <span className="print-sheet-meta-label">Date</span>
                      <span>{page.date}</span>
                    </div>
                  )}
                  {page.day && (
                    <div className="print-sheet-meta-row">
                      <span className="print-sheet-meta-label">Day</span>
                      <span>{page.day}</span>
                    </div>
                  )}
                  {page.time && (
                    <div className="print-sheet-meta-row">
                      <span className="print-sheet-meta-label">Time</span>
                      <span>{page.time}</span>
                    </div>
                  )}
                </div>
              </div>

              {page.subheading && (
                <div className="print-sheet-subheading">{page.subheading}</div>
              )}

              {page.note && (
                <div className="print-sheet-note">
                  <span className="print-sheet-note-label">Note:</span> {page.note}
                </div>
              )}

              <div className="print-sheet-header-rule" />
            </div>

            <div
              className="print-sheet-body rich-content-styles"
              dangerouslySetInnerHTML={{__html: safeHtml || '<p>&nbsp;</p>'}}
            />

            <div className="print-sheet-footer">
              <span className="print-sheet-continued">
                {prevNumber !== null ? `Continued from page ${prevNumber}` : ''}
              </span>
              <span className="print-sheet-page-num">Notebook page {pageNumber}</span>
            </div>
          </section>
        );
      })}
    </div>
  );
}
