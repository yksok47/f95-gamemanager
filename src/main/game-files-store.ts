import { mkdir, readdir, readFile, rm, writeFile } from 'fs/promises'
import { basename, dirname, join, resolve, sep } from 'path'
import type { BrowserWindow } from 'electron'
import { shell } from 'electron'
import { engineKind, normalizeEngine } from '@shared/engines'
import { asText } from '@shared/text'
import { compareLibraryFilesByVersion, latestInstalledLibraryFile, libraryFileVersion, type LatestInstalledHint } from '@shared/updates'
import { normalizePackageInstallTags, type PackageInstallTags } from '@shared/p2p'
import type { GameFileContext, GameLibraryFile, InstalledPatchRef } from '@shared/types'
import {
  asPackageTagHint,
  gameHasInstalledPatch,
  isInstallableLibraryPackage,
  isRenpyOverlayKind,
  isRenpyOverlayPackage,
  isWalkthroughPackage,
  renpyOverlayKind,
  renpyOverlayLabel
} from '@shared/types'
import { folderBytes, mapLimit } from './disk-usage'
import { extractArchive, listArchiveEntries } from './extract'
import { isSamePath } from './extra-library-dirs'
import { isArchivePath, isWalkthroughDocumentPath } from './fs-utils'
import {
  expectedInstallPath,
  installLayoutMatches,
  moveInstallDirectory,
  rebaseAbsolutePath,
  rebasePath
} from './install-layout'
import {
  detectEngineFromInstall,
  detectExecutable,
  findRenpyGameRoot,
  isHtmlLaunchPath,
  launchExecutable,
  pickExecutable
} from './launch'
import { rebasePendingImportPaths } from './library-import'
import { getAppPaths } from './paths'
import {
  startPlaySession,
  getPlaySession,
  hasPlaySessionUnder,
  stopPlaySession,
  waitForPlaySessionStop
} from './play-sessions'
import { listProcessExecutables, killProcessesUnder, pathIsInside } from './processes'
import { ensureRenpyOptionsForLibraryFile } from './renpy/options-prefs'
import { gameDirFromRoot } from './renpy/scan'
import { applyUncensorPatchToGameDir, getUncensorUninstallSlot, entriesSuggestUncensorInstall, isRenpyOverlayFilePath, isUncensorPatchInstallable, removeUncensorPatchFromGameDir } from './renpy/uncensor-patch'
import {
  entriesSuggestWalkthroughDocument,
  extractWalkthroughDocuments
} from './walkthrough-document'
import { syncRpgMakerSaves } from './rpgmaker/saves'
import { rebaseSaveFolderPaths } from './save-folders-store'
import {
  getDownloadsDirSync,
  getExtraArchiveDirsSync,
  getExtraLibraryDirsSync,
  getLibraryDirSync,
  getSandboxieLaunchSync
} from './settings-store'
import { maxLikeCount, maxViewCount, pickLikeCount, pickViewCount, saneLikeCount, saneViewCount } from '@shared/counts'
import { uniqueScreenUrls } from './f95/catalog'
import { lookupGame } from './f95/lookup'
import { listSubscriptions, recordSubscriptionPlay } from './subscriptions-store'
import { removeTree } from './remove-tree'
import { pathExists, resolveLongPath, toFsPath } from './win-path'
import { sendToRenderer } from './windows'
import { reportSignedInstall } from './p2p/metadata-client'
import {
  pauseTorrentsForArchive,
  resumeTorrentsByIds,
  teardownP2pForContentHash
} from './p2p/webtorrent-service'
import { removeTorrentMapEntry } from './p2p/torrent-map-store'

/** Bump when overlay layout detection changes so cached false flags are re-probed. */
const OVERLAY_PROBE = 2
/** Bump when walkthrough document detection changes so cached false flags are re-probed. */
const DOCUMENT_PROBE = 1

type StoredGameFile = Omit<
  GameLibraryFile,
  'hasArchive' | 'isInstalled' | 'installPercent' | 'uninstalling' | 'playing'
> & { installError?: string; overlayProbe?: number; documentProbe?: number }

const installing = new Map<string, { kind?: 'install' | 'uninstall'; percent: number; error?: string }>()
let loaded: StoredGameFile[] | null = null
const hydratedThreads = new Set<number>()

type ThreadMeta = {
  threadId: number
  title?: string
  creator?: string
  coverUrl?: string | null
  rating?: number
  likes?: number
  views?: number
  threadUrl?: string
  prefixes?: number[]
  tags?: number[]
  engine?: string
  timestamp?: number
  updatedAt?: string
  screens?: string[]
}

function firstScreens(...lists: Array<string[] | undefined | null>): string[] {
  let best: string[] = []
  for (const list of lists) {
    const urls = uniqueScreenUrls(list)
    if (urls.length > best.length) best = urls
  }
  return best
}

function sameScreens(left?: string[], right?: string[]): boolean {
  if (!left?.length && !right?.length) return true
  if (!left || !right || left.length !== right.length) return false
  return left.every((url, index) => url === right[index])
}

function firstText(...values: unknown[]): string {
  for (const value of values) {
    const text = asText(value)
    if (text) return text
  }
  return ''
}

function firstIds(...lists: Array<number[] | undefined | null>): number[] {
  for (const list of lists) {
    if (list?.length) return list
  }
  return []
}

function sameIds(left?: number[], right?: number[]): boolean {
  if (!left?.length && !right?.length) return true
  if (!left || !right || left.length !== right.length) return false
  const other = new Set(right)
  return left.every((id) => other.has(id))
}

function mergeThreadMeta(...parts: Array<ThreadMeta | GameFileContext | StoredGameFile | undefined>): ThreadMeta {
  const present = parts.filter(Boolean) as Array<ThreadMeta | GameFileContext | StoredGameFile>
  return {
    threadId: present[0]?.threadId || 0,
    title: firstText(...present.map((item) => item.title)),
    creator: firstText(...present.map((item) => ('creator' in item ? item.creator : ''))),
    coverUrl: present.map((item) => ('coverUrl' in item ? item.coverUrl : null)).find(Boolean) || null,
    rating: Math.max(0, ...present.map((item) => Number('rating' in item ? item.rating : 0) || 0)),
    likes: maxLikeCount(...present.map((item) => ('likes' in item ? item.likes : 0))),
    views: maxViewCount(...present.map((item) => ('views' in item ? item.views : 0))),
    threadUrl: firstText(...present.map((item) => ('threadUrl' in item ? item.threadUrl : ''))),
    prefixes: firstIds(...present.map((item) => ('prefixes' in item ? item.prefixes : undefined))),
    tags: firstIds(...present.map((item) => ('tags' in item ? item.tags : undefined))),
    engine: firstText(...present.map((item) => item.engine)),
    timestamp: Math.max(0, ...present.map((item) => Number('timestamp' in item ? item.timestamp : 0) || 0)),
    updatedAt: firstText(...present.map((item) => ('updatedAt' in item ? item.updatedAt : ''))),
    screens: firstScreens(...present.map((item) => ('screens' in item ? item.screens : undefined)))
  }
}

