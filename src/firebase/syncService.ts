import {
  collection,
  deleteDoc,
  doc,
  getDoc,
  getDocs,
  limit,
  onSnapshot,
  query,
  serverTimestamp,
  setDoc,
  updateDoc,
  where,
  type DocumentData,
} from 'firebase/firestore';
import {PAGE_LIMITS, type NotebookPage} from '../types/notebook';
import {generatePageId} from '../utils/dateFormat';
import {
  db,
  handleFirestoreError,
  isOfflineLikeError,
  OperationType,
} from './config';

const MAX_SYNC_PAGES = 500;

function safeString(value: unknown, maxLen: number): string {
  const str = typeof value === 'string' ? value : '';
  return str.length > maxLen ? str.slice(0, maxLen) : str;
}

function safeOptionalId(value: unknown): string | null {
  if (typeof value !== 'string') return null;
  const trimmed = value.trim();
  if (!trimmed || trimmed.length > PAGE_LIMITS.idMaxLength) return null;
  return PAGE_LIMITS.idPattern.test(trimmed) ? trimmed : null;
}

function safeDate(value: unknown): string {
  const str = safeString(value, PAGE_LIMITS.dateMaxLength);
  return PAGE_LIMITS.datePattern.test(str) ? str : '';
}

function safeTime(value: unknown): string {
  const str = safeString(value, PAGE_LIMITS.timeMaxLength);
  return PAGE_LIMITS.timePattern.test(str) ? str : '';
}

function safeNumber(value: unknown, min: number, max: number, fallback: number): number {
  const n = typeof value === 'number' && Number.isFinite(value) ? value : fallback;
  return Math.max(min, Math.min(max, n));
}

export function normalizeLocalPage(page: NotebookPage): NotebookPage {
  return {
    ...page,
    heading: safeString(page.heading, PAGE_LIMITS.headingMaxLength),
    subheading: safeString(page.subheading, PAGE_LIMITS.subheadingMaxLength),
    date: safeDate(page.date),
    day: safeString(page.day, PAGE_LIMITS.dayMaxLength),
    time: safeTime(page.time),
    note: safeString(page.note, PAGE_LIMITS.noteMaxLength),
    body: safeString(page.body, PAGE_LIMITS.bodyMaxLength),
    continuedFromPageId: safeOptionalId(page.continuedFromPageId),
    conflictFromPageId: safeOptionalId(page.conflictFromPageId),
    version: Math.floor(safeNumber(page.version, 1, PAGE_LIMITS.maxVersion, 1)),
    lastSyncedVersion: Math.floor(
      safeNumber(page.lastSyncedVersion, 0, PAGE_LIMITS.maxVersion, 0)
    ),
    syncDirty: page.syncDirty ?? true,
    deletedAt:
      typeof page.deletedAt === 'number' && Number.isFinite(page.deletedAt) && page.deletedAt >= 0
        ? page.deletedAt
        : null,
  };
}

export function hasPageContentDifference(a: NotebookPage, b: NotebookPage): boolean {
  return (
    a.heading !== b.heading ||
    a.subheading !== b.subheading ||
    a.date !== b.date ||
    a.day !== b.day ||
    a.time !== b.time ||
    a.note !== b.note ||
    a.body !== b.body ||
    (a.deletedAt ?? null) !== (b.deletedAt ?? null)
  );
}

export function createConflictCopy(localPage: NotebookPage): NotebookPage {
  const now = Date.now();
  const baseHeading = localPage.heading.trim() || 'Untitled page';
  const suffix = ' (Conflict copy)';
  const nextHeading = baseHeading.endsWith(suffix)
    ? baseHeading
    : safeString(`${baseHeading}${suffix}`, PAGE_LIMITS.headingMaxLength);

  return {
    ...localPage,
    id: generatePageId(),
    order: localPage.order + 1,
    heading: nextHeading,
    note: localPage.note
      ? safeString(localPage.note, PAGE_LIMITS.noteMaxLength)
      : 'Saved copy from a simultaneous edit on another device',
    conflictFromPageId: localPage.id,
    continuedFromPageId: null,
    version: 1,
    lastSyncedVersion: 0,
    syncDirty: true,
    createdAt: now,
    updatedAt: now,
  };
}

