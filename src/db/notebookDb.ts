import type {NotebookPage, PracticeSession} from '../types/notebook';

const LEGACY_LOCAL_DB_NAME = 'jayraj-notebook-db';
const DB_VERSION = 2;
const STORE_PAGES = 'pages';
const STORE_META = 'meta';
const STORE_SESSIONS = 'sessions';

export const LOCAL_DB_SCOPE = '__local__';
export type DbScope = string;

interface MetaRecord {
  key: string;
  value: string;
}

const dbPool = new Map<string, Promise<IDBDatabase>>();

function sanitizeUid(uid: string): string {
  return uid.replace(/[^a-zA-Z0-9_-]/g, '_');
}

function getDbName(scope: DbScope): string {
  if (!scope || scope === LOCAL_DB_SCOPE) {
    return LEGACY_LOCAL_DB_NAME;
  }
  return `${LEGACY_LOCAL_DB_NAME}__acct_${sanitizeUid(scope)}`;
}

function openNotebookDb(scope: DbScope = LOCAL_DB_SCOPE): Promise<IDBDatabase> {
  const dbName = getDbName(scope);
  const existing = dbPool.get(dbName);
  if (existing) return existing;

  const promise = new Promise<IDBDatabase>((resolve, reject) => {
    if (typeof indexedDB === 'undefined') {
      reject(new Error('IndexedDB is not available in this browser.'));
      return;
    }

    const request = indexedDB.open(dbName, DB_VERSION);

    request.onupgradeneeded = () => {
      const db = request.result;
      if (!db.objectStoreNames.contains(STORE_PAGES)) {
        const pageStore = db.createObjectStore(STORE_PAGES, {keyPath: 'id'});
        pageStore.createIndex('order', 'order', {unique: false});
      }
      if (!db.objectStoreNames.contains(STORE_META)) {
        db.createObjectStore(STORE_META, {keyPath: 'key'});
      }
      if (!db.objectStoreNames.contains(STORE_SESSIONS)) {
        const sessionStore = db.createObjectStore(STORE_SESSIONS, {keyPath: 'id'});
        sessionStore.createIndex('startedAt', 'startedAt', {unique: false});
      }
    };

    request.onsuccess = () => {
      const db = request.result;
      db.onversionchange = () => {
        db.close();
        dbPool.delete(dbName);
      };
      resolve(db);
    };

    request.onerror = () => {
      dbPool.delete(dbName);
      reject(request.error ?? new Error('Could not open notebook storage.'));
    };
  });

  dbPool.set(dbName, promise);
  return promise;
}

export async function requestPersistentStorage(): Promise<void> {
  try {
    if (navigator.storage && typeof navigator.storage.persist === 'function') {
      await navigator.storage.persist();
    }
  } catch {
    // Silent best-effort request
  }
}

function matchesScopeOwner(ownerId: string | undefined, scope: DbScope): boolean {
  if (!scope || scope === LOCAL_DB_SCOPE) {
    // Signed-out local workspace NEVER shows records belonging to any Google account.
    return !ownerId;
  }
  // Signed-in workspace ONLY shows records belonging to this account (or created inside this account's isolated DB).
  return !ownerId || ownerId === scope;
}

/**
 * Safely copies any existing records explicitly tagged with `ownerId === uid`
 * from the legacy shared IndexedDB into the account's own isolated database.
 * NEVER deletes or modifies anything in the legacy database, and NEVER copies
 * another account's or unowned signed-out records.
 */
export async function migrateOwnedLegacyDataOnce(uid: string): Promise<void> {
  if (!uid || uid === LOCAL_DB_SCOPE) return;
  const FLAG_KEY = 'legacy_owned_copy_v1';
  const alreadyDone = await loadMeta(FLAG_KEY, uid);
  if (alreadyDone === 'done') return;

  try {
    const legacyDb = await openNotebookDb(LOCAL_DB_SCOPE);

    const legacyPages = await new Promise<NotebookPage[]>((resolve, reject) => {
      const tx = legacyDb.transaction(STORE_PAGES, 'readonly');
      const req = tx.objectStore(STORE_PAGES).getAll();
      req.onsuccess = () => resolve((req.result as NotebookPage[]) ?? []);
      req.onerror = () => reject(req.error ?? new Error('Could not read legacy pages.'));
    });

    const legacySessions = await new Promise<PracticeSession[]>((resolve, reject) => {
      const tx = legacyDb.transaction(STORE_SESSIONS, 'readonly');
      const req = tx.objectStore(STORE_SESSIONS).getAll();
      req.onsuccess = () => resolve((req.result as PracticeSession[]) ?? []);
      req.onerror = () => reject(req.error ?? new Error('Could not read legacy sessions.'));
    });

    const ownedPages = legacyPages.filter((p) => p.ownerId === uid);
    const ownedSessions = legacySessions.filter((s) => s.ownerId === uid);

    const acctDb = await openNotebookDb(uid);

    if (ownedPages.length > 0) {
      await new Promise<void>((resolve, reject) => {
        const tx = acctDb.transaction(STORE_PAGES, 'readwrite');
        const store = tx.objectStore(STORE_PAGES);
        for (const page of ownedPages) {
          const check = store.get(page.id);
          check.onsuccess = () => {
            if (!check.result) {
              store.put(page);
            }
          };
        }
        tx.oncomplete = () => resolve();
        tx.onerror = () => reject(tx.error ?? new Error('Could not copy owned pages.'));
      });
    }

    if (ownedSessions.length > 0) {
      await new Promise<void>((resolve, reject) => {
        const tx = acctDb.transaction(STORE_SESSIONS, 'readwrite');
        const store = tx.objectStore(STORE_SESSIONS);
        for (const session of ownedSessions) {
          const check = store.get(session.id);
          check.onsuccess = () => {
            if (!check.result) {
              store.put(session);
            }
          };
        }
        tx.oncomplete = () => resolve();
        tx.onerror = () => reject(tx.error ?? new Error('Could not copy owned sessions.'));
      });
    }

    await saveMeta(FLAG_KEY, 'done', uid);
  } catch {
    // Non-fatal: leave legacy DB completely untouched and retry on next launch.
  }
}

