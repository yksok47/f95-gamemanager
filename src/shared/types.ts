import type { DownloadProviderId } from './download-providers'

export type AuthSession = {
  loggedIn: boolean
  userId: string | null
  username: string | null
}

export type CatalogSort = 'date' | 'likes' | 'views' | 'title' | 'rating'
export type CatalogCategory = 'games' | 'comics' | 'animations' | 'assets'
export type MatchMode = 'or' | 'and'
export type FilterChipState = 'off' | 'include' | 'exclude'

export type QuickFilterSnapshot = {
  prefixState: Record<number, FilterChipState>
  tagState: Record<number, FilterChipState>
  tagType: MatchMode
  creator: string
  favoritesFilter: FilterChipState
  hatedFilter: FilterChipState
}

export type QuickFilter = {
  id: string
  name: string
  snapshot: QuickFilterSnapshot
}

export type CatalogQuery = {
  page?: number
  rows?: number
  sort?: CatalogSort
  category?: CatalogCategory
  search?: string
  prefixes?: number[]
  excludePrefixes?: number[]
  prefixType?: MatchMode
  tags?: number[]
  excludeTags?: number[]
  tagType?: MatchMode
  creator?: string
  /** Browse catalog hides ignored threads; lookup must show them to load metadata. */
  ignored?: 'hide' | 'show'
}

export type CatalogLookupQuery = {
  threadId: number
  title: string
  creator?: string
}

export type CatalogGame = {
  threadId: number
  title: string
  creator: string
  version: string
  views: number
  likes: number
  rating: number
  coverUrl: string | null
  updatedAt: string
  timestamp: number
  isNew: boolean
  threadUrl: string
  prefixes: number[]
  tags: number[]
  screens: string[]
  engine?: string
}

export type CatalogPage = {
  games: CatalogGame[]
  page: number
  totalPages: number
  totalGames: number
}

export type PrefixGroup = 'status' | 'engine' | 'other'

export type CatalogPrefix = {
  id: number
  name: string
  group: PrefixGroup
}

export type CatalogTag = {
  id: number
  name: string
}

export type CatalogFilters = {
  prefixes: CatalogPrefix[]
  tags: CatalogTag[]
}

export type LoginPayload = {
  username: string
  password: string
}

export type TwoStepProviderOption = {
  id: string
  label: string
}

export type TwoStepChallenge = {
  provider: string
  prompt: string | null
  canTrust: boolean
  providers: TwoStepProviderOption[]
  error: string | null
}

export type TwoStepPayload = {
  code: string
  trust: boolean
}

export type LoginResult =
  | { status: 'ok'; session: AuthSession }
  | { status: 'two_step'; challenge: TwoStepChallenge }

export type AuthChange =
  | LoginResult
  | { status: 'logged_out'; session: AuthSession }
  | { status: 'session'; session: AuthSession }

export type SubscriptionSource = 'manual' | 'watched' | 'bookmark'
export type GameRarity = 'infamous' | 'regular' | 'rare' | 'epic' | 'legendary'
export type TagTier = 'bronze' | 'silver' | 'gold'

export const GAME_RARITIES: GameRarity[] = ['infamous', 'regular', 'rare', 'epic', 'legendary']
export const TAG_TIERS: TagTier[] = ['gold', 'silver', 'bronze']
/** Max ranked tags allowed in one gold/silver/bronze group. */
export const TAGS_PER_TIER_LIMIT = 10
/** F95 only honors this many include or exclude tags per request. */
export const TAG_QUERY_LIMIT = 10
/** Titles fetched per catalog page. SAM caps at 90. */
export const CATALOG_PAGE_SIZES = [15, 30, 45, 60, 75, 90] as const
export type CatalogPageSize = (typeof CATALOG_PAGE_SIZES)[number]
export const DEFAULT_CATALOG_PAGE_SIZE: CatalogPageSize = 60

export function isCatalogPageSize(value: unknown): value is CatalogPageSize {
  return typeof value === 'number' && (CATALOG_PAGE_SIZES as readonly number[]).includes(value)
}

export const GAME_DETAILS_TABS = [
  'overview',
  'downloads',
  'files',
  'reviews',
  'posts',
  'gallery',
  'about',
  'changelog',
  'saves',
  'userNotes',
  'renpy'
] as const
export type GameDetailsTab = (typeof GAME_DETAILS_TABS)[number]
export const DEFAULT_GAME_DETAILS_TAB: GameDetailsTab = 'overview'

export function isGameDetailsTab(value: unknown): value is GameDetailsTab {
  return typeof value === 'string' && (GAME_DETAILS_TABS as readonly string[]).includes(value)
}

export function normalizeGameDetailsTab(value: unknown): GameDetailsTab {
  return isGameDetailsTab(value) ? value : DEFAULT_GAME_DETAILS_TAB
}

export const RARITY_RANK: Record<GameRarity, number> = {
  infamous: 0,
  regular: 1,
  rare: 2,
  epic: 3,
  legendary: 4
}

export const TAG_TIER_RANK: Record<TagTier, number> = {
  bronze: 1,
  silver: 2,
  gold: 3
}

export type FavoriteTag = {
  id: number
  name: string
  tier: TagTier
}

export type HatedTag = {
  id: number
  name: string
}

