export const A4_WIDTH_PX = 794;
export const A4_HEIGHT_PX = 1123;
export const HEADER_HEIGHT_PX = 238;
export const FOOTER_HEIGHT_PX = 75;
export const MARGIN_LINE_LEFT_PX = 72;
export const TEXT_LEFT_PX = 86;
export const TEXT_RIGHT_PX = 54;
export const WRITING_AREA_WIDTH_PX = A4_WIDTH_PX - TEXT_LEFT_PX - TEXT_RIGHT_PX; // 654px
export const LINE_HEIGHT_PX = 30;
export const LINES_PER_PAGE = 27;
export const WRITING_AREA_HEIGHT_PX = LINES_PER_PAGE * LINE_HEIGHT_PX; // 810px

// Field limits synchronized with firebase-blueprint.json and firestore.rules
export const PAGE_LIMITS = {
  idMaxLength: 128,
  headingMaxLength: 300,
  subheadingMaxLength: 400,
  dateMaxLength: 32,
  dayMaxLength: 40,
  timeMaxLength: 16,
  noteMaxLength: 600,
  bodyMaxLength: 60000,
  maxOrder: 100000,
  maxVersion: 1000000000,
  idPattern: /^[a-zA-Z0-9_-]+$/,
  datePattern: /^$|^\d{4}-\d{2}-\d{2}$/,
  timePattern: /^$|^\d{2}:\d{2}$/,
} as const;

export const PAUSE_LIMIT_OPTIONS = [1, 2, 3, 5, 10] as const;
export type PauseLimitMinutes = (typeof PAUSE_LIMIT_OPTIONS)[number];
export type PracticeMode = 'typing' | 'reading';

export const SESSION_LIMITS = {
  idMaxLength: 128,
  deviceIdMaxLength: 64,
  stopReasonMaxLength: 64,
  maxDurationMs: 86400000, // 24 hours
  idPattern: /^[a-zA-Z0-9_-]+$/,
  datePattern: /^\d{4}-\d{2}-\d{2}$/,
} as const;

export interface NotebookPage {
  id: string;
  order: number;
  heading: string;
  subheading: string;
  date: string; // YYYY-MM-DD
  day: string; // e.g., Monday
  time: string; // HH:MM (24h)
  note: string;
  body: string;
  continuedFromPageId?: string | null;
  conflictFromPageId?: string | null;
  ownerId?: string;
  version?: number;
  lastSyncedVersion?: number;
  syncDirty?: boolean;
  deletedAt?: number | null;
  createdAt: number;
  updatedAt: number;
}

export interface PracticeSession {
  id: string;
  ownerId?: string;
  deviceId: string;
  mode: PracticeMode;
  date: string; // YYYY-MM-DD local date when started
  startedAt: number; // epoch ms
  endedAt: number; // epoch ms
  durationMs: number; // endedAt - startedAt
  pauseLimitMinutes: PauseLimitMinutes;
  autoStopped: boolean;
  stopReason: string;
  syncDirty?: boolean;
  createdAt: number;
  updatedAt: number;
}

export interface ActiveTimerState {
  mode: PracticeMode;
  startedAt: number;
  lastActivityAt: number;
  lastConfirmedAt: number;
  pauseLimitMinutes: PauseLimitMinutes;
  deviceId: string;
}

export interface BreakSummary {
  lastPracticeDurationMs: number;
  breakStartedAt: number;
  mode: PracticeMode;
  stopReason: string;
}

export interface BookClosedState {
  bookClosed: boolean;
  closedAt: number | null;
  stateUpdatedAt: number;
  syncDirty?: boolean;
}

export interface PageSearchResult {
  pageId: string;
  pageNumber: number;
  heading: string;
  date: string;
  matchedField: 'Heading' | 'Subheading' | 'Note' | 'Date' | 'Day' | 'Writing';
  snippet: string;
}

export type SaveState = 'loading' | 'saved' | 'saving' | 'error';

export type CloudSyncState = 'signed-out' | 'syncing' | 'synced' | 'unsynced';