function applyMetaToFile(file: StoredGameFile, meta: ThreadMeta): boolean {
  let changed = false
  if (meta.title && meta.title !== file.title) {
    file.title = meta.title
    changed = true
  }
  if (meta.creator && meta.creator !== file.creator) {
    file.creator = meta.creator
    changed = true
  }
  if (meta.coverUrl && meta.coverUrl !== file.coverUrl) {
    file.coverUrl = meta.coverUrl
    changed = true
  }
  const rating = Math.max(file.rating || 0, meta.rating || 0)
  if (rating !== (file.rating || 0)) {
    file.rating = rating
    changed = true
  }
  const likes = pickLikeCount(meta.likes, file.likes)
  if (likes !== (file.likes || 0)) {
    file.likes = likes
    changed = true
  }
  const views = pickViewCount(meta.views, file.views)
  if (views !== (file.views || 0)) {
    file.views = views
    changed = true
  }
  if (meta.threadUrl && meta.threadUrl !== file.threadUrl) {
    file.threadUrl = meta.threadUrl
    changed = true
  }
  if (meta.prefixes?.length && !sameIds(file.prefixes, meta.prefixes)) {
    file.prefixes = meta.prefixes
    changed = true
  }
  if (meta.tags?.length && !sameIds(file.tags, meta.tags)) {
    file.tags = meta.tags
    changed = true
  }
  if (meta.engine && !file.engine) {
    file.engine = normalizeEngine(meta.engine)
    changed = true
  }
  const timestamp = Math.max(file.timestamp || 0, meta.timestamp || 0)
  if (timestamp !== (file.timestamp || 0)) {
    file.timestamp = timestamp
    changed = true
  }
  if (meta.updatedAt && meta.updatedAt !== file.updatedAt) {
    file.updatedAt = meta.updatedAt
    changed = true
  }
  if (meta.screens?.length && !sameScreens(file.screens, meta.screens)) {
    file.screens = meta.screens
    changed = true
  }
  return changed
}

function applyMetaToThread(files: StoredGameFile[], meta: ThreadMeta): boolean {
  if (!meta.threadId) return false
  let changed = false
  for (const file of files) {
    if (file.threadId !== meta.threadId) continue
    if (applyMetaToFile(file, meta)) changed = true
  }
  return changed
}

function propagateThreadMetadata(files: StoredGameFile[]): boolean {
  const byThread = new Map<number, StoredGameFile[]>()
  for (const file of files) {
    const list = byThread.get(file.threadId)
    if (list) list.push(file)
    else byThread.set(file.threadId, [file])
  }
  let changed = false
  for (const items of byThread.values()) {
    if (applyMetaToThread(files, mergeThreadMeta(...items))) changed = true
  }
  return changed
}

export function metadataFromSubscription(game: {
  threadId: number
  title?: string
  creator?: string
  coverUrl?: string | null
  rating?: number
  likes?: number
  views?: number
  threadUrl?: string
  prefixes?: number[]
  tags?: number[]
  engine?: string
  timestamp?: number
  updatedAt?: string
  screens?: string[]
}): ThreadMeta {
  return {
    threadId: game.threadId,
    title: asText(game.title),
    creator: game.creator,
    coverUrl: game.coverUrl,
    rating: game.rating,
    likes: saneLikeCount(game.likes),
    views: saneViewCount(game.views),
    threadUrl: game.threadUrl,
    prefixes: game.prefixes,
    tags: game.tags,
    engine: game.engine,
    timestamp: game.timestamp,
    updatedAt: game.updatedAt,
    screens: uniqueScreenUrls(game.screens)
  }
}

export async function applyThreadMetadata(meta: ThreadMeta): Promise<void> {
  if (!meta.threadId) return
  const files = await readStore()
  if (!applyMetaToThread(files, meta)) return
  await writeStore(files)
  broadcast()
}

export async function applyCatalogScreens(
  games: Array<{ threadId: number; screens?: string[]; likes?: number; views?: number }>
): Promise<void> {
  if (!games.length) return
  const byId = new Map(games.map((game) => [game.threadId, game]))
  const files = await readStore()
  let changed = false
  for (const file of files) {
    const incoming = byId.get(file.threadId)
    if (!incoming) continue
    const screens = uniqueScreenUrls(incoming.screens)
    if (screens.length && !sameScreens(file.screens, screens)) {
      file.screens = screens
      changed = true
    }
    const likes = saneLikeCount(incoming.likes)
    if (likes && likes !== file.likes) {
      file.likes = likes
      changed = true
    }
    const views = saneViewCount(incoming.views)
    if (views && views !== file.views) {
      file.views = views
      changed = true
    }
  }
  if (!changed) return
  await writeStore(files)
  broadcast()
}

async function syncMetadataFromSubscriptions(files: StoredGameFile[]): Promise<boolean> {
  const known = new Set(files.map((file) => file.threadId))
  if (!known.size) return false
  const subscriptions = await listSubscriptions()
  let changed = false
  for (const game of subscriptions) {
    if (!known.has(game.threadId)) continue
    if (applyMetaToThread(files, metadataFromSubscription(game))) changed = true
  }
  return changed
}

function threadNeedsLookup(items: StoredGameFile[]): boolean {
  const merged = mergeThreadMeta(...items)
  return !merged.coverUrl || !merged.creator || !merged.prefixes?.length
}

async function hydrateSparseLibraryFiles(files: StoredGameFile[]): Promise<void> {
  const byThread = new Map<number, StoredGameFile[]>()
  for (const file of files) {
    const list = byThread.get(file.threadId)
    if (list) list.push(file)
    else byThread.set(file.threadId, [file])
  }
  for (const [threadId, items] of byThread) {
    if (hydratedThreads.has(threadId) || !threadNeedsLookup(items)) continue
    hydratedThreads.add(threadId)
    const sample = items[0]
    try {
      const details = await lookupGame(threadId, sample.title, sample.creator)
      if (!details) continue
      const latest = await readStore()
      const meta = mergeThreadMeta(...latest.filter((file) => file.threadId === threadId), {
        threadId,
        title: details.title,
        creator: details.creator,
        coverUrl: details.coverUrl,
        rating: details.rating,
        likes: saneLikeCount(details.likes),
        views: saneViewCount(details.views),
        prefixes: details.prefixes,
        tags: details.tags,
        timestamp: details.timestamp,
        updatedAt: details.updatedAt,
        threadUrl: `https://f95zone.to/threads/${threadId}/`,
        screens: uniqueScreenUrls(details.screens)
      })
      if (applyMetaToThread(latest, meta)) {
        await writeStore(latest)
        broadcast()
      }
    } catch {
      hydratedThreads.delete(threadId)
    }
  }
}

function nextId(): string {
  return `gf-${Date.now().toString(36)}-${Math.random().toString(36).slice(2, 8)}`
}