/** How many newest slot saves to keep in the cloud per game. 0 = unlimited. */
export const CLOUD_SAVE_KEEP_COUNTS = [1, 3, 6, 10, 0] as const
export type CloudSaveKeepCount = (typeof CLOUD_SAVE_KEEP_COUNTS)[number]
export const DEFAULT_CLOUD_SAVE_KEEP_COUNT: CloudSaveKeepCount = 3

export function isCloudSaveKeepCount(value: unknown): value is CloudSaveKeepCount {
  return typeof value === 'number' && (CLOUD_SAVE_KEEP_COUNTS as readonly number[]).includes(value)
}

export type CloudSaveAccount = {
  signedIn: boolean
  email: string | null
}

export type CloudSaveSyncStatus = {
  running: boolean
  phase: 'idle' | 'signing-in' | 'syncing'
  currentTitle: string | null
  signInUrl: string | null
  gamesDone: number
  gamesTotal: number
  uploaded: number
  downloaded: number
  lastError: string | null
  lastRunAt: number | null
  cancelled: boolean
}

export type CloudSaveRemoteFile = {
  name: string
  size: number
  modifiedAt: number
  folderKey: string
  hash: string
  /** True when this cloud file’s hash (or name) is present on this PC. */
  presentLocally: boolean
}

export type CloudSaveGameSummary = {
  threadId: number
  title: string
  saveCount: number
  bytes: number
  updatedAt: number | null
}

export type CloudSaveGameDetail = {
  threadId: number
  title: string
  files: CloudSaveRemoteFile[]
  /** Local filenames whose content hash matches a cloud save. */
  syncedNames: string[]
}

export type CloudUserDataSyncStatus = {
  running: boolean
  lastError: string | null
  lastRunAt: number | null
  lastRevision: number | null
  pending: boolean
}

export type AppSettings = {
  favoriteTags: FavoriteTag[]
  hatedTags: HatedTag[]
  downloadsDir: string
  libraryDir: string
  /** Extra archive folders to import from. New downloads still go to downloadsDir. */
  extraArchiveDirs: string[]
  /** Extra installed-game folders to import from. New installs still go to libraryDir. */
  extraLibraryDirs: string[]
  /** OFF by default. When on, seed all local packages via WebTorrent (main). */
  p2pEnabled: boolean
  /** Metadata REST base (no trailing slash). Hardcoded; override via METADATA_BASE_URL. */
  metadataBaseUrl: string
  /** WebSocket tracker (wss:// preferred). Hardcoded; override via TRACKER_WEBRTC_URL. */
  trackerWebRtcUrl: string
  /** P2P upload cap in KB/s. 0 = unlimited. */
  p2pUploadLimitKBps: number
  /** Titles loaded per catalog page. */
  catalogPageSize: CatalogPageSize
  detailsDefaultTab: GameDetailsTab
  /** OFF by default. Sync saves to Google Drive when signed in. */
  cloudSavesEnabled: boolean
  /** Newest slot saves per game to keep in Drive. 0 = unlimited. */
  cloudSaveKeepCount: CloudSaveKeepCount
  /** Auto and quick saves are synced even when they exceed the slot limit. */
  cloudSaveIncludeAutoQuick: boolean
  /**
   * OFF by default. Sync followed games, ratings, notes, playtime, and portable
   * preferences through Google Drive when signed in. Paths and installed files stay local.
   */
  cloudUserDataEnabled: boolean
  /** Named catalog filter shortcuts. Synced with portable user data. */
  quickFilters: QuickFilter[]
  /** File hosts best-first; the Download button uses the highest one a post offers. */
  downloadProviderOrder: DownloadProviderId[]
  autoApproveDownloads: boolean
  autoInstallDownloads: boolean
  sandboxieEnabled: boolean
  sandboxieDir: string
  sandboxieBox: string
}

export const DEFAULT_SANDBOXIE_DIR = 'C:\\Program Files\\Sandboxie-Plus'
export const DEFAULT_SANDBOXIE_BOX = 'DefaultBox'

export function normalizeSandboxieBox(value: unknown): string {
  const name = typeof value === 'string' ? value.trim().replace(/[^A-Za-z0-9_]/g, '').slice(0, 32) : ''
  return name || DEFAULT_SANDBOXIE_BOX
}

export type RequestLogService = 'f95zone' | 'metadata' | 'tracker'

export type RequestLogEntry = {
  id: number
  at: number
  service: RequestLogService
  method: string
  url: string
  ok: boolean
  status?: number
  durationMs?: number
  error?: string
}

export type RequestLogHeader = {
  name: string
  value: string
}

export type RequestLogBody = {
  text: string
  size: number
  truncated: boolean
}

export type RequestLogDetail = RequestLogEntry & {
  note?: string
  requestHeaders: RequestLogHeader[]
  requestBody: RequestLogBody | null
  responseHeaders: RequestLogHeader[]
  responseBody: RequestLogBody | null
}

export type DownloadStatus = 'progressing' | 'paused' | 'completed' | 'cancelled' | 'interrupted'

/** Prefill for approve-tags from a parsed F95 download entry (numeric wire enums). */
export type PackageTagHint = {
  os: number[]
  contentKind: number
  version: string
}

/** Normalize a stored / wire package-tag payload; returns undefined when contentKind is missing. */
export function asPackageTagHint(value: unknown): PackageTagHint | undefined {
  if (!value || typeof value !== 'object') return undefined
  const raw = value as Partial<PackageTagHint>
  const contentKind = Number(raw.contentKind)
  if (!Number.isFinite(contentKind)) return undefined
  const os = Array.isArray(raw.os)
    ? raw.os.map((n) => Number(n)).filter((n) => Number.isFinite(n))
    : []
  return {
    os,
    contentKind,
    version: typeof raw.version === 'string' ? raw.version : ''
  }
}

