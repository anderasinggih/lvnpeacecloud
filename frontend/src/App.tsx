import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import { useQuery, useQueryClient } from '@tanstack/react-query';
import {
  Archive,
  ChevronRight,
  ClipboardPaste,
  Cloud,
  Copy,
  FolderInput,
  FolderTree,
  Lock,
  Minus,
  Plus,
  RefreshCw,
  RotateCcw,
  Share,
  Star,
  Trash2,
  X,
} from 'lucide-react';
import { ApiError, api } from './lib/api';
import { copyFileToOSClipboard, type ClipboardBuffer } from './lib/clipboard';
import { extractInputFiles } from './lib/folderUpload';
import { shareNativeFiles } from './lib/nativeShare';
import { hapticTap } from './lib/haptics';
import { playDrop, playTrash } from './lib/sounds';
import { buildRouteUrl, parseRoute, type AppRoute } from './lib/route';
import type { Breadcrumb, FileRecord, FileTypeFilter, Section, ThemeMode, ViewMode } from './lib/types';
import { useFinderKeyboard } from './hooks/useFinderKeyboard';
import { useMobileEdgeSwipe } from './hooks/useMobileEdgeSwipe';
import { usePullToRefresh } from './hooks/usePullToRefresh';
import { useTransferManager } from './hooks/useTransferManager';
import { SetupScreen, UnlockScreen } from './features/auth/AuthScreens';
import { VaultUnlockModal } from './features/auth/VaultUnlockModal';
import { LegalPage } from './features/legal/LegalPage';
import { Sidebar } from './features/layout/Sidebar';
import { MobileBrowseSheet } from './features/layout/MobileBrowseSheet';
import { FloatingHeader } from './features/layout/FloatingHeader';
import { FloatingDock } from './features/layout/FloatingDock';
import { FileBrowser } from './features/files/FileBrowser';
import { FinderPathBar } from './features/files/FinderPathBar';
import { DashboardView } from './features/dashboard/DashboardView';
import { ContextMenu, type ContextMenuState } from './features/files/ContextMenu';
import { FileDetailContent } from './features/files/FileDetailPanel';
import {
  AssignTagsModal,
  CompressModal,
  ConfirmDeleteModal,
  MoveModal,
  NewFolderModal,
  NewTagModal,
  RenameModal,
} from './features/files/FileModals';
import { OrganizeModal } from './features/files/OrganizeModal';
import { MediaPreviewModal } from './features/preview/MediaPreviewModal';
import { PublicSharePage, ShareCreateModal, SharesView } from './features/shares/SharesFeature';
import { SettingsPage } from './features/settings/SettingsPage';
import { TransfersView } from './features/transfers/TransfersView';
import { TransferMiniPill } from './features/transfers/TransferMiniPill';
import { UploadConflictModal } from './features/transfers/UploadConflictModal';
import { ConfirmDialog } from './ui/ConfirmDialog';
import { ToastPill } from './ui/ToastPill';

const TYPE_CHIPS: Array<[FileTypeFilter, string]> = [
  ['all', 'All'],
  ['image', 'Photos'],
  ['video', 'Videos'],
  ['audio', 'Audio'],
  ['pdf', 'PDF'],
  ['code', 'Code'],
  ['doc', 'Docs'],
];

export default function App() {
  const path = window.location.pathname.replace(/\/+$/, '') || '/';
  // Public legal pages for Google OAuth App Publish verification
  if (path === '/privacy') return <LegalPage kind="privacy" />;
  if (path === '/terms') return <LegalPage kind="terms" />;

  // Public share route (/s/:slug) bypasses owner authentication
  const shareMatch = window.location.pathname.match(/^\/s\/([^/]+)\/?$/);
  if (shareMatch) {
    return <PublicSharePage slug={decodeURIComponent(shareMatch[1])} />;
  }

  return <AuthenticatedApp />;
}

