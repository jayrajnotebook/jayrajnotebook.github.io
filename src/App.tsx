import {onAuthStateChanged, signInWithPopup, signOut, type User} from 'firebase/auth';
import {
  ChevronLeft,
  ChevronRight,
  Download,
  FileDown,
  List,
  Lock,
  MoreVertical,
  Plus,
  Printer,
  Search,
  Share2,
  Shield,
  SlidersHorizontal,
  X,
} from 'lucide-react';
import {
  type FormEvent,
  useCallback,
  useEffect,
  useMemo,
  useRef,
  useState,
} from 'react';
import {A4LinedPage} from './components/A4LinedPage';
import {AccountMenu} from './components/AccountMenu';
import {AppUpdateBanner} from './components/AppUpdateBanner';
import {ExportOptionsModal, type ExportModalMode} from './components/ExportOptionsModal';
import {PageIndexDrawer} from './components/PageIndexDrawer';
import {PasscodeGateScreen} from './components/PasscodeGateScreen';
import {PasscodeSettingsModal} from './components/PasscodeSettingsModal';
import {PracticeTimerBar} from './components/PracticeTimerBar';
import {PWAInstallButton} from './components/PWAInstallButton';
import {PrintNotebookPages} from './components/PrintNotebookPages';
import {SearchModal} from './components/SearchModal';
import {SessionHistoryModal} from './components/SessionHistoryModal';
import {
  deletePageById,
  LOCAL_DB_SCOPE,
  loadAllPages,
  loadMeta,
  migrateOwnedLegacyDataOnce,
  requestPersistentStorage,
  saveMeta,
  savePages,
  type DbScope,
} from './db/notebookDb';
import {
  auth,
  googleProvider,
  isOfflineLikeError,
  testConnection,
} from './firebase/config';
import {
  createConflictCopy,
  hasPageContentDifference,
  normalizeLocalPage,
  permanentlyDeleteCloudPage,
  pushDirtyPagesToCloud,
  subscribeToCloudPages,
} from './firebase/syncService';
import {useAppUpdate} from './hooks/useAppUpdate';
import {useOnlineStatus} from './hooks/useOnlineStatus';
import {usePasscodeGate} from './hooks/usePasscodeGate';
import {usePracticeTimer} from './hooks/usePracticeTimer';
import {usePWAInstall} from './hooks/usePWAInstall';
import {
  type CloudSyncState,
  type NotebookPage,
  type SaveState,
} from './types/notebook';
import {getDayNameFromDateString} from './utils/dateFormat';
import {
  buildShareText,
  buildShareTitle,
  canSharePdfFile,
  downloadBlob,
  generateNotebookPdfBlob,
  resolveSelectedPages,
  safeCopyText,
  type PrintRangeConfig,
} from './utils/exportPdf';
import {sanitizeNotebookHtml} from './utils/htmlSanitizer';
import {
  createBlankPage,
  isPageCompletelyBlank,
} from './utils/pagination';

const LAST_PAGE_META_KEY = 'lastActivePageId';
const PRINT_LAYOUT_STORAGE_KEY = 'jayraj_print_layout';
const LOCAL_SAVE_DEBOUNCE_MS = 240;
const CLOUD_SYNC_DEBOUNCE_MS = 3500; // Wait 3.5 seconds after typing stops before syncing online