export type DownloadLibraryStatus = 'hashing' | 'pendingReview' | 'indexed' | 'error'

export type DownloadRecord = {
  id: string
  filename: string
  url: string
  savePath: string
  receivedBytes: number
  totalBytes: number
  status: DownloadStatus
  paused: boolean
  canResume: boolean
  bytesPerSecond: number
  error?: string
  startedAt: number
  updatedAt: number
  /** When the transfer reached a finished status (completed / cancelled / interrupted). */
  finishedAt?: number
  gameThreadId?: number
  gameTitle?: string
  gameVersion?: string
  gameCreator?: string
  gameCoverUrl?: string | null
  gameEngine?: string
  hash?: string
  libraryStatus?: DownloadLibraryStatus
  /** From the F95 download link that started this transfer — used when metadata API has nothing. */
  packageHint?: PackageTagHint
  /** F95 download link that started this transfer, then its mirrors (same content). */
  sourceLinks?: string[]
}

/** Options for opening a download or provider link from the app. */
export type ShellOpenOptions = {
  download?: boolean
  /** Skip host connectors and load the page in the in-app browser. */
  skipConnector?: boolean
}

/** Result of opening a download or provider link from the app. */
export type ShellOpenResult = {
  downloaded: boolean
}

export type F95GateCountdownState = 'counting' | 'paused' | 'generating' | 'waiting' | 'done'

export type F95GateCountdown = {
  url: string
  state: F95GateCountdownState
  seconds: number | null
}

export type GameFileContext = {
  threadId: number
  title: string
  version: string
  engine?: string
  creator?: string
  coverUrl?: string | null
  rating?: number
  likes?: number
  views?: number
  threadUrl?: string
  prefixes?: number[]
  tags?: number[]
  timestamp?: number
  updatedAt?: string
  screens?: string[]
  /** OS / content kind / version inferred from the clicked download entry. */
  packageHint?: PackageTagHint
  /** Clicked F95 download link first, then the other mirrors of the same file. */
  sourceLinks?: string[]
}

/** Ren'Py overlays applied into an installed game `/game` folder. */
export type RenpyOverlayKind = 'patch' | 'uncensor' | 'mod' | 'walkthrough'

export function isRenpyOverlayKind(kind: unknown): kind is RenpyOverlayKind {
  return kind === 'patch' || kind === 'uncensor' || kind === 'mod' || kind === 'walkthrough'
}

export type InstalledPatchRef = {
  patchId: string
  hash: string
  filename: string
  installedAt: number
  /** Folder name under `game/.uninstall/` holding instructions + backups. */
  uninstallSlot?: string
  /** Overlay kind recorded at install time (older rows may omit this). */
  kind?: RenpyOverlayKind
}

export type GameLibraryFile = {
  id: string
  threadId: number
  title: string
  version: string
  engine: string
  filename: string
  archivePath: string
  hash: string
  size: number
  downloadedAt: number
  installPath: string | null
  installedAt: number | null
  executablePath: string | null
  lastPlayedAt: number | null
  playtimeMs: number
  playing?: boolean
  hasArchive: boolean
  isInstalled: boolean
  installPercent: number | null
  /** True while the extracted folder is being deleted. */
  uninstalling?: boolean
  installError?: string
  creator?: string
  coverUrl?: string | null
  rating?: number
  likes?: number
  views?: number
  threadUrl?: string
  prefixes?: number[]
  tags?: number[]
  timestamp?: number
  updatedAt?: string
  /** Folder name under %APPDATA%/RenPy (or absolute path), or null when saves live in game/saves. */
  renpySaveDirectory?: string | null
  /**
   * Ren'Py overlays (patch / uncensor / mod / walkthrough) applied into this installed game version.
   * Cleared when the game is uninstalled.
   */
  installedPatches?: InstalledPatchRef[]
  /**
   * Whether this Ren'Py overlay (patch, uncensor, mod, or walkthrough) has a supported
   * .rpy/.rpyc/.rpa or game-folder layout. Undefined until probed; false hides Install.
   */
  uncensorInstallable?: boolean
  /**
   * Whether this walkthrough is a viewable document (pdf/txt/doc) or an archive that
   * contains one. Undefined until probed; false hides Open.
   */
  documentOpenable?: boolean
  screens?: string[]
  /** OS / content kind / version chosen when the file was approved, or later edited. */
  packageTags?: PackageTagHint
}

export type LibraryStorageKind = 'archive' | 'install' | 'saves'

export type LibraryStorageItem = {
  id: string
  kind: LibraryStorageKind
  threadId: number
  title: string
  creator: string
  version: string
  filename: string
  coverUrl: string | null
  engine: string
  bytes: number
  fileId: string | null
  hasArchive: boolean
  isInstalled: boolean
  /** Absolute path to the save folder, when this row is a save entry. */
  savePath?: string | null
  /** Directory name under the engine saves root (or a short label). */
  saveFolderName?: string | null
  /** Absolute path of an installed game folder. */
  installPath?: string | null
  /** Canonical `{libraryDir}/{title}/{version}` path for this install. */
  expectedInstallPath?: string | null
  /** Installed folder is not at the canonical title/version location. */
  layoutMismatch?: boolean
  inLibrary?: boolean
  inFollowed?: boolean
  /** We know which game this folder belongs to (live match or stored). */
  identified?: boolean
  /** Identify was tried and did not find a unique game. */
  identifyFailed?: boolean
  /** Archive or install from a library folder, waiting for review. */
  pendingImport?: boolean
  /** Absolute path of a pending import (archive file or install folder). */
  importPath?: string | null
  /** Guessed OS / content kind / version for a pending import. */
  packageTags?: PackageTagHint
}