function present(file: StoredGameFile): GameLibraryFile {
  const job = installing.get(file.id)
  const installPath = file.installPath
  const { overlayProbe: _overlayProbe, documentProbe: _documentProbe, ...stored } = file
  return {
    ...stored,
    engine: file.engine || '',
    executablePath: file.executablePath || null,
    lastPlayedAt: file.lastPlayedAt ?? null,
    playtimeMs: file.playtimeMs ?? 0,
    playing: Boolean(getPlaySession(file.id)),
    hasArchive: Boolean(file.archivePath && pathExists(file.archivePath)),
    isInstalled: Boolean(
      installPath && (pathExists(installPath) || job?.kind === 'uninstall')
    ),
    installPercent: job && job.kind !== 'uninstall' ? job.percent : null,
    uninstalling: job?.kind === 'uninstall',
    installError: job?.error ?? file.installError,
    creator: file.creator || '',
    coverUrl: file.coverUrl ?? null,
    rating: file.rating || 0,
    likes: saneLikeCount(file.likes),
    views: saneViewCount(file.views),
    threadUrl: file.threadUrl || `https://f95zone.to/threads/${file.threadId}/`,
    prefixes: file.prefixes ?? [],
    tags: file.tags ?? [],
    timestamp: file.timestamp || 0,
    updatedAt: file.updatedAt || '',
    renpySaveDirectory: file.renpySaveDirectory,
    installedPatches: Array.isArray(file.installedPatches) ? file.installedPatches : undefined,
    uncensorInstallable: file.uncensorInstallable,
    documentOpenable: file.documentOpenable,
    screens: uniqueScreenUrls(file.screens),
    packageTags: asPackageTagHint(file.packageTags)
  }
}

async function readStore(): Promise<StoredGameFile[]> {
  if (loaded) return loaded
  try {
    const raw = await readFile(getAppPaths().gameFilesFile, 'utf8')
    const parsed = JSON.parse(raw) as { files?: StoredGameFile[] } | StoredGameFile[]
    loaded = (Array.isArray(parsed) ? parsed : (parsed.files ?? [])).map((file) => ({
      ...file,
      title: asText(file.title) || `Thread ${Number(file.threadId) || 0}`,
      engine: file.engine || '',
      executablePath: file.executablePath ?? null,
      lastPlayedAt: file.lastPlayedAt ?? null,
      playtimeMs: Number(file.playtimeMs) || 0,
      creator: file.creator || '',
      coverUrl: file.coverUrl ?? null,
      rating: Number(file.rating) || 0,
      likes: saneLikeCount(file.likes),
      views: saneViewCount(file.views),
      threadUrl: file.threadUrl || '',
      prefixes: file.prefixes ?? [],
      tags: file.tags ?? [],
      timestamp: Number(file.timestamp) || 0,
      updatedAt: file.updatedAt || '',
      renpySaveDirectory: file.renpySaveDirectory,
      installedPatches: normalizeInstalledPatches(file.installedPatches),
      uncensorInstallable:
        typeof file.uncensorInstallable === 'boolean' ? file.uncensorInstallable : undefined,
      screens: uniqueScreenUrls(file.screens),
      packageTags: asPackageTagHint(file.packageTags)
    }))
  } catch {
    loaded = []
  }
  return loaded
}

function normalizeInstalledPatches(raw: unknown): InstalledPatchRef[] | undefined {
  if (!Array.isArray(raw) || !raw.length) return undefined
  const patches: InstalledPatchRef[] = []
  for (const item of raw) {
    if (!item || typeof item !== 'object') continue
    const row = item as Partial<InstalledPatchRef>
    const patchId = String(row.patchId || '')
    const hash = String(row.hash || '')
    const filename = String(row.filename || '')
    const installedAt = Number(row.installedAt) || 0
    const uninstallSlot = row.uninstallSlot ? String(row.uninstallSlot) : undefined
    const kind = isRenpyOverlayKind(row.kind) ? row.kind : undefined
    if (!patchId && !hash) continue
    patches.push({ patchId, hash, filename, installedAt, uninstallSlot, kind })
  }
  return patches.length ? patches : undefined
}

async function writeStore(files: StoredGameFile[]): Promise<void> {
  loaded = files
  const file = getAppPaths().gameFilesFile
  await mkdir(dirname(file), { recursive: true })
  await writeFile(file, JSON.stringify({ files }, null, 2), 'utf8')
}

let broadcastTimer: ReturnType<typeof setTimeout> | null = null

function broadcast(): void {
  if (broadcastTimer) {
    clearTimeout(broadcastTimer)
    broadcastTimer = null
  }
  sendToRenderer('library:changed', (loaded ?? []).map(present))
}

/** Coalesce install-progress IPC so extract ticks do not stall the renderer. */
function scheduleBroadcast(): void {
  if (broadcastTimer) return
  broadcastTimer = setTimeout(() => {
    broadcastTimer = null
    sendToRenderer('library:changed', (loaded ?? []).map(present))
  }, 200)
}

async function hydrateLaunchInfo(files: StoredGameFile[]): Promise<boolean> {
  let changed = false
  for (const file of files) {
    if (installing.has(file.id) || !file.installPath || !pathExists(file.installPath)) continue
    if (!file.engine) {
      const detected = detectEngineFromInstall(file.installPath)
      if (detected) {
        file.engine = detected
        changed = true
      }
    }
    if (file.executablePath && pathExists(file.executablePath)) {
      const longPath = resolveLongPath(file.executablePath)
      if (longPath !== file.executablePath) {
        file.executablePath = longPath
        changed = true
      }
    } else {
      const exe = detectExecutable(file.installPath, file.engine)
      if (exe) {
        file.executablePath = exe
        changed = true
      }
    }
  }
  return changed
}

export async function findGameFileByHash(contentHash: string): Promise<GameLibraryFile | null> {
  const hash = contentHash.trim().toLowerCase()
  if (!hash) return null
  const files = await readStore()
  const file = files.find((item) => String(item.hash || '').trim().toLowerCase() === hash)
  return file ? present(file) : null
}

export async function listGameFiles(threadId?: number): Promise<GameLibraryFile[]> {
  const files = await readStore()
  let changed = await hydrateLaunchInfo(files)
  if (propagateThreadMetadata(files)) changed = true
  if (await syncMetadataFromSubscriptions(files)) changed = true
  if (await hydrateOverlayInstallableFlags(files)) changed = true
  if (changed) {
    await writeStore(files)
    broadcast()
  }
  const kept = files.filter((file) => fileStillPresent(file))
  if (kept.length !== files.length) {
    await writeStore(kept)
    broadcast()
  }
  void hydrateSparseLibraryFiles(kept)
  const visible = threadId ? kept.filter((file) => file.threadId === threadId) : kept
  return visible.map(present).sort((a, b) => b.downloadedAt - a.downloadedAt)
}

function clearOverlayFlags(file: StoredGameFile): boolean {
  if (file.uncensorInstallable === undefined && file.overlayProbe === undefined) return false
  delete file.uncensorInstallable
  delete file.overlayProbe
  return true
}

function clearDocumentFlags(file: StoredGameFile): boolean {
  if (file.documentOpenable === undefined && file.documentProbe === undefined) return false
  delete file.documentOpenable
  delete file.documentProbe
  return true
}