export async function loadAllPages(scope: DbScope = LOCAL_DB_SCOPE): Promise<NotebookPage[]> {
  const db = await openNotebookDb(scope);
  return new Promise<NotebookPage[]>((resolve, reject) => {
    const tx = db.transaction(STORE_PAGES, 'readonly');
    const store = tx.objectStore(STORE_PAGES);
    const req = store.getAll();

    req.onsuccess = () => {
      const pages = ((req.result as NotebookPage[]) ?? []).filter((p) =>
        matchesScopeOwner(p.ownerId, scope)
      );
      pages.sort((a, b) => (a.order ?? 0) - (b.order ?? 0) || a.createdAt - b.createdAt);
      resolve(pages);
    };
    req.onerror = () => reject(req.error ?? new Error('Could not load pages.'));
  });
}

export async function savePages(
  pages: NotebookPage[],
  scope: DbScope = LOCAL_DB_SCOPE
): Promise<void> {
  if (pages.length === 0) return;
  const safePages = pages.filter((p) => matchesScopeOwner(p.ownerId, scope));
  if (safePages.length === 0) return;
  const db = await openNotebookDb(scope);
  return new Promise<void>((resolve, reject) => {
    const tx = db.transaction(STORE_PAGES, 'readwrite');
    const store = tx.objectStore(STORE_PAGES);
    for (const page of safePages) {
      store.put(page);
    }
    tx.oncomplete = () => resolve();
    tx.onerror = () => reject(tx.error ?? new Error('Could not save pages.'));
    tx.onabort = () => reject(tx.error ?? new Error('Save transaction aborted.'));
  });
}

export async function deletePageById(
  pageId: string,
  scope: DbScope = LOCAL_DB_SCOPE
): Promise<void> {
  const db = await openNotebookDb(scope);
  return new Promise<void>((resolve, reject) => {
    const tx = db.transaction(STORE_PAGES, 'readwrite');
    tx.objectStore(STORE_PAGES).delete(pageId);
    tx.oncomplete = () => resolve();
    tx.onerror = () => reject(tx.error ?? new Error('Could not delete page.'));
  });
}

export async function loadAllSessions(
  scope: DbScope = LOCAL_DB_SCOPE
): Promise<PracticeSession[]> {
  const db = await openNotebookDb(scope);
  return new Promise<PracticeSession[]>((resolve, reject) => {
    const tx = db.transaction(STORE_SESSIONS, 'readonly');
    const req = tx.objectStore(STORE_SESSIONS).getAll();
    req.onsuccess = () => {
      const sessions = ((req.result as PracticeSession[]) ?? []).filter((s) =>
        matchesScopeOwner(s.ownerId, scope)
      );
      sessions.sort((a, b) => b.startedAt - a.startedAt);
      resolve(sessions);
    };
    req.onerror = () => reject(req.error ?? new Error('Could not load practice sessions.'));
  });
}

export async function saveSessions(
  sessions: PracticeSession[],
  scope: DbScope = LOCAL_DB_SCOPE
): Promise<void> {
  if (sessions.length === 0) return;
  const safeSessions = sessions.filter((s) => matchesScopeOwner(s.ownerId, scope));
  if (safeSessions.length === 0) return;
  const db = await openNotebookDb(scope);
  return new Promise<void>((resolve, reject) => {
    const tx = db.transaction(STORE_SESSIONS, 'readwrite');
    const store = tx.objectStore(STORE_SESSIONS);
    for (const session of safeSessions) {
      store.put(session);
    }
    tx.oncomplete = () => resolve();
    tx.onerror = () => reject(tx.error ?? new Error('Could not save practice sessions.'));
  });
}

export async function deleteSessionById(
  sessionId: string,
  scope: DbScope = LOCAL_DB_SCOPE
): Promise<void> {
  const db = await openNotebookDb(scope);
  return new Promise<void>((resolve, reject) => {
    const tx = db.transaction(STORE_SESSIONS, 'readwrite');
    tx.objectStore(STORE_SESSIONS).delete(sessionId);
    tx.oncomplete = () => resolve();
    tx.onerror = () => reject(tx.error ?? new Error('Could not delete practice session.'));
  });
}

export async function loadMeta(
  key: string,
  scope: DbScope = LOCAL_DB_SCOPE
): Promise<string | null> {
  const db = await openNotebookDb(scope);
  return new Promise<string | null>((resolve, reject) => {
    const tx = db.transaction(STORE_META, 'readonly');
    const req = tx.objectStore(STORE_META).get(key);
    req.onsuccess = () => {
      const record = req.result as MetaRecord | undefined;
      resolve(record?.value ?? null);
    };
    req.onerror = () => reject(req.error ?? new Error('Could not load setting.'));
  });
}

export async function saveMeta(
  key: string,
  value: string,
  scope: DbScope = LOCAL_DB_SCOPE
): Promise<void> {
  const db = await openNotebookDb(scope);
  return new Promise<void>((resolve, reject) => {
    const tx = db.transaction(STORE_META, 'readwrite');
    tx.objectStore(STORE_META).put({key, value} satisfies MetaRecord);
    tx.oncomplete = () => resolve();
    tx.onerror = () => reject(tx.error ?? new Error('Could not save setting.'));
  });
}
