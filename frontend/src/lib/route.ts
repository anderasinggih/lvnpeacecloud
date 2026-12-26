import type { FileTypeFilter, Section, SettingsTab } from './types';

export interface AppRoute {
  isSettings: boolean;
  settingsTab?: SettingsTab;
  burstKey?: string;
  section: Section;
  folderId: string;
  activeTagId: number | null;
  fileType: FileTypeFilter;
  search: string;
}

const VALID_TYPES = new Set<FileTypeFilter>(['all', 'image', 'video', 'audio', 'pdf', 'code', 'doc', 'archive']);
const VALID_SETTINGS_TABS = new Set<SettingsTab>(['general', 'storage', 'family', 'security', 'about']);

function parseSettingsTab(seg?: string): SettingsTab {
  if (!seg) return 'general';
  const norm = seg.toLowerCase();
  if (norm === 'preferences') return 'general';
  if (VALID_SETTINGS_TABS.has(norm as SettingsTab)) return norm as SettingsTab;
  return 'general';
}

export function parseRoute(pathname: string, searchStr: string): AppRoute {
  const cleanPath = pathname.replace(/\/+$/, '') || '/';
  const params = new URLSearchParams(searchStr);

  const rawType = (params.get('type') || 'all') as FileTypeFilter;
  const fileType: FileTypeFilter = VALID_TYPES.has(rawType) ? rawType : 'all';
  const search = params.get('q') || '';

  if (cleanPath === '/settings' || cleanPath.startsWith('/settings/')) {
    const seg = cleanPath.startsWith('/settings/') ? cleanPath.slice('/settings/'.length).split('/')[0] : '';
    return {
      isSettings: true,
      settingsTab: parseSettingsTab(seg),
      section: 'drive',
      folderId: 'root',
      activeTagId: null,
      fileType: 'all',
      search: '',
    };
  }

  const burstMatch = cleanPath.match(/^\/burst\/([^/]+)$/);
  if (burstMatch) {
    return {
      isSettings: false,
      settingsTab: 'general',
      burstKey: decodeURIComponent(burstMatch[1]),
      section: 'dashboard',
      folderId: 'root',
      activeTagId: null,
      fileType: 'all',
      search: '',
    };
  }

  const folderMatch = cleanPath.match(/^\/folder\/([^/]+)$/);
  if (folderMatch) {
    return {
      isSettings: false,
      settingsTab: 'general',
      section: 'drive',
      folderId: decodeURIComponent(folderMatch[1]),
      activeTagId: null,
      fileType,
      search,
    };
  }

  const tagMatch = cleanPath.match(/^\/tag\/(\d+)$/);
  if (tagMatch) {
    return {
      isSettings: false,
      settingsTab: 'general',
      section: 'drive',
      folderId: 'root',
      activeTagId: Number(tagMatch[1]),
      fileType,
      search,
    };
  }

  if (
    cleanPath === '/photos' ||
    cleanPath === '/dashboard' ||
    cleanPath === '/transfers' ||
    cleanPath === '/recent' ||
    cleanPath === '/starred' ||
    cleanPath === '/shares' ||
    cleanPath === '/trash'
  ) {
    return {
      isSettings: false,
      settingsTab: 'general',
      section: cleanPath.slice(1) as Section,
      folderId: 'root',
      activeTagId: null,
      fileType,
      search,
    };
  }

  return {
    isSettings: false,
    settingsTab: 'general',
    section: 'drive',
    folderId: 'root',
    activeTagId: null,
    fileType,
    search,
  };
}

export function buildRouteUrl(route: AppRoute): string {
  if (route.isSettings) return `/settings/${route.settingsTab || 'general'}`;
  if (route.burstKey) return `/burst/${encodeURIComponent(route.burstKey)}`;

  let path = '/';
  if (route.activeTagId) {
    path = `/tag/${route.activeTagId}`;
  } else if (route.section !== 'drive') {
    path = `/${route.section}`;
  } else if (route.folderId && route.folderId !== 'root') {
    path = `/folder/${encodeURIComponent(route.folderId)}`;
  }

  const params = new URLSearchParams();
  if (route.fileType && route.fileType !== 'all') {
    params.set('type', route.fileType);
  }
  if (route.search.trim()) {
    params.set('q', route.search);
  }

  const qs = params.toString();
  return qs ? `${path}?${qs}` : path;
}