async function probePackageFlags(file: StoredGameFile): Promise<boolean> {
  const overlay = isRenpyOverlayPackage(file.packageTags)
  const walkthrough = isWalkthroughPackage(file.packageTags)
  let changed = false
  if (!overlay) changed = clearOverlayFlags(file) || changed
  if (!walkthrough) changed = clearDocumentFlags(file) || changed
  if (!overlay && !walkthrough) return changed

  if (!file.archivePath || !pathExists(file.archivePath)) {
    if (overlay && file.uncensorInstallable !== false) {
      file.uncensorInstallable = false
      changed = true
    }
    if (walkthrough && file.documentOpenable !== false) {
      file.documentOpenable = false
      changed = true
    }
    return changed
  }

  const overlayFresh =
    !overlay || (typeof file.uncensorInstallable === 'boolean' && file.overlayProbe === OVERLAY_PROBE)
  const documentFresh =
    !walkthrough ||
    (typeof file.documentOpenable === 'boolean' && file.documentProbe === DOCUMENT_PROBE)
  if (overlayFresh && documentFresh) return changed

  const sourcePath = file.archivePath
  if (isArchivePath(sourcePath)) {
    let entries: string[] | null = null
    const needList = (!overlayFresh && overlay) || (!documentFresh && walkthrough)
    if (needList) {
      try {
        entries = await listArchiveEntries(sourcePath)
      } catch {
        entries = []
      }
    }
    if (!overlayFresh && overlay) {
      file.uncensorInstallable = entriesSuggestUncensorInstall(entries || [])
      file.overlayProbe = OVERLAY_PROBE
      changed = true
    }
    if (!documentFresh && walkthrough) {
      file.documentOpenable = entriesSuggestWalkthroughDocument(entries || [])
      file.documentProbe = DOCUMENT_PROBE
      changed = true
    }
    return changed
  }

  if (!overlayFresh && overlay) {
    file.uncensorInstallable = isRenpyOverlayFilePath(sourcePath)
    file.overlayProbe = OVERLAY_PROBE
    changed = true
  }
  if (!documentFresh && walkthrough) {
    file.documentOpenable = isWalkthroughDocumentPath(sourcePath)
    file.documentProbe = DOCUMENT_PROBE
    changed = true
  }
  return changed
}

async function hydrateOverlayInstallableFlags(files: StoredGameFile[]): Promise<boolean> {
  let changed = false
  for (const file of files) {
    if (await probePackageFlags(file)) changed = true
  }
  return changed
}

export async function gameDiskUsage(threadId: number): Promise<{ archiveBytes: number; installBytes: number }> {
  const files = await listGameFiles(threadId)
  const archiveBytes = files.reduce((sum, file) => sum + (file.hasArchive ? file.size || 0 : 0), 0)
  const seen = new Set<string>()
  const installPaths: string[] = []
  for (const file of files) {
    if (!file.isInstalled || !file.installPath) continue
    const key = resolve(file.installPath).toLowerCase()
    if (seen.has(key)) continue
    seen.add(key)
    installPaths.push(file.installPath)
  }
  const sizes = await mapLimit(installPaths, 4, (installPath) => folderBytes(installPath))
  const installBytes = sizes.reduce((sum, bytes) => sum + bytes, 0)
  return { archiveBytes, installBytes }
}

export async function addGameFileFromDownload(
  context: GameFileContext,
  archivePath: string,
  hash: string,
  size: number
): Promise<GameLibraryFile> {
  const files = await readStore()
  const siblings = files.filter((file) => file.threadId === context.threadId)
  const meta = mergeThreadMeta(...siblings, context)
  const existing = files.find((file) => file.threadId === context.threadId && file.hash === hash)
  const packageTags = asPackageTagHint(context.packageHint)
  if (existing) {
    existing.archivePath = archivePath
    existing.filename = basename(archivePath)
    existing.size = size
    // Approved package tags win; otherwise keep prior version when context omits one.
    if (packageTags) {
      existing.packageTags = packageTags
      existing.version = packageTags.version
    } else if (context.version) {
      existing.version = context.version
    }
    existing.engine = normalizeEngine(context.engine) || existing.engine || ''
    existing.uncensorInstallable = undefined
    existing.overlayProbe = undefined
    existing.documentOpenable = undefined
    existing.documentProbe = undefined
    applyMetaToFile(existing, meta)
    applyMetaToThread(files, meta)
    await writeStore(files)
    broadcast()
    return present(existing)
  }

  const entry: StoredGameFile = {
    id: nextId(),
    threadId: context.threadId,
    title: firstText(context.title, meta.title) || 'Unknown',
    version: packageTags ? packageTags.version : context.version || '',
    engine: normalizeEngine(context.engine) || normalizeEngine(meta.engine),
    filename: basename(archivePath),
    archivePath,
    hash,
    size,
    downloadedAt: Date.now(),
    installPath: null,
    installedAt: null,
    executablePath: null,
    lastPlayedAt: null,
    playtimeMs: 0,
    creator: context.creator || meta.creator || '',
    coverUrl: context.coverUrl || meta.coverUrl || null,
    rating: context.rating || meta.rating || 0,
    likes: pickLikeCount(context.likes, meta.likes),
    views: pickViewCount(context.views, meta.views),
    threadUrl: context.threadUrl || meta.threadUrl || `https://f95zone.to/threads/${context.threadId}/`,
    prefixes: context.prefixes?.length ? context.prefixes : meta.prefixes,
    tags: context.tags?.length ? context.tags : meta.tags,
    timestamp: context.timestamp || meta.timestamp || 0,
    updatedAt: context.updatedAt || meta.updatedAt || '',
    screens: uniqueScreenUrls(context.screens).length
      ? uniqueScreenUrls(context.screens)
      : uniqueScreenUrls(meta.screens),
    packageTags
  }
  files.push(entry)
  applyMetaToThread(files, mergeThreadMeta(meta, entry))
  await writeStore(files)
  broadcast()
  return present(entry)
}

function versionsMatch(left: string, right: string): boolean {
  return left.trim().toLowerCase() === right.trim().toLowerCase()
}

export async function addImportedLibraryFile(opts: {
  kind: 'archive' | 'install'
  path: string
  hash: string
  size: number
  context: GameFileContext
  executablePath?: string
}): Promise<GameLibraryFile> {
  if (opts.kind === 'archive') {
    return addGameFileFromDownload(opts.context, opts.path, opts.hash, opts.size)
  }

  const files = await readStore()
  const siblings = files.filter((file) => file.threadId === opts.context.threadId)
  const meta = mergeThreadMeta(...siblings, opts.context)
  const packageTags = asPackageTagHint(opts.context.packageHint)
  const version = packageTags?.version || opts.context.version || ''
  const installKey = resolve(opts.path).toLowerCase()

  const byPath = files.find(
    (file) => file.installPath && resolve(file.installPath).toLowerCase() === installKey
  )
  const attachable = files.filter(
    (file) =>
      file.threadId === opts.context.threadId &&
      versionsMatch(file.version, version) &&
      !file.installPath
  )
  const existing =
    byPath ||
    (attachable.length === 1
      ? attachable[0]
      : attachable.find((file) => isInstallableLibraryPackage(file.packageTags))) ||
    null

  const engine =
    normalizeEngine(opts.context.engine) ||
    detectEngineFromInstall(opts.path) ||
    normalizeEngine(meta.engine)
  const executablePath = opts.executablePath || detectExecutable(opts.path, engine)

  if (existing) {
    existing.installPath = opts.path
    existing.installedAt = Date.now()
    existing.executablePath = executablePath
    if (packageTags) {
      existing.packageTags = packageTags
      existing.version = packageTags.version
    } else if (version) {
      existing.version = version
    }
    existing.engine = engine || existing.engine || ''
    applyMetaToFile(existing, meta)
    applyMetaToThread(files, meta)
    await writeStore(files)
    broadcast()
    return present(existing)
  }

  const entry: StoredGameFile = {
    id: nextId(),
    threadId: opts.context.threadId,
    title: firstText(opts.context.title, meta.title) || 'Unknown',
    version,
    engine: engine || '',
    filename: basename(opts.path),
    archivePath: '',
    hash: opts.hash || '',
    size: opts.size || 0,
    downloadedAt: Date.now(),
    installPath: opts.path,
    installedAt: Date.now(),
    executablePath,
    lastPlayedAt: null,
    playtimeMs: 0,
    creator: opts.context.creator || meta.creator || '',
    coverUrl: opts.context.coverUrl || meta.coverUrl || null,
    rating: opts.context.rating || meta.rating || 0,
    likes: pickLikeCount(opts.context.likes, meta.likes),
    views: pickViewCount(opts.context.views, meta.views),
    threadUrl:
      opts.context.threadUrl || meta.threadUrl || `https://f95zone.to/threads/${opts.context.threadId}/`,
    prefixes: opts.context.prefixes?.length ? opts.context.prefixes : meta.prefixes,
    tags: opts.context.tags?.length ? opts.context.tags : meta.tags,
    timestamp: opts.context.timestamp || meta.timestamp || 0,
    updatedAt: opts.context.updatedAt || meta.updatedAt || '',
    screens: uniqueScreenUrls(opts.context.screens).length
      ? uniqueScreenUrls(opts.context.screens)
      : uniqueScreenUrls(meta.screens),
    packageTags
  }
  files.push(entry)
  applyMetaToThread(files, mergeThreadMeta(meta, entry))
  await writeStore(files)
  broadcast()
  return present(entry)
}

