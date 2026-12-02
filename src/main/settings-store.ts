import { mkdir, readFile, writeFile } from 'fs/promises'
import { dirname, isAbsolute, join } from 'path'
import {
  DEFAULT_DOWNLOAD_PROVIDER_ORDER,
  normalizeDownloadProviderOrder
} from '@shared/download-providers'
import { parseQuickFilters } from '@shared/quick-filters'
import { capTagsPerTier } from '@shared/ranked-tags'
import {
  DEFAULT_CATALOG_PAGE_SIZE,
  DEFAULT_CLOUD_SAVE_KEEP_COUNT,
  DEFAULT_GAME_DETAILS_TAB,
  DEFAULT_SANDBOXIE_DIR,
  TAG_QUERY_LIMIT,
  TAG_TIERS,
  isCatalogPageSize,
  isCloudSaveKeepCount,
  normalizeGameDetailsTab,
  normalizeSandboxieBox,
  type AppSettings,
  type CatalogPageSize,
  type CloudSaveKeepCount,
  type FavoriteTag,
  type HatedTag,
  type TagTier
} from '@shared/types'
import { P2P_ENV_DEFAULTS } from '@shared/p2p'
import { normalizeExtraDirs } from './extra-library-dirs'
import type { SandboxieLaunch } from './launch'
import { getAppPaths } from './paths'
import { sendToRenderer } from './windows'

let loaded: AppSettings | null = null

function isTier(value: unknown): value is TagTier {
  return typeof value === 'string' && TAG_TIERS.includes(value as TagTier)
}

function normalizeFavorite(value: unknown): FavoriteTag | null {
  if (!value || typeof value !== 'object') return null
  const item = value as Partial<FavoriteTag>
  const id = Number(item.id)
  const name = typeof item.name === 'string' ? item.name.trim() : ''
  if (!Number.isFinite(id) || id <= 0 || !name || !isTier(item.tier)) return null
  return { id, name, tier: item.tier }
}

function defaultFolders(): Pick<AppSettings, 'downloadsDir' | 'libraryDir'> {
  const paths = getAppPaths()
  return {
    downloadsDir: paths.downloadsDir,
    libraryDir: paths.libraryDir
  }
}

function envOrDefault(key: keyof typeof P2P_ENV_DEFAULTS): string {
  const raw = process.env[key]
  if (typeof raw === 'string' && raw.trim()) return raw.trim()
  return P2P_ENV_DEFAULTS[key]
}

/** Upgrade known production metadata host from cleartext http → https. */
function migrateMetadataHttps(url: string): string {
  try {
    const parsed = new URL(url)
    if (parsed.protocol === 'http:' && parsed.hostname === '130.61.67.157') {
      parsed.protocol = 'https:'
      return parsed.toString().replace(/\/$/, '')
    }
  } catch {
    /* keep */
  }
  return url
}

/** Upgrade known production tracker host from cleartext ws → wss. */
function migrateTrackerWss(url: string): string {
  try {
    const parsed = new URL(url)
    if (parsed.protocol === 'ws:' && parsed.hostname === '130.61.67.157') {
      parsed.protocol = 'wss:'
      return parsed.toString().replace(/\/$/, '')
    }
  } catch {
    /* keep */
  }
  return url
}

function migrateLegacyWebRtcPort(url: string): string {
  try {
    const parsed = new URL(url)
    if ((parsed.protocol === 'ws:' || parsed.protocol === 'wss:') && parsed.port === '8000') {
      parsed.port = '6969'
      return migrateTrackerWss(parsed.toString().replace(/\/$/, ''))
    }
  } catch {
    /* keep */
  }
  return migrateTrackerWss(url)
}

function normalizeDir(value: unknown, fallback: string): string {
  if (typeof value !== 'string') return fallback
  const trimmed = value.trim()
  if (!trimmed || !isAbsolute(trimmed)) return fallback
  return trimmed
}

const MAX_UPLOAD_LIMIT_KBPS = 1024 * 1024

function normalizeUploadLimitKBps(value: unknown): number {
  const n = typeof value === 'number' ? value : typeof value === 'string' ? Number(value) : 0
  if (!Number.isFinite(n) || n <= 0) return 0
  return Math.min(MAX_UPLOAD_LIMIT_KBPS, Math.floor(n))
}

function normalizeCatalogPageSize(value: unknown): CatalogPageSize {
  const n = typeof value === 'number' ? value : typeof value === 'string' ? Number(value) : NaN
  return isCatalogPageSize(n) ? n : DEFAULT_CATALOG_PAGE_SIZE
}