function docToNotebookPage(data: DocumentData, fallbackId: string): NotebookPage {
  const version = Math.floor(safeNumber(data.version, 1, PAGE_LIMITS.maxVersion, 1));
  return {
    id: safeOptionalId(data.id) ?? fallbackId,
    ownerId: typeof data.ownerId === 'string' ? data.ownerId : undefined,
    order: safeNumber(data.order, 0, PAGE_LIMITS.maxOrder, 0),
    heading: safeString(data.heading, PAGE_LIMITS.headingMaxLength),
    subheading: safeString(data.subheading, PAGE_LIMITS.subheadingMaxLength),
    date: safeDate(data.date),
    day: safeString(data.day, PAGE_LIMITS.dayMaxLength),
    time: safeTime(data.time),
    note: safeString(data.note, PAGE_LIMITS.noteMaxLength),
    body: safeString(data.body, PAGE_LIMITS.bodyMaxLength),
    continuedFromPageId: safeOptionalId(data.continuedFromPageId),
    conflictFromPageId: safeOptionalId(data.conflictFromPageId),
    version,
    lastSyncedVersion: version,
    syncDirty: false,
    deletedAt:
      typeof data.deletedAt === 'number' && Number.isFinite(data.deletedAt) && data.deletedAt >= 0
        ? data.deletedAt
        : null,
    createdAt: safeNumber(data.createdAt, 0, Number.MAX_SAFE_INTEGER, Date.now()),
    updatedAt: safeNumber(data.updatedAt, 0, Number.MAX_SAFE_INTEGER, Date.now()),
  };
}

function buildCreatePayload(uid: string, page: NotebookPage, version: number) {
  return {
    id: page.id,
    ownerId: uid,
    order: safeNumber(page.order, 0, PAGE_LIMITS.maxOrder, 0),
    heading: safeString(page.heading, PAGE_LIMITS.headingMaxLength),
    subheading: safeString(page.subheading, PAGE_LIMITS.subheadingMaxLength),
    date: safeDate(page.date),
    day: safeString(page.day, PAGE_LIMITS.dayMaxLength),
    time: safeTime(page.time),
    note: safeString(page.note, PAGE_LIMITS.noteMaxLength),
    body: safeString(page.body, PAGE_LIMITS.bodyMaxLength),
    continuedFromPageId: safeOptionalId(page.continuedFromPageId),
    conflictFromPageId: safeOptionalId(page.conflictFromPageId),
    version,
    createdAt: safeNumber(page.createdAt, 0, Number.MAX_SAFE_INTEGER, Date.now()),
    updatedAt: safeNumber(page.updatedAt, 0, Number.MAX_SAFE_INTEGER, Date.now()),
    deletedAt:
      typeof page.deletedAt === 'number' && Number.isFinite(page.deletedAt) && page.deletedAt >= 0
        ? page.deletedAt
        : null,
    cloudCreatedAt: serverTimestamp(),
    cloudUpdatedAt: serverTimestamp(),
  };
}

function buildUpdatePayload(page: NotebookPage, version: number) {
  return {
    order: safeNumber(page.order, 0, PAGE_LIMITS.maxOrder, 0),
    heading: safeString(page.heading, PAGE_LIMITS.headingMaxLength),
    subheading: safeString(page.subheading, PAGE_LIMITS.subheadingMaxLength),
    date: safeDate(page.date),
    day: safeString(page.day, PAGE_LIMITS.dayMaxLength),
    time: safeTime(page.time),
    note: safeString(page.note, PAGE_LIMITS.noteMaxLength),
    body: safeString(page.body, PAGE_LIMITS.bodyMaxLength),
    continuedFromPageId: safeOptionalId(page.continuedFromPageId),
    conflictFromPageId: safeOptionalId(page.conflictFromPageId),
    deletedAt:
      typeof page.deletedAt === 'number' && Number.isFinite(page.deletedAt) && page.deletedAt >= 0
        ? page.deletedAt
        : null,
    version,
    updatedAt: safeNumber(page.updatedAt, 0, Number.MAX_SAFE_INTEGER, Date.now()),
    cloudUpdatedAt: serverTimestamp(),
  };
}

export async function fetchAllCloudPages(uid: string): Promise<NotebookPage[]> {
  const path = `users/${uid}/pages`;
  try {
    const q = query(
      collection(db, path),
      where('ownerId', '==', uid),
      limit(MAX_SYNC_PAGES)
    );
    const snap = await getDocs(q);
    return snap.docs.map((d) => docToNotebookPage(d.data(), d.id));
  } catch (error) {
    if (isOfflineLikeError(error)) {
      throw error;
    }
    handleFirestoreError(error, OperationType.LIST, path);
  }
}