function installDest(file: Pick<StoredGameFile, 'title' | 'version'>): string {
  return expectedInstallPath(getLibraryDirSync(), file.title, file.version)
}

function fileStillPresent(file: StoredGameFile): boolean {
  if (installing.has(file.id)) return true
  return Boolean(file.archivePath && pathExists(file.archivePath)) || Boolean(file.installPath && pathExists(file.installPath))
}

function applyEngineHint(file: StoredGameFile, engineHint?: string, installPath?: string | null): void {
  const hinted = normalizeEngine(engineHint)
  if (hinted) file.engine = hinted
  if (!file.engine && installPath) file.engine = detectEngineFromInstall(installPath)
}

function usesRpgMakerSaves(file: StoredGameFile): boolean {
  return !file.engine || engineKind(file.engine) === 'rpgmaker'
}

async function syncRpgMakerForFile(file: StoredGameFile, mode: 'merge' | 'backup'): Promise<void> {
  if (!usesRpgMakerSaves(file)) return
  try {
    await syncRpgMakerSaves({
      installPath: file.installPath,
      threadId: file.threadId,
      title: file.title,
      mode
    })
  } catch (error) {
    console.warn('Could not sync RPG Maker saves', error)
  }
}

export async function installGameFile(id: string, engineHint?: string): Promise<GameLibraryFile> {
  const files = await readStore()
  const file = files.find((item) => item.id === id)
  if (!file) throw new Error('That file is not in the library.')
  if (!isInstallableLibraryPackage(file.packageTags)) {
    throw new Error('Only full game packages can be installed.')
  }
  if (!file.archivePath || !pathExists(file.archivePath)) {
    throw new Error('The archive is missing from disk.')
  }
  if (installing.has(id)) {
    throw new Error('That archive is already being installed.')
  }

  const pausedTorrentIds = await pauseTorrentsForArchive(file.archivePath, file.hash, {
    silent: true
  })

  const dest = installDest(file)
  installing.set(id, { percent: 0 })
  broadcast()

  try {
    if (pathExists(dest)) {
      assertManagedPath(dest)
      await removeTree(dest)
    }
    await extractArchive(file.archivePath, dest, (percent) => {
      installing.set(id, { percent })
      scheduleBroadcast()
    })
    file.installPath = dest
    file.installedAt = Date.now()
    file.installError = undefined
    file.installedPatches = undefined
    applyEngineHint(file, engineHint, dest)
    file.executablePath = detectExecutable(dest, file.engine)
    await writeStore(files)
    installing.delete(id)
    await syncRpgMakerForFile(file, 'merge')
    try {
      await ensureRenpyOptionsForLibraryFile(file)
    } catch (error) {
      console.warn('Could not apply Ren\'Py options', error)
    }
    broadcast()
    return present(file)
  } catch (error) {
    const message = error instanceof Error ? error.message : 'Could not extract that archive.'
    installing.delete(id)
    file.installError = message
    await writeStore(files)
    broadcast()
    throw new Error(message)
  } finally {
    await resumeTorrentsByIds(pausedTorrentIds)
  }
}

function rebaseStoredFilePaths(file: StoredGameFile, fromRoot: string, toRoot: string): void {
  if (file.installPath) file.installPath = rebasePath(file.installPath, fromRoot, toRoot)
  if (file.executablePath) file.executablePath = rebasePath(file.executablePath, fromRoot, toRoot)
  if (file.archivePath) file.archivePath = rebasePath(file.archivePath, fromRoot, toRoot)
  file.renpySaveDirectory = rebaseAbsolutePath(file.renpySaveDirectory, fromRoot, toRoot)
}

async function removeEmptyParentsAfterMove(oldPath: string): Promise<void> {
  const roots = [
    getLibraryDirSync(),
    getDownloadsDirSync(),
    ...getExtraLibraryDirsSync(),
    ...getExtraArchiveDirsSync()
  ]
  for (const root of roots) {
    await removeEmptyParents(oldPath, root)
  }
}

/** Move an installed game onto `{libraryDir}/{title}/{version}` and rewrite stored paths. */
export async function relocateGameInstall(id: string): Promise<GameLibraryFile> {
  if (installing.has(id)) throw new Error('That version is still being installed.')
  const { files, file } = await getFile(id)
  const oldPath = file.installPath
  if (!oldPath || !pathExists(oldPath)) throw new Error('That game is not installed.')
  const dest = installDest(file)
  if (installLayoutMatches(oldPath, dest)) return present(file)
  if (hasPlaySessionUnder(oldPath)) {
    throw new Error('Quit the game before moving its folder.')
  }
  const occupant = files.find(
    (item) =>
      item.id !== file.id &&
      item.installPath &&
      isSamePath(item.installPath, dest) &&
      !isSamePath(item.installPath, oldPath)
  )
  if (occupant) throw new Error('Another installed version already uses that folder.')

  assertManagedPath(dest)
  await moveInstallDirectory(oldPath, dest)

  for (const item of files) rebaseStoredFilePaths(item, oldPath, dest)
  if (file.installPath && pathExists(file.installPath)) {
    file.executablePath = detectExecutable(file.installPath, file.engine) || file.executablePath
  }

  await writeStore(files)
  await removeEmptyParentsAfterMove(oldPath)
  try {
    await rebaseSaveFolderPaths(oldPath, dest)
  } catch (error) {
    console.warn('Could not update save-folder paths after the move', error)
  }
  try {
    await rebasePendingImportPaths(oldPath, dest)
  } catch (error) {
    console.warn('Could not update import paths after the move', error)
  }
  broadcast()
  return present(file)
}

function patchSourceReady(file: StoredGameFile): boolean {
  return Boolean(file.archivePath && pathExists(file.archivePath))
}