export type LibraryImportKind = 'archive' | 'install'

export type LibraryImportGameGuess = {
  threadId: number
  title: string
  coverUrl: string | null
  creator?: string
  engine?: string
  version?: string
  rating?: number
  likes?: number
  views?: number
  threadUrl?: string
  prefixes?: number[]
  tags?: number[]
  timestamp?: number
  updatedAt?: string
  screens?: string[]
}

export type LibraryImportCandidate = {
  id: string
  kind: LibraryImportKind
  path: string
  filename: string
  bytes: number
  guessedTitle: string
  guessedEngine: string
  packageTags: PackageTagHint
  guess: LibraryImportGameGuess | null
}

export type LibraryImportScanResult = {
  found: number
  pending: number
  truncated: boolean
}

/** Remembered save-folder → thread mapping, including catalog snapshot for library tiles. */
export type IdentifiedSaveFolder = {
  title: string
  threadId: number
  coverUrl: string | null
  savePath: string
  folderName: string
  identifiedAt: number
  creator?: string
  engine?: string
  version?: string
  rating?: number
  likes?: number
  views?: number
  threadUrl?: string
  prefixes?: number[]
  tags?: number[]
  timestamp?: number
  updatedAt?: string
  screens?: string[]
}

export type SaveFolderPeekShot = {
  label: string
  page: string
  saveName?: string
  thumbnailUrl: string
  modifiedAt: number
}

export type LibraryStorageGame = {
  threadId: number
  title: string
  creator: string
  coverUrl: string | null
  engine: string
  archiveBytes: number
  installBytes: number
  saveBytes: number
  totalBytes: number
  archiveIds: string[]
  installIds: string[]
  saveFileId: string | null
  savePath?: string | null
}

export type LibraryStorageStats = {
  archiveBytes: number
  installBytes: number
  saveBytes: number
  totalBytes: number
  games: LibraryStorageGame[]
  items: LibraryStorageItem[]
}

export type LibraryStorageScan = {
  scanning: boolean
  scannedAt: number | null
  error: string | null
  stats: LibraryStorageStats | null
}

export type PlaySessionStatus = {
  fileId: string
  threadId: number
  pid: number
  startedAt: number
  elapsedMs: number
}

export type UnRenAction = 'extract' | 'extract-all' | 'decompile'

export type UnRenExtractMode = 'scripts' | 'all'

export type UnRenStatusAction = UnRenAction | 'locate' | 'delete-archives' | 'delete-compiled'

export type RenpyToolId =
  | 'console'
  | 'quick'
  | 'skip'
  | 'rollback'
  | 'transitions'
  | 'after-choices'
  | 'fullscreen'
  | 'save-naming'

export type RenpySaveKind = 'slot' | 'auto' | 'quick' | 'persistent' | 'other'

export type RenpySaveFile = {
  name: string
  label: string
  path: string
  size: number
  modifiedAt: number
  kind: RenpySaveKind
  page: string
  slot: number | null
  saveName?: string
  gameVersion?: string
  renpyVersion?: string
  savedAt?: number
  thumbnailUrl?: string
}

/** Pickle kinds from the Ren'Py save log (protocol 2–5). */
export type RenpySaveEditKind =
  | 'bool'
  | 'BININT1'
  | 'BININT2'
  | 'BININT'
  | 'SHORT_BINUNICODE'
  | 'BINUNICODE'
  | 'BINUNICODE8'

export type RenpySaveEditGroupKind = 'list' | 'object' | 'dict' | 'tuple'

export type RenpySaveEditVar = {
  name: string
  displayName: string
  type: string
  value: boolean | number | string | null
  pos: number
  editable: boolean
  kind: RenpySaveEditKind | null
  min?: number
  max?: number
  group?: string
  groupKind?: RenpySaveEditGroupKind
  field?: string
  itemIndex?: number
  itemStart?: number
  itemEnd?: number
  insertPos?: number
  pending?: boolean
}

export type RenpySaveEditPatch =
  | {
      op?: 'set'
      pos: number
      kind: RenpySaveEditKind
      value: boolean | number | string
    }
  | {
      op: 'listRemove'
      start: number
      end: number
    }
  | {
      op: 'listInsert'
      at: number
      start: number
      end: number
    }

export type RenpySaveEditorData = {
  path: string
  name: string
  variables: RenpySaveEditVar[]
}

export type RenpyArchiveFile = {
  name: string
  path: string
  size: number
}

export type RenpyScriptStatus = {
  gameRoot: string
  gameDir: string
  pythonPath: string | null
  rpaCount: number
  rpaBytes: number
  rpaFiles: RenpyArchiveFile[]
  rpycCount: number
  rpyCount: number
  rpycWithoutRpy: number
  optionsRpy: boolean
  optionsRpyc: boolean
  packed: boolean
  unpacked: boolean
  compiled: boolean
  alreadyUnpacked: boolean
  alreadyDecompiled: boolean
  needsUnpack: boolean
  needsDecompile: boolean
}