export function subscribeToCloudPages(
  uid: string,
  onSnapshotPages: (pages: NotebookPage[]) => void,
  onSyncError: (error: unknown) => void
): () => void {
  const path = `users/${uid}/pages`;
  const q = query(
    collection(db, path),
    where('ownerId', '==', uid),
    limit(MAX_SYNC_PAGES)
  );

  return onSnapshot(
    q,
    (snap) => {
      const items = snap.docs.map((d) => docToNotebookPage(d.data(), d.id));
      onSnapshotPages(items);
    },
    (error) => {
      if (isOfflineLikeError(error)) {
        onSyncError(error);
        return;
      }
      onSyncError(error);
      try {
        handleFirestoreError(error, OperationType.LIST, path);
      } catch {
        // Already logged with structured context; caller shows friendly sync state.
      }
    }
  );
}

export interface PushResult {
  syncedPages: NotebookPage[];
  remoteReplacements: NotebookPage[];
  conflictCopies: NotebookPage[];
}

export async function pushDirtyPagesToCloud(
  uid: string,
  dirtyPages: NotebookPage[],
  knownRemoteVersions: Map<string, number>
): Promise<PushResult> {
  const syncedPages: NotebookPage[] = [];
  const remoteReplacements: NotebookPage[] = [];
  const conflictCopies: NotebookPage[] = [];

  for (const rawPage of dirtyPages) {
    const page = normalizeLocalPage(rawPage);
    if (!PAGE_LIMITS.idPattern.test(page.id)) continue;
    // Strict account isolation guard: never upload another account's page.
    if (page.ownerId && page.ownerId !== uid) continue;

    const docPath = `users/${uid}/pages/${page.id}`;
    const docRef = doc(db, 'users', uid, 'pages', page.id);
    const knownRemoteVer = knownRemoteVersions.get(page.id);
    const baseVer = page.lastSyncedVersion ?? 0;

    // Check if another device saved a newer version since this device last synced
    if (knownRemoteVer !== undefined && knownRemoteVer > baseVer) {
      let remoteSnap;
      try {
        remoteSnap = await getDoc(docRef);
      } catch (error) {
        if (isOfflineLikeError(error)) throw error;
        handleFirestoreError(error, OperationType.GET, docPath);
      }

      if (remoteSnap.exists()) {
        const remotePage = docToNotebookPage(remoteSnap.data(), remoteSnap.id);
        knownRemoteVersions.set(remotePage.id, remotePage.version ?? 1);

        if (hasPageContentDifference(page, remotePage)) {
          // Keep BOTH versions: remote keeps the original ID, local edit becomes a new copy
          const copy = createConflictCopy(page);
          const copyRef = doc(db, 'users', uid, 'pages', copy.id);
          try {
            await setDoc(copyRef, buildCreatePayload(uid, copy, 1));
          } catch (error) {
            if (isOfflineLikeError(error)) throw error;
            handleFirestoreError(error, OperationType.CREATE, `users/${uid}/pages/${copy.id}`);
          }
          knownRemoteVersions.set(copy.id, 1);
          remoteReplacements.push(remotePage);
          conflictCopies.push({...copy, ownerId: uid, lastSyncedVersion: 1, syncDirty: false});
          continue;
        }
      }
    }

    const existsRemotely = knownRemoteVersions.has(page.id);
    const nextVersion = Math.max(
      page.version ?? 1,
      (existsRemotely ? knownRemoteVersions.get(page.id) ?? 0 : 0) + 1
    );

    try {
      if (existsRemotely) {
        await updateDoc(docRef, buildUpdatePayload(page, nextVersion));
      } else {
        await setDoc(docRef, buildCreatePayload(uid, page, nextVersion));
      }
    } catch (error) {
      if (isOfflineLikeError(error)) throw error;
      // Fallback: if update hit not-found because another device deleted it forever, recreate it safely
      if (
        error instanceof Error &&
        (error.message.includes('No document to update') || error.message.includes('not-found'))
      ) {
        await setDoc(docRef, buildCreatePayload(uid, page, nextVersion));
      } else {
        handleFirestoreError(
          error,
          existsRemotely ? OperationType.UPDATE : OperationType.CREATE,
          docPath
        );
      }
    }

    knownRemoteVersions.set(page.id, nextVersion);
    syncedPages.push({
      ...page,
      ownerId: uid,
      version: nextVersion,
      lastSyncedVersion: nextVersion,
      syncDirty: false,
    });
  }

  return {syncedPages, remoteReplacements, conflictCopies};
}

export async function permanentlyDeleteCloudPage(uid: string, pageId: string): Promise<void> {
  if (!PAGE_LIMITS.idPattern.test(pageId)) return;
  const docPath = `users/${uid}/pages/${pageId}`;
  try {
    await deleteDoc(doc(db, 'users', uid, 'pages', pageId));
  } catch (error) {
    if (isOfflineLikeError(error)) throw error;
    handleFirestoreError(error, OperationType.DELETE, docPath);
  }
}