function isRenpyInstalledGame(file: StoredGameFile): boolean {
  if (!file.installPath || !pathExists(file.installPath)) return false
  if (!isInstallableLibraryPackage(file.packageTags)) return false
  if (engineKind(file.engine) === 'renpy') return true
  return Boolean(findRenpyGameRoot(file.installPath))
}

/** Installed Ren'Py game versions on the same thread that do not already have this overlay. */
export function listUncensorPatchTargets(
  files: GameLibraryFile[],
  patch: GameLibraryFile
): GameLibraryFile[] {
  if (!isRenpyOverlayPackage(patch.packageTags)) return []
  return files
    .filter((file) => {
      if (file.threadId !== patch.threadId) return false
      if (!file.isInstalled || !isInstallableLibraryPackage(file.packageTags)) return false
      const kind = engineKind(file.engine)
      if (kind && kind !== 'renpy') return false
      return !gameHasInstalledPatch(file, patch)
    })
    .sort(compareLibraryFilesByVersion)
}

/**
 * Best-effort apply a Ren'Py patch, uncensor, mod, or walkthrough overlay into an installed game's `/game` folder.
 * Records the overlay on the target game; cleared when that game is uninstalled.
 */
export async function installUncensorPatch(
  patchId: string,
  targetFileId: string
): Promise<GameLibraryFile> {
  const files = await readStore()
  const patch = files.find((item) => item.id === patchId)
  const noun = renpyOverlayLabel(renpyOverlayKind(patch?.packageTags))
  if (!patch) throw new Error(`That ${noun} is not in the library.`)
  if (!isRenpyOverlayPackage(patch.packageTags)) {
    throw new Error(
      'Only Ren\'Py patches, uncensor patches, mods, and walkthroughs can be installed this way.'
    )
  }
  if (!patchSourceReady(patch)) {
    throw new Error(`The ${noun} file is missing from disk.`)
  }
  const sourcePath = patch.archivePath
  if (!isArchivePath(sourcePath) && !isRenpyOverlayFilePath(sourcePath)) {
    throw new Error(`A ${noun} must be a .rpy/.rpyc/.rpa file or a zip/7z/rar archive.`)
  }
  if (installing.has(patchId) || installing.has(targetFileId)) {
    throw new Error('An install is already in progress for that file.')
  }

  const target = files.find((item) => item.id === targetFileId)
  if (!target) throw new Error('That game version is not in the library.')
  if (target.threadId !== patch.threadId) {
    throw new Error(`That ${noun} belongs to a different game.`)
  }
  if (!isRenpyInstalledGame(target)) {
    throw new Error(`Install a Ren'Py game version first, then apply the ${noun}.`)
  }
  if (gameHasInstalledPatch(target, patch)) {
    throw new Error(`That ${noun} is already installed on this game version.`)
  }

  const gameRoot = findRenpyGameRoot(target.installPath || '')
  if (!gameRoot) {
    throw new Error('Could not find the Ren\'Py game folder for that install.')
  }
  const targetGameDir = gameDirFromRoot(gameRoot)
  const tempParent = join(getLibraryDirSync(), '.tmp-patches')

  const pausedTorrentIds = await pauseTorrentsForArchive(sourcePath, patch.hash, {
    silent: true
  })

  installing.set(patchId, { percent: 0 })
  broadcast()

  try {
    const installable = await isUncensorPatchInstallable(sourcePath)
    if (!installable) {
      throw new Error('That file is not a supported Ren\'Py overlay layout.')
    }
    const meta = {
      patchId: patch.id,
      hash: patch.hash,
      filename: patch.filename || basename(sourcePath)
    }
    const applied = await applyUncensorPatchToGameDir(
      sourcePath,
      targetGameDir,
      tempParent,
      meta,
      (percent) => {
        installing.set(patchId, { percent })
        scheduleBroadcast()
      }
    )

    const entry: InstalledPatchRef = {
      patchId: patch.id,
      hash: patch.hash,
      filename: patch.filename || basename(sourcePath),
      installedAt: Date.now(),
      uninstallSlot: applied.uninstallSlot || getUncensorUninstallSlot(meta),
      kind: renpyOverlayKind(patch.packageTags) || undefined
    }
    const existing = target.installedPatches ?? []
    target.installedPatches = [
      ...existing.filter((item) => item.patchId !== entry.patchId && item.hash !== entry.hash),
      entry
    ]
    if (!target.engine) target.engine = "Ren'Py"
    patch.installError = undefined
    patch.uncensorInstallable = true
    patch.overlayProbe = OVERLAY_PROBE
    await writeStore(files)
    installing.delete(patchId)
    broadcast()
    return present(target)
  } catch (error) {
    const message = error instanceof Error ? error.message : `Could not install that ${noun}.`
    installing.delete(patchId)
    patch.installError = message
    await writeStore(files)
    broadcast()
    throw new Error(message)
  } finally {
    await resumeTorrentsByIds(pausedTorrentIds)
  }
}

/**
 * Remove an applied Ren'Py overlay from an installed game using on-disk `.uninstall` instructions.
 * Works even if the original overlay archive was removed from the library.
 */
export async function uninstallUncensorPatch(
  gameFileId: string,
  patchRef: { patchId?: string; hash?: string; uninstallSlot?: string }
): Promise<GameLibraryFile> {
  const { files, file: target } = await getFile(gameFileId)
  if (!isRenpyInstalledGame(target)) {
    throw new Error('That Ren\'Py game version is not installed.')
  }
  if (installing.has(gameFileId)) {
    throw new Error('That game is busy with another install.')
  }

  const gameRoot = findRenpyGameRoot(target.installPath || '')
  if (!gameRoot) {
    throw new Error('Could not find the Ren\'Py game folder for that install.')
  }
  const targetGameDir = gameDirFromRoot(gameRoot)

  const match = {
    patchId: patchRef.patchId || '',
    hash: patchRef.hash || '',
    uninstallSlot: patchRef.uninstallSlot
  }
  if (!match.patchId && !match.hash && !match.uninstallSlot) {
    throw new Error('Which overlay should be removed?')
  }

  installing.set(gameFileId, { percent: 5 })
  broadcast()
  try {
    await removeUncensorPatchFromGameDir(targetGameDir, match)
    target.installedPatches = (target.installedPatches ?? []).filter((item) => {
      if (match.uninstallSlot && item.uninstallSlot === match.uninstallSlot) return false
      if (match.hash && item.hash && item.hash === match.hash) return false
      if (match.patchId && item.patchId && item.patchId === match.patchId) return false
      return true
    })
    if (!target.installedPatches.length) target.installedPatches = undefined
    await writeStore(files)
    installing.delete(gameFileId)
    broadcast()
    return present(target)
  } catch (error) {
    installing.delete(gameFileId)
    broadcast()
    throw error instanceof Error ? error : new Error(String(error))
  }
}

export async function showGameArchive(id: string): Promise<void> {
  const files = await readStore()
  const file = files.find((item) => item.id === id)
  if (!file?.archivePath || !pathExists(file.archivePath)) {
    throw new Error('The archive is missing from disk.')
  }
  await pauseTorrentsForArchive(file.archivePath, file.hash)
  shell.showItemInFolder(file.archivePath)
}