export type RenpyTrackedFiles = {
  extract: number
  decompile: number
  extractLocked: boolean
  decompileLocked: boolean
  extractMode: UnRenExtractMode | null
}

export type RenpyLastRun = {
  action: UnRenStatusAction
  startedAt: number
  finishedAt: number | null
  ok: boolean
  cancelled?: boolean
  summary: string
  log: string
  error: string | null
  done: number
  total: number
  skipped: number
  failed: number
}

export type RenpySaveLocation = {
  savePath: string
  folderName: string
}

export type RenpyInfoScope = 'saves' | 'scripts' | 'options' | 'full'

export type RenpyInfo = {
  fileId: string
  gameRoot: string | null
  saveDirectory: string | null
  savePath: string | null
  savePathExists: boolean
  saveFolderBytes: number
  /** Identified / assigned save folders for this game, active path first. */
  saveLocations: RenpySaveLocation[]
  optionsFound: boolean
  /** When true, option toggles follow the global Ren'Py prefs (per-game overrides locked). */
  optionsGlobal: boolean
  tools: Record<RenpyToolId, boolean>
  saves: RenpySaveFile[]
  scripts: RenpyScriptStatus | null
  lastRun: RenpyLastRun | null
  trackedFiles: RenpyTrackedFiles
  message?: string
}

export type RenpyStatus = {
  fileId: string
  running: boolean
  cancelling?: boolean
  action: UnRenStatusAction | null
  message: string
  log: string
  error: string | null
  done: number
  total: number
  percent: number | null
}

export type RpgMakerSaveKind = 'slot' | 'auto' | 'quick' | 'config' | 'global' | 'other'

export type RpgMakerSaveFile = {
  name: string
  label: string
  path: string
  size: number
  modifiedAt: number
  kind: RpgMakerSaveKind
  slot: number | null
}

export type RpgMakerInfo = {
  fileId: string
  threadId: number
  gameSavePath: string | null
  gameSavePathExists: boolean
  backupPath: string
  backupPathExists: boolean
  saveFolderBytes: number
  copiedToGame: number
  copiedToBackup: number
  saves: RpgMakerSaveFile[]
  message?: string
}

/** Compression used by the RPG Maker MV/MZ save we decoded. */
export type RpgMakerSaveCodec = 'json' | 'lz-mv' | 'lz-modern' | 'zlib' | 'deflate' | 'gzip'

export type RpgMakerSaveEditKind = 'Boolean' | 'Integer' | 'Number' | 'String' | 'Null'

export type RpgMakerSaveEditVar = {
  path: string[]
  displayName: string
  type: RpgMakerSaveEditKind
  value: boolean | number | string | null
  editable: boolean
}

export type RpgMakerSaveEditPatch = {
  path: string[]
  value: boolean | number | string
}

export type RpgMakerSaveEditorData = {
  path: string
  name: string
  codec: RpgMakerSaveCodec
  variables: RpgMakerSaveEditVar[]
}

export type HtmlGameSaveKey = {
  key: string
  size: number
  preview: string
}

export type HtmlGameInfo = {
  fileId: string
  threadId: number
  entryPath: string | null
  backupPath: string
  backupPathExists: boolean
  saveFolderBytes: number
  keys: HtmlGameSaveKey[]
  playing: boolean
  message?: string
}

/**
 * Per-version history for a game (survives uninstall/remove of that build).
 * Entries may be unplayed — e.g. versions discovered when refreshing metadata.
 */
export type VersionPlayStatus = 'unplayed' | 'played' | 'skipped'

export type VersionPlayStat = {
  version: string
  /** Other names that should count as this version (playtime is combined). */
  aliases?: string[]
  /** F95 / catalog release (or thread-update) time for this version, when known. */
  releasedAt: number
  lastPlayedAt: number
  playtimeMs: number
  /**
   * User-set attention state. When omitted, inferred from play activity.
   * Explicit `unplayed` can override recorded playtime (e.g. launched but unfinished).
   */
  status?: VersionPlayStatus
}

export type Subscription = {
  threadId: number
  title: string
  creator: string
  version: string
  coverUrl: string | null
  rating: number
  likes: number
  views: number
  updatedAt: string
  timestamp: number
  threadUrl: string
  source: SubscriptionSource
  addedAt: number
  rarity: GameRarity
  tags: number[]
  prefixes: number[]
  engine: string
  lastPlayedVersion: string
  lastPlayedAt: number
  playtimeMs: number
  /** Cumulative play stats keyed by version string. */
  playedVersions: VersionPlayStat[]
  checkedAt: number
  screens: string[]
  /** Hidden from the followed list unless the archive switch is on. */
  archived: boolean
}

/** Games the user currently intends to play (independent of follow). */
export type RosterGame = {
  threadId: number
  title: string
  creator: string
  version: string
  coverUrl: string | null
  rating: number
  likes: number
  views: number
  updatedAt: string
  timestamp: number
  threadUrl: string
  prefixes: number[]
  tags: number[]
  screens: string[]
  engine?: string
  addedAt: number
  /** Manual roster position. Lower values appear first. */
  order?: number
}

export type ImportResult = {
  source: Exclude<SubscriptionSource, 'manual'> | 'links'
  found: number
  added: number
  alreadyFollowed: number
}

