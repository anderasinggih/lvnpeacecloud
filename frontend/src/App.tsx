import { lazy, Suspense, useCallback, useEffect, useMemo, useRef, useState } from 'react';
import { useQuery, useQueryClient } from '@tanstack/react-query';
import { Cloud, Lock, RefreshCw, X } from 'lucide-react';
import { ApiError, api } from './lib/api';
import { applyAccentColor, normalizeAccent } from './lib/accent';
import { copyFileToOSClipboard, type ClipboardBuffer } from './lib/clipboard';
import { extractInputFiles } from './lib/folderUpload';
import { shareNativeFiles } from './lib/nativeShare';
import { playDrop, playTrash } from './lib/sounds';
import { buildRouteUrl, parseRoute, type AppRoute } from './lib/route';
import { getPasskeyAssertion, isWebAuthnSupported } from './lib/webauthn';
import type { AccentColor, Breadcrumb, FileRecord, Section, SettingsTab, ThemeMode, TransferItem, ViewMode } from './lib/types';
import { useBodyScrollLock } from './hooks/useBodyScrollLock';
import { useFinderKeyboard } from './hooks/useFinderKeyboard';
import { useMobileEdgeSwipe } from './hooks/useMobileEdgeSwipe';
import { usePullToRefresh } from './hooks/usePullToRefresh';
import { useTransferManager } from './hooks/useTransferManager';
import { SetupScreen, UnlockScreen } from './features/auth/AuthScreens';
import { MemberPasskeyModal } from './features/auth/MemberPasskeyModal';
import { VaultUnlockModal } from './features/auth/VaultUnlockModal';
import { LegalPage } from './features/legal/LegalPage';
import { Sidebar } from './features/layout/Sidebar';
import { MobileBrowseSheet } from './features/layout/MobileBrowseSheet';
import { FloatingHeader } from './features/layout/FloatingHeader';
import { FloatingDock } from './features/layout/FloatingDock';
import { FileBrowser } from './features/files/FileBrowser';
import { FinderPathBar } from './features/files/FinderPathBar';
import { MobileBulkBar } from './features/files/MobileBulkBar';
import { WorkspaceHeader } from './features/files/WorkspaceHeader';
import { ContextMenu, type ContextMenuState } from './features/files/ContextMenu';
import { FileDetailContent } from './features/files/FileDetailPanel';
import {
  AssignTagsModal,
  BatchRenameModal,
  CompressModal,
  ConfirmDeleteModal,
  MoveModal,
  NewFolderModal,
  NewTagModal,
  RenameModal,
} from './features/files/FileModals';
import { OrganizeModal } from './features/files/OrganizeModal';
import { extractLivePhotoPairs } from './features/photos/photoGrouping';
import { PublicSharePage, ShareCreateModal, SharesView } from './features/shares/SharesFeature';
import { TransfersView } from './features/transfers/TransfersView';
import { TransferMiniPill } from './features/transfers/TransferMiniPill';
import { UploadConflictModal } from './features/transfers/UploadConflictModal';
import { ConfirmDialog } from './ui/ConfirmDialog';
import { ToastPill } from './ui/ToastPill';

const DashboardView = lazy(() =>
  import('./features/dashboard/DashboardView').then((m) => ({ default: m.DashboardView }))
);
const BurstReviewPage = lazy(() =>
  import('./features/dashboard/BurstReviewPage').then((m) => ({ default: m.BurstReviewPage }))
);
const PhotosView = lazy(() =>
  import('./features/photos/PhotosView').then((m) => ({ default: m.PhotosView }))
);
const MediaPreviewModal = lazy(() =>
  import('./features/preview/MediaPreviewModal').then((m) => ({ default: m.MediaPreviewModal }))
);
const SettingsPage = lazy(() =>
  import('./features/settings/SettingsPage').then((m) => ({ default: m.SettingsPage }))
);
const DocumentScannerModal = lazy(() =>
  import('./features/scanner/DocumentScannerModal').then((m) => ({ default: m.DocumentScannerModal }))
);

export default function App() {
  const path = window.location.pathname.replace(/\/+$/, '') || '/';
  if (path === '/privacy') return <LegalPage kind="privacy" />;
  if (path === '/terms') return <LegalPage kind="terms" />;

  const shareMatch = window.location.pathname.match(/^\/s\/([^/]+)\/?$/);
  if (shareMatch) {
    return <PublicSharePage slug={decodeURIComponent(shareMatch[1])} />;
  }

  return <AuthenticatedApp />;
}

