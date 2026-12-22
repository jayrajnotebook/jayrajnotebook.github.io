import {
  WRITING_AREA_HEIGHT_PX,
  WRITING_AREA_WIDTH_PX,
  type NotebookPage,
} from '../types/notebook';
import {generatePageId, getNowPageMeta} from './dateFormat';

let mirrorEl: HTMLDivElement | null = null;

/**
 * Hidden offscreen div with identical text metrics to the A4 textarea so
 * overflow splits match the exact visible line break on the ruled paper.
 */
function getMirrorElement(): HTMLDivElement {
  if (mirrorEl && document.body.contains(mirrorEl)) {
    return mirrorEl;
  }
  const el = document.createElement('div');
  el.setAttribute('aria-hidden', 'true');
  el.className = 'a4-writing-text';
  el.style.position = 'fixed';
  el.style.top = '-9999px';
  el.style.left = '-9999px';
  el.style.visibility = 'hidden';
  el.style.pointerEvents = 'none';
  el.style.width = `${WRITING_AREA_WIDTH_PX}px`;
  el.style.height = 'auto';
  el.style.minHeight = '0';
  el.style.maxHeight = 'none';
  el.style.padding = '0';
  el.style.margin = '0';
  el.style.border = '0';
  el.style.boxSizing = 'border-box';
  el.style.overflow = 'hidden';
  document.body.appendChild(el);
  mirrorEl = el;
  return el;
}

function textFitsOnPage(text: string, mirror: HTMLDivElement): boolean {
  // Trailing newline adds an empty line in textarea rendering; mirror needs a zero-width space to measure it.
  mirror.textContent = text.endsWith('\n') ? `${text}\u200B` : text || '\u200B';
  return mirror.scrollHeight <= WRITING_AREA_HEIGHT_PX + 1;
}

/**
 * Finds the exact split index where `text` exceeds a single 27-line A4 page.
 * Returns `null` if the entire text fits comfortably on one page.
 */
export function findOverflowSplitIndex(text: string): number | null {
  if (!text) return null;
  const mirror = getMirrorElement();
  if (textFitsOnPage(text, mirror)) {
    return null;
  }

  // Binary search for the largest prefix that fits on the page
  let low = 0;
  let high = text.length;
  while (low < high) {
    const mid = Math.ceil((low + high) / 2);
    if (textFitsOnPage(text.slice(0, mid), mirror)) {
      low = mid;
    } else {
      high = mid - 1;
    }
  }

  // Ensure forward progress if even one character somehow exceeds height
  if (low <= 0) return 1;

  // Prefer breaking cleanly at a newline or space so we do not cut words in half
  const rawCut = low;
  const lookbackStart = Math.max(0, rawCut - 120);
  const windowSlice = text.slice(lookbackStart, rawCut + 1);

  // If the very next char is already whitespace or a newline, break cleanly there
  const nextChar = text[rawCut];
  if (nextChar === '\n' || nextChar === ' ' || nextChar === '\t') {
    return rawCut;
  }

  // Look back for the nearest word boundary inside the last line
  const lastNewline = windowSlice.lastIndexOf('\n');
  const lastSpace = windowSlice.lastIndexOf(' ');
  const boundary = Math.max(lastNewline, lastSpace);

  if (boundary > 0) {
    const candidate = lookbackStart + boundary + 1;
    if (candidate > 0 && candidate < text.length) {
      // If breaking right after a newline, keep newline on current page
      return text[candidate - 1] === '\n' ? candidate : candidate;
    }
  }

  return rawCut;
}

export function isPageCompletelyBlank(page: NotebookPage): boolean {
  return (
    page.heading.trim() === '' &&
    page.subheading.trim() === '' &&
    page.note.trim() === '' &&
    page.body === ''
  );
}

export interface OverflowResult {
  pages: NotebookPage[];
  changedPages: NotebookPage[];
  targetPageId: string;
  targetCaretOffset: number | null;
}

/**
 * Splits any overflowing text on `startPageIndex` across subsequent pages.
 * Automatically reuses the next page if it is already a continuation or blank,
 * otherwise inserts a fresh continuation page right after the current page.
 */
