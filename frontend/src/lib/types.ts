export type ThemeMode = 'light' | 'dark' | 'system';
export type AccentColor = 'blue' | 'indigo' | 'purple' | 'pink' | 'orange' | 'green' | 'graphite';
export type ViewMode = 'grid' | 'list';
export type Section = 'drive' | 'photos' | 'dashboard' | 'transfers' | 'recent' | 'starred' | 'shares' | 'trash';
export type SettingsTab = 'general' | 'storage' | 'family' | 'security' | 'about';
export type FileTypeFilter = 'all' | 'image' | 'video' | 'audio' | 'pdf' | 'code' | 'doc' | 'archive';

export interface OwnerProfile {
  email: string;
  displayName: string;
}

export interface MemberProfile {
  id: number;
  accountId: number;
  displayName: string;
  accentColor?: AccentColor;
  homeFolderId: string;
  homeFolderName?: string;
  writableFolderIds: string[];
  writableFolderNames?: string[];
  accessMode: 'sandbox' | 'readonly';
  canTrashOwn: boolean;
  active: boolean;
  createdAt: string;
  lastLoginAt?: string | null;
}

export interface AuthStatus {
  setupRequired: boolean;
  authenticated: boolean;
  role?: 'owner' | 'member' | '';
  accentColor?: AccentColor;
  vaultUnlocked: boolean;
  passkeyCount: number;
  googleOAuthConfigured: boolean;
  syncMode: 'poll' | 'webhook';
  owner?: OwnerProfile;
  member?: MemberProfile;
}

export interface PasskeyRecord {
  id: number;
  name: string;
  createdAt: string;
  lastUsedAt?: string | null;
}

export interface Account {
  id: number;
  provider: string;
  email: string;
  displayName: string;
  avatarUrl: string;
  rootFolderId: string;
  syncStatus: 'idle' | 'syncing' | 'error';
  lastSyncError?: string;
  indexedCount: number;
  storageUsed: number;
  storageLimit: number;
  lastFullSyncAt?: string | null;
  lastDeltaSyncAt?: string | null;
  autoCleanTrashDays?: number;
}

export interface ActiveSessionRecord {
  id: string;
  role: string;
  memberId?: number | null;
  actorLabel: string;
  deviceLabel: string;
  ipAddress: string;
  createdAt: string;
  lastSeenAt: string;
  expiresAt: string;
}

export interface SecurityAuditLog {
  id: number;
  actor: string;
  action: string;
  target: string;
  ipAddress: string;
  createdAt: string;
}

export interface Tag {
  id: number;
  accountId: number;
  name: string;
  color: string;
  fileCount?: number;
}

export interface FileRecord {
  id: string;
  accountId: number;
  name: string;
  mimeType: string;
  fileType: string;
  isFolder: boolean;
  parentId: string;
  parentName?: string;
  size: number;
  itemCount?: number;
  starred: boolean;
  trashed: boolean;
  shared: boolean;
  ownedByMe: boolean;
  canRename: boolean;
  canMove: boolean;
  canTrash: boolean;
  canDelete: boolean;
  protected: boolean;
  modifiedTime?: string | null;
  createdTime?: string | null;
  latitude?: number;
  longitude?: number;
  placeName?: string;
  webViewLink: string;
  thumbnailLink: string;
  md5Checksum: string;
  tags?: Tag[];
}

export interface Breadcrumb {
  id: string;
  name: string;
  isFolder: boolean;
  fileType?: string;
}

export interface FolderCounts {
  all: number;
  photos: number;
  recent: number;
  starred: number;
  shares: number;
  trash: number;
}

export interface FaceBox {
  x: number;
  y: number;
  w: number;
  h: number;
}

export interface PersonCluster {
  id: number;
  name: string;
  coverFileId: string;
  faceBox?: FaceBox | null;
  photoCount: number;
  fileIds: string[];
}

export interface PersonPairSuggestion {
  clusterA: number;
  clusterB: number;
  distance: number;
}

export interface PeopleSummary {
  people: PersonCluster[];
  suggestions?: PersonPairSuggestion[];
  scannedFileIds: string[];
}

export interface ShareLink {
  id: number;
  accountId: number;
  slug: string;
  fileId: string;
  fileName?: string;
  fileMimeType?: string;
  fileSize?: number;
  isFolder?: boolean;
  hasPassword: boolean;
  expiresAt?: string | null;
  downloadCount: number;
  createdAt: string;
}