export default function App() {
  const isOnline = useOnlineStatus();
  const appUpdate = useAppUpdate();
  const pwaInstall = usePWAInstall();

  const [user, setUser] = useState<User | null>(null);
  const [authReady, setAuthReady] = useState(false);
  const [localLoaded, setLocalLoaded] = useState(false);

  const [pages, setPages] = useState<NotebookPage[]>([]);
  const [activePageId, setActivePageId] = useState<string>('');
  const [saveState, setSaveState] = useState<SaveState>('loading');
  const [cloudSyncState, setCloudSyncState] = useState<CloudSyncState>('signed-out');
  const [notice, setNotice] = useState<{
    message: string;
    tone: 'info' | 'error';
    jumpToPageId?: string;
  } | null>(null);

  const [isIndexOpen, setIsIndexOpen] = useState(false);
  const [isSearchOpen, setIsSearchOpen] = useState(false);
  const [isHistoryOpen, setIsHistoryOpen] = useState(false);
  const [isPasscodeSettingsOpen, setIsPasscodeSettingsOpen] = useState(false);
  const [isMobileMenuOpen, setIsMobileMenuOpen] = useState(false);
  const [exportModalMode, setExportModalMode] = useState<ExportModalMode>(null);
  const [printRange, setPrintRange] = useState<PrintRangeConfig>({
    mode: 'all',
    from: 1,
    to: 1,
  });
  const [pdfBusy, setPdfBusy] = useState(false);
  const [jumpInput, setJumpInput] = useState('1');
  const [turnDirection, setTurnDirection] = useState<'next' | 'prev' | null>(null);
  const [pendingCaretOffset, setPendingCaretOffset] = useState<number | null>(null);

  const shiftTimerAfterLockRef = useRef<(ms: number) => void>(() => {});
  const gate = usePasscodeGate({
    isOnline,
    onUnlockAfterLock: (ms) => shiftTimerAfterLockRef.current(ms),
  });

  const timer = usePracticeTimer({
    user,
    authReady,
    isOnline,
    isLocked: !gate.isUnlocked,
  });
  shiftTimerAfterLockRef.current = timer.shiftActiveTimerAfterLock;

  const [printLayout, setPrintLayout] = useState<boolean>(() => {
    try {
      return window.localStorage.getItem(PRINT_LAYOUT_STORAGE_KEY) === 'true';
    } catch {
      return false;
    }
  });
  const deskRef = useRef<HTMLDivElement | null>(null);
  const mobileMenuRef = useRef<HTMLDivElement | null>(null);

  const togglePrintLayout = useCallback(() => {
    setPrintLayout((prev) => {
      const next = !prev;
      try {
        window.localStorage.setItem(PRINT_LAYOUT_STORAGE_KEY, String(next));
      } catch {
        // Ignore storage errors
      }
      return next;
    });
  }, []);

  const dbScope: DbScope = user?.uid ?? LOCAL_DB_SCOPE;
  const activeScopeRef = useRef<DbScope | null>(null);
  const loadTokenRef = useRef<number>(0);

  const pagesRef = useRef<NotebookPage[]>([]);
  pagesRef.current = pages;
  const activePageIdRef = useRef<string>(activePageId);
  activePageIdRef.current = activePageId;

  const dirtyLocalRef = useRef<Map<string, {scope: DbScope; page: NotebookPage}>>(new Map());
  const localSaveTimerRef = useRef<number | null>(null);
  const cloudSyncTimerRef = useRef<number | null>(null);
  const cloudSyncInFlightTokenRef = useRef<number | null>(null);
  const initialCloudSyncDoneRef = useRef(false);
  const knownRemoteVersionsRef = useRef<Map<string, number>>(new Map());

  const userRef = useRef<User | null>(null);
  userRef.current = user;
  const onlineRef = useRef<boolean>(isOnline);
  onlineRef.current = isOnline;

  // Derived active & trashed views
  const activePages = useMemo(
    () =>
      pages
        .filter((p) => !p.deletedAt)
        .sort((a, b) => (a.order ?? 0) - (b.order ?? 0) || a.createdAt - b.createdAt),
    [pages]
  );

  const trashedPages = useMemo(
    () =>
      pages
        .filter((p) => Boolean(p.deletedAt))
        .sort((a, b) => (b.deletedAt ?? 0) - (a.deletedAt ?? 0)),
    [pages]
  );

  // Close mobile overflow menu on outside click or Escape
  useEffect(() => {
    if (!isMobileMenuOpen) return;
    const handleClick = (e: MouseEvent) => {
      if (mobileMenuRef.current && !mobileMenuRef.current.contains(e.target as Node)) {
        setIsMobileMenuOpen(false);
      }
    };
    const handleKey = (e: KeyboardEvent) => {
      if (e.key === 'Escape') setIsMobileMenuOpen(false);
    };
    document.addEventListener('mousedown', handleClick);
    document.addEventListener('keydown', handleKey);
    return () => {
      document.removeEventListener('mousedown', handleClick);
      document.removeEventListener('keydown', handleKey);
    };
  }, [isMobileMenuOpen]);

  // Firebase Auth listener + signed-in Firestore connection check
  useEffect(() => {
    const unsubscribe = onAuthStateChanged(auth, (nextUser) => {
      setUser(nextUser);
      setAuthReady(true);
      if (nextUser) {
        void testConnection();
      } else {
        setCloudSyncState('signed-out');
      }
    });
    return unsubscribe;
  }, []);

  // Helper to update pages state + ref synchronously
  const commitPages = useCallback((nextList: NotebookPage[]) => {
    pagesRef.current = nextList;
    setPages(nextList);
  }, []);

  // Flush local IndexedDB writes strictly into each page's originating account/local DB
  const flushLocalSaves = useCallback(async () => {
    if (localSaveTimerRef.current !== null) {
      window.clearTimeout(localSaveTimerRef.current);
      localSaveTimerRef.current = null;
    }
    if (dirtyLocalRef.current.size === 0) return;

    const entries = Array.from(dirtyLocalRef.current.entries());
    dirtyLocalRef.current.clear();

    const byScope = new Map<DbScope, Array<[string, NotebookPage]>>();
    for (const [key, entry] of entries) {
      const list = byScope.get(entry.scope) ?? [];
      list.push([key, entry.page]);
      byScope.set(entry.scope, list);
    }

    const activeToken = loadTokenRef.current;
    const activeScopeNow = activeScopeRef.current;
    let hadActiveScopeError = false;

    try {
      if (activeScopeNow && byScope.has(activeScopeNow)) {
        setSaveState('saving');
      }

      for (const [entryScope, items] of byScope.entries()) {
        try {
          await savePages(
            items.map(([, page]) => page),
            entryScope
          );
        } catch (err) {
          for (const [key, page] of items) {
            if (!dirtyLocalRef.current.has(key)) {
              dirtyLocalRef.current.set(key, {scope: entryScope, page});
            }
          }
          if (entryScope === activeScopeRef.current) {
            hadActiveScopeError = true;
            setSaveState('error');
            setNotice({
              tone: 'error',
              message:
                err instanceof Error
                  ? `Could not save on this device: ${err.message}`
                  : 'Could not save on this device.',
            });
          }
        }
      }

      if (
        !hadActiveScopeError &&
        loadTokenRef.current === activeToken &&
        activeScopeRef.current === activeScopeNow &&
        activeScopeNow !== null &&
        byScope.has(activeScopeNow)
      ) {
        setSaveState('saved');
      }
    } catch {
      if (loadTokenRef.current === activeToken && activeScopeRef.current !== null) {
        setSaveState('error');
      }
    }
  }, []);

  // Upload dirty pages to Firestore (called after typing pauses for 3.5s or reconnect)
  const flushCloudSync = useCallback(async () => {
    if (cloudSyncTimerRef.current !== null) {
      window.clearTimeout(cloudSyncTimerRef.current);
      cloudSyncTimerRef.current = null;
    }

    const currentUser = userRef.current;
    const targetUid = currentUser?.uid;
    const token = loadTokenRef.current;
    if (!currentUser || !targetUid) {
      setCloudSyncState('signed-out');
      return;
    }
    if (activeScopeRef.current !== targetUid) return;

    const dirtyPages = pagesRef.current.filter(
      (p) => p.syncDirty && (!p.ownerId || p.ownerId === targetUid)
    );
    if (dirtyPages.length === 0) {
      setCloudSyncState('synced');
      return;
    }

    if (!onlineRef.current || !initialCloudSyncDoneRef.current) {
      setCloudSyncState('unsynced');
      return;
    }

    if (cloudSyncInFlightTokenRef.current === token) return;
    cloudSyncInFlightTokenRef.current = token;
    setCloudSyncState('syncing');

    try {
      const result = await pushDirtyPagesToCloud(
        targetUid,
        dirtyPages,
        knownRemoteVersionsRef.current
      );

      // If user signed out or switched accounts mid-upload, persist results ONLY to targetUid's DB
      if (
        loadTokenRef.current !== token ||
        userRef.current?.uid !== targetUid ||
        activeScopeRef.current !== targetUid
      ) {
        const toSaveOldScope = [
          ...result.syncedPages,
          ...result.remoteReplacements,
          ...result.conflictCopies,
        ];
        if (toSaveOldScope.length > 0) {
          await savePages(toSaveOldScope, targetUid);
        }
        return;
      }

      // Reconcile uploaded results carefully without clobbering newer edits made during upload
      const updatedMap = new Map(pagesRef.current.map((p) => [p.id, p]));
      const toPersistLocally: NotebookPage[] = [];

      for (const synced of result.syncedPages) {
        const latest = updatedMap.get(synced.id);
        if (!latest || latest.updatedAt <= synced.updatedAt) {
          updatedMap.set(synced.id, synced);
          toPersistLocally.push(synced);
        } else {
          const merged = {
            ...latest,
            ownerId: synced.ownerId,
            lastSyncedVersion: synced.version,
          };
          updatedMap.set(synced.id, merged);
          toPersistLocally.push(merged);
        }
      }

      for (const remote of result.remoteReplacements) {
        updatedMap.set(remote.id, remote);
        toPersistLocally.push(remote);
      }

      for (const copy of result.conflictCopies) {
        updatedMap.set(copy.id, copy);
        toPersistLocally.push(copy);
      }

      const nextList = Array.from(updatedMap.values()).sort(
        (a, b) => (a.order ?? 0) - (b.order ?? 0) || a.createdAt - b.createdAt
      );
      commitPages(nextList);

      if (toPersistLocally.length > 0) {
        await savePages(toPersistLocally, targetUid);
      }

      if (result.conflictCopies.length > 0) {
        setNotice({
          tone: 'info',
          message: 'Two devices edited the same page. Both versions are kept.',
          jumpToPageId: result.conflictCopies[0].id,
        });
      }

      const stillDirty = nextList.some((p) => p.syncDirty);
      setCloudSyncState(stillDirty ? 'unsynced' : 'synced');
    } catch (error) {
      if (loadTokenRef.current === token && activeScopeRef.current === targetUid) {
        setCloudSyncState('unsynced');
        if (!isOfflineLikeError(error)) {
          setNotice({
            tone: 'error',
            message: 'Could not sync online yet. Your pages remain saved on this device.',
          });
        }
      }
    } finally {
      if (cloudSyncInFlightTokenRef.current === token) {
        cloudSyncInFlightTokenRef.current = null;
      }
    }
  }, [commitPages]);

  const scheduleCloudSync = useCallback(
    (delayMs = CLOUD_SYNC_DEBOUNCE_MS) => {
      const targetUid = userRef.current?.uid;
      if (!targetUid || activeScopeRef.current !== targetUid) return;
      setCloudSyncState('unsynced');
      if (cloudSyncTimerRef.current !== null) {
        window.clearTimeout(cloudSyncTimerRef.current);
      }
      cloudSyncTimerRef.current = window.setTimeout(() => {
        void flushCloudSync();
      }, delayMs);
    },
    [flushCloudSync]
  );

  const scheduleLocalSave = useCallback(
    (changed: NotebookPage[], triggerCloud = true, explicitScope?: DbScope) => {
      const targetScope = explicitScope ?? activeScopeRef.current;
      if (!targetScope) return;
      for (const page of changed) {
        dirtyLocalRef.current.set(`${targetScope}::${page.id}`, {
          scope: targetScope,
          page,
        });
      }
      setSaveState('saving');
      if (localSaveTimerRef.current !== null) {
        window.clearTimeout(localSaveTimerRef.current);
      }
      localSaveTimerRef.current = window.setTimeout(() => {
        void flushLocalSaves();
      }, LOCAL_SAVE_DEBOUNCE_MS);

      if (triggerCloud && userRef.current?.uid === targetScope) {
        scheduleCloudSync(CLOUD_SYNC_DEBOUNCE_MS);
      }
    },
    [flushLocalSaves, scheduleCloudSync]
  );

  // Load pages strictly from the active account's isolated DB (only once passcode gate is unlocked)
  useEffect(() => {
    if (!authReady || !gate.isUnlocked) return;

    let cancelled = false;
    loadTokenRef.current += 1;
    const token = loadTokenRef.current;
    const targetScope = dbScope;

    if (cloudSyncTimerRef.current !== null) {
      window.clearTimeout(cloudSyncTimerRef.current);
      cloudSyncTimerRef.current = null;
    }

    // Flush any pending saves belonging to the previous scope into that previous scope's DB
    if (dirtyLocalRef.current.size > 0) {
      void flushLocalSaves();
    }

    // Immediately clear previous account's UI state so it is never visible during switch/sign-out
    activeScopeRef.current = null;
    setLocalLoaded(false);
    setSaveState('loading');
    commitPages([]);
    setActivePageId('');
    setNotice(null);
    setTurnDirection(null);
    setPendingCaretOffset(null);
    initialCloudSyncDoneRef.current = false;
    knownRemoteVersionsRef.current.clear();
    cloudSyncInFlightTokenRef.current = null;
    setCloudSyncState(
      targetScope === LOCAL_DB_SCOPE
        ? 'signed-out'
        : onlineRef.current
          ? 'syncing'
          : 'unsynced'
    );

    async function init() {
      try {
        void requestPersistentStorage();
        if (targetScope !== LOCAL_DB_SCOPE) {
          await migrateOwnedLegacyDataOnce(targetScope);
        }
        if (cancelled || loadTokenRef.current !== token) return;

        const [loadedRaw, lastActiveId] = await Promise.all([
          loadAllPages(targetScope),
          loadMeta(LAST_PAGE_META_KEY, targetScope),
        ]);

        if (cancelled || loadTokenRef.current !== token) return;

        const loaded = loadedRaw.map(normalizeLocalPage);

        if (loaded.length === 0) {
          const ownerId = targetScope !== LOCAL_DB_SCOPE ? targetScope : undefined;
          const firstPage = createBlankPage(0, ownerId);
          await savePages([firstPage], targetScope);
          await saveMeta(LAST_PAGE_META_KEY, firstPage.id, targetScope);
          if (cancelled || loadTokenRef.current !== token) return;
          commitPages([firstPage]);
          setActivePageId(firstPage.id);
          setSaveState('saved');
        } else {
          commitPages(loaded);
          const firstActive = loaded.find((p) => !p.deletedAt);
          const found = loaded.find((p) => p.id === lastActiveId && !p.deletedAt);
          setActivePageId(found?.id ?? firstActive?.id ?? loaded[0].id);
          setSaveState('saved');
        }
        activeScopeRef.current = targetScope;
      } catch (err) {
        if (cancelled || loadTokenRef.current !== token) return;
        const ownerId = targetScope !== LOCAL_DB_SCOPE ? targetScope : undefined;
        const fallback = createBlankPage(0, ownerId);
        commitPages([fallback]);
        setActivePageId(fallback.id);
        activeScopeRef.current = targetScope;
        setSaveState('error');
        setNotice({
          tone: 'error',
          message:
            err instanceof Error
              ? err.message
              : 'Device storage is unavailable right now.',
        });
      } finally {
        if (!cancelled && loadTokenRef.current === token) {
          setLocalLoaded(true);
        }
      }
    }

    void init();

    return () => {
      cancelled = true;
    };
  }, [authReady, gate.isUnlocked, dbScope, commitPages, flushLocalSaves]);

  // Live Firestore sync listener gated strictly on auth readiness + unlocked gate + signed-in user + account DB ready
  useEffect(() => {
    if (
      !authReady ||
      !gate.isUnlocked ||
      !user ||
      !localLoaded ||
      activeScopeRef.current !== user.uid
    ) {
      return;
    }

    let cancelled = false;
    const uid = user.uid;
    const token = loadTokenRef.current;
    initialCloudSyncDoneRef.current = false;
    setCloudSyncState(onlineRef.current ? 'syncing' : 'unsynced');

    const isStillActive = () =>
      !cancelled &&
      loadTokenRef.current === token &&
      userRef.current?.uid === uid &&
      activeScopeRef.current === uid;

    const unsubscribe = subscribeToCloudPages(
      uid,
      (remotePagesRaw) => {
        if (!isStillActive()) return;
        const remotePages = remotePagesRaw.filter((r) => !r.ownerId || r.ownerId === uid);

        const wasFirstSync = !initialCloudSyncDoneRef.current;
        initialCloudSyncDoneRef.current = true;

        // Track remote versions for conflict detection and safe update vs create calls
        const nextKnownVersions = new Map<string, number>();
        for (const r of remotePages) {
          nextKnownVersions.set(r.id, r.version ?? 1);
        }
        knownRemoteVersionsRef.current = nextKnownVersions;

        const localList = pagesRef.current.filter((l) => !l.ownerId || l.ownerId === uid);
        const localById = new Map(localList.map((p) => [p.id, p]));
        const remoteById = new Map(remotePages.map((r) => [r.id, r]));

        const mergedMap = new Map<string, NotebookPage>();
        const toSaveLocal: NotebookPage[] = [];
        const toDeleteLocalIds: string[] = [];
        let createdConflictId: string | null = null;

        // 1. Merge all remote pages
        for (const remote of remotePages) {
          const local = localById.get(remote.id);
          if (!local) {
            mergedMap.set(remote.id, remote);
            toSaveLocal.push(remote);
          } else if (!local.syncDirty) {
            if (
              hasPageContentDifference(local, remote) ||
              (remote.version ?? 1) !== (local.lastSyncedVersion ?? 0) ||
              remote.order !== local.order
            ) {
              mergedMap.set(remote.id, remote);
              toSaveLocal.push(remote);
            } else {
              mergedMap.set(remote.id, local);
            }
          } else {
            // Local page has unsynced edits! Check for simultaneous multi-device edit.
            const remoteVer = remote.version ?? 1;
            const localBaseVer = local.lastSyncedVersion ?? 0;
            if (remoteVer > localBaseVer && hasPageContentDifference(local, remote)) {
              const copy = createConflictCopy(local);
              mergedMap.set(remote.id, remote);
              mergedMap.set(copy.id, copy);
              toSaveLocal.push(remote, copy);
              createdConflictId = copy.id;
            } else {
              mergedMap.set(local.id, local);
            }
          }
        }

        // 2. Keep account-local pages not yet uploaded
        const hasRemoteActive = remotePages.some((r) => !r.deletedAt);
        const onlyEmptyStarterLocal =
          wasFirstSync &&
          hasRemoteActive &&
          localList.length === 1 &&
          isPageCompletelyBlank(localList[0]) &&
          !localList[0].deletedAt;

        for (const local of localList) {
          if (remoteById.has(local.id)) continue;
          if (onlyEmptyStarterLocal) {
            toDeleteLocalIds.push(local.id);
            continue;
          }
          const prepared: NotebookPage = local.syncDirty
            ? local
            : {...local, ownerId: uid, syncDirty: true};
          mergedMap.set(prepared.id, prepared);
          if (!local.syncDirty) toSaveLocal.push(prepared);
        }

        const mergedList = Array.from(mergedMap.values()).sort(
          (a, b) => (a.order ?? 0) - (b.order ?? 0) || a.createdAt - b.createdAt
        );

        commitPages(mergedList);

        // Keep active page valid after sync merge
        const mergedActive = mergedList.filter((p) => !p.deletedAt);
        if (
          mergedActive.length > 0 &&
          !mergedActive.some((p) => p.id === activePageIdRef.current)
        ) {
          setActivePageId(mergedActive[0].id);
        }

        if (toSaveLocal.length > 0) {
          void savePages(toSaveLocal, uid).catch(() => {});
        }
        for (const id of toDeleteLocalIds) {
          void deletePageById(id, uid).catch(() => {});
        }

        if (createdConflictId) {
          setNotice({
            tone: 'info',
            message: 'Two devices edited the same page. Both versions are kept.',
            jumpToPageId: createdConflictId,
          });
        }

        const hasDirty = mergedList.some((p) => p.syncDirty);
        if (hasDirty) {
          setCloudSyncState('unsynced');
          if (onlineRef.current && (wasFirstSync || createdConflictId)) {
            scheduleCloudSync(1000);
          }
        } else {
          setCloudSyncState('synced');
        }
      },
      (error) => {
        if (!isStillActive()) return;
        setCloudSyncState('unsynced');
        if (!isOfflineLikeError(error)) {
          setNotice({
            tone: 'error',
            message: 'Cloud sync paused. Your pages are still saved on this device.',
          });
        }
      }
    );

    return () => {
      cancelled = true;
      unsubscribe();
    };
  }, [authReady, gate.isUnlocked, user, localLoaded, commitPages, scheduleCloudSync]);

  // Auto-sync when connectivity returns
  useEffect(() => {
    if (
      isOnline &&
      user &&
      activeScopeRef.current === user.uid &&
      initialCloudSyncDoneRef.current
    ) {
      if (pagesRef.current.some((p) => p.syncDirty)) {
        void flushCloudSync();
      }
    } else if (!isOnline && user && activeScopeRef.current === user.uid) {
      setCloudSyncState('unsynced');
    }
  }, [isOnline, user, flushCloudSync]);

  // Flush local saves when leaving the tab or closing window
  useEffect(() => {
    const handleVisibility = () => {
      if (document.visibilityState === 'hidden') {
        void flushLocalSaves();
        if (userRef.current && onlineRef.current) {
          void flushCloudSync();
        }
      }
    };
    const handleBeforeUnload = () => {
      void flushLocalSaves();
    };

    document.addEventListener('visibilitychange', handleVisibility);
    window.addEventListener('beforeunload', handleBeforeUnload);
    return () => {
      document.removeEventListener('visibilitychange', handleVisibility);
      window.removeEventListener('beforeunload', handleBeforeUnload);
    };
  }, [flushLocalSaves, flushCloudSync]);

  const activeIndex = useMemo(() => {
    const idx = activePages.findIndex((p) => p.id === activePageId);
    return idx >= 0 ? idx : 0;
  }, [activePages, activePageId]);

  const activePage = activePages[activeIndex] ?? null;

  // Keep page jump input synced with current page number
  useEffect(() => {
    setJumpInput(String(activeIndex + 1));
  }, [activeIndex]);

  // Remember last active page strictly inside the current account's (or local) DB
  useEffect(() => {
    const targetScope = activeScopeRef.current;
    if (!localLoaded || !targetScope || !activePageId || saveState === 'loading') return;
    if (!pagesRef.current.some((p) => p.id === activePageId)) return;
    void saveMeta(LAST_PAGE_META_KEY, activePageId, targetScope).catch(() => {});
  }, [activePageId, localLoaded, saveState]);

  const navigateToPageIndex = useCallback(
    (nextIdx: number, direction?: 'next' | 'prev') => {
      if (activePages.length === 0) return;
      const clamped = Math.max(0, Math.min(activePages.length - 1, nextIdx));
      const target = activePages[clamped];
      if (!target || target.id === activePageId) return;

      void flushLocalSaves();
      setTurnDirection(direction ?? (clamped > activeIndex ? 'next' : 'prev'));
      setActivePageId(target.id);
      deskRef.current?.scrollTo({top: 0, behavior: 'auto'});
    },
    [activeIndex, activePageId, activePages, flushLocalSaves]
  );

  const navigateToPageId = useCallback(
    (pageId: string) => {
      const idx = activePages.findIndex((p) => p.id === pageId);
      if (idx >= 0) {
        navigateToPageIndex(idx);
      }
    },
    [activePages, navigateToPageIndex]
  );

  const handleAddPage = useCallback(() => {
    const targetScope = activeScopeRef.current;
    if (!targetScope) return;
    const ownerId = targetScope !== LOCAL_DB_SCOPE ? targetScope : undefined;
    const currentAll = pagesRef.current;
    const currentActive = currentAll.filter((p) => !p.deletedAt);
    const newPage = createBlankPage(currentActive.length, ownerId);
    const updated = [...currentAll, newPage];
    commitPages(updated);
    setTurnDirection('next');
    setActivePageId(newPage.id);
    setPendingCaretOffset(0);
    scheduleLocalSave([newPage], true, targetScope);
    void flushLocalSaves();
    deskRef.current?.scrollTo({top: 0, behavior: 'auto'});
  }, [commitPages, flushLocalSaves, scheduleLocalSave]);

  // Soft delete: move page to Trash so it can be restored
  const handleTrashPage = useCallback(
    (pageId: string) => {
      const targetScope = activeScopeRef.current;
      if (!targetScope) return;
      const currentAll = pagesRef.current;
      const target = currentAll.find((p) => p.id === pageId && !p.deletedAt);
      if (!target) return;

      const now = Date.now();
      const trashedTarget: NotebookPage = {
        ...target,
        deletedAt: now,
        version: (target.version ?? 1) + 1,
        syncDirty: true,
        updatedAt: now,
      };

      const remainingActive = currentAll
        .filter((p) => !p.deletedAt && p.id !== pageId)
        .sort((a, b) => (a.order ?? 0) - (b.order ?? 0) || a.createdAt - b.createdAt);

      const changed: NotebookPage[] = [trashedTarget];
      const nextActiveList: NotebookPage[] = [];

      if (remainingActive.length === 0) {
        const ownerId = targetScope !== LOCAL_DB_SCOPE ? targetScope : undefined;
        const fresh = createBlankPage(0, ownerId);
        nextActiveList.push(fresh);
        changed.push(fresh);
      } else {
        remainingActive.forEach((p, idx) => {
          const needsOrder = p.order !== idx;
          const needsUnlink = p.continuedFromPageId === pageId;
          if (needsOrder || needsUnlink) {
            const updated: NotebookPage = {
              ...p,
              order: idx,
              continuedFromPageId: needsUnlink ? null : p.continuedFromPageId,
              version: (p.version ?? 1) + 1,
              syncDirty: true,
              updatedAt: now,
            };
            nextActiveList.push(updated);
            changed.push(updated);
          } else {
            nextActiveList.push(p);
          }
        });
      }

      const otherTrashed = currentAll.filter((p) => Boolean(p.deletedAt));
      const nextAll = [...nextActiveList, trashedTarget, ...otherTrashed];
      commitPages(nextAll);

      const oldIdx = activePages.findIndex((p) => p.id === pageId);
      const nextFocusIdx = Math.min(Math.max(0, oldIdx), nextActiveList.length - 1);
      setActivePageId(nextActiveList[nextFocusIdx].id);

      scheduleLocalSave(changed, true);
      void flushLocalSaves();
      setNotice({tone: 'info', message: 'Page moved to Trash. You can restore it from Pages → Trash.'});
    },
    [activePages, commitPages, flushLocalSaves, scheduleLocalSave]
  );

  // Restore a page from Trash back into active notebook
  const handleRestorePage = useCallback(
    (pageId: string) => {
      const currentAll = pagesRef.current;
      const target = currentAll.find((p) => p.id === pageId && p.deletedAt);
      if (!target) return;

      const activeCount = currentAll.filter((p) => !p.deletedAt).length;
      const now = Date.now();
      const restored: NotebookPage = {
        ...target,
        deletedAt: null,
        order: activeCount,
        version: (target.version ?? 1) + 1,
        syncDirty: true,
        updatedAt: now,
      };

      const nextAll = currentAll.map((p) => (p.id === pageId ? restored : p));
      commitPages(nextAll);
      setActivePageId(restored.id);
      scheduleLocalSave([restored], true);
      void flushLocalSaves();
      setNotice({tone: 'info', message: 'Page restored from Trash.'});
    },
    [commitPages, flushLocalSaves, scheduleLocalSave]
  );

  // Permanently delete a page from Trash (scoped IndexedDB + Firestore)
  const handleDeleteForever = useCallback(
    async (pageId: string) => {
      const targetScope = activeScopeRef.current;
      if (!targetScope) return;
      const currentUser = userRef.current;
      const targetUid = currentUser?.uid;
      if (
        targetUid &&
        targetScope === targetUid &&
        !onlineRef.current &&
        knownRemoteVersionsRef.current.has(pageId)
      ) {
        setNotice({
          tone: 'error',
          message: 'Connect to the internet to delete synced pages permanently.',
        });
        return;
      }

      const token = loadTokenRef.current;
      dirtyLocalRef.current.delete(`${targetScope}::${pageId}`);
      const nextAll = pagesRef.current.filter((p) => p.id !== pageId);
      commitPages(nextAll);

      try {
        await deletePageById(pageId, targetScope);
        if (
          targetUid &&
          targetScope === targetUid &&
          knownRemoteVersionsRef.current.has(pageId)
        ) {
          await permanentlyDeleteCloudPage(targetUid, pageId);
          if (loadTokenRef.current === token) {
            knownRemoteVersionsRef.current.delete(pageId);
          }
        }
      } catch {
        if (loadTokenRef.current === token) {
          setNotice({
            tone: 'error',
            message: 'Could not delete from the cloud right now. Try again when online.',
          });
        }
      }
    },
    [commitPages]
  );

  const handleFieldChange = useCallback(
    (
      pageId: string,
      field: 'heading' | 'subheading' | 'date' | 'day' | 'time' | 'note',
      value: string
    ) => {
      const currentList = pagesRef.current;
      const idx = currentList.findIndex((p) => p.id === pageId);
      if (idx === -1) return;

      const prevPage = currentList[idx];
      const nextPage: NotebookPage = {
        ...prevPage,
        [field]: value,
        version: (prevPage.version ?? 1) + 1,
        syncDirty: true,
        updatedAt: Date.now(),
      };
      if (field === 'date') {
        const autoDay = getDayNameFromDateString(value);
        if (autoDay) {
          nextPage.day = autoDay;
        }
      }

      const nextList = [...currentList];
      nextList[idx] = nextPage;
      commitPages(nextList);
      scheduleLocalSave([nextPage], true);
    },
    [commitPages, scheduleLocalSave]
  );

  const handleBodyChange = useCallback(
    (pageId: string, value: string, _caretOffset: number | null) => {
      const currentList = pagesRef.current;
      const idx = currentList.findIndex((p) => p.id === pageId);
      if (idx === -1) return;

      const prevPage = currentList[idx];
      const sanitizedBody = sanitizeNotebookHtml(value);
      const nextPage: NotebookPage = {
        ...prevPage,
        body: sanitizedBody,
        version: (prevPage.version ?? 1) + 1,
        syncDirty: true,
        updatedAt: Date.now(),
      };
      const nextList = [...currentList];
      nextList[idx] = nextPage;
      commitPages(nextList);
      scheduleLocalSave([nextPage], true);
    },
    [commitPages, scheduleLocalSave]
  );

  const handleBackspaceAtStart = useCallback(
    (pageId: string) => {
      const idx = activePages.findIndex((p) => p.id === pageId);
      if (idx <= 0) return;
      const prevPage = activePages[idx - 1];
      setTurnDirection('prev');
      setActivePageId(prevPage.id);
      setPendingCaretOffset(prevPage.body.length);
    },
    [activePages]
  );

  const handleJumpSubmit = (e: FormEvent) => {
    e.preventDefault();
    const parsed = parseInt(jumpInput, 10);
    if (Number.isNaN(parsed)) {
      setJumpInput(String(activeIndex + 1));
      return;
    }
    const targetIdx = Math.max(0, Math.min(activePages.length - 1, parsed - 1));
    navigateToPageIndex(targetIdx);
    setJumpInput(String(targetIdx + 1));
  };

  const handleSignIn = async () => {
    await flushLocalSaves();
    timer.flushLocalTimerState();
    try {
      await signInWithPopup(auth, googleProvider);
      setNotice(null);
    } catch (error) {
      const message = error instanceof Error ? error.message : '';
      if (message.includes('popup-closed-by-user')) return;
      if (message.includes('unauthorized-domain')) {
        setNotice({
          tone: 'error',
          message:
            'This web address is not allowed for Google sign-in yet. Add it under Firebase Console → Authentication → Settings → Authorized domains.',
        });
        return;
      }
      setNotice({
        tone: 'error',
        message: 'Could not sign in right now. Check your connection and try again.',
      });
    }
  };

  const handleSignOut = async () => {
    await flushLocalSaves();
    timer.flushLocalTimerState();
    if (cloudSyncTimerRef.current !== null) {
      window.clearTimeout(cloudSyncTimerRef.current);
      cloudSyncTimerRef.current = null;
    }
    await signOut(auth);
  };

  const handleLockNow = useCallback(async () => {
    await flushLocalSaves();
    timer.flushLocalTimerState();
    setIsIndexOpen(false);
    setIsSearchOpen(false);
    setIsHistoryOpen(false);
    setIsPasscodeSettingsOpen(false);
    gate.lockNow();
  }, [flushLocalSaves, gate, timer]);

  const handleSignInForOwnerGate = useCallback(async (): Promise<User | null> => {
    try {
      const cred = await signInWithPopup(auth, googleProvider);
      return cred.user;
    } catch {
      return null;
    }
  }, []);

  const handleSignOutWrongOwner = useCallback(async () => {
    try {
      await signOut(auth);
    } catch {
      // Ignore sign-out errors
    }
  }, []);

  // Global keyboard shortcuts: Ctrl/Cmd+K search, Alt+Arrow turn pages, Alt+N new page
  useEffect(() => {
    if (!gate.isUnlocked) return;
    const onKeyDown = (e: KeyboardEvent) => {
      if ((e.metaKey || e.ctrlKey) && e.key.toLowerCase() === 'k') {
        e.preventDefault();
        setIsSearchOpen(true);
        return;
      }
      if (e.altKey && e.key === 'ArrowLeft') {
        e.preventDefault();
        navigateToPageIndex(activeIndex - 1, 'prev');
        return;
      }
      if (e.altKey && e.key === 'ArrowRight') {
        e.preventDefault();
        navigateToPageIndex(activeIndex + 1, 'next');
        return;
      }
      if (e.altKey && e.key.toLowerCase() === 'n') {
        e.preventDefault();
        handleAddPage();
      }
    };
    window.addEventListener('keydown', onKeyDown);
    return () => window.removeEventListener('keydown', onKeyDown);
  }, [activeIndex, gate.isUnlocked, handleAddPage, navigateToPageIndex]);

  const previousPageNumber = useMemo(() => {
    if (!activePage || !activePage.continuedFromPageId) return null;
    const prevIdx = activePages.findIndex((p) => p.id === activePage.continuedFromPageId);
    return prevIdx >= 0 ? prevIdx + 1 : null;
  }, [activePage, activePages]);

  const statusMeta = useMemo(() => {
    if (saveState === 'loading') return {text: 'Opening…', className: 'text-slate-500'};
    if (saveState === 'saving') return {text: 'Saving…', className: 'text-slate-500'};
    if (saveState === 'error') return {text: 'Save issue', className: 'font-medium text-red-700'};

    if (user) {
      if (cloudSyncState === 'syncing') {
        return {text: 'Syncing…', className: 'text-slate-500'};
      }
      if (cloudSyncState === 'synced' && !timer.hasUnsyncedSessions) {
        return {text: 'Saved online ✓', className: 'font-medium text-emerald-700'};
      }
      return {text: 'Not synced yet', className: 'font-medium text-amber-700'};
    }

    return {
      text: isOnline ? 'Saved on device' : 'Offline · Saved',
      className: 'text-slate-500',
    };
  }, [cloudSyncState, isOnline, saveState, timer.hasUnsyncedSessions, user]);

  const canGoPrev = activeIndex > 0;
  const canGoNext = activeIndex < activePages.length - 1;

  // Keep custom range upper bound valid as pages are added/removed
  useEffect(() => {
    if (activePages.length === 0) return;
    setPrintRange((prev) => {
      const clampedTo = Math.min(activePages.length, Math.max(1, prev.to));
      const clampedFrom = Math.min(clampedTo, Math.max(1, prev.from));
      if (prev.mode === 'all' && prev.to !== activePages.length) {
        return {...prev, from: 1, to: activePages.length};
      }
      if (clampedFrom !== prev.from || clampedTo !== prev.to) {
        return {...prev, from: clampedFrom, to: clampedTo};
      }
      return prev;
    });
  }, [activePages.length]);

  const exportSelection = useMemo(
    () => resolveSelectedPages(activePages, activePageId, printRange),
    [activePages, activePageId, printRange]
  );

  // Must invoke window.print() synchronously inside the tap handler (no await, no window.open)
  const handlePrintDirect = useCallback(() => {
    setIsMobileMenuOpen(false);
    setExportModalMode(null);
    if (typeof window === 'undefined' || typeof window.print !== 'function') {
      setExportModalMode('print-unavailable');
      return;
    }
    try {
      window.print();
    } catch {
      setExportModalMode('print-unavailable');
    }
  }, []);

  const handleSavePdf = useCallback(async () => {
    if (exportSelection.pages.length === 0 || pdfBusy) return;
    setIsMobileMenuOpen(false);
    setPdfBusy(true);
    try {
      const {blob, filename} = await generateNotebookPdfBlob(
        exportSelection.pages,
        activePages
      );
      downloadBlob(blob, filename);
      setExportModalMode(null);
      setNotice({tone: 'info', message: `Saved ${filename} to your downloads.`});
    } catch {
      setNotice({
        tone: 'error',
        message: 'Could not create the PDF right now. Try again in a moment.',
      });
    } finally {
      setPdfBusy(false);
    }
  }, [activePages, exportSelection.pages, pdfBusy]);

  const handleSharePdf = useCallback(async () => {
    if (exportSelection.pages.length === 0 || pdfBusy) return;
    setIsMobileMenuOpen(false);
    setPdfBusy(true);
    try {
      const {blob, filename} = await generateNotebookPdfBlob(
        exportSelection.pages,
        activePages
      );
      if (canSharePdfFile(filename) && typeof File !== 'undefined') {
        const file = new File([blob], filename, {type: 'application/pdf'});
        try {
          await navigator.share({
            title: buildShareTitle(exportSelection.pages),
            files: [file],
          });
          setExportModalMode(null);
          return;
        } catch (err) {
          if (err instanceof Error && err.name === 'AbortError') {
            return;
          }
          // Fall back to direct download if OS rejects file share
        }
      }
      downloadBlob(blob, filename);
      setExportModalMode(null);
      setNotice({tone: 'info', message: `Saved ${filename} to your downloads.`});
    } catch {
      setNotice({
        tone: 'error',
        message: 'Could not prepare the PDF right now. Try again in a moment.',
      });
    } finally {
      setPdfBusy(false);
    }
  }, [activePages, exportSelection.pages, pdfBusy]);

  const handleCopyShareText = useCallback(async (): Promise<boolean> => {
    const text = buildShareText(exportSelection.pages);
    const ok = await safeCopyText(text);
    setNotice(
      ok
        ? {tone: 'info', message: 'Copied text to clipboard.'}
        : {tone: 'error', message: 'Could not copy text automatically. Try Download PDF instead.'}
    );
    return ok;
  }, [exportSelection.pages]);

  const handleShare = useCallback(() => {
    setIsMobileMenuOpen(false);
    if (exportSelection.pages.length === 0) return;
    if (typeof navigator !== 'undefined' && typeof navigator.share === 'function') {
      const title = buildShareTitle(exportSelection.pages);
      const text = buildShareText(exportSelection.pages);
      // Invoke navigator.share directly inside the tap gesture
      navigator.share({title, text}).catch((err) => {
        if (err instanceof Error && err.name === 'AbortError') return;
        setExportModalMode('share-fallback');
      });
      return;
    }
    setExportModalMode('share-fallback');
  }, [exportSelection.pages]);

  // Hard gate: nothing from the notebook (including regular sign-in) is mounted or printable while locked
  if (!gate.isUnlocked) {
    return (
      <div data-passcode-locked="true" className="flex h-full w-full flex-col">
        <AppUpdateBanner
          visible={appUpdate.updateAvailable}
          updating={appUpdate.updating}
          onRefresh={() => void appUpdate.applyUpdate()}
        />
        <div className="min-h-0 flex-1 overflow-y-auto">
          <PasscodeGateScreen
            status={gate.status}
            config={gate.config}
            user={user}
            authReady={authReady}
            rememberChoice={gate.rememberChoice}
            lockoutRemainingSec={gate.lockoutRemainingSec}
            busy={gate.busy}
            onRetryLoad={() => void gate.retryLoad()}
            onUnlock={gate.unlock}
            onSetup={(pass, confirm, choice) => gate.setupPasscode(user, pass, confirm, choice)}
            onResetAsOwner={(pass, confirm, choice) =>
              gate.resetPasscodeAsOwner(user, pass, confirm, choice)
            }
            onSignInForOwner={handleSignInForOwnerGate}
            onSignOutWrongOwner={handleSignOutWrongOwner}
          />
        </div>
      </div>
    );
  }

  return (
    <div className="box-border flex h-full w-full min-w-0 max-w-full flex-col bg-[#e6eaef] text-slate-900">
      <AppUpdateBanner
        visible={appUpdate.updateAvailable}
        updating={appUpdate.updating}
        onRefresh={() =>
          void appUpdate.applyUpdate(async () => {
            await flushLocalSaves();
            timer.flushLocalTimerState();
          })
        }
      />

      {/* Compact single-row top bar that fits cleanly on 360px+ phones */}
      <header className="no-print sticky top-0 z-30 flex h-13 w-full max-w-full shrink-0 items-center justify-between gap-1.5 border-b border-slate-300/80 bg-white/95 px-2 backdrop-blur-sm sm:h-14 sm:gap-2 sm:px-3 lg:gap-4 lg:px-5">
        {/* Left: Pages toggle + brand title */}
        <div className="flex min-w-0 flex-1 items-center gap-1.5 sm:flex-none sm:gap-3">
          <button
            type="button"
            onClick={() => setIsIndexOpen(true)}
            aria-label="Open pages and Trash"
            className="inline-flex h-9 w-9 shrink-0 items-center justify-center rounded-lg text-slate-700 transition-colors hover:bg-slate-100 hover:text-slate-950 focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-[#2563EB] cursor-pointer sm:h-10 sm:w-10"
          >
            <List className="h-5 w-5" aria-hidden="true" />
          </button>
          <span
            className="truncate text-[15px] font-semibold tracking-tight text-slate-900 sm:text-[16px] lg:text-[17px]"
            style={{fontFamily: 'var(--font-paper)'}}
          >
            Jayraj Notebook
          </span>
        </div>

        {/* Center (Desktop): Page turn + Jump to page + honest sync status */}
        <div className="hidden items-center gap-3 lg:flex xl:gap-4">
          <div className="flex items-center gap-1">
            <button
              type="button"
              onClick={() => navigateToPageIndex(activeIndex - 1, 'prev')}
              disabled={!canGoPrev}
              aria-label="Previous page"
              className="inline-flex h-9 w-9 items-center justify-center rounded-lg text-slate-700 transition-colors hover:bg-slate-100 disabled:cursor-not-allowed disabled:opacity-35 cursor-pointer"
            >
              <ChevronLeft className="h-4 w-4" aria-hidden="true" />
            </button>

            <form onSubmit={handleJumpSubmit} className="flex items-center gap-1.5 text-sm text-slate-600">
              <label htmlFor="desktop-page-jump" className="sr-only">
                Jump to page number
              </label>
              <input
                id="desktop-page-jump"
                type="text"
                inputMode="numeric"
                value={jumpInput}
                onChange={(e) => setJumpInput(e.target.value.replace(/[^\d]/g, ''))}
                onBlur={handleJumpSubmit}
                className="h-8 w-11 rounded-md border border-slate-300 bg-slate-50 text-center text-sm font-medium text-slate-900 tabular-nums focus:border-[#2563EB] focus:bg-white focus:outline-none"
              />
              <span className="text-slate-400 tabular-nums whitespace-nowrap">
                of {activePages.length}
              </span>
            </form>

            <button
              type="button"
              onClick={() => navigateToPageIndex(activeIndex + 1, 'next')}
              disabled={!canGoNext}
              aria-label="Next page"
              className="inline-flex h-9 w-9 items-center justify-center rounded-lg text-slate-700 transition-colors hover:bg-slate-100 disabled:cursor-not-allowed disabled:opacity-35 cursor-pointer"
            >
              <ChevronRight className="h-4 w-4" aria-hidden="true" />
            </button>
          </div>

          <span className={`hidden text-xs whitespace-nowrap xl:inline ${statusMeta.className}`}>
            {statusMeta.text}
          </span>
        </div>

        {/* Right: Search, desktop direct buttons, mobile More menu, Account, New Page */}
        <div className="flex shrink-0 items-center gap-1 sm:gap-2">
          <button
            type="button"
            onClick={() => setIsSearchOpen(true)}
            aria-label="Search pages"
            className="inline-flex h-9 w-9 items-center justify-center gap-1.5 rounded-lg text-sm font-medium text-slate-700 transition-colors hover:bg-slate-100 hover:text-slate-950 focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-[#2563EB] whitespace-nowrap shrink-0 cursor-pointer sm:h-[38px] sm:w-auto sm:px-2.5"
          >
            <Search className="h-4 w-4" aria-hidden="true" />
            <span className="hidden lg:inline">Search</span>
          </button>

          <div className="hidden sm:flex sm:items-center sm:gap-2">
            <PWAInstallButton />

            <button
              type="button"
              onClick={handlePrintDirect}
              aria-label="Print notebook"
              title="Print"
              className="hidden min-h-[38px] min-w-[38px] items-center justify-center rounded-lg text-slate-700 transition-colors hover:bg-slate-100 hover:text-slate-950 focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-[#2563EB] shrink-0 cursor-pointer md:inline-flex"
            >
              <Printer className="h-4 w-4" aria-hidden="true" />
            </button>

            <button
              type="button"
              onClick={handleShare}
              aria-label="Share notebook"
              title="Share"
              className="hidden min-h-[38px] min-w-[38px] items-center justify-center rounded-lg text-slate-700 transition-colors hover:bg-slate-100 hover:text-slate-950 focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-[#2563EB] shrink-0 cursor-pointer md:inline-flex"
            >
              <Share2 className="h-4 w-4" aria-hidden="true" />
            </button>

            <button
              type="button"
              onClick={() => setIsPasscodeSettingsOpen(true)}
              aria-label="Passcode lock settings"
              title="Passcode lock settings"
              className="inline-flex min-h-[38px] min-w-[38px] items-center justify-center rounded-lg text-slate-700 transition-colors hover:bg-slate-100 hover:text-slate-950 focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-[#2563EB] shrink-0 cursor-pointer"
            >
              <Shield className="h-4 w-4" aria-hidden="true" />
            </button>

            <button
              type="button"
              onClick={() => void handleLockNow()}
              aria-label="Lock now"
              title="Lock now"
              className="inline-flex min-h-[38px] min-w-[38px] items-center justify-center gap-1.5 rounded-lg border border-slate-300 bg-white px-2 text-sm font-medium text-slate-700 transition-colors hover:bg-slate-50 hover:text-slate-950 focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-[#2563EB] whitespace-nowrap shrink-0 cursor-pointer lg:px-2.5"
            >
              <Lock className="h-4 w-4" aria-hidden="true" />
              <span className="hidden xl:inline">Lock now</span>
            </button>
          </div>

          <AccountMenu
            user={user}
            authReady={authReady}
            syncState={
              cloudSyncState === 'synced' && timer.hasUnsyncedSessions
                ? 'unsynced'
                : cloudSyncState
            }
            isOnline={isOnline}
            onSignIn={() => void handleSignIn()}
            onSignOut={() => void handleSignOut()}
            onSyncNow={() => {
              void flushCloudSync();
              void timer.flushSessionSync();
            }}
          />

          {/* Compact mobile overflow menu so all controls fit cleanly on 360px phones */}
          <div ref={mobileMenuRef} className="relative sm:hidden">
            <button
              type="button"
              onClick={() => setIsMobileMenuOpen((v) => !v)}
              aria-label="More options"
              aria-expanded={isMobileMenuOpen}
              className="inline-flex h-9 w-9 items-center justify-center rounded-lg text-slate-700 transition-colors hover:bg-slate-100 hover:text-slate-950 cursor-pointer"
            >
              <MoreVertical className="h-4 w-4" aria-hidden="true" />
            </button>

            {isMobileMenuOpen && (
              <div
                role="menu"
                className="absolute right-0 z-50 mt-2 w-60 rounded-xl border border-slate-200 bg-white p-1.5 shadow-xl"
              >
                <button
                  type="button"
                  role="menuitem"
                  onClick={handlePrintDirect}
                  className="flex min-h-[44px] w-full items-center gap-3 rounded-lg px-3.5 py-2.5 text-left text-sm font-medium text-slate-800 hover:bg-slate-100 cursor-pointer"
                >
                  <Printer className="h-4 w-4 shrink-0" aria-hidden="true" />
                  <span>Print</span>
                </button>
                <button
                  type="button"
                  role="menuitem"
                  onClick={handleShare}
                  className="flex min-h-[44px] w-full items-center gap-3 rounded-lg px-3.5 py-2.5 text-left text-sm font-medium text-slate-800 hover:bg-slate-100 cursor-pointer"
                >
                  <Share2 className="h-4 w-4 shrink-0" aria-hidden="true" />
                  <span>Share</span>
                </button>
                <button
                  type="button"
                  role="menuitem"
                  disabled={pdfBusy}
                  onClick={() => void handleSavePdf()}
                  className="flex min-h-[44px] w-full items-center gap-3 rounded-lg px-3.5 py-2.5 text-left text-sm font-medium text-slate-800 hover:bg-slate-100 disabled:opacity-50 cursor-pointer"
                >
                  <FileDown className="h-4 w-4 shrink-0" aria-hidden="true" />
                  <span>{pdfBusy ? 'Creating PDF…' : 'Save as PDF'}</span>
                </button>
                <button
                  type="button"
                  role="menuitem"
                  onClick={() => {
                    setIsMobileMenuOpen(false);
                    setExportModalMode('page-range');
                  }}
                  className="flex min-h-[44px] w-full items-center gap-3 rounded-lg px-3.5 py-2.5 text-left text-sm text-slate-700 hover:bg-slate-100 cursor-pointer"
                >
                  <SlidersHorizontal className="h-4 w-4 shrink-0" aria-hidden="true" />
                  <span>Page range</span>
                </button>

                <div className="my-1 border-t border-slate-100" />

                <button
                  type="button"
                  role="menuitem"
                  onClick={() => {
                    setIsMobileMenuOpen(false);
                    void handleLockNow();
                  }}
                  className="flex min-h-[44px] w-full items-center gap-3 rounded-lg px-3.5 py-2.5 text-left text-sm text-slate-700 hover:bg-slate-100 cursor-pointer"
                >
                  <Lock className="h-4 w-4 shrink-0" aria-hidden="true" />
                  <span>Lock now</span>
                </button>
                <button
                  type="button"
                  role="menuitem"
                  onClick={() => {
                    setIsMobileMenuOpen(false);
                    setIsPasscodeSettingsOpen(true);
                  }}
                  className="flex min-h-[44px] w-full items-center gap-3 rounded-lg px-3.5 py-2.5 text-left text-sm text-slate-700 hover:bg-slate-100 cursor-pointer"
                >
                  <Shield className="h-4 w-4 shrink-0" aria-hidden="true" />
                  <span>Settings</span>
                </button>
                {!pwaInstall.isInstalled && pwaInstall.isInstallable && (
                  <button
                    type="button"
                    role="menuitem"
                    onClick={() => {
                      setIsMobileMenuOpen(false);
                      void pwaInstall.install();
                    }}
                    className="flex min-h-[44px] w-full items-center gap-3 rounded-lg px-3.5 py-2.5 text-left text-sm font-medium text-[#1E293B] hover:bg-slate-100 cursor-pointer"
                  >
                    <Download className="h-4 w-4 shrink-0" aria-hidden="true" />
                    <span>Install app</span>
                  </button>
                )}
              </div>
            )}
          </div>

          <button
            type="button"
            onClick={handleAddPage}
            aria-label="Add new page"
            className="inline-flex h-9 w-9 items-center justify-center gap-1.5 rounded-lg bg-[#1E293B] text-sm font-medium text-white transition-colors hover:bg-[#334155] focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-[#2563EB] whitespace-nowrap shrink-0 cursor-pointer sm:h-[38px] md:w-auto md:px-3.5"
          >
            <Plus className="h-4 w-4" aria-hidden="true" />
            <span className="hidden md:inline">New page</span>
          </button>
        </div>
      </header>

      {/* Non-blocking notice banner (conflicts, Trash feedback, or auth errors) */}
      {notice && (
        <div
          className={`no-print flex items-center justify-center gap-3 border-b px-4 py-2 text-xs ${
            notice.tone === 'error'
              ? 'border-red-200 bg-red-50 text-red-800'
              : 'border-slate-200 bg-white text-slate-700'
          }`}
          role="status"
        >
          <span>{notice.message}</span>
          {notice.jumpToPageId && (
            <button
              type="button"
              onClick={() => {
                navigateToPageId(notice.jumpToPageId!);
                setNotice(null);
              }}
              className="font-medium text-[#2563EB] underline underline-offset-2 hover:text-blue-700 cursor-pointer"
            >
              View copy
            </button>
          )}
          <button
            type="button"
            onClick={() => setNotice(null)}
            aria-label="Dismiss message"
            className="ml-1 inline-flex h-6 w-6 items-center justify-center rounded hover:bg-black/5 cursor-pointer"
          >
            <X className="h-3.5 w-3.5" />
          </button>
        </div>
      )}

      {/* Main fluid notebook desk canvas */}
      <main
        ref={deskRef}
        className="screen-only relative box-border block w-full min-w-0 max-w-full flex-1 space-y-3 overflow-y-auto px-2 py-3 pb-32 sm:space-y-4 sm:px-4 sm:py-6 md:pb-20 lg:pb-12"
      >
        {/* Subtle desktop side page-turn buttons flanking the centered page */}
        {canGoPrev && (
          <button
            type="button"
            onClick={() => navigateToPageIndex(activeIndex - 1, 'prev')}
            aria-label="Turn to previous page"
            className="no-print fixed top-1/2 left-4 z-20 hidden h-11 w-11 -translate-y-1/2 items-center justify-center rounded-full border border-slate-300/80 bg-white/90 text-slate-700 shadow-sm transition-colors hover:bg-white hover:text-slate-950 lg:inline-flex cursor-pointer"
          >
            <ChevronLeft className="h-5 w-5" aria-hidden="true" />
          </button>
        )}

        {canGoNext && (
          <button
            type="button"
            onClick={() => navigateToPageIndex(activeIndex + 1, 'next')}
            aria-label="Turn to next page"
            className="no-print fixed top-1/2 right-4 z-20 hidden h-11 w-11 -translate-y-1/2 items-center justify-center rounded-full border border-slate-300/80 bg-white/90 text-slate-700 shadow-sm transition-colors hover:bg-white hover:text-slate-950 lg:inline-flex cursor-pointer"
          >
            <ChevronRight className="h-5 w-5" aria-hidden="true" />
          </button>
        )}

        <PracticeTimerBar
          activeTimer={timer.activeTimer}
          elapsedPracticeMs={timer.elapsedPracticeMs}
          needsCheckIn={timer.needsCheckIn}
          checkInRemainingSeconds={timer.checkInRemainingSeconds}
          breakSummary={timer.breakSummary}
          breakDurationMs={timer.breakDurationMs}
          breakCappedAtMidnight={timer.breakCappedAtMidnight}
          bookClosed={timer.bookClosed}
          lastPracticeDurationMs={timer.lastPracticeDurationMs}
          pauseLimitMinutes={timer.pauseLimitMinutes}
          sessionCount={timer.sessions.length}
          printLayout={printLayout}
          onTogglePrintLayout={togglePrintLayout}
          onPauseLimitChange={timer.setPauseLimit}
          onStartReading={timer.startReading}
          onStopReading={timer.stopReading}
          onCloseBook={timer.closeBook}
          onConfirmStillStudying={timer.confirmStillStudying}
          onOpenHistory={() => setIsHistoryOpen(true)}
        />

        {activePage ? (
          <A4LinedPage
            key={activePage.id}
            page={activePage}
            pageNumber={activeIndex + 1}
            previousPageNumber={previousPageNumber}
            printLayout={printLayout}
            turnDirection={turnDirection}
            pendingCaretOffset={pendingCaretOffset}
            onPendingCaretApplied={() => setPendingCaretOffset(null)}
            onFieldChange={handleFieldChange}
            onBodyChange={handleBodyChange}
            onBackspaceAtStart={handleBackspaceAtStart}
            onTypingActivity={timer.recordTypingActivity}
          />
        ) : (
          <div className="flex h-64 items-center justify-center text-sm text-slate-500">
            Opening your notebook…
          </div>
        )}
      </main>

      {/* Dedicated print-only multi-sheet A4 layout (never rendered while passcode-locked) */}
      <PrintNotebookPages items={exportSelection.pages} allPages={activePages} />

      {/* Mobile bottom thumb-friendly page turn bar (compact, 52px) */}
      <nav
        aria-label="Page navigation"
        className="no-print fixed right-0 bottom-0 left-0 z-30 flex h-[52px] w-full max-w-full items-center justify-between gap-1 border-t border-slate-300/80 bg-white/95 px-1.5 backdrop-blur-sm lg:hidden"
      >
        <button
          type="button"
          onClick={() => navigateToPageIndex(activeIndex - 1, 'prev')}
          disabled={!canGoPrev}
          className="inline-flex min-h-[44px] shrink-0 items-center gap-0.5 rounded-lg px-2 text-sm font-medium text-slate-700 hover:bg-slate-100 disabled:opacity-35 cursor-pointer"
        >
          <ChevronLeft className="h-4 w-4" aria-hidden="true" />
          <span>Prev</span>
        </button>

        <form
          onSubmit={handleJumpSubmit}
          className="flex min-w-0 items-center gap-1 text-[11px] text-slate-500"
        >
          <label htmlFor="mobile-page-jump" className="sr-only">
            Jump to page number
          </label>
          <input
            id="mobile-page-jump"
            type="text"
            inputMode="numeric"
            value={jumpInput}
            onChange={(e) => setJumpInput(e.target.value.replace(/[^\d]/g, ''))}
            onBlur={handleJumpSubmit}
            className="h-8 w-9 shrink-0 rounded-md border border-slate-300 bg-slate-50 text-center text-[16px] font-medium text-slate-900 tabular-nums focus:border-[#2563EB] focus:bg-white focus:outline-none sm:w-8 sm:text-xs"
          />
          <span className="shrink-0 tabular-nums">/{activePages.length}</span>
          <span aria-hidden="true" className="shrink-0">
            ·
          </span>
          <span className={`truncate ${statusMeta.className}`}>{statusMeta.text}</span>
        </form>

        <button
          type="button"
          onClick={() => navigateToPageIndex(activeIndex + 1, 'next')}
          disabled={!canGoNext}
          className="inline-flex min-h-[44px] shrink-0 items-center gap-0.5 rounded-lg px-2 text-sm font-medium text-slate-700 hover:bg-slate-100 disabled:opacity-35 cursor-pointer"
        >
          <span>Next</span>
          <ChevronRight className="h-4 w-4" aria-hidden="true" />
        </button>
      </nav>

      <PageIndexDrawer
        isOpen={isIndexOpen}
        pages={activePages}
        trashedPages={trashedPages}
        activePageId={activePageId}
        onClose={() => setIsIndexOpen(false)}
        onSelectPage={navigateToPageId}
        onAddPage={handleAddPage}
        onTrashPage={handleTrashPage}
        onRestorePage={handleRestorePage}
        onDeleteForever={(id) => void handleDeleteForever(id)}
        onPrint={handlePrintDirect}
        onShare={handleShare}
      />

      <SearchModal
        isOpen={isSearchOpen}
        pages={activePages}
        onClose={() => setIsSearchOpen(false)}
        onSelectPage={navigateToPageId}
      />

      <SessionHistoryModal
        isOpen={isHistoryOpen}
        sessions={timer.sessions}
        onClose={() => setIsHistoryOpen(false)}
        onDeleteSession={(id) => void timer.deleteSession(id)}
      />

      <PasscodeSettingsModal
        isOpen={isPasscodeSettingsOpen}
        user={user}
        config={gate.config}
        rememberChoice={gate.rememberChoice}
        lockoutRemainingSec={gate.lockoutRemainingSec}
        busy={gate.busy}
        onClose={() => setIsPasscodeSettingsOpen(false)}
        onRememberChange={gate.setRememberChoice}
        onLockNow={() => void handleLockNow()}
        onChangePasscode={(cur, next, confirm) =>
          gate.changePasscode(user, cur, next, confirm)
        }
      />

      <ExportOptionsModal
        mode={exportModalMode}
        totalPages={activePages.length}
        activePageNumber={activeIndex + 1}
        range={printRange}
        rangeLabel={exportSelection.label}
        pdfBusy={pdfBusy}
        onClose={() => setExportModalMode(null)}
        onRangeChange={setPrintRange}
        onPrintDirect={handlePrintDirect}
        onSavePdf={() => void handleSavePdf()}
        onShareText={handleShare}
        onSharePdf={() => void handleSharePdf()}
        onCopyText={handleCopyShareText}
      />
    </div>
  );
}