export function cascadePageOverflow(
  inputPages: NotebookPage[],
  startPageIndex: number,
  caretOffset: number | null
): OverflowResult {
  const pages = [...inputPages];
  const changedIds = new Set<string>();
  const now = Date.now();

  let currentIdx = startPageIndex;
  let targetPageId = pages[startPageIndex].id;
  let targetCaretOffset = caretOffset;

  // Guard against degenerate single-pass loops while leaving total notebook pages unlimited
  const MAX_CASCADE_STEPS = 120;
  let steps = 0;

  while (steps < MAX_CASCADE_STEPS && currentIdx < pages.length) {
    const current = pages[currentIdx];
    const splitIdx = findOverflowSplitIndex(current.body);
    if (splitIdx === null) {
      break;
    }

    const headRaw = current.body.slice(0, splitIdx);
    let tail = current.body.slice(splitIdx);

    // Avoid leaving an awkward extra blank line right at the top of the next page
    // when the user pressed Enter on the final line
    let droppedPrefixLen = 0;
    if (tail.startsWith('\n')) {
      tail = tail.slice(1);
      droppedPrefixLen = 1;
    } else if (tail.startsWith(' ')) {
      tail = tail.slice(1);
      droppedPrefixLen = 1;
    }

    const updatedCurrent: NotebookPage = {
      ...current,
      body: headRaw.replace(/\n$/, (m) => (droppedPrefixLen === 1 ? m : '')),
      version: (current.version ?? 1) + 1,
      syncDirty: true,
      updatedAt: now,
    };
    pages[currentIdx] = updatedCurrent;
    changedIds.add(updatedCurrent.id);

    const nextIdx = currentIdx + 1;
    const existingNext = pages[nextIdx];
    const canReuseNext =
      existingNext &&
      !existingNext.deletedAt &&
      (existingNext.continuedFromPageId === updatedCurrent.id ||
        isPageCompletelyBlank(existingNext));

    if (canReuseNext && existingNext) {
      const mergedBody = existingNext.body
        ? `${tail}${tail.endsWith('\n') || existingNext.body.startsWith('\n') ? '' : '\n'}${existingNext.body}`
        : tail;
      const updatedNext: NotebookPage = {
        ...existingNext,
        heading: existingNext.heading || updatedCurrent.heading,
        subheading: existingNext.subheading || updatedCurrent.subheading,
        continuedFromPageId: updatedCurrent.id,
        body: mergedBody,
        version: (existingNext.version ?? 1) + 1,
        syncDirty: true,
        updatedAt: now,
      };
      pages[nextIdx] = updatedNext;
      changedIds.add(updatedNext.id);

      if (targetPageId === updatedCurrent.id && targetCaretOffset !== null && targetCaretOffset >= splitIdx) {
        targetPageId = updatedNext.id;
        targetCaretOffset = Math.max(0, targetCaretOffset - splitIdx - droppedPrefixLen);
      }
    } else {
      const meta = getNowPageMeta();
      const newPage: NotebookPage = {
        id: generatePageId(),
        ownerId: updatedCurrent.ownerId,
        order: 0, // recomputed below
        heading: updatedCurrent.heading,
        subheading: updatedCurrent.subheading,
        date: updatedCurrent.date || meta.date,
        day: updatedCurrent.day || meta.day,
        time: updatedCurrent.time || meta.time,
        note: '',
        body: tail,
        continuedFromPageId: updatedCurrent.id,
        conflictFromPageId: null,
        version: 1,
        lastSyncedVersion: 0,
        syncDirty: true,
        deletedAt: null,
        createdAt: now + steps,
        updatedAt: now + steps,
      };
      pages.splice(nextIdx, 0, newPage);
      changedIds.add(newPage.id);

      if (targetPageId === updatedCurrent.id && targetCaretOffset !== null && targetCaretOffset >= splitIdx) {
        targetPageId = newPage.id;
        targetCaretOffset = Math.max(0, targetCaretOffset - splitIdx - droppedPrefixLen);
      }
    }

    currentIdx = nextIdx;
    steps += 1;
  }

  // Re-index order numbers cleanly for any shifted pages
  const reindexed = pages.map((page, idx) => {
    if (page.order !== idx) {
      const updated = {
        ...page,
        order: idx,
        version: (page.version ?? 1) + 1,
        syncDirty: true,
      };
      changedIds.add(updated.id);
      return updated;
    }
    return page;
  });

  const changedPages = reindexed.filter((p) => changedIds.has(p.id));
  return {
    pages: reindexed,
    changedPages,
    targetPageId,
    targetCaretOffset,
  };
}

export function createBlankPage(order: number, ownerId?: string): NotebookPage {
  const {date, day, time} = getNowPageMeta();
  const now = Date.now();
  return {
    id: generatePageId(),
    ...(ownerId ? {ownerId} : {}),
    order,
    heading: '',
    subheading: '',
    date,
    day,
    time,
    note: '',
    body: '',
    continuedFromPageId: null,
    conflictFromPageId: null,
    version: 1,
    lastSyncedVersion: 0,
    syncDirty: true,
    deletedAt: null,
    createdAt: now,
    updatedAt: now,
  };
}