function AuthenticatedApp() {
  const qc = useQueryClient();

  // Preferences persisted in localStorage
  const [theme, setTheme] = useState<ThemeMode>(() => (localStorage.getItem('lvn-theme') as ThemeMode) || 'system');
  const [view, setView] = useState<ViewMode>(() => (localStorage.getItem('lvn-view') as ViewMode) || 'grid');
  const [gridScale, setGridScale] = useState<number>(() => {
    const saved = Number(localStorage.getItem('lvn-gridScale'));
    return saved >= 1 && saved <= 5 ? saved : 3;
  });
  const [sortBy, setSortBy] = useState(() => localStorage.getItem('lvn-sortBy') || 'name');
  const [sortDir, setSortDir] = useState(() => localStorage.getItem('lvn-sortDir') || 'asc');
  const [inspectorOpen, setInspectorOpen] = useState<boolean>(
    () => localStorage.getItem('lvn-inspector') !== 'false'
  );
  const [autoLockMins, setAutoLockMins] = useState<number>(() => {
    const saved = Number(localStorage.getItem('lvn-autoLockMins'));
    return saved === 15 || saved === 30 || saved === 60 ? saved : 0;
  });
  const [swUpdateReg, setSwUpdateReg] = useState<ServiceWorkerRegistration | null>(null);

  // Navigation state (URL-driven single source of truth so reload & browser Back/Forward always preserve location)
  const [activeAccountId, setActiveAccountId] = useState<number | null>(() => {
    const raw = localStorage.getItem('lvn-accountId');
    return raw ? Number(raw) : null;
  });
  const [route, setRoute] = useState<AppRoute>(() =>
    parseRoute(window.location.pathname, window.location.search)
  );
  const [search, setSearch] = useState(() => parseRoute(window.location.pathname, window.location.search).search);
  const lastNonSettingsUrl = useRef<string>('/');

  const { isSettings: isSettingsRoute, section, folderId, activeTagId, fileType } = route;

  // UI overlays
  const [sidebarOpen, setSidebarOpen] = useState(false);
  const [selectMode, setSelectMode] = useState(false);
  const [selectedIds, setSelectedIds] = useState<Set<string>>(() => new Set());
  const [lastSelectedId, setLastSelectedId] = useState<string | null>(null);
  const [mobileSheetOpen, setMobileSheetOpen] = useState(false);
  const [previewFile, setPreviewFile] = useState<FileRecord | null>(null);
  const [newFolderOpen, setNewFolderOpen] = useState(false);
  const [newTagOpen, setNewTagOpen] = useState(false);
  const [renameFile, setRenameFile] = useState<FileRecord | null>(null);
  const [moveFiles, setMoveFiles] = useState<FileRecord[]>([]);
  const [compressFiles, setCompressFiles] = useState<FileRecord[]>([]);
  const [trashConfirmFiles, setTrashConfirmFiles] = useState<FileRecord[]>([]);
  const [deleteConfirmFiles, setDeleteConfirmFiles] = useState<FileRecord[]>([]);
  const [bulkBusy, setBulkBusy] = useState(false);
  const [shareFile, setShareFile] = useState<FileRecord | null>(null);
  const [tagFile, setTagFile] = useState<FileRecord | null>(null);
  const [organizeTarget, setOrganizeTarget] = useState<{ folderId: string; folderName: string } | null>(null);
  const [contextMenu, setContextMenu] = useState<ContextMenuState | null>(null);
  const [vaultModal, setVaultModal] = useState<{
    title: string;
    subtitle: string;
    onSuccess: () => void;
  } | null>(null);
  const [clipboard, setClipboard] = useState<ClipboardBuffer | null>(null);
  const [toastMsg, setToastMsg] = useState('');

  const mainScrollRef = useRef<HTMLElement>(null);
  const toastTimer = useRef<number | undefined>(undefined);

  const showToast = useCallback((msg: string) => {
    setToastMsg(msg);
    window.clearTimeout(toastTimer.current);
    toastTimer.current = window.setTimeout(() => setToastMsg(''), 2600);
  }, []);

  const navigateRoute = useCallback((next: AppRoute, options?: { replace?: boolean }) => {
    const nextUrl = buildRouteUrl(next);
    if (!next.isSettings) {
      lastNonSettingsUrl.current = nextUrl;
    }
    const currentUrl = window.location.pathname + window.location.search;
    if (currentUrl !== nextUrl) {
      if (options?.replace) {
        window.history.replaceState({}, '', nextUrl);
      } else {
        window.history.pushState({}, '', nextUrl);
      }
    }
    setRoute(next);
    setSearch(next.search);
  }, []);

  const openSettings = useCallback(() => {
    lastNonSettingsUrl.current = buildRouteUrl(route);
    navigateRoute({
      isSettings: true,
      section: 'drive',
      folderId: 'root',
      activeTagId: null,
      fileType: 'all',
      search: '',
    });
  }, [route, navigateRoute]);

  const closeSettings = useCallback(() => {
    const parsed = parseRoute(
      new URL(lastNonSettingsUrl.current, window.location.origin).pathname,
      new URL(lastNonSettingsUrl.current, window.location.origin).search
    );
    navigateRoute({ ...parsed, isSettings: false });
  }, [navigateRoute]);

  useEffect(() => {
    const onPop = () => {
      const parsed = parseRoute(window.location.pathname, window.location.search);
      setRoute(parsed);
      setSearch(parsed.search);
      setSelectedIds(new Set());
      setLastSelectedId(null);
      setMobileSheetOpen(false);
    };
    window.addEventListener('popstate', onPop);
    return () => window.removeEventListener('popstate', onPop);
  }, []);

  // Theme application (syncs html.dark, color-scheme & Safari top/bottom meta theme-color seamlessly)
  useEffect(() => {
    localStorage.setItem('lvn-theme', theme);
    const apply = () => {
      const dark =
        theme === 'dark' || (theme === 'system' && window.matchMedia('(prefers-color-scheme: dark)').matches);
      document.documentElement.classList.toggle('dark', dark);
      document.documentElement.style.colorScheme = dark ? 'dark' : 'light';
      const meta = document.getElementById('lvn-theme-color');
      if (meta) meta.setAttribute('content', dark ? '#161618' : '#f5f5f7');
    };
    apply();
    const mq = window.matchMedia('(prefers-color-scheme: dark)');
    mq.addEventListener('change', apply);
    return () => mq.removeEventListener('change', apply);
  }, [theme]);

  // Auth status query
  const authQuery = useQuery({
    queryKey: ['auth-status'],
    queryFn: api.authStatus,
    retry: false,
  });

  const authenticated = Boolean(authQuery.data?.authenticated);
  const vaultUnlocked = Boolean(authQuery.data?.vaultUnlocked);

  // Connected storage accounts
  const accountsQuery = useQuery({
    queryKey: ['accounts'],
    queryFn: api.listAccounts,
    enabled: authenticated,
    refetchInterval: (q) => (q.state.data?.accounts.some((a) => a.syncStatus === 'syncing') ? 2500 : false),
  });

  const accounts = accountsQuery.data?.accounts || [];

  // Keep activeAccountId valid
  useEffect(() => {
    if (accounts.length === 0) {
      setActiveAccountId(null);
      return;
    }
    const params = new URLSearchParams(window.location.search);
    const connectedId = Number(params.get('connected'));
    if (connectedId && accounts.some((a) => a.id === connectedId)) {
      setActiveAccountId(connectedId);
      localStorage.setItem('lvn-accountId', String(connectedId));
      window.history.replaceState({}, '', '/');
      showToast('Google Drive connected');
      return;
    }
    if (!activeAccountId || !accounts.some((a) => a.id === activeAccountId)) {
      setActiveAccountId(accounts[0].id);
      localStorage.setItem('lvn-accountId', String(accounts[0].id));
    }
  }, [accounts, activeAccountId, showToast]);

  const activeAccount = useMemo(
    () => accounts.find((a) => a.id === activeAccountId) || null,
    [accounts, activeAccountId]
  );

  // Realtime SSE subscription (/api/events) with trailing debounce so 10x upload bursts don't hammer MySQL
  useEffect(() => {
    if (!authenticated) return;
    let sseTimer: number | undefined;
    const es = new EventSource('/api/events', { withCredentials: true });
    es.onmessage = () => {
      window.clearTimeout(sseTimer);
      sseTimer = window.setTimeout(() => {
        void qc.invalidateQueries({ queryKey: ['files'] });
        void qc.invalidateQueries({ queryKey: ['counts'] });
        void qc.invalidateQueries({ queryKey: ['accounts'] });
      }, 650);
    };
    return () => {
      window.clearTimeout(sseTimer);
      es.close();
    };
  }, [authenticated, qc]);

  // PWA Service Worker update notification
  useEffect(() => {
    const onSwUpdate = (e: Event) => {
      const reg = (e as CustomEvent<ServiceWorkerRegistration>).detail;
      if (reg) setSwUpdateReg(reg);
    };
    window.addEventListener('lvn-sw-update', onSwUpdate);
    return () => window.removeEventListener('lvn-sw-update', onSwUpdate);
  }, []);

  // Optional Idle Auto-Lock timer (locks session back to Face ID / Touch ID after inactivity)
  useEffect(() => {
    if (!authenticated || autoLockMins <= 0) return;
    let timer = window.setTimeout(() => {
      void api.logout().then(() => qc.invalidateQueries({ queryKey: ['auth-status'] }));
    }, autoLockMins * 60_000);

    const reset = () => {
      window.clearTimeout(timer);
      timer = window.setTimeout(() => {
        void api.logout().then(() => qc.invalidateQueries({ queryKey: ['auth-status'] }));
      }, autoLockMins * 60_000);
    };
    const events: Array<keyof WindowEventMap> = ['pointerdown', 'keydown', 'touchstart', 'scroll'];
    events.forEach((ev) => window.addEventListener(ev, reset, { passive: true }));
    return () => {
      window.clearTimeout(timer);
      events.forEach((ev) => window.removeEventListener(ev, reset));
    };
  }, [authenticated, autoLockMins, qc]);

  // Data queries for active account
  const accId = activeAccount?.id || 0;
  const trimmedSearch = search.trim();

  const filesQuery = useQuery({
    queryKey: ['files', accId, section, folderId, activeTagId, fileType, sortBy, sortDir, trimmedSearch, vaultUnlocked],
    enabled: authenticated && accId > 0 && section !== 'shares' && section !== 'dashboard' && section !== 'transfers',
    retry: (failureCount, err) => !(err instanceof ApiError && err.status === 423) && failureCount < 2,
    queryFn: async () => {
      if (trimmedSearch) {
        const res = await api.searchFiles(accId, trimmedSearch, fileType);
        return res.files;
      }
      const res = await api.listFiles(accId, {
        parentId: section === 'drive' ? folderId : undefined,
        section,
        type: fileType,
        tagId: activeTagId,
        sortBy,
        sortDir,
      });
      return res.files;
    },
  });

  const isViewLocked = filesQuery.error instanceof ApiError && filesQuery.error.status === 423;
  const lockedReason = filesQuery.error instanceof ApiError ? filesQuery.error.reason : undefined;

  const countsQuery = useQuery({
    queryKey: ['counts', accId],
    queryFn: () => api.folderCounts(accId),
    enabled: authenticated && accId > 0,
  });

  const tagsQuery = useQuery({
    queryKey: ['tags', accId],
    queryFn: () => api.listTags(accId),
    enabled: authenticated && accId > 0,
  });

  const sharesQuery = useQuery({
    queryKey: ['shares', accId],
    queryFn: () => api.listShares(accId),
    enabled: authenticated && accId > 0 && section === 'shares',
  });

  const analyticsQuery = useQuery({
    queryKey: ['analytics', accId, vaultUnlocked],
    queryFn: () => api.analytics(accId),
    enabled: authenticated && accId > 0 && section === 'dashboard',
  });

  const crumbsQuery = useQuery({
    queryKey: ['breadcrumbs', accId, folderId],
    queryFn: () => api.breadcrumbs(accId, folderId),
    enabled: authenticated && accId > 0 && section === 'drive' && !activeTagId && !trimmedSearch,
  });

  const organizerConfigQuery = useQuery({
    queryKey: ['organizer-config'],
    queryFn: api.getOrganizerConfig,
    enabled: authenticated,
    staleTime: 30_000,
  });
  const organizerConfigured = Boolean(organizerConfigQuery.data?.configured);

  const files = filesQuery.data || [];
  const tags = tagsQuery.data?.tags || [];
  const crumbs: Breadcrumb[] = crumbsQuery.data?.breadcrumbs || [
    { id: 'root', name: 'My Drive', isFolder: true, fileType: 'folder' },
  ];

  const clearSelection = useCallback(() => {
    setSelectedIds(new Set());
    setLastSelectedId(null);
    setSelectMode(false);
  }, []);

  const handleToggleSelect = useCallback((f: FileRecord) => {
    setSelectedIds((prev) => {
      const next = new Set(prev);
      if (next.has(f.id)) next.delete(f.id);
      else next.add(f.id);
      return next;
    });
    setLastSelectedId(f.id);
  }, []);

  const selectedFiles = useMemo(
    () => files.filter((f) => selectedIds.has(f.id)),
    [files, selectedIds]
  );

  const selectedFile = useMemo(() => {
    if (selectedFiles.length === 1) return selectedFiles[0];
    if (lastSelectedId) return selectedFiles.find((f) => f.id === lastSelectedId) || selectedFiles[0] || null;
    return selectedFiles[0] || null;
  }, [selectedFiles, lastSelectedId]);

  const selectedPathQuery = useQuery({
    queryKey: ['item-path', accId, selectedFile?.id],
    queryFn: () => api.breadcrumbs(accId, selectedFile!.id),
    enabled: authenticated && accId > 0 && Boolean(selectedFile?.id),
    staleTime: 30_000,
  });

  // Single authoritative macOS Finder bottom Path Bar trail (zero duplicate paths!)
  const finderPathItems = useMemo<Breadcrumb[]>(() => {
    if (selectedFile && selectedFiles.length === 1) {
      if (selectedPathQuery.data?.breadcrumbs?.length) {
        return selectedPathQuery.data.breadcrumbs;
      }
      return [
        { id: 'root', name: 'My Drive', isFolder: true, fileType: 'folder' },
        { id: selectedFile.id, name: selectedFile.name, isFolder: selectedFile.isFolder, fileType: selectedFile.fileType },
      ];
    }
    if (section === 'drive' && !activeTagId && !trimmedSearch) {
      return crumbs;
    }
    const label = trimmedSearch
      ? `Search: "${trimmedSearch}"`
      : activeTagId
        ? `Tag · ${tags.find((t) => t.id === activeTagId)?.name || ''}`
        : section === 'shares'
          ? 'Shared Links'
          : section.charAt(0).toUpperCase() + section.slice(1);
    return [{ id: section, name: label, isFolder: false, fileType: 'other' }];
  }, [selectedFile, selectedFiles.length, selectedPathQuery.data, section, activeTagId, trimmedSearch, crumbs, tags]);

  const handleSelectFile = useCallback(
    (f: FileRecord, e: React.MouseEvent | null, openSheet: boolean) => {
      if (e && (e.metaKey || e.ctrlKey)) {
        setSelectedIds((prev) => {
          const next = new Set(prev);
          if (next.has(f.id)) next.delete(f.id);
          else next.add(f.id);
          return next;
        });
        setLastSelectedId(f.id);
        return;
      }
      if (e && e.shiftKey && lastSelectedId) {
        const a = files.findIndex((x) => x.id === lastSelectedId);
        const b = files.findIndex((x) => x.id === f.id);
        if (a !== -1 && b !== -1) {
          const [start, end] = a < b ? [a, b] : [b, a];
          setSelectedIds((prev) => {
            const next = new Set(prev);
            for (let i = start; i <= end; i++) next.add(files[i].id);
            return next;
          });
          return;
        }
      }
      setSelectedIds(new Set([f.id]));
      setLastSelectedId(f.id);
      if (openSheet) setMobileSheetOpen(true);
    },
    [files, lastSelectedId]
  );

  const refreshData = useCallback(() => {
    void qc.invalidateQueries({ queryKey: ['files'] });
    void qc.invalidateQueries({ queryKey: ['counts'] });
    void qc.invalidateQueries({ queryKey: ['tags'] });
    void qc.invalidateQueries({ queryKey: ['shares'] });
    void qc.invalidateQueries({ queryKey: ['analytics'] });
    void qc.invalidateQueries({ queryKey: ['accounts'] });
    void qc.invalidateQueries({ queryKey: ['organizer-config'] });
  }, [qc]);

  const requireVault = useCallback(
    (title: string, subtitle: string, onSuccess: () => void) => {
      if (vaultUnlocked) {
        onSuccess();
        return;
      }
      setVaultModal({ title, subtitle, onSuccess });
    },
    [vaultUnlocked]
  );

  const handleLockVault = useCallback(async () => {
    await api.lockVault();
    await qc.invalidateQueries({ queryKey: ['auth-status'] });
    if (section === 'trash' || (section === 'drive' && folderId !== 'root')) {
      navigateRoute({
        isSettings: false,
        section: 'drive',
        folderId: 'root',
        activeTagId: null,
        fileType: 'all',
        search: '',
      });
    }
    clearSelection();
    refreshData();
    showToast('Vault locked');
  }, [qc, section, folderId, navigateRoute, clearSelection, refreshData, showToast]);

  const handleSelectSection = useCallback(
    (s: Section) => {
      const go = () => {
        navigateRoute({
          isSettings: false,
          section: s,
          folderId: 'root',
          activeTagId: null,
          fileType: 'all',
          search: '',
        });
        clearSelection();
      };
      if (s === 'trash' && !vaultUnlocked) {
        requireVault('Trash is locked', 'Unlock to view', go);
        return;
      }
      go();
    },
    [vaultUnlocked, requireVault, navigateRoute, clearSelection]
  );

  const handleToggleProtect = useCallback(
    async (f: FileRecord) => {
      if (!accId || !f.isFolder) return;
      const runToggle = async (nextProtected: boolean) => {
        try {
          await api.setFolderProtected(accId, f.id, nextProtected);
          refreshData();
          showToast(nextProtected ? `Protected "${f.name}"` : `Removed protection from "${f.name}"`);
        } catch (err) {
          showToast(err instanceof Error ? err.message : 'Failed to update folder protection');
        }
      };
      if (f.protected) {
        requireVault('Remove Folder Protection', f.name, () => void runToggle(false));
        return;
      }
      await runToggle(true);
    },
    [accId, refreshData, requireVault, showToast]
  );

  const handleExtractArchive = useCallback(
    async (f: FileRecord) => {
      if (!accId) return;
      showToast(`Extracting "${f.name}"...`);
      try {
        const res = await api.extractArchive(accId, f.id, section === 'drive' ? folderId : f.parentId);
        refreshData();
        showToast(`Extracted ${res.extractedFiles} files into "${res.folderName}"`);
      } catch (err) {
        showToast(err instanceof Error ? err.message : 'Extract failed');
      }
    },
    [accId, section, folderId, refreshData, showToast]
  );

  const handleNativeShare = useCallback(
    async (targets: FileRecord[]) => {
      if (!accId) return;
      const res = await shareNativeFiles(accId, targets, (msg) => showToast(msg));
      if (!res.cancelled && res.message) {
        showToast(res.message);
      }
    },
    [accId, showToast]
  );

  const handleToggleStar = useCallback(
    async (f: FileRecord) => {
      if (!accId) return;
      await api.updateFile(accId, f.id, { starred: !f.starred });
      refreshData();
    },
    [accId, refreshData]
  );

  const requestTrashFiles = useCallback((targets: FileRecord[]) => {
    const trashable = targets.filter((f) => f.canTrash !== false);
    if (trashable.length === 0) return;
    setMobileSheetOpen(false);
    setTrashConfirmFiles(trashable);
  }, []);

  const handleTrashFile = useCallback(
    (f: FileRecord) => {
      requestTrashFiles([f]);
    },
    [requestTrashFiles]
  );

  const handleRestoreFile = useCallback(
    async (f: FileRecord) => {
      if (!accId) return;
      await api.updateFile(accId, f.id, { trashed: false });
      clearSelection();
      setMobileSheetOpen(false);
      refreshData();
      showToast(`Restored "${f.name}"`);
    },
    [accId, clearSelection, refreshData, showToast]
  );

  const handleDeletePermanentFile = useCallback((f: FileRecord) => {
    setMobileSheetOpen(false);
    setDeleteConfirmFiles([f]);
  }, []);

  const executePermanentDelete = useCallback(
    async (targets: FileRecord[], onProgress: (done: number, total: number) => void) => {
      if (!accId || targets.length === 0) return;
      const total = targets.length;

      // Fast atomic Google Drive EmptyTrash when deleting all items in Trash
      if (section === 'trash' && files.length > 1 && total >= files.length) {
        onProgress(Math.max(1, Math.floor(total / 2)), total);
        await api.emptyTrash(accId);
        onProgress(total, total);
        clearSelection();
        refreshData();
        playTrash();
        showToast('Trash emptied permanently');
        return;
      }

      if (total === 1) {
        await api.deleteFile(accId, targets[0].id);
        onProgress(1, 1);
        clearSelection();
        refreshData();
        playTrash();
        showToast('Deleted permanently');
        return;
      }

      // Chunked backend batch delete (10 IDs per request) for smooth live progress + clear errors
      const batchSize = 10;
      let done = 0;
      let succeeded = 0;
      let failed = 0;
      let lastError = '';

      for (let i = 0; i < total; i += batchSize) {
        const chunk = targets.slice(i, i + batchSize);
        const res = await api.batchDeleteFiles(
          accId,
          chunk.map((f) => f.id)
        );
        succeeded += res.deleted;
        failed += res.failed;
        if (res.lastError) lastError = res.lastError;
        done += chunk.length;
        onProgress(done, total);
      }

      clearSelection();
      refreshData();

      if (failed === 0) {
        playTrash();
        showToast(`Deleted ${succeeded} items permanently`);
      } else if (succeeded > 0) {
        playTrash();
        showToast(`Deleted ${succeeded} items (${failed} failed)`);
      } else {
        throw new Error(lastError || 'Failed to delete selected items.');
      }
    },
    [accId, section, files.length, clearSelection, refreshData, showToast]
  );

  const runBatchAction = useCallback(
    async (targets: FileRecord[], action: (f: FileRecord) => Promise<unknown>, successMsg: string) => {
      if (!accId || targets.length === 0 || bulkBusy) return;
      setBulkBusy(true);
      let succeeded = 0;
      let failed = 0;
      let nextIdx = 0;
      const concurrency = Math.min(4, targets.length);
      try {
        const worker = async () => {
          while (nextIdx < targets.length) {
            const item = targets[nextIdx++];
            try {
              await action(item);
              succeeded++;
            } catch {
              failed++;
            }
          }
        };
        await Promise.all(Array.from({ length: concurrency }, () => worker()));
        clearSelection();
        refreshData();
        showToast(failed === 0 ? successMsg : `Completed ${succeeded} items (${failed} failed)`);
      } finally {
        setBulkBusy(false);
      }
    },
    [accId, bulkBusy, clearSelection, refreshData, showToast]
  );

  const executeTrashFiles = useCallback(
    async (targets: FileRecord[]) => {
      if (!accId || targets.length === 0) return;
      if (targets.length === 1) {
        await api.updateFile(accId, targets[0].id, { trashed: true });
        clearSelection();
        refreshData();
        playTrash();
        showToast('Moved to Trash');
        return;
      }
      playTrash();
      await runBatchAction(
        targets,
        (f) => api.updateFile(accId, f.id, { trashed: true }),
        `Moved ${targets.length} items to Trash`
      );
    },
    [accId, clearSelection, refreshData, runBatchAction, showToast]
  );

  const openFolder = useCallback(
    (id: string) => {
      const normalizedId = !id || id === activeAccount?.rootFolderId ? 'root' : id;
      const target = files.find((f) => f.id === id);
      const enter = () => {
        navigateRoute({
          isSettings: false,
          section: 'drive',
          folderId: normalizedId,
          activeTagId: null,
          fileType: 'all',
          search: '',
        });
        clearSelection();
        setMobileSheetOpen(false);
      };
      if (target?.protected && !vaultUnlocked) {
        requireVault('Protected Folder', target.name, enter);
        return;
      }
      enter();
    },
    [files, activeAccount?.rootFolderId, vaultUnlocked, requireVault, navigateRoute, clearSelection]
  );

  // Hover folder prefetch for instant navigation
  const handleHoverFolder = useCallback(
    (id: string) => {
      if (!accId) return;
      const target = files.find((f) => f.id === id);
      if (target?.protected && !vaultUnlocked) return;
      void qc.prefetchQuery({
        queryKey: ['files', accId, 'drive', id, null, 'all', sortBy, sortDir, '', vaultUnlocked],
        queryFn: async () => (await api.listFiles(accId, { parentId: id, section: 'drive', sortBy, sortDir })).files,
        staleTime: 15_000,
      });
    },
    [accId, files, vaultUnlocked, qc, sortBy, sortDir]
  );

  const handleSortChange = useCallback((by: string, dir: string) => {
    setSortBy(by);
    setSortDir(dir);
    localStorage.setItem('lvn-sortBy', by);
    localStorage.setItem('lvn-sortDir', dir);
  }, []);

  const handleMoveFilesToFolder = useCallback(
    async (ids: string[], targetFolderId: string, targetFolderName: string) => {
      if (!accId || ids.length === 0) return;
      const destId =
        targetFolderId === 'root' ? activeAccount?.rootFolderId || 'root' : targetFolderId;
      const targets = ids
        .filter((id) => id !== destId)
        .map((id) => files.find((f) => f.id === id) || ({ id } as FileRecord));
      if (targets.length === 0) return;
      playDrop();
      await runBatchAction(
        targets,
        (f) => api.updateFile(accId, f.id, { parentId: destId }),
        targets.length === 1
          ? `Moved to "${targetFolderName}"`
          : `Moved ${targets.length} items to "${targetFolderName}"`
      );
    },
    [accId, activeAccount?.rootFolderId, files, runBatchAction]
  );

  const handleDropToTrash = useCallback(
    (ids: string[]) => {
      if (!accId || ids.length === 0) return;
      const targets = ids
        .map((id) => files.find((f) => f.id === id))
        .filter((f): f is FileRecord => Boolean(f && f.canTrash));
      if (targets.length > 0) requestTrashFiles(targets);
    },
    [accId, files, requestTrashFiles]
  );

  // Unified chunked upload queue + live download transfer manager
  const {
    transfers,
    batchProgress,
    preparing,
    pendingBadgeCount,
    draggingExternal,
    pendingConflict,
    fileInputRef,
    folderInputRef,
    resumeInputRef,
    uploadItems,
    openFolderPicker,
    resolveConflict,
    cancelConflict,
    startDownload,
    resumePausedJob,
    resumeAllPaused,
    handleResumePickedFile,
    retryUpload,
    retryAllFailed,
    cancelTransfer,
    cancelAllQueued,
    clearLogs,
  } = useTransferManager({
    authenticated,
    accountId: accId,
    section,
    folderId,
    onRefresh: refreshData,
    onToast: showToast,
  });

  // Seamless Copy / Cut / Paste (LVN Drive ↔ LVN Drive + Mac/iOS Clipboard)
  const handleCopyFiles = useCallback(
    (targets: FileRecord[]) => {
      if (targets.length === 0 || !accId) return;
      const createdAt = Date.now();
      setClipboard({ mode: 'copy', files: targets, createdAt });
      if (targets.length === 1 && !targets[0].isFolder) {
        const target = targets[0];
        void copyFileToOSClipboard(accId, target).then(({ osBlobSize }) => {
          if (osBlobSize) {
            setClipboard((prev) =>
              prev && prev.createdAt === createdAt ? { ...prev, osBlobSize } : prev
            );
          }
          showToast(`Copied "${target.name}"`);
        });
      } else {
        showToast(targets.length === 1 ? `Copied "${targets[0].name}"` : `Copied ${targets.length} items`);
      }
    },
    [accId, showToast]
  );

  const handleCutFiles = useCallback(
    (targets: FileRecord[]) => {
      const movable = targets.filter((f) => f.canMove);
      if (movable.length === 0) {
        showToast('Cannot move selection');
        return;
      }
      setClipboard({ mode: 'cut', files: movable, createdAt: Date.now() });
      showToast(movable.length === 1 ? `Cut "${movable[0].name}"` : `Cut ${movable.length} items`);
    },
    [showToast]
  );

  const handlePasteInternal = useCallback(async () => {
    if (!accId || !clipboard || clipboard.files.length === 0) return;
    if (section === 'trash' || section === 'shares' || section === 'dashboard' || section === 'transfers') return;

    const destId = section === 'drive' ? folderId : 'root';
    const resolvedDest = destId === 'root' ? activeAccount?.rootFolderId || 'root' : destId;
    const destName = crumbs[crumbs.length - 1]?.name || 'My Drive';

    if (clipboard.mode === 'cut') {
      const movableIds = clipboard.files
        .filter((f) => f.parentId !== resolvedDest && f.id !== resolvedDest)
        .map((f) => f.id);
      if (movableIds.length === 0) {
        showToast('Items are already in this folder');
        return;
      }
      setClipboard(null);
      await handleMoveFilesToFolder(movableIds, destId, destName);
      return;
    }

    showToast(
      clipboard.files.length === 1
        ? `Pasting "${clipboard.files[0].name}"...`
        : `Pasting ${clipboard.files.length} items...`
    );
    try {
      const res = await api.copyFiles(
        accId,
        clipboard.files.map((f) => f.id),
        destId
      );
      refreshData();
      if (res.failed === 0) {
        showToast(res.copied === 1 ? `Pasted "${clipboard.files[0].name}"` : `Pasted ${res.copied} items`);
      } else if (res.copied > 0) {
        showToast(`Pasted ${res.copied} items (${res.failed} failed)`);
      } else {
        showToast(res.lastError || 'Paste failed');
      }
    } catch (err) {
      showToast(err instanceof Error ? err.message : 'Paste failed');
    }
  }, [accId, activeAccount?.rootFolderId, clipboard, crumbs, folderId, handleMoveFilesToFolder, refreshData, section, showToast]);

  // Mobile PWA pull-to-refresh sync
  const { pullPx, refreshing: pullRefreshing, readyToRelease } = usePullToRefresh({
    enabled: authenticated && Boolean(activeAccount) && !isSettingsRoute && !selectMode,
    containerRef: mainScrollRef,
    onRefresh: async () => {
      if (!accId) return;
      await api.triggerSync(accId, false).catch(() => {});
      refreshData();
      showToast('Synced');
    },
  });

  // Stationary-dock mobile edge-swipe Back/Forward (stops iOS PWA from sliding the whole dock away)
  useMobileEdgeSwipe({
    enabled: authenticated && !previewFile && !sidebarOpen && !mobileSheetOpen,
    onBack: () => window.history.back(),
    onForward: () => window.history.forward(),
  });

  // Modular macOS Finder keyboard & OS Clipboard (Cmd+C/X/V, Cmd+A, Arrows, Space, Cmd+O, Cmd+Backspace)
  useFinderKeyboard({
    enabled: authenticated && !isSettingsRoute && Boolean(activeAccount),
    section,
    files,
    crumbs,
    clipboard,
    selectedFile,
    selectedFiles,
    lastSelectedId,
    previewFile,
    onSelectAll: () => {
      if (files.length > 0) {
        setSelectedIds(new Set(files.map((f) => f.id)));
        setLastSelectedId(files[0].id);
      }
    },
    onSelectSingle: (f) => {
      setSelectedIds(new Set([f.id]));
      setLastSelectedId(f.id);
    },
    onClearSelection: clearSelection,
    onViewChange: (next) => {
      setView(next);
      localStorage.setItem('lvn-view', next);
    },
    onOpenFolder: openFolder,
    onPreview: setPreviewFile,
    onCopy: handleCopyFiles,
    onCut: handleCutFiles,
    onPasteInternal: () => void handlePasteInternal(),
    onPasteOSFiles: (items) => {
      showToast(items.length === 1 ? `Pasting "${items[0].file.name}"...` : `Pasting ${items.length} files...`);
      void uploadItems(items);
    },
    onDeleteSelected: (targets) => {
      if (section === 'trash') {
        const deletable = targets.filter((f) => f.canDelete);
        if (deletable.length > 0) setDeleteConfirmFiles(deletable);
      } else {
        const trashable = targets.filter((f) => f.canTrash);
        if (trashable.length > 0) requestTrashFiles(trashable);
      }
    },
  });

  // Lightbox next/prev stepping
  const handleStepPreview = useCallback(
    (dir: -1 | 1) => {
      if (!previewFile) return;
      const previewables = files.filter((f) => !f.isFolder);
      const idx = previewables.findIndex((f) => f.id === previewFile.id);
      if (idx === -1 || previewables.length <= 1) return;
      setPreviewFile(previewables[(idx + dir + previewables.length) % previewables.length]);
    },
    [files, previewFile]
  );

  // Loading & Auth gates
  if (authQuery.isLoading) {
    return (
      <div className="min-h-[100svh] md:h-full flex items-center justify-center text-xs" style={{ color: 'var(--ink-3)', background: 'var(--bg)' }}>
        Loading LVN Drive...
      </div>
    );
  }
  if (authQuery.data?.setupRequired) {
    return <SetupScreen onComplete={() => void qc.invalidateQueries({ queryKey: ['auth-status'] })} />;
  }
  if (!authenticated && authQuery.data) {
    return (
      <UnlockScreen
        status={authQuery.data}
        onUnlocked={() => void qc.invalidateQueries({ queryKey: ['auth-status'] })}
      />
    );
  }

  // Dedicated /settings route (Instagram / iOS grouped decks)
  if (isSettingsRoute && authQuery.data) {
    return (
      <>
        <SettingsPage
          authStatus={authQuery.data}
          theme={theme}
          onThemeChange={setTheme}
          view={view}
          onViewChange={(v) => {
            setView(v);
            localStorage.setItem('lvn-view', v);
          }}
          sortBy={sortBy}
          sortDir={sortDir}
          onSortChange={handleSortChange}
          autoLockMins={autoLockMins}
          onAutoLockChange={(mins) => {
            setAutoLockMins(mins);
            localStorage.setItem('lvn-autoLockMins', String(mins));
            showToast(mins === 0 ? 'Idle Auto-Lock disabled' : `Auto-Lock set to ${mins} minutes`);
          }}
          accounts={accounts}
          activeAccountId={activeAccountId}
          onSelectAccount={(id) => {
            setActiveAccountId(id);
            localStorage.setItem('lvn-accountId', String(id));
            lastNonSettingsUrl.current = '/';
            clearSelection();
          }}
          onAccountsChanged={refreshData}
          onSyncNow={async (full) => {
            if (!accId) return;
            await api.triggerSync(accId, full);
            showToast(full ? 'Full re-index started' : 'Syncing changes...');
            refreshData();
          }}
          onLogout={async () => {
            await api.logout();
            navigateRoute(
              { isSettings: false, section: 'drive', folderId: 'root', activeTagId: null, fileType: 'all', search: '' },
              { replace: true }
            );
            void qc.invalidateQueries({ queryKey: ['auth-status'] });
          }}
          onBack={closeSettings}
          onToast={showToast}
        />
        <ToastPill message={toastMsg} />
      </>
    );
  }

  return (
    <div className="min-h-[100svh] md:h-full md:overflow-hidden flex flex-col" style={{ background: 'var(--bg)' }}>
      <input
        ref={fileInputRef}
        type="file"
        multiple
        className="hidden"
        onChange={(e) => {
          void uploadItems(extractInputFiles(e.target.files));
          e.target.value = '';
        }}
      />
      <input
        ref={folderInputRef}
        type="file"
        multiple
        {...({ webkitdirectory: '' } as Record<string, string>)}
        className="hidden"
        onChange={(e) => {
          void uploadItems(extractInputFiles(e.target.files));
          e.target.value = '';
        }}
      />
      <input
        ref={resumeInputRef}
        type="file"
        className="hidden"
        onChange={(e) => {
          handleResumePickedFile(e.target.files?.[0]);
          e.target.value = '';
        }}
      />

      {/* Subtle Finder-style drop ring (no blur or modal clutter) */}
      {draggingExternal && (
        <div
          className="fixed inset-0 z-50 pointer-events-none"
          style={{
            boxShadow: 'inset 0 0 0 2.5px var(--primary)',
            background: 'rgba(10, 132, 255, 0.04)',
          }}
        />
      )}

      <div className="flex flex-1 min-h-0 relative">
        <Sidebar
          accounts={accounts}
          activeAccount={activeAccount}
          onSelectAccount={(id) => {
            setActiveAccountId(id);
            localStorage.setItem('lvn-accountId', String(id));
            navigateRoute({
              isSettings: false,
              section: 'drive',
              folderId: 'root',
              activeTagId: null,
              fileType: 'all',
              search: '',
            });
            clearSelection();
          }}
          section={section}
          activeTagId={activeTagId}
          onSelectSection={handleSelectSection}
          onSelectTag={(id) => {
            navigateRoute({
              isSettings: false,
              section: 'drive',
              folderId: 'root',
              activeTagId: id,
              fileType: 'all',
              search: '',
            });
            clearSelection();
          }}
          counts={countsQuery.data}
          transferCount={pendingBadgeCount}
          tags={tags}
          vaultUnlocked={vaultUnlocked}
          onUploadClick={() => fileInputRef.current?.click()}
          onNewFolderClick={() => setNewFolderOpen(true)}
          onNewTagClick={() => setNewTagOpen(true)}
          onOpenSettings={openSettings}
          onDropToDriveRoot={(ids) => void handleMoveFilesToFolder(ids, 'root', 'My Drive')}
          onDropToTrash={(ids) => void handleDropToTrash(ids)}
        />

        {/* Native iOS Bottom Browse Sheet (replaces Android slide-out drawer on mobile) */}
        <MobileBrowseSheet
          open={sidebarOpen}
          onClose={() => setSidebarOpen(false)}
          accounts={accounts}
          activeAccount={activeAccount}
          onSelectAccount={(id) => {
            setActiveAccountId(id);
            localStorage.setItem('lvn-accountId', String(id));
            navigateRoute({
              isSettings: false,
              section: 'drive',
              folderId: 'root',
              activeTagId: null,
              fileType: 'all',
              search: '',
            });
            clearSelection();
          }}
          section={section}
          activeTagId={activeTagId}
          onSelectSection={handleSelectSection}
          onSelectTag={(id) => {
            navigateRoute({
              isSettings: false,
              section: 'drive',
              folderId: 'root',
              activeTagId: id,
              fileType: 'all',
              search: '',
            });
            clearSelection();
          }}
          counts={countsQuery.data}
          transferCount={pendingBadgeCount}
          tags={tags}
          vaultUnlocked={vaultUnlocked}
          onNewTagClick={() => setNewTagOpen(true)}
          onOpenSettings={openSettings}
        />

        {/* Workspace Area: Center Column (Floating Header scoped ONLY here!) + Right Detail Inspector */}
        <div className="flex-1 flex min-h-0 min-w-0">
          <div className="flex-1 flex flex-col min-w-0 min-h-0 relative">
            <FloatingHeader
              activeAccount={activeAccount}
              transferCount={pendingBadgeCount}
              search={search}
              onSearchChange={(val) => {
                setSearch(val);
                navigateRoute({ ...route, search: val }, { replace: true });
                clearSelection();
              }}
              view={view}
              onViewChange={(v) => {
                setView(v);
                localStorage.setItem('lvn-view', v);
              }}
              sortBy={sortBy}
              sortDir={sortDir}
              onSortChange={handleSortChange}
              showFileControls={
                Boolean(activeAccount) &&
                section !== 'dashboard' &&
                section !== 'transfers' &&
                section !== 'shares'
              }
              inspectorOpen={inspectorOpen}
              onToggleInspector={() => {
                const next = !inspectorOpen;
                setInspectorOpen(next);
                localStorage.setItem('lvn-inspector', String(next));
              }}
              onBack={() => window.history.back()}
              onForward={() => window.history.forward()}
              onUploadFiles={() => fileInputRef.current?.click()}
              onUploadFolder={() => void openFolderPicker()}
              onNewFolder={() => setNewFolderOpen(true)}
              onSyncNow={async () => {
                if (!accId) return;
                await api.triggerSync(accId, false);
                showToast('Syncing changes...');
                refreshData();
              }}
              onSelectAll={() => {
                if (files.length > 0) {
                  setSelectedIds(new Set(files.map((f) => f.id)));
                  setLastSelectedId(files[0].id);
                }
              }}
              onOpenMobileSheet={() => setSidebarOpen(true)}
            />

            <main
              ref={mainScrollRef}
              className="flex-1 min-w-0 md:overflow-y-auto mobile-no-scrollbar px-2.5 sm:px-5 canvas-scroll-pad pb-safe-dock md:pb-6"
              onClick={() => {
                if (!selectMode && selectedIds.size > 0) clearSelection();
              }}
              onContextMenu={(e) => {
                if (!activeAccount || section === 'shares' || section === 'dashboard' || section === 'transfers') return;
                e.preventDefault();
                setContextMenu({ x: e.clientX, y: e.clientY, file: null });
              }}
            >
              {!activeAccount ? (
                <div className="max-w-sm mx-auto mt-14 p-6 rounded-2xl b-all text-center space-y-4" style={{ background: 'var(--card)' }}>
                  <div
                    className="w-12 h-12 mx-auto rounded-2xl flex items-center justify-center"
                    style={{ background: 'var(--primary-soft)', color: 'var(--primary)' }}
                  >
                    <Cloud size={24} />
                  </div>
                  <div className="space-y-1">
                    <div className="text-sm font-semibold">Connect Google Drive</div>
                    <div className="text-xs leading-relaxed" style={{ color: 'var(--ink-2)' }}>
                      Link your Google Drive to get started.
                    </div>
                  </div>
                  <a
                    href="/api/accounts/connect/google"
                    style={{ background: 'var(--primary)', color: 'var(--primary-ink)' }}
                    className="inline-block w-full py-2.5 px-4 rounded-xl text-xs font-medium hover:brightness-95"
                  >
                    Connect Google Drive
                  </a>
                </div>
              ) : (
                <>
                  {/* Mobile Pull-to-Refresh indicator */}
                  {(pullPx > 8 || pullRefreshing) && (
                    <div
                      style={{ height: Math.max(pullRefreshing ? 36 : 0, Math.min(pullPx, 48)) }}
                      className="md:hidden flex items-center justify-center overflow-hidden transition-all duration-150 mb-1"
                    >
                      <span
                        style={{ background: 'var(--card)', color: 'var(--ink-2)', borderColor: 'var(--border)' }}
                        className="inline-flex items-center gap-1.5 px-3 py-1 rounded-full border text-[11px] font-medium"
                      >
                        <RefreshCw
                          size={12}
                          className={pullRefreshing ? 'animate-spin' : ''}
                          style={{
                            color: 'var(--primary)',
                            transform: pullRefreshing ? undefined : `rotate(${Math.min(180, pullPx * 2.5)}deg)`,
                          }}
                        />
                        <span>
                          {pullRefreshing ? 'Syncing...' : readyToRelease ? 'Release to sync' : 'Pull to sync'}
                        </span>
                      </span>
                    </div>
                  )}

                  {/* Sync progress banner when initial full sync is running */}
                  {activeAccount.syncStatus === 'syncing' && (
                    <div
                      style={{ background: 'var(--card)' }}
                      className="mb-3 px-3.5 py-2.5 rounded-xl b-all flex items-center justify-between text-xs"
                    >
                      <span className="flex items-center gap-2">
                        <RefreshCw size={13} className="animate-spin" style={{ color: 'var(--primary)' }} />
                        <span>Indexing Google Drive ({activeAccount.indexedCount} items)...</span>
                      </span>
                    </div>
                  )}

                  {/* Unified View Header: Title / Mobile Select Bar / Mobile Inline Breadcrumb + Compact Controls + Type Chips */}
                  <div className="flex flex-col sm:flex-row sm:items-center sm:justify-between gap-2.5 mb-3.5">
                    {selectMode ? (
                      <div className="lg:hidden flex items-center justify-between gap-2 w-full">
                        <div className="flex items-center gap-2.5 text-xs">
                          <button
                            type="button"
                            onClick={() => {
                              if (selectedIds.size >= files.length) {
                                setSelectedIds(new Set());
                              } else {
                                setSelectedIds(new Set(files.map((f) => f.id)));
                              }
                            }}
                            style={{ color: 'var(--primary)' }}
                            className="font-medium cursor-pointer"
                          >
                            {selectedIds.size >= files.length ? 'Deselect All' : 'Select All'}
                          </button>
                          <span className="mono" style={{ color: 'var(--ink-3)' }}>
                            {selectedIds.size} selected
                          </span>
                        </div>
                        <button
                          type="button"
                          onClick={clearSelection}
                          style={{ background: 'var(--primary)', color: 'var(--primary-ink)' }}
                          className="h-7 px-3 rounded-full text-xs font-medium cursor-pointer"
                        >
                          Done
                        </button>
                      </div>
                    ) : null}

                    <div className={`${selectMode ? 'hidden lg:flex' : 'flex'} items-center justify-between gap-2 min-w-0`}>
                      {/* Mobile inline clickable breadcrumb when inside a subfolder; otherwise clean title */}
                      {section !== 'dashboard' && section !== 'shares' && section !== 'transfers' && finderPathItems.length > 1 ? (
                        <div className="md:hidden flex items-center gap-0.5 overflow-x-auto no-scrollbar whitespace-nowrap min-w-0 text-[13px]">
                          {finderPathItems.map((seg, idx) => {
                            const isLast = idx === finderPathItems.length - 1;
                            const clickable = seg.isFolder && (!isLast || finderPathItems.length > 1);
                            return (
                              <span key={`${seg.id}-${idx}`} className="inline-flex items-center gap-0.5 shrink-0">
                                {idx > 0 && (
                                  <ChevronRight size={12} className="shrink-0 opacity-45" style={{ color: 'var(--ink-3)' }} />
                                )}
                                <button
                                  type="button"
                                  disabled={!clickable}
                                  onClick={() => clickable && openFolder(seg.id || 'root')}
                                  style={{ color: isLast ? 'var(--ink)' : 'var(--ink-2)' }}
                                  className={`max-w-[140px] truncate ${isLast ? 'font-semibold' : 'font-normal'} ${
                                    clickable ? 'cursor-pointer' : 'cursor-default'
                                  }`}
                                >
                                  {seg.name}
                                </button>
                              </span>
                            );
                          })}
                        </div>
                      ) : null}

                      <div
                        className={`${
                          section !== 'dashboard' && section !== 'shares' && section !== 'transfers' && finderPathItems.length > 1
                            ? 'hidden md:flex'
                            : 'flex'
                        } items-center gap-2 min-w-0 text-sm font-semibold tracking-[-0.01em] truncate`}
                      >
                        {trimmedSearch ? (
                          <span className="truncate">Search: &ldquo;{trimmedSearch}&rdquo;</span>
                        ) : activeTagId ? (
                          <span className="truncate">#{tags.find((t) => t.id === activeTagId)?.name}</span>
                        ) : section !== 'drive' ? (
                          <span className="capitalize">
                            {section === 'shares'
                              ? 'Shared Links'
                              : section === 'dashboard'
                                ? 'Storage Analytics'
                                : section === 'transfers'
                                  ? 'Transfers'
                                  : section}
                          </span>
                        ) : (
                          <span className="truncate">{crumbs[crumbs.length - 1]?.name || 'My Drive'}</span>
                        )}
                      </div>

                      {/* Mobile/tablet compact right controls flush on the exact same title line */}
                      {section !== 'dashboard' && section !== 'shares' && section !== 'transfers' && (
                        <div className="lg:hidden flex items-center gap-1.5 shrink-0">
                          {files.length > 0 && !isViewLocked && (
                            <button
                              type="button"
                              onClick={() => setSelectMode(true)}
                              style={{ color: 'var(--primary)', background: 'var(--card)', borderColor: 'var(--border)' }}
                              className="rounded-full h-7 px-2.5 border text-[11px] font-medium cursor-pointer"
                            >
                              Select
                            </button>
                          )}
                          {view === 'grid' && (
                            <div
                              style={{ background: 'var(--card)', borderColor: 'var(--border)' }}
                              className="md:hidden rounded-full h-7 px-1 border inline-flex items-center gap-0.5"
                            >
                              <button
                                type="button"
                                aria-label="Zoom out"
                                disabled={gridScale <= 1}
                                onClick={() => {
                                  const next = Math.max(1, gridScale - 1);
                                  setGridScale(next);
                                  localStorage.setItem('lvn-gridScale', String(next));
                                }}
                                className="w-6 h-6 rounded-full flex items-center justify-center disabled:opacity-30 cursor-pointer"
                                style={{ color: 'var(--ink-2)' }}
                              >
                                <Minus size={11} />
                              </button>
                              <button
                                type="button"
                                aria-label="Zoom in"
                                disabled={gridScale >= 5}
                                onClick={() => {
                                  const next = Math.min(5, gridScale + 1);
                                  setGridScale(next);
                                  localStorage.setItem('lvn-gridScale', String(next));
                                }}
                                className="w-6 h-6 rounded-full flex items-center justify-center disabled:opacity-30 cursor-pointer"
                                style={{ color: 'var(--ink-2)' }}
                              >
                                <Plus size={11} />
                              </button>
                            </div>
                          )}
                          {vaultUnlocked && (
                            <button
                              type="button"
                              onClick={() => void handleLockVault()}
                              style={{ color: 'var(--primary)', background: 'var(--card)', borderColor: 'var(--border)' }}
                              className="md:hidden rounded-full h-7 px-2.5 border inline-flex items-center gap-1 text-[11px] font-medium cursor-pointer"
                            >
                              <Lock size={11} />
                              <span>Lock</span>
                            </button>
                          )}
                        </div>
                      )}
                    </div>

                    {section === 'trash' && !isViewLocked && files.length > 0 && (
                      <button
                        type="button"
                        onClick={() => setDeleteConfirmFiles(files)}
                        style={{ color: 'var(--error)', background: 'var(--card)' }}
                        className="self-start sm:self-auto px-3 py-1.5 rounded-full b-all text-xs font-medium inline-flex items-center gap-1.5 hover:bg-red-500/10 whitespace-nowrap cursor-pointer"
                      >
                        <Trash2 size={13} />
                        <span>Empty Trash</span>
                      </button>
                    )}

                    {section !== 'shares' && section !== 'trash' && section !== 'dashboard' && section !== 'transfers' && (
                      <div className="flex items-center gap-1.5 overflow-x-auto no-scrollbar shrink-0 -mx-2.5 px-2.5 sm:mx-0 sm:px-0">
                        {TYPE_CHIPS.map(([key, label]) => {
                          const active = fileType === key;
                          return (
                            <button
                              key={key}
                              type="button"
                              onClick={() => {
                                hapticTap();
                                navigateRoute({ ...route, fileType: key });
                                if (key === 'image') setView('grid');
                                clearSelection();
                              }}
                              style={
                                active
                                  ? { background: 'var(--primary)', color: 'var(--primary-ink)', borderColor: 'var(--primary)' }
                                  : { background: 'var(--card)', color: 'var(--ink-2)', borderColor: 'var(--border)' }
                              }
                              className="px-2.5 py-1 rounded-full text-[11px] border font-medium transition-colors cursor-pointer whitespace-nowrap"
                            >
                              {label}
                            </button>
                          );
                        })}

                        {organizerConfigured && section === 'drive' && !activeTagId && !trimmedSearch && !isViewLocked && (
                          <button
                            type="button"
                            onClick={() =>
                              setOrganizeTarget({
                                folderId,
                                folderName: crumbs[crumbs.length - 1]?.name || 'My Drive',
                              })
                            }
                            style={{ background: 'var(--card)', color: 'var(--primary)', borderColor: 'var(--border)' }}
                            className="px-2.5 py-1 rounded-full text-[11px] border font-medium inline-flex items-center gap-1 hover:opacity-85 cursor-pointer whitespace-nowrap"
                          >
                            <FolderTree size={11} />
                            <span>Organize</span>
                          </button>
                        )}
                      </div>
                    )}
                  </div>

                  {/* Main View */}
                  {section === 'transfers' && !trimmedSearch ? (
                    <TransfersView
                      transfers={transfers}
                      batchProgress={batchProgress}
                      onCancel={(id) => void cancelTransfer(id)}
                      onCancelAllQueued={() => void cancelAllQueued()}
                      onResumePaused={(id) => void resumePausedJob(id)}
                      onResumeAllPaused={() => void resumeAllPaused()}
                      onRetry={(id) => void retryUpload(id)}
                      onRetryAllFailed={() => void retryAllFailed()}
                      onClearLogs={clearLogs}
                    />
                  ) : section === 'dashboard' && !trimmedSearch ? (
                    <DashboardView
                      accountId={accId}
                      report={analyticsQuery.data}
                      loading={analyticsQuery.isLoading}
                      onOpenFolder={openFolder}
                      onFilterByType={(type) => {
                        navigateRoute({
                          isSettings: false,
                          section: 'drive',
                          folderId: 'root',
                          activeTagId: null,
                          fileType: type,
                          search: '',
                        });
                        if (type === 'image') setView('grid');
                        clearSelection();
                      }}
                      onOpenTrash={() => handleSelectSection('trash')}
                      onOpenShares={() => handleSelectSection('shares')}
                      onPreviewFile={(f) => setPreviewFile(f)}
                      onTrashFile={(f) => void handleTrashFile(f)}
                    />
                  ) : section === 'shares' && !trimmedSearch ? (
                    <SharesView
                      shares={sharesQuery.data?.shares || []}
                      onRevoke={async (id) => {
                        await api.deleteShare(accId, id);
                        refreshData();
                        showToast('Share link revoked');
                      }}
                      onToast={showToast}
                    />
                  ) : isViewLocked ? (
                    <div
                      style={{ background: 'var(--card)' }}
                      className="max-w-sm mx-auto mt-10 p-6 rounded-2xl b-all text-center space-y-4"
                    >
                      <div
                        className="w-11 h-11 mx-auto rounded-2xl flex items-center justify-center"
                        style={{ background: 'var(--primary-soft)', color: 'var(--primary)' }}
                      >
                        <Lock size={20} />
                      </div>
                      <div className="space-y-1">
                        <div className="text-sm font-semibold">
                          {lockedReason === 'trash' ? 'Trash is locked' : 'Protected folder'}
                        </div>
                        <div className="text-xs leading-relaxed" style={{ color: 'var(--ink-2)' }}>
                          Unlock to view.
                        </div>
                      </div>
                      <button
                        type="button"
                        onClick={() =>
                          setVaultModal({
                            title: lockedReason === 'trash' ? 'Trash is locked' : 'Protected folder',
                            subtitle: 'Unlock to continue',
                            onSuccess: () => refreshData(),
                          })
                        }
                        style={{ background: 'var(--primary)', color: 'var(--primary-ink)' }}
                        className="w-full py-2.5 px-4 rounded-xl text-xs font-medium hover:brightness-95 cursor-pointer"
                      >
                        Unlock
                      </button>
                    </div>
                  ) : (
                    <FileBrowser
                      accountId={accId}
                      files={files}
                      view={view}
                      gridScale={gridScale}
                      photoTimeline={fileType === 'image' && view === 'grid' && !trimmedSearch}
                      sortBy={sortBy}
                      sortDir={sortDir}
                      onSortChange={handleSortChange}
                      loading={filesQuery.isLoading}
                      selectMode={selectMode}
                      selectedIds={selectedIds}
                      onSelect={handleSelectFile}
                      onToggleSelect={handleToggleSelect}
                      onOpenFolder={openFolder}
                      onPreview={(f) => setPreviewFile(f)}
                      onToggleStar={handleToggleStar}
                      onMoveFilesToFolder={(ids, targetId, targetName) =>
                        void handleMoveFilesToFolder(ids, targetId, targetName)
                      }
                      onHoverFolder={handleHoverFolder}
                      onContextMenu={(e, f) => {
                        e.preventDefault();
                        e.stopPropagation();
                        if (!selectedIds.has(f.id)) {
                          setSelectedIds(new Set([f.id]));
                          setLastSelectedId(f.id);
                        }
                        setContextMenu({ x: e.clientX, y: e.clientY, file: f });
                      }}
                    />
                  )}
                </>
              )}
            </main>

            {/* Desktop-only macOS Finder Bottom Path + Status + Zoom Bar (hidden on Dashboard, Transfers & Mobile) */}
            {activeAccount && section !== 'dashboard' && section !== 'transfers' && (
              <FinderPathBar
                items={finderPathItems}
                totalCount={files.length}
                selectedCount={selectedIds.size}
                view={view}
                gridScale={gridScale}
                vaultUnlocked={vaultUnlocked}
                onGridScaleChange={(scale) => {
                  setGridScale(scale);
                  localStorage.setItem('lvn-gridScale', String(scale));
                }}
                onNavigateFolder={openFolder}
                onDropToFolder={(ids, targetId, targetName) =>
                  void handleMoveFilesToFolder(ids, targetId, targetName)
                }
                onLockVault={() => void handleLockVault()}
              />
            )}
          </div>

          {/* Desktop Right Detail Inspector (toggleable from macOS toolbar, hidden on Analytics & Transfers) */}
          {activeAccount && inspectorOpen && section !== 'dashboard' && section !== 'transfers' && (
            <aside
              style={{ background: 'var(--sidebar)' }}
              className="hidden lg:flex w-72 shrink-0 b-l flex-col overflow-y-auto p-4 text-sm"
            >
                <FileDetailContent
                  accountId={accId}
                  file={selectedFile}
                  selectedFiles={selectedFiles}
                  onOpenFolder={openFolder}
                  onPreview={(f) => setPreviewFile(f)}
                  onDownload={(f) => void startDownload(f)}
                  onNativeShare={(f) => void handleNativeShare([f])}
                  onShare={(f) => setShareFile(f)}
                  onCopy={(f) => handleCopyFiles([f])}
                  onEditTags={(f) => setTagFile(f)}
                  onCompress={(f) => setCompressFiles([f])}
                  onExtract={handleExtractArchive}
                  onToggleProtect={(f) => void handleToggleProtect(f)}
                  onRename={(f) => setRenameFile(f)}
                  onMove={(f) => setMoveFiles([f])}
                  onTrash={handleTrashFile}
                  onRestore={handleRestoreFile}
                  onDeletePermanent={handleDeletePermanentFile}
                  onBulkNativeShare={(targets) => void handleNativeShare(targets)}
                  onBulkCopy={(targets) => handleCopyFiles(targets)}
                  onBulkCompress={(targets) => setCompressFiles(targets)}
                  onBulkMove={(targets) => setMoveFiles(targets)}
                  onBulkTrash={(targets) => requestTrashFiles(targets)}
                  onBulkRestore={(targets) =>
                    void runBatchAction(
                      targets,
                      (f) => api.updateFile(accId, f.id, { trashed: false }),
                      `Restored ${targets.length} items`
                    )
                  }
                  onBulkDeletePermanent={(targets) => setDeleteConfirmFiles(targets)}
                />
            </aside>
          )}
        </div>
      </div>

      {/* Unified Floating iOS Dock Capsule */}
      <FloatingDock
        section={section}
        activeTagId={activeTagId}
        onSelectSection={handleSelectSection}
        onUploadClick={() => fileInputRef.current?.click()}
      />

      {/* Mobile Bottom Sheet Detail Panel */}
      {mobileSheetOpen && selectedFile && activeAccount && (
        <div
          className="fixed inset-0 z-50 lg:hidden flex items-end justify-center bg-black/50 ios-backdrop-in"
          onClick={(e) => {
            if (e.target === e.currentTarget) setMobileSheetOpen(false);
          }}
        >
          <div
            style={{ background: 'var(--card)' }}
            className="w-full sm:max-w-md rounded-t-[26px] b-t px-4 pt-3 pb-safe-sheet space-y-4 max-h-[85dvh] overflow-y-auto ios-sheet-up"
          >
            <div className="w-10 h-1 rounded-full mx-auto" style={{ background: 'var(--border)' }} />
            <FileDetailContent
              accountId={accId}
              file={selectedFile}
              onOpenFolder={openFolder}
              onPreview={(f) => {
                setMobileSheetOpen(false);
                setPreviewFile(f);
              }}
              onDownload={(f) => {
                setMobileSheetOpen(false);
                void startDownload(f);
              }}
              onNativeShare={(f) => {
                setMobileSheetOpen(false);
                void handleNativeShare([f]);
              }}
              onShare={(f) => {
                setMobileSheetOpen(false);
                setShareFile(f);
              }}
              onCopy={(f) => {
                setMobileSheetOpen(false);
                handleCopyFiles([f]);
              }}
              onEditTags={(f) => {
                setMobileSheetOpen(false);
                setTagFile(f);
              }}
              onCompress={(f) => {
                setMobileSheetOpen(false);
                setCompressFiles([f]);
              }}
              onExtract={(f) => {
                setMobileSheetOpen(false);
                void handleExtractArchive(f);
              }}
              onToggleProtect={(f) => {
                setMobileSheetOpen(false);
                void handleToggleProtect(f);
              }}
              onRename={(f) => {
                setMobileSheetOpen(false);
                setRenameFile(f);
              }}
              onMove={(f) => {
                setMobileSheetOpen(false);
                setMoveFiles([f]);
              }}
              onTrash={handleTrashFile}
              onRestore={handleRestoreFile}
              onDeletePermanent={handleDeletePermanentFile}
            />
          </div>
        </div>
      )}

      {/* Lightbox & Modals */}
      {activeAccount && (
        <>
          <ContextMenu
            menu={contextMenu}
            view={view}
            selectedCount={contextMenu?.file && selectedIds.has(contextMenu.file.id) ? selectedFiles.length : 1}
            clipboardCount={clipboard?.files.length || 0}
            clipboardMode={clipboard?.mode || null}
            canPasteHere={section !== 'trash' && section !== 'shares' && section !== 'dashboard' && section !== 'transfers'}
            canOrganize={organizerConfigured && section === 'drive' && !activeTagId && !trimmedSearch}
            onClose={() => setContextMenu(null)}
            onOpenFolder={openFolder}
            onOrganizeFolder={(id, name) => setOrganizeTarget({ folderId: id, folderName: name })}
            onOrganizeCurrent={() =>
              setOrganizeTarget({
                folderId,
                folderName: crumbs[crumbs.length - 1]?.name || 'My Drive',
              })
            }
            onPreview={(f) => setPreviewFile(f)}
            onDownload={(f) => void startDownload(f)}
            onNativeShare={(f) => {
              const targets = selectedIds.has(f.id) && selectedFiles.length > 1 ? selectedFiles : [f];
              void handleNativeShare(targets);
            }}
            onShare={(f) => setShareFile(f)}
            onCopy={(f) => {
              const targets = selectedIds.has(f.id) && selectedFiles.length > 1 ? selectedFiles : [f];
              handleCopyFiles(targets);
            }}
            onCut={(f) => {
              const targets = selectedIds.has(f.id) && selectedFiles.length > 1 ? selectedFiles : [f];
              handleCutFiles(targets);
            }}
            onPaste={() => void handlePasteInternal()}
            onToggleStar={handleToggleStar}
            onEditTags={(f) => setTagFile(f)}
            onCompress={(f) => {
              const targets = selectedIds.has(f.id) && selectedFiles.length > 1 ? selectedFiles : [f];
              setCompressFiles(targets);
            }}
            onExtract={handleExtractArchive}
            onToggleProtect={(f) => void handleToggleProtect(f)}
            onRename={(f) => setRenameFile(f)}
            onMove={(f) => {
              const targets = selectedIds.has(f.id) && selectedFiles.length > 1
                ? selectedFiles.filter((x) => x.canMove)
                : [f];
              if (targets.length > 0) setMoveFiles(targets);
            }}
            onTrash={(f) => {
              const targets = selectedIds.has(f.id) && selectedFiles.length > 1
                ? selectedFiles.filter((x) => x.canTrash)
                : [f];
              requestTrashFiles(targets);
            }}
            onRestore={(f) => {
              const targets = selectedIds.has(f.id) && selectedFiles.length > 1
                ? selectedFiles.filter((x) => x.canTrash)
                : [f];
              if (targets.length > 1) {
                void runBatchAction(targets, (x) => api.updateFile(accId, x.id, { trashed: false }), `Restored ${targets.length} items`);
              } else {
                void handleRestoreFile(f);
              }
            }}
            onDeletePermanent={(f) => {
              const targets = selectedIds.has(f.id) && selectedFiles.length > 1
                ? selectedFiles.filter((x) => x.canDelete)
                : [f];
              setDeleteConfirmFiles(targets);
            }}
            onNewFolder={() => setNewFolderOpen(true)}
            onUpload={() => fileInputRef.current?.click()}
            onUploadFolder={() => void openFolderPicker()}
            onSync={async () => {
              await api.triggerSync(accId, false);
              showToast('Syncing changes...');
              refreshData();
            }}
            onToggleView={() => {
              const next: ViewMode = view === 'grid' ? 'list' : 'grid';
              setView(next);
              localStorage.setItem('lvn-view', next);
            }}
          />
          <MediaPreviewModal
            accountId={accId}
            file={previewFile}
            onClose={() => setPreviewFile(null)}
            onStep={handleStepPreview}
            onDownload={(f) => void startDownload(f)}
            onNativeShare={(f) => void handleNativeShare([f])}
            onExtract={(f) => {
              setPreviewFile(null);
              void handleExtractArchive(f);
            }}
            onToast={showToast}
          />
          <NewFolderModal
            open={newFolderOpen}
            onClose={() => setNewFolderOpen(false)}
            onCreate={async (name) => {
              await api.createFolder(accId, section === 'drive' ? folderId : 'root', name);
              refreshData();
              showToast(`Created "${name}"`);
            }}
          />
          <RenameModal
            file={renameFile}
            onClose={() => setRenameFile(null)}
            onRename={async (id, name) => {
              await api.updateFile(accId, id, { name });
              refreshData();
              showToast(`Renamed to "${name}"`);
            }}
          />
          <MoveModal
            accountId={accId}
            rootFolderId={activeAccount.rootFolderId}
            filesToMove={moveFiles}
            onClose={() => setMoveFiles([])}
            onMove={async (ids, parentId) => {
              await Promise.all(ids.map((id) => api.updateFile(accId, id, { parentId })));
              clearSelection();
              refreshData();
              showToast(ids.length === 1 ? 'Moved successfully' : `Moved ${ids.length} items`);
            }}
          />
          <CompressModal
            filesToCompress={compressFiles}
            onClose={() => setCompressFiles([])}
            onCompress={async (ids, archiveName) => {
              showToast(`Compressing ${ids.length} item(s)...`);
              try {
                const created = await api.compressFiles(
                  accId,
                  ids,
                  section === 'drive' ? folderId : 'root',
                  archiveName
                );
                clearSelection();
                refreshData();
                showToast(`Created "${created.name}"`);
              } catch (err) {
                showToast(err instanceof Error ? err.message : 'Compression failed');
              }
            }}
          />
          <ConfirmDialog
            open={trashConfirmFiles.length > 0}
            title={
              trashConfirmFiles.length === 1
                ? 'Move to Trash?'
                : `Move ${trashConfirmFiles.length} items to Trash?`
            }
            message={
              trashConfirmFiles.length === 1
                ? `"${trashConfirmFiles[0]?.name}" will be moved to Trash.`
                : 'You can restore them from Trash later.'
            }
            confirmLabel="Move to Trash"
            onClose={() => setTrashConfirmFiles([])}
            onConfirm={() => executeTrashFiles(trashConfirmFiles)}
          />
          <ConfirmDeleteModal
            filesToDelete={deleteConfirmFiles}
            onClose={() => setDeleteConfirmFiles([])}
            onConfirm={executePermanentDelete}
          />
          <NewTagModal
            open={newTagOpen}
            onClose={() => setNewTagOpen(false)}
            onCreate={async (name, color) => {
              await api.createTag(accId, name, color);
              refreshData();
              showToast(`Tag #${name} created`);
            }}
          />
          <AssignTagsModal
            file={tagFile}
            tags={tags}
            onClose={() => setTagFile(null)}
            onSave={async (id, tagIds) => {
              await api.setFileTags(accId, id, tagIds);
              refreshData();
              showToast('Tags updated');
            }}
          />
          <ShareCreateModal
            accountId={accId}
            file={shareFile}
            onClose={() => setShareFile(null)}
            onCreated={(url) => {
              refreshData();
              showToast(`Link copied: ${url}`);
            }}
          />
          <OrganizeModal
            accountId={accId}
            target={organizeTarget}
            onClose={() => setOrganizeTarget(null)}
            onApplied={(msg) => {
              clearSelection();
              refreshData();
              showToast(msg);
            }}
          />
          <UploadConflictModal
            conflict={pendingConflict}
            onResolve={resolveConflict}
            onCancel={cancelConflict}
          />
        </>
      )}

      {/* Vault Unlock Modal (Trash & Protected Folders) */}
      <VaultUnlockModal
        open={Boolean(vaultModal)}
        title={vaultModal?.title || 'Vault Locked'}
        subtitle={vaultModal?.subtitle || 'Authenticate to continue'}
        passkeyCount={authQuery.data?.passkeyCount || 0}
        onClose={() => setVaultModal(null)}
        onUnlocked={() => {
          const cb = vaultModal?.onSuccess;
          setVaultModal(null);
          void qc.invalidateQueries({ queryKey: ['auth-status'] }).then(() => {
            cb?.();
            refreshData();
          });
          showToast('Vault unlocked for 15 minutes');
        }}
      />

      {/* Floating Clipboard Paste Bar (works cleanly on both Mac & iPhone/iPad!) */}
      {activeAccount &&
        clipboard &&
        clipboard.files.length > 0 &&
        selectedFiles.length <= 1 &&
        section !== 'trash' &&
        section !== 'shares' &&
        section !== 'dashboard' &&
        section !== 'transfers' && (
          <div className="fixed ios-above-dock md:bottom-12 left-1/2 -translate-x-1/2 z-30">
            <div className="ios-glass pl-3 pr-1.5 py-1.5 rounded-full flex items-center gap-2 text-xs whitespace-nowrap">
              <button
                type="button"
                onClick={() => void handlePasteInternal()}
                style={{ background: 'var(--primary)', color: 'var(--primary-ink)' }}
                className="px-3 py-1 rounded-full inline-flex items-center gap-1.5 font-medium hover:brightness-95 cursor-pointer"
              >
                <ClipboardPaste size={13} />
                <span>
                  {clipboard.mode === 'cut'
                    ? `Move ${clipboard.files.length === 1 ? '1 item' : `${clipboard.files.length} items`} here`
                    : `Paste ${clipboard.files.length === 1 ? '1 item' : `${clipboard.files.length} items`}`}
                </span>
              </button>
              <button
                type="button"
                title="Clear clipboard"
                onClick={() => setClipboard(null)}
                style={{ color: 'var(--ink-3)' }}
                className="p-1.5 rounded-full hover:bg-[var(--surface)] cursor-pointer"
              >
                <X size={13} />
              </button>
            </div>
          </div>
        )}

      {/* Floating Multi-Select Bulk Action Bar (mobile/tablet only — desktop uses right inspector, zero duplicate bars!) */}
      {activeAccount && ((selectMode && selectedFiles.length >= 1) || selectedFiles.length > 1) && (
        <div className="lg:hidden fixed ios-above-dock md:bottom-12 left-1/2 -translate-x-1/2 z-30 max-w-[calc(100vw-20px)]">
          <div className="ios-glass px-2.5 py-2 rounded-full flex items-center gap-1.5 text-xs whitespace-nowrap overflow-x-auto no-scrollbar">
            <span className="font-semibold px-1.5 mono">{selectedFiles.length} selected</span>
            <div className="h-4 w-px" style={{ background: 'var(--border)' }} />

            {section === 'trash' ? (
              <>
                {selectedFiles.some((f) => f.canTrash) && (
                  <button
                    type="button"
                    disabled={bulkBusy}
                    onClick={() => {
                      const targets = selectedFiles.filter((f) => f.canTrash);
                      void runBatchAction(
                        targets,
                        (f) => api.updateFile(accId, f.id, { trashed: false }),
                        `Restored ${targets.length} items`
                      );
                    }}
                    className="px-2.5 py-1 rounded-full inline-flex items-center gap-1.5 hover:bg-[var(--surface)] disabled:opacity-50 cursor-pointer"
                  >
                    <RotateCcw size={13} />
                    <span>{bulkBusy ? 'Working...' : 'Restore'}</span>
                  </button>
                )}
                {selectedFiles.some((f) => f.canDelete) && (
                  <button
                    type="button"
                    disabled={bulkBusy}
                    onClick={() => setDeleteConfirmFiles(selectedFiles.filter((f) => f.canDelete))}
                    style={{ color: 'var(--error)' }}
                    className="px-2.5 py-1 rounded-full inline-flex items-center gap-1.5 hover:bg-red-500/10 disabled:opacity-50 cursor-pointer"
                  >
                    <Trash2 size={13} />
                    <span>Delete</span>
                  </button>
                )}
              </>
            ) : (
              <>
                <button
                  type="button"
                  onClick={async () => {
                    const shouldStar = selectedFiles.some((f) => !f.starred);
                    await Promise.all(
                      selectedFiles.map((f) => api.updateFile(accId, f.id, { starred: shouldStar }))
                    );
                    refreshData();
                    showToast(
                      shouldStar ? `Starred ${selectedFiles.length} items` : `Unstarred ${selectedFiles.length} items`
                    );
                  }}
                  className="px-2.5 py-1 rounded-full inline-flex items-center gap-1.5 hover:bg-[var(--surface)] cursor-pointer"
                >
                  <Star size={13} />
                  <span>Star</span>
                </button>
                {selectedFiles.some((f) => !f.isFolder) && (
                  <button
                    type="button"
                    onClick={() => void handleNativeShare(selectedFiles)}
                    className="px-2.5 py-1 rounded-full inline-flex items-center gap-1.5 hover:bg-[var(--surface)] cursor-pointer"
                  >
                    <Share size={13} />
                    <span>Send</span>
                  </button>
                )}
                <button
                  type="button"
                  onClick={() => handleCopyFiles(selectedFiles)}
                  className="px-2.5 py-1 rounded-full inline-flex items-center gap-1.5 hover:bg-[var(--surface)] cursor-pointer"
                >
                  <Copy size={13} />
                  <span>Copy</span>
                </button>
                <button
                  type="button"
                  onClick={() => setCompressFiles(selectedFiles)}
                  className="px-2.5 py-1 rounded-full inline-flex items-center gap-1.5 hover:bg-[var(--surface)] cursor-pointer"
                >
                  <Archive size={13} />
                  <span>Compress</span>
                </button>
                {selectedFiles.some((f) => f.canMove) && (
                  <button
                    type="button"
                    onClick={() => setMoveFiles(selectedFiles.filter((f) => f.canMove))}
                    className="px-2.5 py-1 rounded-full inline-flex items-center gap-1.5 hover:bg-[var(--surface)] cursor-pointer"
                  >
                    <FolderInput size={13} />
                    <span>Move</span>
                  </button>
                )}
                {selectedFiles.some((f) => f.canTrash) && (
                  <button
                    type="button"
                    disabled={bulkBusy}
                    onClick={() => requestTrashFiles(selectedFiles.filter((f) => f.canTrash))}
                    style={{ color: 'var(--error)' }}
                    className="px-2.5 py-1 rounded-full inline-flex items-center gap-1.5 hover:bg-red-500/10 disabled:opacity-50 cursor-pointer"
                  >
                    <Trash2 size={13} />
                    <span>{bulkBusy ? 'Working...' : 'Trash'}</span>
                  </button>
                )}
              </>
            )}

            <button
              type="button"
              title="Clear selection (Esc)"
              onClick={clearSelection}
              style={{ color: 'var(--ink-3)' }}
              className="p-1 rounded-full hover:bg-[var(--surface)] cursor-pointer"
            >
              <X size={14} />
            </button>
          </div>
        </div>
      )}

      <TransferMiniPill
        transfers={transfers}
        batchProgress={batchProgress}
        preparing={preparing}
        hidden={section === 'transfers'}
        onOpenTransfers={() => handleSelectSection('transfers')}
        onCancel={(id) => void cancelTransfer(id)}
        onResumePaused={(id) => void resumePausedJob(id)}
        onResumeAllPaused={() => void resumeAllPaused()}
      />

      {swUpdateReg && (
        <div
          style={{ background: 'var(--card)', color: 'var(--ink)' }}
          className="fixed ios-above-dock md:bottom-12 right-4 z-50 px-3.5 py-2 rounded-full b-all shadow-lg text-xs flex items-center gap-2.5"
        >
          <span className="w-2 h-2 rounded-full shrink-0" style={{ background: 'var(--primary)' }} />
          <span>Update available</span>
          <button
            type="button"
            onClick={() => {
              swUpdateReg.waiting?.postMessage({ type: 'SKIP_WAITING' });
              window.location.reload();
            }}
            style={{ background: 'var(--primary)', color: 'var(--primary-ink)' }}
            className="px-2.5 py-1 rounded-full text-[11px] font-medium cursor-pointer"
          >
            Reload
          </button>
        </div>
      )}

      <ToastPill message={toastMsg} />
    </div>
  );
}