/** Open a walkthrough document with the system viewer, extracting from an archive when needed. */
export async function openWalkthroughDocument(id: string): Promise<void> {
  const files = await readStore()
  const file = files.find((item) => item.id === id)
  if (!file) throw new Error('That file is not in the library.')
  if (!isWalkthroughPackage(file.packageTags)) {
    throw new Error('Only walkthroughs can be opened this way.')
  }
  const sourcePath = file.archivePath
  if (!sourcePath || !pathExists(sourcePath)) {
    throw new Error('That walkthrough is missing from disk.')
  }

  const pausedTorrentIds = await pauseTorrentsForArchive(sourcePath, file.hash, { silent: true })
  try {
    if (isWalkthroughDocumentPath(sourcePath) && !isArchivePath(sourcePath)) {
      const error = await shell.openPath(sourcePath)
      if (error) throw new Error(error)
      file.documentOpenable = true
      file.documentProbe = DOCUMENT_PROBE
      await writeStore(files)
      broadcast()
      return
    }
    if (!isArchivePath(sourcePath)) {
      throw new Error('That walkthrough is not a document or an archive of documents.')
    }
    const dest = join(getLibraryDirSync(), '.tmp-walkthroughs', file.id)
    await rm(toFsPath(dest), { recursive: true, force: true })
    const docs = await extractWalkthroughDocuments(sourcePath, dest)
    if (!docs.length) {
      file.documentOpenable = false
      file.documentProbe = DOCUMENT_PROBE
      await writeStore(files)
      broadcast()
      throw new Error('No document was found in that walkthrough.')
    }
    file.documentOpenable = true
    file.documentProbe = DOCUMENT_PROBE
    await writeStore(files)
    broadcast()
    for (const doc of docs) {
      const error = await shell.openPath(doc)
      if (error) throw new Error(error)
    }
  } catch (error) {
    if (error instanceof Error) throw error
    throw new Error('Could not open that walkthrough.')
  } finally {
    await resumeTorrentsByIds(pausedTorrentIds)
  }
}

export async function showGameInstall(id: string): Promise<void> {
  const files = await readStore()
  const file = files.find((item) => item.id === id)
  if (!file?.installPath || !pathExists(file.installPath)) {
    throw new Error('That game is not installed.')
  }
  const error = await shell.openPath(file.installPath)
  if (error) throw new Error(error)
}

async function requireInstalled(id: string): Promise<StoredGameFile> {
  const files = await readStore()
  const file = files.find((item) => item.id === id)
  if (!file) throw new Error('That file is not in the library.')
  if (!file.installPath || !pathExists(file.installPath)) {
    throw new Error('That game is not installed.')
  }
  return file
}

async function resolvePlayableExe(
  file: StoredGameFile,
  parent?: BrowserWindow | null,
  forcePick = false
): Promise<string> {
  if (!forcePick && file.executablePath && pathExists(file.executablePath)) {
    return resolveLongPath(file.executablePath)
  }
  if (!forcePick && file.installPath) {
    const detected = detectExecutable(file.installPath, file.engine)
    if (detected) {
      file.executablePath = detected
      const files = await readStore()
      const current = files.find((item) => item.id === file.id)
      if (current) current.executablePath = detected
      await writeStore(files)
      broadcast()
      return detected
    }
  }
  const picked = await pickExecutable(file.installPath || '', parent)
  if (!picked) throw new Error('No executable selected.')
  file.executablePath = picked
  const files = await readStore()
  const current = files.find((item) => item.id === file.id)
  if (current) current.executablePath = picked
  await writeStore(files)
  broadcast()
  return picked
}

export function latestInstalledFile(
  files: GameLibraryFile[],
  hint?: string | LatestInstalledHint | null
): GameLibraryFile | null {
  return latestInstalledLibraryFile(files, hint)
}

const launching = new Map<string, Promise<GameLibraryFile>>()

export function playGameFile(
  id: string,
  parent?: BrowserWindow | null,
  engineHint?: string
): Promise<GameLibraryFile> {
  const pending = launching.get(id)
  if (pending) return pending
  const task = launchGameFile(id, parent, engineHint).finally(() => {
    if (launching.get(id) === task) launching.delete(id)
  })
  launching.set(id, task)
  return task
}

async function launchGameFile(
  id: string,
  parent?: BrowserWindow | null,
  engineHint?: string
): Promise<GameLibraryFile> {
  await waitForPlaySessionStop(id)
  const file = await requireInstalled(id)
  const hinted = normalizeEngine(engineHint)
  if (hinted && !file.engine) {
    file.engine = hinted
    const files = await readStore()
    const current = files.find((item) => item.id === file.id)
    if (current) current.engine = hinted
    await writeStore(files)
  }
  const exe = await resolvePlayableExe(file, parent)
  if (isHtmlLaunchPath(exe)) {
    if (!file.engine) {
      file.engine = 'HTML'
      const files = await readStore()
      const current = files.find((item) => item.id === file.id)
      if (current && !current.engine) current.engine = 'HTML'
      await writeStore(files)
    }
    const { launchHtmlGame } = await import('./html-game/window')
    await launchHtmlGame({
      fileId: file.id,
      threadId: file.threadId,
      title: file.title,
      version: libraryFileVersion(file) || file.version,
      installPath: file.installPath || dirname(exe),
      htmlPath: exe,
      parent
    })
  } else {
    if (getPlaySession(file.id)) return present(file)
    await syncRpgMakerForFile(file, 'merge')
    const launched = await launchExecutable(exe, getSandboxieLaunchSync())
    startPlaySession({
      fileId: file.id,
      threadId: file.threadId,
      version: libraryFileVersion(file) || file.version,
      pid: launched.pid,
      installPath: file.installPath || dirname(exe),
      backupSaves: usesRpgMakerSaves(file)
    })
  }
  const playVersion = libraryFileVersion(file) || file.version
  file.lastPlayedAt = Date.now()
  const files = await readStore()
  const current = files.find((item) => item.id === file.id)
  if (current) current.lastPlayedAt = file.lastPlayedAt
  await writeStore(files)
  await recordSubscriptionPlay(file.threadId, playVersion)
  broadcast()
  return present(file)
}

export async function playLatestGameFile(
  threadId: number,
  parent?: BrowserWindow | null,
  engineHint?: string
): Promise<GameLibraryFile> {
  const files = await listGameFiles(threadId)
  const sub = (await listSubscriptions()).find((game) => game.threadId === threadId)
  const latest = latestInstalledFile(files, {
    catalogVersion: sub?.version,
    playedVersions: sub?.playedVersions
  })
  if (!latest) throw new Error('No installed version is available to play.')
  return playGameFile(latest.id, parent, engineHint)
}

export async function chooseGameExecutable(
  id: string,
  parent?: BrowserWindow | null
): Promise<GameLibraryFile> {
  const file = await requireInstalled(id)
  await resolvePlayableExe(file, parent, true)
  return present((await readStore()).find((item) => item.id === id) ?? file)
}

export async function getGameFile(id: string): Promise<StoredGameFile> {
  const { file } = await getFile(id)
  return file
}

export async function setRenpySaveDirectory(id: string, saveDirectory: string | null | undefined): Promise<void> {
  const { files, file } = await getFile(id)
  if (saveDirectory === undefined) {
    delete file.renpySaveDirectory
  } else {
    file.renpySaveDirectory = saveDirectory
  }
  await writeStore(files)
  broadcast()
}