function AuthenticatedApp() {
  const qc = useQueryClient();

  const [theme, setTheme] = useState<ThemeMode>(() => (localStorage.getItem('lvn-theme') as ThemeMode) || 'system');
  const [accent, setAccent] = useState<AccentColor>(() => normalizeAccent(localStorage.getItem('lvn-accent')));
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

  const [activeAccountId, setActiveAccountId] = useState<number | null>(() => {
    const raw = localStorage.getItem('lvn-accountId');
    return raw ? Number(raw) : null;
  });
  const [route, setRoute] = useState<AppRoute>(() =>
    parseRoute(window.location.pathname, window.location.search)
  );
  const [search, setSearch] = useState(() => parseRoute(window.location.pathname, window.location.search).search);
  const lastNonSettingsUrl = useRef<string>('/');

  const { isSettings: isSettingsRoute, settingsTab = 'general', burstKey, section, folderId, activeTagId, fileType } = route;

  const [sidebarOpen, setSidebarOpen] = useState(false);
  const [selectMode, setSelectMode] = useState(false);
  const [selectedIds, setSelectedIds] = useState<Set<string>>(() => new Set());
  const [lastSelectedId, setLastSelectedId] = useState<string | null>(null);
  const [mobileSheetOpen, setMobileSheetOpen] = useState(false);
  const [previewFile, setPreviewFile] = useState<FileRecord | null>(null);
  const [newFolderOpen, setNewFolderOpen] = useState(false);
  const [scannerOpen, setScannerOpen] = useState(false);
  const [newTagOpen, setNewTagOpen] = useState(false);
  const [memberPasskeyOpen, setMemberPasskeyOpen] = useState(false);
  const [renameFile, setRenameFile] = useState<FileRecord | null>(null);
  const [batchRenameFiles, setBatchRenameFiles] = useState<FileRecord[]>([]);
  const [moveFiles, setMoveFiles] = useState<FileRecord[]>([]);
  const [compressFiles, setCompressFiles] = useState<FileRecord[]>([]);
  const [trashConfirmFiles, setTrashConfirmFiles] = useState<FileRecord[]>([]);
  const [deleteConfirmFiles, setDeleteConfirmFiles] = useState<FileRecord[]>([]);
  const [bulkBusy, setBulkBusy] = useState(false);
  const [shareFile, setShareFile] = useState<FileRecord | null>(null);
  const [tagFiles, setTagFiles] = useState<FileRecord[]>([]);
  const [organizeTarget, setOrganizeTarget] = useState<{ folderId: string; folderName: string } | null>(null);
  const [contextMenu, setContextMenu] = useState<ContextMenuState | null>(null);
  const [vaultModal, setVaultModal] = useState<{
    title: string;
    subtitle: string;
    showPhrase?: boolean;
    error?: string;
    onSuccess: () => void;
  } | null>(null);
  const vaultPromptingRef = useRef(false);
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

  const openSettings = useCallback((tab: SettingsTab = 'general') => {
    if (!route.isSettings) {
      lastNonSettingsUrl.current = buildRouteUrl(route);
    }
    navigateRoute({
      isSettings: true,
      settingsTab: tab,
      section: 'drive',
      folderId: 'root',
      activeTagId: null,
      fileType: 'all',
      search: '',
    });
  }, [route, navigateRoute]);

  const setSettingsTabRoute = useCallback(
    (tab: SettingsTab) => {
      navigateRoute({
        isSettings: true,
        settingsTab: tab,
        section: 'drive',
        folderId: 'root',
        activeTagId: null,
        fileType: 'all',
        search: '',
      });
    },
    [navigateRoute]
  );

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

  useEffect(() => {
    localStorage.setItem('lvn-theme', theme);
    const apply = () => {
      const dark =
        theme === 'dark' || (theme === 'system' && window.matchMedia('(prefers-color-scheme: dark)').matches);
      document.documentElement.classList.toggle('dark', dark);
      document.documentElement.style.colorScheme = dark ? 'dark' : 'light';
      const meta = document.getElementById('lvn-theme-color');
      if (meta) meta.setAttribute('content', dark ? '#000000' : '#f5f5f7');
    };
    apply();
    const mq = window.matchMedia('(prefers-color-scheme: dark)');
    mq.addEventListener('change', apply);
    return () => mq.removeEventListener('change', apply);
  }, [theme]);

  const authQuery = useQuery({
    queryKey: ['auth-status'],
    queryFn: api.authStatus,
    retry: false,
  });

  const authenticated = Boolean(authQuery.data?.authenticated);
  const vaultUnlocked = Boolean(authQuery.data?.vaultUnlocked);
  const isMember = authQuery.data?.role === 'member';
  const memberInfo = authQuery.data?.member || null;

  useEffect(() => {
    applyAccentColor(accent);
  }, [accent]);

  useEffect(() => {
    if (authQuery.data?.authenticated && authQuery.data.accentColor) {
      const serverAccent = normalizeAccent(authQuery.data.accentColor);
      setAccent(serverAccent);
      applyAccentColor(serverAccent);
    }
  }, [authQuery.data?.authenticated, authQuery.data?.accentColor]);

  const handleAccentChange = useCallback(
    async (next: AccentColor) => {
      const prev = accent;
      setAccent(next);
      applyAccentColor(next);
      try {
        await api.updatePreferences(next);
        void qc.invalidateQueries({ queryKey: ['auth-status'] });
      } catch (err) {
        setAccent(prev);
        applyAccentColor(prev);
        showToast(err instanceof Error ? err.message : 'Failed to save accent color');
      }
    },
    [accent, qc, showToast]
  );

  useEffect(() => {
    if (!authenticated || !isMember) return;
    if (isSettingsRoute || section === 'dashboard' || section === 'shares' || section === 'trash') {
      navigateRoute(
        { isSettings: false, section: 'drive', folderId: 'root', activeTagId: null, fileType: 'all', search: '' },
        { replace: true }
      );
    }
  }, [authenticated, isMember, isSettingsRoute, section, navigateRoute]);

  const handleLogout = useCallback(async () => {
    await api.logout();
    navigateRoute(
      { isSettings: false, section: 'drive', folderId: 'root', activeTagId: null, fileType: 'all', search: '' },
      { replace: true }
    );
    void qc.invalidateQueries({ queryKey: ['auth-status'] });
  }, [navigateRoute, qc]);

  const accountsQuery = useQuery({
    queryKey: ['accounts'],
    queryFn: api.listAccounts,
    enabled: authenticated,
    refetchInterval: (q) => (q.state.data?.accounts.some((a) => a.syncStatus === 'syncing') ? 2500 : false),
  });

  const accounts = accountsQuery.data?.accounts || [];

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
        void qc.invalidateQueries({ queryKey: ['shortcut-transfers'] });
      }, 650);
    };
    return () => {
      window.clearTimeout(sseTimer);
      es.close();
    };
  }, [authenticated, qc]);

  useEffect(() => {
    const onSwUpdate = (e: Event) => {
      const reg = (e as CustomEvent<ServiceWorkerRegistration>).detail;
      if (reg) setSwUpdateReg(reg);
    };
    window.addEventListener('lvn-sw-update', onSwUpdate);
    return () => window.removeEventListener('lvn-sw-update', onSwUpdate);
  }, []);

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

  const accId = activeAccount?.id || 0;
  const trimmedSearch = search.trim();
  const [debouncedSearch, setDebouncedSearch] = useState(trimmedSearch);

  useEffect(() => {
    if (!trimmedSearch) {
      setDebouncedSearch('');
      return;
    }
    const timer = window.setTimeout(() => setDebouncedSearch(trimmedSearch), 240);
    return () => window.clearTimeout(timer);
  }, [trimmedSearch]);

  const filesQuery = useQuery({
    queryKey: ['files', accId, section, folderId, activeTagId, fileType, sortBy, sortDir, debouncedSearch, vaultUnlocked],
    enabled: authenticated && accId > 0 && section !== 'shares' && section !== 'dashboard' && section !== 'transfers',
    retry: (failureCount, err) => !(err instanceof ApiError && err.status === 423) && failureCount < 2,
    queryFn: async () => {
      if (debouncedSearch) {
        const res = await api.searchFiles(accId, debouncedSearch, fileType);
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
    enabled: authenticated && !isMember && accId > 0 && section === 'shares',
  });

  const analyticsQuery = useQuery({
    queryKey: ['analytics', accId, vaultUnlocked],
    queryFn: () => api.analytics(accId),
    enabled: authenticated && !isMember && accId > 0 && section === 'dashboard',
  });

  const crumbsQuery = useQuery({
    queryKey: ['breadcrumbs', accId, folderId],
    queryFn: () => api.breadcrumbs(accId, folderId),
    enabled: authenticated && accId > 0 && section === 'drive' && !activeTagId && !trimmedSearch,
  });

  const organizerConfigQuery = useQuery({
    queryKey: ['organizer-config'],
    queryFn: api.getOrganizerConfig,
    enabled: authenticated && !isMember,
    staleTime: 30_000,
  });
  const organizerConfigured = !isMember && Boolean(organizerConfigQuery.data?.configured);

  const files = filesQuery.data || [];
  const tags = tagsQuery.data?.tags || [];
  const rootLabel = isMember && memberInfo?.accessMode === 'sandbox' ? memberInfo.homeFolderName || 'My Folder' : 'My Drive';
  const crumbs: Breadcrumb[] = crumbsQuery.data?.breadcrumbs || [
    { id: 'root', name: rootLabel, isFolder: true, fileType: 'folder' },
  ];

  const canWriteHere = useMemo(() => {
    if (!isMember) return true;
    if (!memberInfo) return false;
    if (memberInfo.accessMode === 'sandbox') return true;
    const allowed = new Set(memberInfo.writableFolderIds || []);
    if (allowed.size === 0) return false;
    return (
      section === 'drive' &&
      !activeTagId &&
      !trimmedSearch &&
      (allowed.has(folderId) || crumbs.some((c) => allowed.has(c.id)))
    );
  }, [isMember, memberInfo, section, activeTagId, trimmedSearch, folderId, crumbs]);

  const guardWrite = useCallback(() => {
    if (canWriteHere) return true;
    showToast('You can only add or edit inside your folder');
    return false;
  }, [canWriteHere, showToast]);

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

  const handleLongPressSelect = useCallback((f: FileRecord) => {
    setMobileSheetOpen(false);
    setSelectMode(true);
    setSelectedIds((prev) => {
      const next = new Set(prev);
      next.add(f.id);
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

  const passkeyCount = authQuery.data?.passkeyCount || 0;

  const requireVault = useCallback(
    (title: string, subtitle: string, onSuccess: () => void) => {
      if (vaultUnlocked) {
        onSuccess();
        return;
      }
      if (passkeyCount > 0 && isWebAuthnSupported()) {
        if (vaultPromptingRef.current) return;
        vaultPromptingRef.current = true;
        void (async () => {
          try {
            const { ceremonyId, options } = await api.beginVaultPasskey();
            const assertion = await getPasskeyAssertion(options);
            await api.finishVaultPasskey(ceremonyId, assertion);
            await qc.invalidateQueries({ queryKey: ['auth-status'] });
            onSuccess();
            refreshData();
            showToast('Vault unlocked');
          } catch {
            setVaultModal({
              title,
              subtitle,
              showPhrase: true,
              error: 'Face ID unavailable — enter your recovery phrase or try again.',
              onSuccess,
            });
          } finally {
            vaultPromptingRef.current = false;
          }
        })();
        return;
      }
      setVaultModal({ title, subtitle, showPhrase: true, onSuccess });
    },
    [vaultUnlocked, passkeyCount, qc, refreshData, showToast]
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
      if (isMember && (s === 'trash' || s === 'shares' || s === 'dashboard')) return;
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
    [isMember, vaultUnlocked, requireVault, navigateRoute, clearSelection]
  );

  const handleSwitchAccount = useCallback(
    (id: number) => {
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
    },
    [navigateRoute, clearSelection]
  );

  const handleSelectTag = useCallback(
    (id: number) => {
      navigateRoute({
        isSettings: false,
        section: 'drive',
        folderId: 'root',
        activeTagId: id,
        fileType: 'all',
        search: '',
      });
      clearSelection();
    },
    [navigateRoute, clearSelection]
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
      if (isMember && !f.canRename) {
        showToast('You can only edit files inside your folder');
        return;
      }
      await api.updateFile(accId, f.id, { starred: !f.starred });
      refreshData();
    },
    [accId, isMember, refreshData, showToast]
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

  const removeFilesOptimistically = useCallback(
    (ids: string[]) => {
      if (ids.length === 0) return;
      const removeSet = new Set(ids);
      qc.setQueriesData<FileRecord[]>({ queryKey: ['files'] }, (old) =>
        Array.isArray(old) ? old.filter((f) => !removeSet.has(f.id)) : old
      );
    },
    [qc]
  );

  const handleRestoreFile = useCallback(
    async (f: FileRecord) => {
      if (!accId) return;
      removeFilesOptimistically([f.id]);
      clearSelection();
      setMobileSheetOpen(false);
      showToast(`Restored "${f.name}"`);
      try {
        await api.updateFile(accId, f.id, { trashed: false });
        refreshData();
      } catch (err) {
        refreshData();
        showToast(err instanceof Error ? err.message : 'Restore failed');
      }
    },
    [accId, clearSelection, refreshData, removeFilesOptimistically, showToast]
  );

  const handleBulkRestore = useCallback(
    async (targets: FileRecord[]) => {
      if (!accId || targets.length === 0) return;
      const ids = targets.map((f) => f.id);
      removeFilesOptimistically(ids);
      clearSelection();
      showToast(ids.length === 1 ? `Restored "${targets[0].name}"` : `Restored ${ids.length} items`);
      try {
        const res = await api.batchTrashFiles(accId, ids, false);
        refreshData();
        if (res.failed > 0) {
          showToast(`Restored ${res.updated} items (${res.failed} failed)`);
        }
      } catch (err) {
        refreshData();
        showToast(err instanceof Error ? err.message : 'Restore failed');
      }
    },
    [accId, clearSelection, refreshData, removeFilesOptimistically, showToast]
  );

  const handleDeletePermanentFile = useCallback((f: FileRecord) => {
    setMobileSheetOpen(false);
    setDeleteConfirmFiles([f]);
  }, []);

  const executePermanentDelete = useCallback(
    async (targets: FileRecord[], onProgress: (done: number, total: number) => void) => {
      if (!accId || targets.length === 0) return;
      const total = targets.length;

      if (section === 'trash' && files.length > 1 && total >= files.length) {
        onProgress(Math.max(1, Math.floor(total / 2)), total);
        await api.emptyTrash(accId);
        removeFilesOptimistically(targets.map((f) => f.id));
        onProgress(total, total);
        clearSelection();
        refreshData();
        playTrash();
        showToast('Trash emptied permanently');
        return;
      }

      if (total === 1) {
        await api.deleteFile(accId, targets[0].id);
        removeFilesOptimistically([targets[0].id]);
        onProgress(1, 1);
        clearSelection();
        refreshData();
        playTrash();
        showToast('Deleted permanently');
        return;
      }

      const batchSize = 24;
      let done = 0;
      let succeeded = 0;
      let failed = 0;
      let lastError = '';

      for (let i = 0; i < total; i += batchSize) {
        const chunk = targets.slice(i, i + batchSize);
        const ids = chunk.map((f) => f.id);
        const res = await api.batchDeleteFiles(accId, ids);
        succeeded += res.deleted;
        failed += res.failed;
        if (res.lastError) lastError = res.lastError;
        if (res.deleted > 0) removeFilesOptimistically(ids);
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

  const livePhotoIndex = useMemo(() => extractLivePhotoPairs(files), [files]);

  const executeTrashFiles = useCallback(
    async (targets: FileRecord[]) => {
      if (!accId || targets.length === 0) return;
      const expanded = new Map<string, FileRecord>();
      for (const f of targets) {
        expanded.set(f.id, f);
        if (section === 'photos') {
          const companion = livePhotoIndex.liveVideoByPhotoId.get(f.id);
          if (companion && companion.canTrash) {
            expanded.set(companion.id, companion);
          }
        }
      }
      const ids = Array.from(expanded.keys());
      removeFilesOptimistically(ids);
      clearSelection();
      playTrash();
      showToast(targets.length === 1 ? 'Moved to Trash' : `Moved ${targets.length} items to Trash`);

      void (async () => {
        try {
          if (ids.length === 1) {
            await api.updateFile(accId, ids[0], { trashed: true });
          } else {
            const res = await api.batchTrashFiles(accId, ids, true);
            if (res.failed > 0) {
              showToast(`Moved ${res.updated} items (${res.failed} failed)`);
            }
          }
          refreshData();
        } catch (err) {
          refreshData();
          showToast(err instanceof Error ? err.message : 'Failed to move to Trash');
        }
      })();
    },
    [accId, section, livePhotoIndex, clearSelection, refreshData, removeFilesOptimistically, showToast]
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
    canWrite: canWriteHere,
    onRefresh: refreshData,
    onToast: showToast,
  });

  const shortcutTransfersQuery = useQuery({
    queryKey: ['shortcut-transfers', accId],
    queryFn: () => api.listShortcutTransfers(accId),
    enabled: authenticated && !isMember && accId > 0,
    refetchInterval: section === 'transfers' ? 5000 : false,
  });

  const mergedTransfers = useMemo<TransferItem[]>(() => {
    const scRows = (shortcutTransfersQuery.data?.transfers || []).map<TransferItem>((row) => {
      const pct =
        row.status === 'done'
          ? 100
          : row.size > 0
            ? Math.min(99, Math.round((row.transferredBytes / row.size) * 100))
            : 0;
      const createdAt = Date.parse(row.createdAt) || Date.now();
      const finishedAt = row.finishedAt ? Date.parse(row.finishedAt) || undefined : undefined;
      return {
        id: `sc-${row.id}`,
        direction: 'upload',
        name: row.fileName,
        progress: pct,
        transferredBytes: row.transferredBytes,
        totalBytes: row.size,
        status: row.status,
        error: row.error || undefined,
        source: 'shortcut',
        folderName: row.folderName || undefined,
        createdAt,
        finishedAt,
      };
    });
    if (scRows.length === 0) return transfers;
    return [...transfers, ...scRows].sort((a, b) => b.createdAt - a.createdAt);
  }, [transfers, shortcutTransfersQuery.data?.transfers]);

  const totalPendingBadgeCount =
    pendingBadgeCount +
    (shortcutTransfersQuery.data?.transfers || []).filter((t) => t.status === 'active').length;

  const handleCancelAnyTransfer = useCallback(
    async (id: string) => {
      if (id.startsWith('sc-') && accId > 0) {
        await api.deleteShortcutTransfer(accId, id).catch(() => {});
        void qc.invalidateQueries({ queryKey: ['shortcut-transfers', accId] });
        return;
      }
      await cancelTransfer(id);
    },
    [accId, cancelTransfer, qc]
  );

  const handleClearAnyLogs = useCallback(
    (scope: 'all' | 'failed' | 'history') => {
      clearLogs(scope);
      if (accId > 0 && !isMember) {
        void api
          .clearShortcutTransfers(accId, scope)
          .then(() => qc.invalidateQueries({ queryKey: ['shortcut-transfers', accId] }))
          .catch(() => {});
      }
    },
    [accId, clearLogs, isMember, qc]
  );

  const handleSaveFile = useCallback(
    (f: FileRecord) => {
      const isIOSDevice =
        typeof navigator !== 'undefined' &&
        (/iPad|iPhone|iPod/i.test(navigator.userAgent) ||
          (navigator.platform === 'MacIntel' && navigator.maxTouchPoints > 1));
      if (
        isIOSDevice &&
        !f.isFolder &&
        (f.fileType === 'image' || f.fileType === 'video') &&
        (f.size || 0) <= 100 * 1024 * 1024
      ) {
        void handleNativeShare([f]);
        return;
      }
      void startDownload(f);
    },
    [handleNativeShare, startDownload]
  );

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
    if (!guardWrite()) return;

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

  const { pullPx, pulling: pullDragging, refreshing: pullRefreshing, readyToRelease } = usePullToRefresh({
    enabled: authenticated && Boolean(activeAccount) && !isSettingsRoute && !burstKey && !selectMode,
    containerRef: mainScrollRef,
    onRefresh: async () => {
      if (!accId) return;
      if (!isMember) {
        await api.triggerSync(accId, false).catch(() => {});
      }
      refreshData();
      showToast(isMember ? 'Refreshed' : 'Synced');
    },
  });

  useBodyScrollLock(mobileSheetOpen || Boolean(previewFile));

  const edgeSwipe = useMobileEdgeSwipe({
    enabled: authenticated && !previewFile && !sidebarOpen && !mobileSheetOpen && !selectMode,
    onBack: () => window.history.back(),
    onForward: () => window.history.forward(),
  });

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
      if (!guardWrite()) return;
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

  const previewables = useMemo(
    () =>
      files.filter(
        (f) => !f.isFolder && !(section === 'photos' && livePhotoIndex.companionVideoIds.has(f.id))
      ),
    [files, section, livePhotoIndex]
  );

  const previewNeighbors = useMemo(() => {
    if (!previewFile || previewables.length <= 1) {
      return { prev: null as FileRecord | null, next: null as FileRecord | null };
    }
    const idx = previewables.findIndex((f) => f.id === previewFile.id);
    if (idx === -1) return { prev: null, next: null };
    return {
      prev: previewables[(idx - 1 + previewables.length) % previewables.length],
      next: previewables[(idx + 1) % previewables.length],
    };
  }, [previewFile, previewables]);

  const handleStepPreview = useCallback(
    (dir: -1 | 1) => {
      if (!previewFile || previewables.length <= 1) return;
      const idx = previewables.findIndex((f) => f.id === previewFile.id);
      if (idx === -1) return;
      setPreviewFile(previewables[(idx + dir + previewables.length) % previewables.length]);
    },
    [previewFile, previewables]
  );

  if (authQuery.isLoading) {
    return (
      <div className="min-h-[100svh] md:h-full flex flex-col items-center justify-center gap-3 p-6" style={{ background: 'var(--bg)' }}>
        <div
          className="w-11 h-11 rounded-2xl flex items-center justify-center animate-pulse"
          style={{ background: 'var(--primary-soft)', color: 'var(--primary)' }}
        >
          <Cloud size={22} />
        </div>
        <div className="h-2.5 w-24 rounded-full skeleton-shimmer" />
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

  if (burstKey && !isMember && activeAccount) {
    const burstGroup =
      (analyticsQuery.data?.bursts || []).find((b) => b.key === burstKey) || null;
    return (
      <>
        <Suspense
          fallback={
            <div className="min-h-[100svh] md:h-full flex items-center justify-center" style={{ background: 'var(--bg)' }}>
              <div className="h-2.5 w-24 rounded-full skeleton-shimmer" />
            </div>
          }
        >
          <BurstReviewPage
            accountId={accId}
            burstKey={burstKey}
            group={burstGroup}
            loading={analyticsQuery.isLoading}
            onBack={() =>
              navigateRoute({
                isSettings: false,
                section: 'dashboard',
                folderId: 'root',
                activeTagId: null,
                fileType: 'all',
                search: '',
              })
            }
            onPreviewFile={(f) => setPreviewFile(f)}
            onCompleted={refreshData}
            onToast={showToast}
          />
          {previewFile && (() => {
            const list = burstGroup?.files || [];
            const idx = list.findIndex((f) => f.id === previewFile.id);
            const prevFile = idx >= 0 && list.length > 1 ? list[(idx - 1 + list.length) % list.length] : null;
            const nextFile = idx >= 0 && list.length > 1 ? list[(idx + 1) % list.length] : null;
            return (
              <MediaPreviewModal
                accountId={accId}
                file={previewFile}
                liveVideoFile={null}
                prevFile={prevFile}
                nextFile={nextFile}
                onClose={() => setPreviewFile(null)}
                onStep={(dir) => {
                  if (idx < 0 || list.length <= 1) return;
                  setPreviewFile(list[(idx + dir + list.length) % list.length]);
                }}
                onDownload={(f) => handleSaveFile(f)}
                onNativeShare={(f) => void handleNativeShare([f])}
                onToast={showToast}
              />
            );
          })()}
        </Suspense>
        <ToastPill message={toastMsg} />
      </>
    );
  }

  if (isSettingsRoute && !isMember && authQuery.data) {
    return (
      <>
        <Suspense
          fallback={
            <div className="min-h-[100svh] md:h-full flex items-center justify-center" style={{ background: 'var(--bg)' }}>
              <div className="h-2.5 w-24 rounded-full skeleton-shimmer" />
            </div>
          }
        >
          <SettingsPage
            activeTab={settingsTab}
            onTabChange={setSettingsTabRoute}
            authStatus={authQuery.data}
            theme={theme}
            onThemeChange={setTheme}
            accent={accent}
            onAccentChange={(a) => void handleAccentChange(a)}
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
            onLogout={handleLogout}
            onBack={closeSettings}
            onToast={showToast}
          />
        </Suspense>
        <ToastPill message={toastMsg} />
      </>
    );
  }

  const triggerFilePicker = () => {
    if (!guardWrite()) return;
    const input = fileInputRef.current;
    if (!input) return;
    input.value = '';
    input.click();
  };

  return (
    <div className="min-h-[100svh] md:h-full md:overflow-hidden flex flex-col" style={{ background: 'var(--bg)' }}>
      <input
        ref={fileInputRef}
        type="file"
        multiple
        tabIndex={-1}
        aria-hidden="true"
        className="sr-only"
        onChange={(e) => {
          const picked = extractInputFiles(e.target.files);
          if (picked.length > 0) {
            void uploadItems(picked);
          }
        }}
      />
      <input
        ref={folderInputRef}
        type="file"
        multiple
        tabIndex={-1}
        aria-hidden="true"
        {...({ webkitdirectory: '' } as Record<string, string>)}
        className="sr-only"
        onChange={(e) => {
          const picked = extractInputFiles(e.target.files);
          if (picked.length > 0) {
            void uploadItems(picked);
          }
        }}
      />
      <input
        ref={resumeInputRef}
        type="file"
        tabIndex={-1}
        aria-hidden="true"
        className="sr-only"
        onChange={(e) => {
          handleResumePickedFile(e.target.files?.[0]);
        }}
      />

      {draggingExternal && (
        <div className="fixed bottom-6 left-1/2 -translate-x-1/2 z-50 pointer-events-none ios-pop-in">
          <div
            style={{ background: 'var(--card)', color: 'var(--ink)' }}
            className="px-4 py-2 rounded-full b-all shadow-lg text-xs font-medium"
          >
            Drop to upload
          </div>
        </div>
      )}

      <div className="flex flex-1 min-h-0 relative">
        <Sidebar
          accounts={accounts}
          activeAccount={activeAccount}
          onSelectAccount={handleSwitchAccount}
          section={section}
          activeTagId={activeTagId}
          onSelectSection={handleSelectSection}
          onSelectTag={handleSelectTag}
          counts={countsQuery.data}
          transferCount={totalPendingBadgeCount}
          tags={tags}
          vaultUnlocked={vaultUnlocked}
          isMember={isMember}
          canWrite={canWriteHere}
          accent={accent}
          onAccentChange={(a) => void handleAccentChange(a)}
          onUploadClick={triggerFilePicker}
          onNewFolderClick={() => {
            if (guardWrite()) setNewFolderOpen(true);
          }}
          onNewTagClick={() => setNewTagOpen(true)}
          onOpenSettings={() => openSettings('general')}
          onOpenPasskeys={() => setMemberPasskeyOpen(true)}
          onLogout={() => void handleLogout()}
          onDropToDriveRoot={(ids) => {
            if (guardWrite()) void handleMoveFilesToFolder(ids, 'root', rootLabel);
          }}
          onDropToTrash={(ids) => void handleDropToTrash(ids)}
        />

        <MobileBrowseSheet
          open={sidebarOpen}
          onClose={() => setSidebarOpen(false)}
          accounts={accounts}
          activeAccount={activeAccount}
          onSelectAccount={handleSwitchAccount}
          section={section}
          activeTagId={activeTagId}
          onSelectSection={handleSelectSection}
          onSelectTag={handleSelectTag}
          counts={countsQuery.data}
          transferCount={totalPendingBadgeCount}
          tags={tags}
          vaultUnlocked={vaultUnlocked}
          isMember={isMember}
          accent={accent}
          onAccentChange={(a) => void handleAccentChange(a)}
          onNewTagClick={() => setNewTagOpen(true)}
          onOpenSettings={() => openSettings('general')}
          onOpenPasskeys={() => setMemberPasskeyOpen(true)}
          onLogout={() => void handleLogout()}
        />

        <div className="flex-1 flex min-h-0 min-w-0">
          <div className="flex-1 flex flex-col min-w-0 min-h-0 relative">
            <FloatingHeader
              activeAccount={activeAccount}
              transferCount={totalPendingBadgeCount}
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
                section !== 'shares' &&
                section !== 'photos'
              }
              inspectorOpen={inspectorOpen}
              onToggleInspector={() => {
                const next = !inspectorOpen;
                setInspectorOpen(next);
                localStorage.setItem('lvn-inspector', String(next));
              }}
              onBack={() => window.history.back()}
              onForward={() => window.history.forward()}
              onUploadFiles={triggerFilePicker}
              onUploadFolder={() => {
                if (guardWrite()) void openFolderPicker();
              }}
              onNewFolder={() => {
                if (guardWrite()) setNewFolderOpen(true);
              }}
              onScanDocument={() => {
                if (guardWrite()) setScannerOpen(true);
              }}
              onSyncNow={async () => {
                if (!accId || isMember) return;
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
              isMember={isMember}
              canWrite={canWriteHere}
              statusMessage={toastMsg}
              onDismissStatus={() => setToastMsg('')}
              selectMode={selectMode}
              selectedCount={selectedIds.size}
              totalCount={files.length}
              onToggleSelectAll={() => {
                if (selectedIds.size >= files.length) setSelectedIds(new Set());
                else setSelectedIds(new Set(files.map((f) => f.id)));
              }}
              onExitSelectMode={clearSelection}
              scrollContainerRef={mainScrollRef}
              resetScrollKey={`${section}:${folderId}:${activeTagId || ''}`}
            />

            {(pullPx > 6 || pullRefreshing) && (
              <div
                style={{
                  color: 'var(--ink-3)',
                  opacity: pullRefreshing ? 1 : Math.min(1, pullPx / 42),
                  transform: `translate3d(0, ${pullRefreshing ? 0 : Math.min(0, pullPx - 36)}px, 0)`,
                }}
                className="md:hidden fixed toast-top-offset inset-x-0 z-10 pointer-events-none flex items-center justify-center gap-1.5 text-xs font-medium"
              >
                <RefreshCw
                  size={13}
                  className={pullRefreshing ? 'animate-spin' : ''}
                  style={{
                    color: pullRefreshing || readyToRelease ? 'var(--primary)' : 'var(--ink-3)',
                    transform: pullRefreshing ? undefined : `rotate(${Math.min(180, pullPx * 3)}deg)`,
                  }}
                />
                <span>
                  {pullRefreshing
                    ? isMember
                      ? 'Refreshing...'
                      : 'Syncing...'
                    : readyToRelease
                      ? isMember
                        ? 'Release to refresh'
                        : 'Release to sync'
                      : isMember
                        ? 'Pull to refresh'
                        : 'Pull to sync'}
                </span>
              </div>
            )}

            <main
              ref={mainScrollRef}
              style={
                edgeSwipe.dragging || pullPx > 0 || pullRefreshing
                  ? {
                      transform: `translate3d(${edgeSwipe.dragging ? Math.round(edgeSwipe.offsetX) : 0}px, ${pullRefreshing ? 36 : pullPx}px, 0)`,
                      transition:
                        edgeSwipe.dragging || pullDragging
                          ? 'none'
                          : 'transform 240ms cubic-bezier(0.22, 1, 0.36, 1)',
                    }
                  : undefined
              }
              className="flex-1 min-w-0 overflow-x-clip md:overflow-y-auto mobile-no-scrollbar px-2.5 sm:px-5 canvas-scroll-pad pb-safe-dock md:pb-6"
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
                    <div className="text-sm font-semibold">
                      {isMember ? 'Storage unavailable' : 'Connect Google Drive'}
                    </div>
                    <div className="text-xs leading-relaxed" style={{ color: 'var(--ink-2)' }}>
                      {isMember
                        ? 'Your assigned drive is not connected right now. Ask the owner to reconnect it.'
                        : 'Link your Google Drive to get started.'}
                    </div>
                  </div>
                  {!isMember && (
                    <a
                      href="/api/accounts/connect/google"
                      style={{ background: 'var(--primary)', color: 'var(--primary-ink)' }}
                      className="inline-block w-full py-2.5 px-4 rounded-xl text-xs font-medium hover:brightness-95"
                    >
                      Connect Google Drive
                    </a>
                  )}
                </div>
              ) : (
                <>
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

                  <WorkspaceHeader
                    section={section}
                    folderId={folderId}
                    activeTagId={activeTagId}
                    fileType={fileType}
                    trimmedSearch={trimmedSearch}
                    view={view}
                    gridScale={gridScale}
                    files={files}
                    tags={tags}
                    crumbs={crumbs}
                    finderPathItems={finderPathItems}
                    selectMode={selectMode}
                    isViewLocked={isViewLocked}
                    vaultUnlocked={vaultUnlocked}
                    organizerConfigured={organizerConfigured}
                    onEnterSelectMode={() => setSelectMode(true)}
                    onOpenFolder={openFolder}
                    onGridScaleChange={(next) => {
                      setGridScale(next);
                      localStorage.setItem('lvn-gridScale', String(next));
                    }}
                    onLockVault={() => void handleLockVault()}
                    onEmptyTrash={() => setDeleteConfirmFiles(files)}
                    onFilterTypeChange={(key) => {
                      navigateRoute({ ...route, fileType: key });
                      if (key === 'image') setView('grid');
                      clearSelection();
                    }}
                    onOpenOrganize={(id, name) => setOrganizeTarget({ folderId: id, folderName: name })}
                  />

                  {section === 'transfers' && !trimmedSearch ? (
                    <TransfersView
                      transfers={mergedTransfers}
                      batchProgress={batchProgress}
                      onCancel={(id) => void handleCancelAnyTransfer(id)}
                      onCancelAllQueued={() => void cancelAllQueued()}
                      onResumePaused={(id) => void resumePausedJob(id)}
                      onResumeAllPaused={() => void resumeAllPaused()}
                      onRetry={(id) => void retryUpload(id)}
                      onRetryAllFailed={() => void retryAllFailed()}
                      onClearLogs={handleClearAnyLogs}
                    />
                  ) : section === 'dashboard' && !trimmedSearch ? (
                    <Suspense fallback={<div className="h-48 rounded-2xl skeleton-shimmer" />}>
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
                        onOpenBurst={(key) =>
                          navigateRoute({
                            isSettings: false,
                            burstKey: key,
                            section: 'dashboard',
                            folderId: 'root',
                            activeTagId: null,
                            fileType: 'all',
                            search: '',
                          })
                        }
                        onPreviewFile={(f) => setPreviewFile(f)}
                        onTrashFile={(f) => void handleTrashFile(f)}
                        onRefresh={refreshData}
                        onToast={showToast}
                      />
                    </Suspense>
                  ) : section === 'photos' && !trimmedSearch ? (
                    <Suspense fallback={<div className="h-64 rounded-2xl skeleton-shimmer" />}>
                      <PhotosView
                        accountId={accId}
                        files={files}
                        loading={filesQuery.isLoading}
                        gridScale={gridScale}
                        selectMode={selectMode}
                        selectedIds={selectedIds}
                        showPeople={!isMember}
                        onSelect={handleSelectFile}
                        onToggleSelect={handleToggleSelect}
                        onLongPressSelect={handleLongPressSelect}
                        onBatchSelectChange={setSelectedIds}
                        onPreview={(f) => setPreviewFile(f)}
                        onContextMenu={(e, f) => {
                          e.preventDefault();
                          e.stopPropagation();
                          if (!selectedIds.has(f.id)) {
                            setSelectedIds(new Set([f.id]));
                            setLastSelectedId(f.id);
                          }
                          setContextMenu({ x: e.clientX, y: e.clientY, file: f });
                        }}
                        onToast={showToast}
                      />
                    </Suspense>
                  ) : section === 'shares' && !trimmedSearch ? (
                    <SharesView
                      shares={sharesQuery.data?.shares || []}
                      loading={sharesQuery.isLoading}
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
                          requireVault(
                            lockedReason === 'trash' ? 'Trash is locked' : 'Protected folder',
                            'Unlock to continue',
                            () => refreshData()
                          )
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
                      onLongPressSelect={handleLongPressSelect}
                      onBatchSelectChange={setSelectedIds}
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

          {activeAccount && inspectorOpen && section !== 'dashboard' && section !== 'transfers' && (
            <aside
              style={{ background: 'var(--sidebar)' }}
              className="hidden lg:flex w-72 shrink-0 b-l flex-col overflow-y-auto p-4 text-sm"
            >
                <FileDetailContent
                  accountId={accId}
                  file={selectedFile}
                  liveVideoFile={selectedFile ? livePhotoIndex.liveVideoByPhotoId.get(selectedFile.id) || null : null}
                  selectedFiles={selectedFiles}
                  isMember={isMember}
                  onOpenFolder={openFolder}
                  onPreview={(f) => setPreviewFile(f)}
                  onDownload={(f) => handleSaveFile(f)}
                  onNativeShare={(f) => void handleNativeShare([f])}
                  onShare={(f) => setShareFile(f)}
                  onCopy={(f) => handleCopyFiles([f])}
                  onEditTags={(f) => setTagFiles([f])}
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
                  onBulkRename={(targets) => setBatchRenameFiles(targets)}
                  onBulkTrash={(targets) => requestTrashFiles(targets)}
                  onBulkRestore={(targets) => void handleBulkRestore(targets)}
                  onBulkDeletePermanent={(targets) => setDeleteConfirmFiles(targets)}
                  onToast={showToast}
                />
            </aside>
          )}
        </div>
      </div>

      <FloatingDock
        section={section}
        activeTagId={activeTagId}
        isMember={isMember}
        canWrite={canWriteHere}
        onSelectSection={handleSelectSection}
        onUploadClick={triggerFilePicker}
      />

      {mobileSheetOpen && selectedFile && activeAccount && (
        <div
          className="fixed inset-0 z-50 lg:hidden flex items-end justify-center bg-black/50 backdrop-blur-[2px] ios-backdrop-in"
          onClick={(e) => {
            if (e.target === e.currentTarget) setMobileSheetOpen(false);
          }}
        >
          <div
            style={{ background: 'var(--card)' }}
            className="w-full sm:max-w-md rounded-t-[24px] b-t px-4 pt-2.5 pb-safe-sheet space-y-3 max-h-[90dvh] overflow-y-auto overscroll-contain mobile-no-scrollbar ios-sheet-up"
          >
            <div className="relative flex items-center justify-center min-h-[28px]">
              <div className="w-9 h-1 rounded-full self-start mt-0.5" style={{ background: 'var(--border)' }} />
              <button
                type="button"
                aria-label="Close"
                onClick={() => setMobileSheetOpen(false)}
                style={{ background: 'var(--surface)', color: 'var(--ink-2)' }}
                className="absolute right-0 top-1/2 -translate-y-1/2 w-7 h-7 rounded-full inline-flex items-center justify-center cursor-pointer active:scale-90 transition-transform"
              >
                <X size={14} strokeWidth={2.25} />
              </button>
            </div>
            <FileDetailContent
              accountId={accId}
              file={selectedFile}
              liveVideoFile={selectedFile ? livePhotoIndex.liveVideoByPhotoId.get(selectedFile.id) || null : null}
              variant="sheet"
              isMember={isMember}
              onOpenFolder={openFolder}
              onPreview={(f) => {
                setMobileSheetOpen(false);
                setPreviewFile(f);
              }}
              onDownload={(f) => {
                setMobileSheetOpen(false);
                handleSaveFile(f);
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
                setTagFiles([f]);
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
              onToast={showToast}
            />
          </div>
        </div>
      )}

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
            isMember={isMember}
            canWrite={canWriteHere}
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
            onDownload={(f) => handleSaveFile(f)}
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
            onEditTags={(f) => {
              const targets = selectedIds.has(f.id) && selectedFiles.length > 1 ? selectedFiles : [f];
              setTagFiles(targets);
            }}
            onCompress={(f) => {
              const targets = selectedIds.has(f.id) && selectedFiles.length > 1 ? selectedFiles : [f];
              setCompressFiles(targets);
            }}
            onExtract={handleExtractArchive}
            onToggleProtect={(f) => void handleToggleProtect(f)}
            onRename={(f) => setRenameFile(f)}
            onBatchRename={() => {
              const targets = selectedFiles.filter((x) => x.canRename);
              if (targets.length > 1) setBatchRenameFiles(targets);
            }}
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
                void handleBulkRestore(targets);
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
            onNewFolder={() => {
              if (guardWrite()) setNewFolderOpen(true);
            }}
            onUpload={triggerFilePicker}
            onUploadFolder={() => {
              if (guardWrite()) void openFolderPicker();
            }}
            onSync={async () => {
              if (isMember) return;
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
          {previewFile && (
            <Suspense fallback={null}>
              <MediaPreviewModal
                accountId={accId}
                file={previewFile}
                liveVideoFile={livePhotoIndex.liveVideoByPhotoId.get(previewFile.id) || null}
                prevFile={previewNeighbors.prev}
                nextFile={previewNeighbors.next}
                onClose={() => setPreviewFile(null)}
                onStep={handleStepPreview}
                onDownload={(f) => handleSaveFile(f)}
                onNativeShare={(f) => void handleNativeShare([f])}
                onExtract={(f) => {
                  setPreviewFile(null);
                  void handleExtractArchive(f);
                }}
                onToast={showToast}
              />
            </Suspense>
          )}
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
          <BatchRenameModal
            files={batchRenameFiles}
            onClose={() => setBatchRenameFiles([])}
            onApply={async (items) => {
              const res = await api.batchRenameFiles(accId, items);
              clearSelection();
              refreshData();
              showToast(
                res.failed > 0
                  ? `Renamed ${res.renamed} items (${res.failed} failed)`
                  : `Renamed ${res.renamed} items`
              );
            }}
          />
          <MoveModal
            accountId={accId}
            rootFolderId={activeAccount.rootFolderId}
            filesToMove={moveFiles}
            onClose={() => setMoveFiles([])}
            onMove={async (ids, parentId, destName) => {
              await Promise.all(ids.map((id) => api.updateFile(accId, id, { parentId })));
              clearSelection();
              const nextFolderId = parentId === activeAccount.rootFolderId ? 'root' : parentId;
              openFolder(nextFolderId);
              refreshData();
              showToast(
                ids.length === 1 ? `Moved to ${destName}` : `Moved ${ids.length} items to ${destName}`
              );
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
            files={tagFiles}
            tags={tags}
            onClose={() => setTagFiles([])}
            onSave={async (ids, tagIds) => {
              await Promise.all(ids.map((id) => api.setFileTags(accId, id, tagIds)));
              refreshData();
              showToast(ids.length > 1 ? `Updated tags on ${ids.length} items` : 'Tags updated');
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
          {scannerOpen && (
            <Suspense fallback={null}>
              <DocumentScannerModal
                open={scannerOpen}
                accountId={accId}
                targetFolderId={section === 'drive' ? folderId : 'root'}
                targetFolderName={
                  section === 'drive' && crumbs.length > 0
                    ? crumbs[crumbs.length - 1].name
                    : 'My Drive'
                }
                onClose={() => setScannerOpen(false)}
                onSaved={(name, hasOcr) => {
                  refreshData();
                  showToast(hasOcr ? `Saved ${name} (searchable)` : `Saved ${name}`);
                }}
                onToast={showToast}
              />
            </Suspense>
          )}
        </>
      )}

      <MemberPasskeyModal
        open={memberPasskeyOpen}
        displayName={memberInfo?.displayName}
        onClose={() => setMemberPasskeyOpen(false)}
        onToast={showToast}
      />

      <VaultUnlockModal
        open={Boolean(vaultModal)}
        title={vaultModal?.title || 'Vault Locked'}
        subtitle={vaultModal?.subtitle || 'Authenticate to continue'}
        passkeyCount={passkeyCount}
        initialShowPhrase={Boolean(vaultModal?.showPhrase)}
        initialError={vaultModal?.error || ''}
        onClose={() => setVaultModal(null)}
        onUnlocked={() => {
          const cb = vaultModal?.onSuccess;
          setVaultModal(null);
          void qc.invalidateQueries({ queryKey: ['auth-status'] }).then(() => {
            cb?.();
            refreshData();
          });
          showToast('Vault unlocked');
        }}
      />

      {activeAccount && (
        <MobileBulkBar
          section={section}
          clipboard={clipboard}
          selectedFiles={selectedFiles}
          selectMode={selectMode}
          bulkBusy={bulkBusy}
          isMember={isMember}
          canWrite={canWriteHere}
          onPaste={() => void handlePasteInternal()}
          onClearClipboard={() => setClipboard(null)}
          onRestoreSelected={(targets) => void handleBulkRestore(targets)}
          onDeletePermanentSelected={(targets) => setDeleteConfirmFiles(targets)}
          onToggleStarSelected={async (targets) => {
            const shouldStar = targets.some((f) => !f.starred);
            await Promise.all(targets.map((f) => api.updateFile(accId, f.id, { starred: shouldStar })));
            refreshData();
            showToast(shouldStar ? `Starred ${targets.length} items` : `Unstarred ${targets.length} items`);
          }}
          onNativeShareSelected={(targets) => void handleNativeShare(targets)}
          onCopySelected={handleCopyFiles}
          onCompressSelected={(targets) => setCompressFiles(targets)}
          onMoveSelected={(targets) => setMoveFiles(targets)}
          onBatchRenameSelected={(targets) => setBatchRenameFiles(targets)}
          onTagSelected={(targets) => setTagFiles(targets)}
          onTrashSelected={requestTrashFiles}
          onInspectSingle={(f) => {
            setSelectMode(false);
            setSelectedIds(new Set([f.id]));
            setLastSelectedId(f.id);
            setMobileSheetOpen(true);
          }}
          onClearSelection={clearSelection}
        />
      )}

      <TransferMiniPill
        transfers={mergedTransfers}
        batchProgress={batchProgress}
        preparing={preparing}
        hidden={
          section === 'transfers' ||
          selectMode ||
          Boolean(clipboard) ||
          mobileSheetOpen ||
          sidebarOpen ||
          Boolean(previewFile) ||
          scannerOpen ||
          newFolderOpen ||
          newTagOpen ||
          memberPasskeyOpen ||
          Boolean(renameFile) ||
          batchRenameFiles.length > 0 ||
          moveFiles.length > 0 ||
          compressFiles.length > 0 ||
          trashConfirmFiles.length > 0 ||
          deleteConfirmFiles.length > 0 ||
          Boolean(shareFile) ||
          tagFiles.length > 0 ||
          Boolean(organizeTarget) ||
          Boolean(vaultModal) ||
          Boolean(pendingConflict)
        }
        onOpenTransfers={() => handleSelectSection('transfers')}
        onCancel={(id) => void handleCancelAnyTransfer(id)}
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
    </div>
  );
}