export interface PublicShareMeta {
  slug: string;
  fileName: string;
  fileMimeType: string;
  fileSize: number;
  isFolder: boolean;
  requiresPassword: boolean;
  unlocked: boolean;
  expiresAt?: string | null;
  downloadCount: number;
  currentFolderId?: string;
  items?: FileRecord[];
  breadcrumbs?: Breadcrumb[];
}

export interface DocBlock {
  type: 'heading' | 'paragraph' | 'table';
  text?: string;
  rows?: string[][];
}

export interface SheetData {
  name: string;
  rows: string[][];
  truncated?: boolean;
}

export interface SlideData {
  index: number;
  title: string;
  lines: string[];
}

export interface DocumentPreview {
  kind: 'docx' | 'xlsx' | 'csv' | 'pptx';
  fileName: string;
  blocks?: DocBlock[];
  sheets?: SheetData[];
  slides?: SlideData[];
}

export interface ArchiveEntry {
  path: string;
  isDir: boolean;
  size: number;
  compressedSize?: number;
  modifiedTime?: string | null;
}

export interface ArchiveInspectResult {
  fileName: string;
  format: string;
  totalFiles: number;
  totalDirs: number;
  totalSize: number;
  truncated?: boolean;
  entries: ArchiveEntry[];
}

export interface TypeBreakdown {
  fileType: string;
  count: number;
  bytes: number;
}

export interface FolderUsage {
  id: string;
  name: string;
  fileCount: number;
  totalBytes: number;
  protected: boolean;
}

export interface DuplicateGroup {
  md5: string;
  size: number;
  count: number;
  wastedBytes: number;
  files: FileRecord[];
}

export interface BurstGroup {
  key: string;
  startTime: string;
  count: number;
  totalBytes: number;
  wastedBytes: number;
  files: FileRecord[];
}

export interface MonthlyBucket {
  month: string;
  count: number;
  bytes: number;
}

export interface AnalyticsOverview {
  storageUsed: number;
  storageLimit: number;
  indexedBytes: number;
  totalFiles: number;
  totalFolders: number;
  starredCount: number;
  trashCount: number;
  trashBytes: number;
  protectedFoldersCount: number;
  shareLinksCount: number;
  totalShareDownloads: number;
  duplicateWastedBytes: number;
  duplicateGroupsCount: number;
  duplicateExtraCount?: number;
  burstGroupsCount?: number;
  burstExtraCount?: number;
  burstWastedBytes?: number;
  oldScreenshotsCount?: number;
  oldScreenshotsBytes?: number;
  autoCleanTrashDays?: number;
}

export interface TransferItem {
  id: string;
  direction: 'upload' | 'download';
  name: string;
  progress: number;
  transferredBytes: number;
  totalBytes: number;
  speedBps?: number;
  status: 'waiting' | 'active' | 'resuming' | 'paused' | 'done' | 'error' | 'skipped';
  uploadId?: string;
  error?: string;
  source?: 'shortcut';
  folderName?: string;
  createdAt: number;
  finishedAt?: number;
}

export interface UploadConflict {
  index: number;
  relativeDir: string;
  name: string;
  existingFileId: string;
  existingSize: number;
  sameSize: boolean;
}

export type ConflictResolution = 'skip' | 'replace' | 'keep_both';

export interface OrganizerConfig {
  configured: boolean;
  model: string;
  endpoint: string;
}

export interface OrganizeMove {
  fileId: string;
  fileName: string;
  fileType: string;
  targetFolder: string;
  reason?: string;
}

export interface OrganizePlan {
  folderId: string;
  folderName: string;
  totalScanned: number;
  createFolders: string[];
  moves: OrganizeMove[];
}

export interface OrganizeApplyResult {
  createdFolders: number;
  moved: number;
  failed: number;
  lastError?: string;
}

export interface AnalyticsReport {
  overview: AnalyticsOverview;
  byType: TypeBreakdown[];
  largestFiles: FileRecord[];
  topFolders: FolderUsage[];
  duplicates: DuplicateGroup[];
  bursts?: BurstGroup[];
  oldScreenshots?: FileRecord[];
  monthlyActivity: MonthlyBucket[];
  topShares: ShareLink[];
}