function normalizeCloudSaveKeepCount(value: unknown): CloudSaveKeepCount {
  const n = typeof value === 'number' ? value : typeof value === 'string' ? Number(value) : NaN
  return isCloudSaveKeepCount(n) ? n : DEFAULT_CLOUD_SAVE_KEEP_COUNT
}

function readRankedTags(value: unknown): FavoriteTag[] {
  const seen = new Set<number>()
  const tags: FavoriteTag[] = []
  for (const item of Array.isArray(value) ? value : []) {
    const next = normalizeFavorite(item)
    if (!next || seen.has(next.id)) continue
    seen.add(next.id)
    tags.push(next)
  }
  return capTagsPerTier(tags)
}

function normalizeHated(value: unknown): HatedTag | null {
  if (!value || typeof value !== 'object') return null
  const item = value as Partial<HatedTag>
  const id = Number(item.id)
  const name = typeof item.name === 'string' ? item.name.trim() : ''
  if (!Number.isFinite(id) || id <= 0 || !name) return null
  return { id, name }
}

function readHatedTags(value: unknown): HatedTag[] {
  const seen = new Set<number>()
  const tags: HatedTag[] = []
  for (const item of Array.isArray(value) ? value : []) {
    const next = normalizeHated(item)
    if (!next || seen.has(next.id)) continue
    seen.add(next.id)
    tags.push(next)
    if (tags.length >= TAG_QUERY_LIMIT) break
  }
  return tags.sort((a, b) => a.name.localeCompare(b.name))
}

function hardcodedMetadataUrl(): string {
  return migrateMetadataHttps(envOrDefault('METADATA_BASE_URL'))
}

function hardcodedTrackerUrl(): string {
  return migrateLegacyWebRtcPort(envOrDefault('TRACKER_WEBRTC_URL'))
}

function emptySettings(): AppSettings {
  return {
    favoriteTags: [],
    hatedTags: [],
    extraArchiveDirs: [],
    extraLibraryDirs: [],
    p2pEnabled: false,
    metadataBaseUrl: hardcodedMetadataUrl(),
    trackerWebRtcUrl: hardcodedTrackerUrl(),
    p2pUploadLimitKBps: 0,
    catalogPageSize: DEFAULT_CATALOG_PAGE_SIZE,
    detailsDefaultTab: DEFAULT_GAME_DETAILS_TAB,
    cloudSavesEnabled: false,
    cloudSaveKeepCount: DEFAULT_CLOUD_SAVE_KEEP_COUNT,
    cloudSaveIncludeAutoQuick: true,
    cloudUserDataEnabled: false,
    quickFilters: [],
    downloadProviderOrder: [...DEFAULT_DOWNLOAD_PROVIDER_ORDER],
    autoApproveDownloads: false,
    autoInstallDownloads: false,
    sandboxieEnabled: false,
    sandboxieDir: DEFAULT_SANDBOXIE_DIR,
    sandboxieBox: normalizeSandboxieBox(''),
    ...defaultFolders()
  }
}

function normalizeSettings(value: unknown): AppSettings {
  const raw = value && typeof value === 'object' ? (value as Partial<AppSettings>) : {}
  const defaults = defaultFolders()
  const favoriteTags = readRankedTags(raw.favoriteTags)
  const favoriteIds = new Set(favoriteTags.map((tag) => tag.id))
  const hatedTags = readHatedTags(raw.hatedTags).filter((tag) => !favoriteIds.has(tag.id))
  return {
    favoriteTags,
    hatedTags,
    downloadsDir: normalizeDir(raw.downloadsDir, defaults.downloadsDir),
    libraryDir: normalizeDir(raw.libraryDir, defaults.libraryDir),
    extraArchiveDirs: normalizeExtraDirs(raw.extraArchiveDirs, [
      normalizeDir(raw.downloadsDir, defaults.downloadsDir)
    ]),
    extraLibraryDirs: normalizeExtraDirs(raw.extraLibraryDirs, [
      normalizeDir(raw.libraryDir, defaults.libraryDir)
    ]),
    p2pEnabled: Boolean(raw.p2pEnabled),
    metadataBaseUrl: hardcodedMetadataUrl(),
    trackerWebRtcUrl: hardcodedTrackerUrl(),
    p2pUploadLimitKBps: normalizeUploadLimitKBps(raw.p2pUploadLimitKBps),
    catalogPageSize: normalizeCatalogPageSize(raw.catalogPageSize),
    detailsDefaultTab: normalizeGameDetailsTab(raw.detailsDefaultTab),
    cloudSavesEnabled: Boolean(raw.cloudSavesEnabled),
    cloudSaveKeepCount: normalizeCloudSaveKeepCount(raw.cloudSaveKeepCount),
    cloudSaveIncludeAutoQuick:
      typeof raw.cloudSaveIncludeAutoQuick === 'boolean' ? raw.cloudSaveIncludeAutoQuick : true,
    cloudUserDataEnabled: Boolean(raw.cloudUserDataEnabled),
    quickFilters: parseQuickFilters(raw.quickFilters),
    downloadProviderOrder: normalizeDownloadProviderOrder(raw.downloadProviderOrder),
    autoApproveDownloads: Boolean(raw.autoApproveDownloads),
    autoInstallDownloads: Boolean(raw.autoInstallDownloads),
    sandboxieEnabled: Boolean(raw.sandboxieEnabled),
    sandboxieDir: normalizeDir(raw.sandboxieDir, DEFAULT_SANDBOXIE_DIR),
    sandboxieBox: normalizeSandboxieBox(raw.sandboxieBox)
  }
}