export type F95CheckerImportResult = {
  found: number
  added: number
  merged: number
  skippedCustom: number
  notes: number
  rated: number
  installs: number
  missingInstalls: number
  libraryDirs: number
  archiveDirs: number
  favoriteTags: number
  hatedTags: number
  skippedTagHighlights: number
}

export type GameSummary = {
  threadId: number
  title: string
  creator: string
  version: string
  coverUrl: string | null
  rating: number
  likes?: number
  views?: number
  threadUrl: string
  updatedAt?: string
  timestamp?: number
  prefixes?: number[]
  tags?: number[]
  engine?: string
  screens?: string[]
  rarity?: GameRarity
  lastPlayedVersion?: string
  lastPlayedAt?: number
  playtimeMs?: number
  playedVersions?: VersionPlayStat[]
  checkedAt?: number
  archived?: boolean
}

export type FollowSyncMode = 'manual' | 'catchup'

export type FollowSyncStatus = {
  running: boolean
  lastRunAt: number | null
  lastError: string | null
  checked: number
  updated: number
  pending: number
  cancelled: boolean
  mode: FollowSyncMode | null
  page: number
  totalPages: number
}

export type ThreadField = {
  label: string
  value: string
}

export type ThreadLink = {
  label: string
  url: string
}

export type RelatedGame = {
  threadId: number
  title: string
  url: string
}

/** OS keys shared by F95 downloads UI and P2P metadata votes. */
export type OsKind =
  | 'win'
  | 'linux'
  | 'mac'
  | 'android'
  | 'ios'
  | 'web'
  | 'html'
  | 'joiplay'

/** @deprecated Prefer OsKind — same values. */
export type DownloadSystem = OsKind

export const OS_KIND_IDS = {
  win: 0,
  linux: 1,
  mac: 2,
  android: 3,
  ios: 4,
  web: 5,
  html: 6,
  joiplay: 7
} as const satisfies Record<OsKind, number>

export type OsKindId = (typeof OS_KIND_IDS)[OsKind]

export const OS_KIND_BY_ID: Record<OsKindId, OsKind> = {
  0: 'win',
  1: 'linux',
  2: 'mac',
  3: 'android',
  4: 'ios',
  5: 'web',
  6: 'html',
  7: 'joiplay'
}

export const OS_KIND_LABELS: Record<OsKind, string> = {
  win: 'Windows',
  linux: 'Linux',
  mac: 'Mac',
  android: 'Android',
  ios: 'iOS',
  web: 'Web',
  html: 'HTML',
  joiplay: 'JoiPlay'
}

export function osKindFromNavigator(platform: string, userAgent = ''): OsKind | null {
  const hay = `${platform} ${userAgent}`
  if (/Android/i.test(hay)) return 'android'
  if (/Win/i.test(platform) || /Windows/i.test(userAgent)) return 'win'
  if (/Mac/i.test(platform) || /Mac OS|Macintosh/i.test(userAgent)) return 'mac'
  if (/Linux/i.test(hay)) return 'linux'
  return null
}

export function downloadMatchesHostOs(systems: OsKind[], host: OsKind | null): boolean {
  if (!host || !systems.length) return false
  return systems.includes(host)
}

export function downloadHostPreference(systems: OsKind[], host: OsKind | null): number {
  if (!host) return 0
  if (systems.includes(host)) return 3
  if (systems.includes('web') || systems.includes('html')) return 2
  if (!systems.length) return 1
  return 0
}

/** Content kind keys shared by F95 downloads UI and P2P metadata votes. */
export type ContentKind =
  | 'other'
  | 'game'
  | 'update'
  | 'patch'
  | 'uncensor'
  | 'mod'
  | 'translation'
  | 'walkthrough'
  | 'cheat'
  | 'crack'
  | 'save'
  | 'dlc'
  | 'extra'

/** @deprecated Prefer ContentKind — same values. */
export type DownloadContentType = ContentKind

export const CONTENT_KIND_IDS = {
  other: 0,
  game: 1,
  update: 2,
  patch: 3,
  uncensor: 4,
  mod: 5,
  translation: 6,
  walkthrough: 7,
  cheat: 8,
  crack: 9,
  save: 10,
  dlc: 11,
  extra: 12
} as const satisfies Record<ContentKind, number>

export type ContentKindId = (typeof CONTENT_KIND_IDS)[ContentKind]

export const CONTENT_KIND_BY_ID: Record<ContentKindId, ContentKind> = {
  0: 'other',
  1: 'game',
  2: 'update',
  3: 'patch',
  4: 'uncensor',
  5: 'mod',
  6: 'translation',
  7: 'walkthrough',
  8: 'cheat',
  9: 'crack',
  10: 'save',
  11: 'dlc',
  12: 'extra'
}

export const CONTENT_KIND_LABELS: Record<ContentKind, string> = {
  other: 'Other',
  game: 'Game',
  update: 'Update',
  patch: 'Patch',
  uncensor: 'Uncensor patch',
  mod: 'Mod',
  translation: 'Translation',
  walkthrough: 'Walkthrough',
  cheat: 'Cheat',
  crack: 'Crack',
  save: 'Save',
  dlc: 'DLC',
  extra: 'Extra'
}

/**
 * Display order for file-library sections. "Other" is last; untagged legacy rows map to Game.
 */
export const LIBRARY_FILE_SECTION_ORDER: ContentKind[] = [
  'game',
  'update',
  'patch',
  'uncensor',
  'mod',
  'translation',
  'walkthrough',
  'cheat',
  'crack',
  'save',
  'dlc',
  'extra',
  'other'
]