export async function setRenpySaveDirectoryForThread(
  threadId: number,
  saveDirectory: string | null | undefined
): Promise<void> {
  if (!threadId) return
  const files = await readStore()
  let changed = false
  for (const file of files) {
    if (file.threadId !== threadId) continue
    if (file.engine && engineKind(file.engine) === 'rpgmaker') continue
    if (saveDirectory === undefined) {
      if (file.renpySaveDirectory === undefined) continue
      delete file.renpySaveDirectory
      changed = true
      continue
    }
    if (file.renpySaveDirectory !== saveDirectory) {
      file.renpySaveDirectory = saveDirectory
      changed = true
    }
  }
  if (!changed) return
  await writeStore(files)
  broadcast()
}

function isInside(target: string, root: string): boolean {
  const resolved = resolve(target)
  const base = resolve(root)
  return resolved === base || resolved.startsWith(base + sep)
}

function assertManagedPath(target: string): void {
  if (isInside(target, getLibraryDirSync()) || isInside(target, getDownloadsDirSync())) return
  for (const dir of getExtraArchiveDirsSync()) {
    if (isInside(target, dir)) return
  }
  for (const dir of getExtraLibraryDirsSync()) {
    if (isInside(target, dir)) return
  }
  throw new Error('Refusing to delete a path outside the library or downloads folders.')
}

async function removePath(target: string | null | undefined): Promise<void> {
  if (!target || !pathExists(target)) return
  assertManagedPath(target)
  await removeTree(target)
}

async function removeEmptyParents(start: string | null | undefined, stopAt: string): Promise<void> {
  if (!start) return
  let current = dirname(resolve(start))
  const root = resolve(stopAt)
  while (current.startsWith(root + sep) || current === root) {
    if (current === root) break
    try {
      const entries = await readdir(toFsPath(current))
      if (entries.length) break
      assertManagedPath(current)
      await rm(toFsPath(current), { recursive: false })
      current = dirname(current)
    } catch {
      break
    }
  }
}

async function getFile(id: string): Promise<{ files: StoredGameFile[]; file: StoredGameFile }> {
  const files = await readStore()
  const file = files.find((item) => item.id === id)
  if (!file) throw new Error('That file is not in the library.')
  return { files, file }
}

/** Update OS / content kind / version on a file already in the library. */
export async function updateGameFileTags(
  id: string,
  tags: PackageInstallTags
): Promise<GameLibraryFile> {
  if (installing.has(id)) throw new Error('That version is still being installed.')
  const normalized = normalizePackageInstallTags(tags)
  const { files, file } = await getFile(id)
  file.packageTags = {
    os: normalized.os,
    contentKind: normalized.contentKind,
    version: normalized.version
  }
  file.version = normalized.version
  file.uncensorInstallable = undefined
  file.overlayProbe = undefined
  file.documentOpenable = undefined
  file.documentProbe = undefined
  await probePackageFlags(file)
  await writeStore(files)
  broadcast()
  void reportSignedInstall(file.hash, normalized).catch((error) => {
    console.warn('[library] could not report updated package tags', error)
  })
  const installPath = file.installPath
  if (installPath && pathExists(installPath)) {
    const dest = installDest(file)
    if (!installLayoutMatches(installPath, dest)) {
      try {
        return await relocateGameInstall(id)
      } catch (error) {
        console.warn('[library] could not move install folder after tag change', error)
      }
    }
  }
  return present(file)
}

function assertFileIdle(id: string): void {
  const job = installing.get(id)
  if (!job) return
  if (job.kind === 'uninstall') throw new Error('That version is already being uninstalled.')
  throw new Error('That version is still being installed.')
}

export async function uninstallGameFile(id: string): Promise<GameLibraryFile> {
  assertFileIdle(id)
  const { files, file } = await getFile(id)
  installing.set(id, { kind: 'uninstall', percent: 0 })
  broadcast()
  try {
    stopPlaySession(id)
    await waitForPlaySessionStop(id)
    const installPath = file.installPath
    if (installPath) await killProcessesUnder(installPath)
    await syncRpgMakerForFile(file, 'backup')
    await removePath(installPath)
    await removeEmptyParents(installPath, getLibraryDirSync())
    file.installPath = null
    file.installedAt = null
    file.executablePath = null
    file.installError = undefined
    file.installedPatches = undefined
    if (fileStillPresent(file)) await writeStore(files)
    else await writeStore(files.filter((item) => item.id !== id))
  } finally {
    installing.delete(id)
    broadcast()
  }
  return present(file)
}

export async function removeGameArchive(id: string): Promise<GameLibraryFile> {
  if (installing.has(id)) throw new Error('That version is still being installed.')
  const { files, file } = await getFile(id)
  const removedHash = file.hash
  await removePath(file.archivePath)
  file.archivePath = ''
  // Keep hash for history, but stop seeding so P2P re-download can start without restart.
  if (removedHash) {
    try {
      await teardownP2pForContentHash(removedHash)
      await removeTorrentMapEntry(removedHash)
    } catch (error) {
      console.warn('[library] p2p teardown after archive remove failed', error)
    }
  }
  if (fileStillPresent(file)) await writeStore(files)
  else await writeStore(files.filter((item) => item.id !== id))
  broadcast()
  return present(file)
}

export async function removeGameVersion(id: string): Promise<GameLibraryFile[]> {
  assertFileIdle(id)
  const { files, file } = await getFile(id)
  installing.set(id, { kind: 'uninstall', percent: 0 })
  broadcast()
  try {
    stopPlaySession(id)
    await waitForPlaySessionStop(id)
    const removedHash = file.hash
    const installPath = file.installPath
    if (installPath) await killProcessesUnder(installPath)
    await syncRpgMakerForFile(file, 'backup')
    await removePath(installPath)
    await removeEmptyParents(installPath, getLibraryDirSync())
    await removePath(file.archivePath)
    if (removedHash) {
      try {
        await teardownP2pForContentHash(removedHash)
        await removeTorrentMapEntry(removedHash)
      } catch (error) {
        console.warn('[library] p2p teardown after version remove failed', error)
      }
    }
    const next = files.filter((item) => item.id !== id)
    await writeStore(next)
  } finally {
    installing.delete(id)
    broadcast()
  }
  return listGameFiles(file.threadId)
}

export async function addFilePlaytime(id: string, deltaMs: number): Promise<void> {
  if (!Number.isFinite(deltaMs) || deltaMs <= 0) return
  const files = await readStore()
  const file = files.find((item) => item.id === id)
  if (!file) return
  file.playtimeMs = (file.playtimeMs || 0) + Math.round(deltaMs)
  await writeStore(files)
  broadcast()
}

export async function adoptRunningLibrarySessions(): Promise<void> {
  const files = await readStore()
  const running = await listProcessExecutables()
  if (!running.length) return
  for (const file of files) {
    if (!file.installPath || getPlaySession(file.id)) continue
    const found = running.find((item) => pathIsInside(file.installPath || '', item.path))
    if (!found) continue
    startPlaySession({
      fileId: file.id,
      threadId: file.threadId,
      version: libraryFileVersion(file) || file.version,
      pid: found.pid,
      installPath: file.installPath,
      backupSaves: usesRpgMakerSaves(file)
    })
  }
}