async function ensureDir(dir: string): Promise<void> {
  try {
    await mkdir(dir, { recursive: true })
  } catch (error) {
    console.warn(`Could not create folder ${dir}`, error)
  }
}

async function readStore(): Promise<AppSettings> {
  if (loaded) return loaded
  try {
    const raw = await readFile(getAppPaths().settingsFile, 'utf8')
    const parsed = JSON.parse(raw) as Record<string, unknown>
    loaded = normalizeSettings(parsed)
  } catch {
    loaded = emptySettings()
  }
  await Promise.all([ensureDir(loaded.downloadsDir), ensureDir(loaded.libraryDir)])
  return loaded
}

async function writeStore(settings: AppSettings): Promise<void> {
  loaded = settings
  await Promise.all([ensureDir(settings.downloadsDir), ensureDir(settings.libraryDir)])
  const file = getAppPaths().settingsFile
  await mkdir(dirname(file), { recursive: true })
  await writeFile(file, JSON.stringify(settings, null, 2), 'utf8')
  sendToRenderer('settings:changed', settings)
}

export function getDownloadsDirSync(): string {
  return loaded?.downloadsDir ?? getAppPaths().downloadsDir
}

/** Quarantine folder for downloads awaiting Approve / Reject / Flag (HTTP + P2P). */
export function getUntrustedDownloadsDirSync(): string {
  return join(getDownloadsDirSync(), 'untrusted')
}

export function getAutoApproveDownloadsSync(): boolean {
  return Boolean(loaded?.autoApproveDownloads)
}

export function getAutoInstallDownloadsSync(): boolean {
  return Boolean(loaded?.autoInstallDownloads)
}

export function getSandboxieLaunchSync(): SandboxieLaunch | null {
  if (process.platform !== 'win32' || !loaded?.sandboxieEnabled) return null
  const dir = loaded.sandboxieDir
  const startExe = /\.exe$/i.test(dir) ? dir : join(dir, 'Start.exe')
  return { startExe, box: loaded.sandboxieBox }
}

export function getIncomingDownloadsDirSync(): string {
  return getAutoApproveDownloadsSync() ? getDownloadsDirSync() : getUntrustedDownloadsDirSync()
}

export function getLibraryDirSync(): string {
  return loaded?.libraryDir ?? getAppPaths().libraryDir
}

export function getExtraArchiveDirsSync(): string[] {
  return loaded?.extraArchiveDirs ?? []
}

export function getExtraLibraryDirsSync(): string[] {
  return loaded?.extraLibraryDirs ?? []
}

export function getMetadataBaseUrlSync(): string {
  return hardcodedMetadataUrl()
}

export function getTrackerWebRtcUrlSync(): string {
  return hardcodedTrackerUrl()
}

export function getP2pUploadLimitKBpsSync(): number {
  return loaded?.p2pUploadLimitKBps ?? 0
}

export async function getSettings(): Promise<AppSettings> {
  return readStore()
}

export async function saveSettings(next: Partial<AppSettings>): Promise<AppSettings> {
  const current = await readStore()
  const settings = normalizeSettings({ ...current, ...next })
  await writeStore(settings)
  return settings
}
