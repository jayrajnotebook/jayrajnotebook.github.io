import type {NotebookPage, PracticeSession} from '../types/notebook';

const DB_NAME = 'jayraj-notebook-db';
const DB_VERSION = 2;
const STORE_PAGES = 'pages';
const STORE_META = 'meta';
const STORE_SESSIONS = 'sessions';

interface MetaRecord {
  key: string;
  value: string;
}

let dbPromise: Promise<IDBDatabase> | null = null;

function openNotebookDb(): Promise<IDBDatabase> {
  if (dbPromise) return dbPromise;

  dbPromise = new Promise<IDBDatabase>((resolve, reject) => {
    if (typeof indexedDB === 'undefined') {
      reject(new Error('IndexedDB is not available in this browser.'));
      return;
    }

    const request = indexedDB.open(DB_NAME, DB_VERSION);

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
        dbPromise = null;
      };
      resolve(db);
    };

    request.onerror = () => {
      dbPromise = null;
      reject(request.error ?? new Error('Could not open notebook storage.'));
    };
  });

  return dbPromise;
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

export async function loadAllPages(): Promise<NotebookPage[]> {
  const db = await openNotebookDb();
  return new Promise<NotebookPage[]>((resolve, reject) => {
    const tx = db.transaction(STORE_PAGES, 'readonly');
    const store = tx.objectStore(STORE_PAGES);
    const req = store.getAll();

    req.onsuccess = () => {
      const pages = (req.result as NotebookPage[]) ?? [];
      pages.sort((a, b) => (a.order ?? 0) - (b.order ?? 0) || a.createdAt - b.createdAt);
      resolve(pages);
    };
    req.onerror = () => reject(req.error ?? new Error('Could not load pages.'));
  });
}

export async function savePages(pages: NotebookPage[]): Promise<void> {
  if (pages.length === 0) return;
  const db = await openNotebookDb();
  return new Promise<void>((resolve, reject) => {
    const tx = db.transaction(STORE_PAGES, 'readwrite');
    const store = tx.objectStore(STORE_PAGES);
    for (const page of pages) {
      store.put(page);
    }
    tx.oncomplete = () => resolve();
    tx.onerror = () => reject(tx.error ?? new Error('Could not save pages.'));
    tx.onabort = () => reject(tx.error ?? new Error('Save transaction aborted.'));
  });
}

export async function deletePageById(pageId: string): Promise<void> {
  const db = await openNotebookDb();
  return new Promise<void>((resolve, reject) => {
    const tx = db.transaction(STORE_PAGES, 'readwrite');
    tx.objectStore(STORE_PAGES).delete(pageId);
    tx.oncomplete = () => resolve();
    tx.onerror = () => reject(tx.error ?? new Error('Could not delete page.'));
  });
}

export async function loadAllSessions(): Promise<PracticeSession[]> {
  const db = await openNotebookDb();
  return new Promise<PracticeSession[]>((resolve, reject) => {
    const tx = db.transaction(STORE_SESSIONS, 'readonly');
    const req = tx.objectStore(STORE_SESSIONS).getAll();
    req.onsuccess = () => {
      const sessions = (req.result as PracticeSession[]) ?? [];
      sessions.sort((a, b) => b.startedAt - a.startedAt);
      resolve(sessions);
    };
    req.onerror = () => reject(req.error ?? new Error('Could not load practice sessions.'));
  });
}

export async function saveSessions(sessions: PracticeSession[]): Promise<void> {
  if (sessions.length === 0) return;
  const db = await openNotebookDb();
  return new Promise<void>((resolve, reject) => {
    const tx = db.transaction(STORE_SESSIONS, 'readwrite');
    const store = tx.objectStore(STORE_SESSIONS);
    for (const session of sessions) {
      store.put(session);
    }
    tx.oncomplete = () => resolve();
    tx.onerror = () => reject(tx.error ?? new Error('Could not save practice sessions.'));
  });
}

export async function deleteSessionById(sessionId: string): Promise<void> {
  const db = await openNotebookDb();
  return new Promise<void>((resolve, reject) => {
    const tx = db.transaction(STORE_SESSIONS, 'readwrite');
    tx.objectStore(STORE_SESSIONS).delete(sessionId);
    tx.oncomplete = () => resolve();
    tx.onerror = () => reject(tx.error ?? new Error('Could not delete practice session.'));
  });
}

export async function loadMeta(key: string): Promise<string | null> {
  const db = await openNotebookDb();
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

export async function saveMeta(key: string, value: string): Promise<void> {
  const db = await openNotebookDb();
  return new Promise<void>((resolve, reject) => {
    const tx = db.transaction(STORE_META, 'readwrite');
    tx.objectStore(STORE_META).put({key, value} satisfies MetaRecord);
    tx.oncomplete = () => resolve();
    tx.onerror = () => reject(tx.error ?? new Error('Could not save setting.'));
  });
}