/**
 * Full game packages are installable as standalone extracts. Untagged legacy
 * library rows stay installable. Other kinds stay in the library; Ren'Py
 * patch, uncensor, mod, and walkthrough packages can be applied onto an installed
 * game instead when their contents look like an overlay.
 */
export function isInstallableLibraryPackage(tags?: PackageTagHint | null): boolean {
  if (!tags || !Number.isFinite(tags.contentKind)) return true
  return tags.contentKind === CONTENT_KIND_IDS.game
}

export function isWalkthroughPackage(tags?: PackageTagHint | null): boolean {
  return Boolean(tags && tags.contentKind === CONTENT_KIND_IDS.walkthrough)
}

export function renpyOverlayKind(tags?: PackageTagHint | null): RenpyOverlayKind | null {
  if (!tags || !Number.isFinite(tags.contentKind)) return null
  if (tags.contentKind === CONTENT_KIND_IDS.patch) return 'patch'
  if (tags.contentKind === CONTENT_KIND_IDS.uncensor) return 'uncensor'
  if (tags.contentKind === CONTENT_KIND_IDS.mod) return 'mod'
  if (tags.contentKind === CONTENT_KIND_IDS.walkthrough) return 'walkthrough'
  return null
}

/** Ren'Py patch overlays that can be applied into an installed game `/game` folder. */
export function isRenpyPatchPackage(tags?: PackageTagHint | null): boolean {
  return renpyOverlayKind(tags) === 'patch'
}

/** Ren'Py uncensor overlays that can be applied into an installed game `/game` folder. */
export function isRenpyUncensorPackage(tags?: PackageTagHint | null): boolean {
  return renpyOverlayKind(tags) === 'uncensor'
}

/** Ren'Py mod overlays that can be applied into an installed game `/game` folder. */
export function isRenpyModPackage(tags?: PackageTagHint | null): boolean {
  return renpyOverlayKind(tags) === 'mod'
}

/** Ren'Py walkthrough overlays that can be applied into an installed game `/game` folder. */
export function isRenpyWalkthroughPackage(tags?: PackageTagHint | null): boolean {
  return renpyOverlayKind(tags) === 'walkthrough'
}

/** Ren'Py patch, uncensor, mod, or walkthrough overlays that can be applied into an installed game `/game` folder. */
export function isRenpyOverlayPackage(tags?: PackageTagHint | null): boolean {
  return renpyOverlayKind(tags) != null
}

export function renpyOverlayLabel(kind?: RenpyOverlayKind | null): string {
  if (kind === 'mod') return 'mod'
  if (kind === 'uncensor') return 'uncensor patch'
  if (kind === 'patch') return 'patch'
  if (kind === 'walkthrough') return 'walkthrough'
  return 'overlay'
}

/** Whether an installed game already has this overlay applied (by hash or library id). */
export function gameHasInstalledPatch(
  game: { installedPatches?: InstalledPatchRef[] | null },
  patch: { id: string; hash: string }
): boolean {
  const list = game.installedPatches
  if (!list?.length) return false
  return list.some((item) => item.patchId === patch.id || (patch.hash && item.hash === patch.hash))
}

/** Max length for version strings sent to / accepted by the metadata API. */
export const VERSION_NAME_MAX_LEN = 64

/** Extra / other packages are not tied to an OS. */
export function contentKindAllowsOs(contentKind: number): boolean {
  return contentKind !== CONTENT_KIND_IDS.other && contentKind !== CONTENT_KIND_IDS.extra
}

/** Extra / other packages are not tied to a game version. */
export function contentKindAllowsVersion(contentKind: number): boolean {
  return contentKind !== CONTENT_KIND_IDS.other && contentKind !== CONTENT_KIND_IDS.extra
}

/** OS is required whenever the content kind allows it. */
export function contentKindRequiresOs(contentKind: number): boolean {
  return contentKindAllowsOs(contentKind)
}

/**
 * Version is optional for patch-like add-ons (any known version may be chosen).
 * Base packages (game, update, …) still require a version when allowed.
 */
export function contentKindRequiresVersion(contentKind: number): boolean {
  if (!contentKindAllowsVersion(contentKind)) return false
  switch (contentKind) {
    case CONTENT_KIND_IDS.patch:
    case CONTENT_KIND_IDS.uncensor:
    case CONTENT_KIND_IDS.mod:
    case CONTENT_KIND_IDS.cheat:
    case CONTENT_KIND_IDS.crack:
      return false
    default:
      return true
  }
}

export type DownloadSectionKind =
  | 'current'
  | 'split'
  | 'archive'
  | 'edition'
  | 'patches'
  | 'extras'
  | 'other'

export type DownloadMirror = {
  label: string
  url: string
  host?: string
  /** Set on the peer-to-peer alternative the app adds next to the posted hosts. */
  p2p?: P2pMirror
}

/** A known file offered over the swarm as one more mirror of a download entry. */
export type P2pMirror = {
  contentHash: string
  filename: string
  sizeBytes?: number
  /** Live seeders from the tracker scrape; null when the scrape was unavailable. */
  seeders: number | null
  installCount: number
  flagCounts: { broken: number; harmful: number }
}

export type DownloadPart = {
  index: number
  total: number | null
  label: string
  mirrors: DownloadMirror[]
}

