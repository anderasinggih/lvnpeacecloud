import type { FileTypeFilter, Section } from './types';

export interface AppRoute {
  isSettings: boolean;
  section: Section;
  folderId: string;
  activeTagId: number | null;
  fileType: FileTypeFilter;
  search: string;
}

const VALID_TYPES = new Set<FileTypeFilter>(['all', 'image', 'video', 'audio', 'pdf', 'code', 'doc', 'archive']);

export function parseRoute(pathname: string, searchStr: string): AppRoute {
  const cleanPath = pathname.replace(/\/+$/, '') || '/';
  const params = new URLSearchParams(searchStr);

  const rawType = (params.get('type') || 'all') as FileTypeFilter;
  const fileType: FileTypeFilter = VALID_TYPES.has(rawType) ? rawType : 'all';
  const search = params.get('q') || '';

  if (cleanPath === '/settings' || cleanPath.startsWith('/settings/')) {
    return {
      isSettings: true,
      section: 'drive',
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
      section: cleanPath.slice(1) as Section,
      folderId: 'root',
      activeTagId: null,
      fileType,
      search,
    };
  }

  return {
    isSettings: false,
    section: 'drive',
    folderId: 'root',
    activeTagId: null,
    fileType,
    search,
  };
}

export function buildRouteUrl(route: AppRoute): string {
  if (route.isSettings) return '/settings';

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