export type DownloadEntry = {
  contentType: ContentKind
  systems: OsKind[]
  variants: string[]
  version: string | null
  title: string | null
  unofficial: boolean
  mirrors: DownloadMirror[]
  parts: DownloadPart[]
  /** Files app users got from these links, per the metadata API (added in the renderer). */
  known?: KnownDownloadFile[]
  /** Not in the post: a file only other app users share over P2P. */
  peerShared?: boolean
}

/** A file behind a download link, with the tags its downloaders voted on. */
export type KnownDownloadFile = {
  contentHash: string
  filename: string
  sizeBytes?: number
  os: OsKind[]
  contentKind: ContentKind | null
  version: string | null
  installCount: number
  /** Clients that reported getting this file from the entry's links. */
  reports: number
  flagCounts: { broken: number; harmful: number }
}

export type DownloadSection = {
  title: string | null
  kind: DownloadSectionKind
  sections: DownloadSection[]
  entries: DownloadEntry[]
}

export type ThreadReview = {
  author: string
  rating: number
  date: string
  html: string
}

export type ThreadReviewsPage = {
  threadId: number
  page: number
  totalPages: number
  total: number
  reviews: ThreadReview[]
}

export type ThreadPostReaction = {
  id: number
  title: string
}

export type ThreadAttachment = {
  id: number
  filename: string
  url: string
  isImage: boolean
}

export type ThreadPost = {
  postId: number
  author: string
  authorId: number | null
  date: string
  position: number
  url: string
  html: string
  liked: boolean
  canLike: boolean
  canQuote: boolean
  canReply: boolean
  canEdit: boolean
  canDelete: boolean
  reactions: ThreadPostReaction[]
  reactionCount: number
  attachments: ThreadAttachment[]
}

export type ThreadPostsPage = {
  threadId: number
  page: number
  totalPages: number
  posts: ThreadPost[]
  canPost: boolean
  /** Furthest post on this page; used when jumping via `/posts/{id}/`. */
  focusPostId: number | null
}

export type ThreadPostSearchHit = {
  postId: number
  author: string
  date: string
  snippetHtml: string
  url: string
}

export type ThreadPostSearchPage = {
  threadId: number
  query: string
  page: number
  totalPages: number
  /** XenForo search record id, used to paginate without re-running the query. */
  searchId: number | null
  results: ThreadPostSearchHit[]
}

export type ThreadAttachmentUpload = {
  name: string
  mime: string
  data: ArrayBuffer | Uint8Array
}

/** Furthest discussion post the user has reached, plus the page as a backup. */
export type ThreadLastRead = {
  postId: number
  page: number | null
}

function threadReadPage(value: unknown): number | null {
  const page = Math.floor(Number(value))
  return Number.isFinite(page) && page >= 1 ? page : null
}

/** High-water mark: later pages/posts win; paging backward does not. */
export function shouldAdvanceThreadRead(
  next: { postId: number; page?: number | null },
  previous: { postId: number; page?: number | null } | null | undefined
): boolean {
  if (!previous) return true
  const nextPage = threadReadPage(next.page)
  const prevPage = threadReadPage(previous.page)
  if (next.postId === previous.postId) return Boolean(nextPage && !prevPage)
  if (nextPage != null && prevPage != null && nextPage !== prevPage) return nextPage > prevPage
  return next.postId > previous.postId
}

export function lastReadNeedsPageFallback(
  postId: number,
  fallbackPage: number | null | undefined,
  loaded: { page: number; posts: Array<{ postId: number }> }
): boolean {
  const page = threadReadPage(fallbackPage)
  if (page == null || postId <= 0) return false
  if (loaded.posts.some((post) => post.postId === postId)) return false
  return loaded.page !== page
}

export type ThreadPostLikeResult = {
  postId: number
  liked: boolean
  reactionCount: number | null
}

export type ThreadPostEditDraft = {
  postId: number
  message: string
  attachmentHash: string | null
}

export type ChangelogEntry = {
  version: string
  text: string
  html: string
}

export type NoteSection = {
  title: string
  html: string
}

export type ThreadVersionRelease = {
  version: string
  previousVersion: string
  releasedAt: number
}

export type ThreadVersionHistory = {
  versions: ThreadVersionRelease[]
  cadenceDays: number | null
}

/** A thread hidden via F95zone's Ignore Content list. */
export type IgnoredThread = {
  threadId: number
  title: string
  threadUrl: string
  /** Confirmation-page link from the ignored list, when present. */
  unignoreHref: string | null
}

export type ThreadDetails = {
  threadId: number
  threadUrl: string
  title: string
  creator: string
  version: string
  coverUrl: string | null
  tags: string[]
  fields: ThreadField[]
  creatorLinks: ThreadLink[]
  relatedGames: RelatedGame[]
  releaseDate: string
  updatedAt: string
  descriptionHtml: string
  notes: NoteSection[]
  changelog: ChangelogEntry[]
  versionHistory: ThreadVersionHistory
  gallery: string[]
  downloads: DownloadSection[]
  reviews: ThreadReview[]
  reviewsTotal: number
  reviewsTotalPages: number
  engine: string
  likes: number
  views: number
  /** True when this account has ignored the thread on F95zone. */
  ignored: boolean
}

export type TestEnvInfo = {
  id: string
  createdAt: number
}

export type TestEnvStatus = {
  available: boolean
  active: string | null
  restartsItself: boolean
  envs: TestEnvInfo[]
}
