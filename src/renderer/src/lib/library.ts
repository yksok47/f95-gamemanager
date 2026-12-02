import { useEffect, useMemo, useState } from 'react'
import type {
  GameLibraryFile,
  IdentifiedSaveFolder,
  InstalledPatchRef,
  PlaySessionStatus,
  RenpyOverlayKind,
  Subscription,
  VersionPlayStat
} from '@shared/types'
import {
  gameHasInstalledPatch,
  isInstallableLibraryPackage,
  isRenpyOverlayKind,
  isRenpyOverlayPackage,
  renpyOverlayKind
} from '@shared/types'
import { maxLikeCount, maxViewCount } from '@shared/counts'
import { engineKind } from '@shared/engines'
import {
  compareLibraryFilesByVersion,
  latestInstalledLibraryFile,
  libraryFileVersion,
  mergeVersionPlayStats,
  pendingUpdateLibraryFile,
  versionPlayStatsFromFiles,
  type LatestInstalledHint
} from '@shared/updates'
import type { ThreadDownloadProgress } from './downloads'

export type GameLibraryStatus = {
  hasArchive: boolean
  isInstalled: boolean
  installedVersion: string | null
  engine: string | null
  installPercent: number | null
  uninstalling: boolean
  hasSaves: boolean
  installedIds: string[]
  diskFileIds: string[]
  latestInstalledId: string | null
  pendingInstallId: string | null
  pendingInstallVersion: string | null
}

export type LibraryGame = {
  threadId: number
  title: string
  creator: string
  version: string
  coverUrl: string | null
  rating: number
  likes: number
  views: number
  engine: string
  prefixes: number[]
  tags: number[]
  timestamp: number
  updatedAt?: string
  threadUrl: string
  screens: string[]
  lastPlayedVersion: string
  lastPlayedAt: number
  playtimeMs: number
  playedVersions: VersionPlayStat[]
  downloadedAt: number
  /** Identified save folder with no installed copy or archive. */
  savesOnly?: boolean
}

export type LibraryExclusiveKind = 'saves' | 'archive' | 'install'

/** Exclusive storage kind, or null when the game has a mix / is still downloading. */
export function libraryExclusiveKind(
  game: Pick<LibraryGame, 'savesOnly'>,
  status?: Pick<GameLibraryStatus, 'hasArchive' | 'isInstalled'> | null
): LibraryExclusiveKind | null {
  if (game.savesOnly) return 'saves'
  const hasArchive = Boolean(status?.hasArchive)
  const isInstalled = Boolean(status?.isInstalled)
  if (hasArchive && !isInstalled) return 'archive'
  if (isInstalled && !hasArchive) return 'install'
  return null
}

function versionHintByThread(
  hints?: Iterable<{ threadId: number; version?: string; playedVersions?: VersionPlayStat[] }>
): Map<number, LatestInstalledHint> {
  const map = new Map<number, LatestInstalledHint>()
  if (!hints) return map
  for (const hint of hints) {
    map.set(hint.threadId, {
      catalogVersion: hint.version,
      playedVersions: hint.playedVersions
    })
  }
  return map
}

export function summarizeLibrary(
  files: GameLibraryFile[],
  hints?: Iterable<{ threadId: number; version?: string; playedVersions?: VersionPlayStat[] }>
): Map<number, GameLibraryStatus> {
  const byThread = new Map<number, GameLibraryFile[]>()
  for (const file of files) {
    const list = byThread.get(file.threadId)
    if (list) list.push(file)
    else byThread.set(file.threadId, [file])
  }

  const versionHints = versionHintByThread(hints)
  const result = new Map<number, GameLibraryStatus>()
  for (const [threadId, items] of byThread) {
    const hint = versionHints.get(threadId)
    const latest = latestInstalledLibraryFile(items, hint)
    const pending = pendingUpdateLibraryFile(
      items,
      latest,
      hint?.catalogVersion,
      hint?.playedVersions
    )
    const status: GameLibraryStatus = {
      hasArchive: items.some(
        (file) => file.hasArchive && isInstallableLibraryPackage(file.packageTags)
      ),
      isInstalled: Boolean(latest),
      installedVersion: latest ? libraryFileVersion(latest) || latest.version || null : null,
      engine: items.find((file) => file.engine)?.engine || null,
      installPercent: items.find((file) => file.installPercent != null)?.installPercent ?? null,
      uninstalling: items.some((file) => file.uninstalling),
      hasSaves: false,
      installedIds: items
        .filter((file) => file.isInstalled && isInstallableLibraryPackage(file.packageTags))
        .map((file) => file.id),
      diskFileIds: items
        .filter((file) => file.hasArchive || file.isInstalled)
        .map((file) => file.id),
      latestInstalledId: latest?.id ?? null,
      pendingInstallId: pending?.id ?? null,
      pendingInstallVersion: pending ? libraryFileVersion(pending) || pending.version || null : null
    }
    if (
      status.hasArchive ||
      status.isInstalled ||
      status.installPercent != null ||
      status.uninstalling ||
      items.some((file) => file.hasArchive || file.isInstalled)
    ) {
      result.set(threadId, status)
    }
  }
  return result
}

/** Installed Ren'Py game versions that can receive this patch, uncensor, mod, or walkthrough overlay. */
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

export function installedOverlayKind(
  patch: InstalledPatchRef,
  files: GameLibraryFile[]
): RenpyOverlayKind | null {
  if (isRenpyOverlayKind(patch.kind)) return patch.kind
  const source = files.find(
    (file) => file.id === patch.patchId || (Boolean(patch.hash) && file.hash === patch.hash)
  )
  return source ? renpyOverlayKind(source.packageTags) : null
}

export function summarizeInstalledOverlayKind(
  patches: InstalledPatchRef[] | null | undefined,
  files: GameLibraryFile[]
): RenpyOverlayKind | 'mixed' | null {
  if (!patches?.length) return null
  const kinds = new Set<RenpyOverlayKind>()
  for (const patch of patches) {
    const kind = installedOverlayKind(patch, files)
    if (kind) kinds.add(kind)
  }
  if (kinds.size === 1) return [...kinds][0]
  if (kinds.size > 1) return 'mixed'
  return null
}

export function overlayListLabel(kind: RenpyOverlayKind | 'mixed' | null): string {
  if (kind === 'mod') return 'Mod'
  if (kind === 'uncensor') return 'Uncensor'
  if (kind === 'patch') return 'Patch'
  if (kind === 'walkthrough') return 'Walkthrough'
  return 'Applied'
}

export function overlayRemoveNoun(kind: RenpyOverlayKind | 'mixed' | null): string {
  if (kind === 'mod') return 'mod'
  if (kind === 'uncensor') return 'uncensor'
  if (kind === 'patch') return 'patch'
  if (kind === 'walkthrough') return 'walkthrough'
  return 'overlay'
}

export function gamesWithPatchInstalled(
  files: GameLibraryFile[],
  patch: GameLibraryFile
): GameLibraryFile[] {
  return files.filter(
    (file) =>
      file.threadId === patch.threadId &&
      file.isInstalled &&
      isInstallableLibraryPackage(file.packageTags) &&
      gameHasInstalledPatch(file, patch)
  )
}

const EMPTY_SAVE_STATUS: GameLibraryStatus = {
  hasArchive: false,
  isInstalled: false,
  installedVersion: null,
  engine: null,
  installPercent: null,
  uninstalling: false,
  hasSaves: true,
  installedIds: [],
  diskFileIds: [],
  latestInstalledId: null,
  pendingInstallId: null,
  pendingInstallVersion: null
}

export function saveThreadIds(folders: IdentifiedSaveFolder[]): Set<number> {
  const ids = new Set<number>()
  for (const item of folders) {
    if (item.threadId > 0) ids.add(item.threadId)
  }
  return ids
}

/** Mark identified save folders on library rows, and add save-only stubs so tiles can show the icon. */
export function withSavePresence(
  library: Map<number, GameLibraryStatus>,
  saveIds: Set<number>
): Map<number, GameLibraryStatus> {
  if (!saveIds.size) return library
  const next = new Map<number, GameLibraryStatus>()
  for (const [threadId, status] of library) {
    const hasSaves = saveIds.has(threadId)
    next.set(threadId, hasSaves === status.hasSaves ? status : { ...status, hasSaves })
  }
  for (const threadId of saveIds) {
    if (next.has(threadId)) continue
    next.set(threadId, { ...EMPTY_SAVE_STATUS })
  }
  return next
}

export function libraryFileBusy(
  file: Pick<GameLibraryFile, 'installPercent' | 'uninstalling'>
): boolean {
  return file.installPercent != null || Boolean(file.uninstalling)
}

/** True when the game has an archive, install, or in-progress extract — not saves-only. */
export function hasLibraryCopy(status?: GameLibraryStatus | null): boolean {
  return Boolean(
    status &&
      (status.hasArchive ||
        status.isInstalled ||
        status.installPercent != null ||
        status.uninstalling)
  )
}

type SnapshotStore<T> = {
  value: T
  listeners: Set<(next: T) => void>
  started: boolean
}

function emitStore<T>(store: SnapshotStore<T>, next: T): void {
  store.value = next
  for (const listener of store.listeners) listener(next)
}

function useSnapshotStore<T>(store: SnapshotStore<T>, start: () => void): T {
  const [value, setValue] = useState(store.value)
  useEffect(() => {
    start()
    store.listeners.add(setValue)
    setValue(store.value)
    return () => {
      store.listeners.delete(setValue)
    }
  }, [start, store])
  return value
}

type ReadyList<T> = { items: T; ready: boolean }

const libraryFilesStore: SnapshotStore<ReadyList<GameLibraryFile[]>> = {
  value: { items: [], ready: false },
  listeners: new Set(),
  started: false
}

const saveFolderIdsStore: SnapshotStore<ReadyList<Set<number>>> = {
  value: { items: new Set(), ready: false },
  listeners: new Set(),
  started: false
}

const saveOnlyStore: SnapshotStore<ReadyList<IdentifiedSaveFolder[]>> = {
  value: { items: [], ready: false },
  listeners: new Set(),
  started: false
}

function startLibraryFilesStore(): void {
  if (libraryFilesStore.started) return
  libraryFilesStore.started = true
  window.api.library.onChange((items) => emitStore(libraryFilesStore, { items, ready: true }))
  void window.api.library.list().then(
    (items) => emitStore(libraryFilesStore, { items, ready: true }),
    () => emitStore(libraryFilesStore, { items: libraryFilesStore.value.items, ready: true })
  )
}

function startSaveFolderIdsStore(): void {
  if (saveFolderIdsStore.started) return
  saveFolderIdsStore.started = true
  let timer: number | null = null

  function load(): void {
    void window.api.library.identifiedSaveFolders().then(
      (items) => emitStore(saveFolderIdsStore, { items: saveThreadIds(items), ready: true }),
      () => emitStore(saveFolderIdsStore, { items: saveFolderIdsStore.value.items, ready: true })
    )
  }

  function schedule(): void {
    if (timer) window.clearTimeout(timer)
    timer = window.setTimeout(load, 200)
  }

  load()
  window.api.library.onSaveFoldersChange(schedule)
  window.api.library.onChange(schedule)
}

function startSaveOnlyStore(): void {
  if (saveOnlyStore.started) return
  saveOnlyStore.started = true
  let timer: number | null = null

  function load(): void {
    void window.api.library.saveOnlyItems().then(
      (items) => emitStore(saveOnlyStore, { items, ready: true }),
      () => emitStore(saveOnlyStore, { items: saveOnlyStore.value.items, ready: true })
    )
  }

  function schedule(): void {
    if (timer) window.clearTimeout(timer)
    timer = window.setTimeout(load, 200)
  }

  load()
  window.api.library.onSaveFoldersChange(schedule)
  window.api.library.onChange(schedule)
}

export function useIdentifiedSaveThreadIds(): Set<number> {
  return useSnapshotStore(saveFolderIdsStore, startSaveFolderIdsStore).items
}

export function useLibraryByThread(): Map<number, GameLibraryStatus> {
  const files = useLibraryFiles()
  const [subscriptions, setSubscriptions] = useState<
    Array<{ threadId: number; version?: string; playedVersions?: VersionPlayStat[] }>
  >([])
  const saveIds = useIdentifiedSaveThreadIds()

  useEffect(() => {
    let cancelled = false
    void window.api.subscriptions.list().then((items) => {
      if (!cancelled) setSubscriptions(items)
    })
    const stop = window.api.subscriptions.onChange(setSubscriptions)
    return () => {
      cancelled = true
      stop()
    }
  }, [])

  return useMemo(
    () => withSavePresence(summarizeLibrary(files, subscriptions), saveIds),
    [files, saveIds, subscriptions]
  )
}

export function useLibraryFiles(): GameLibraryFile[] {
  return useSnapshotStore(libraryFilesStore, startLibraryFilesStore).items
}

export function useLibraryReady(): boolean {
  const files = useSnapshotStore(libraryFilesStore, startLibraryFilesStore)
  const saves = useSnapshotStore(saveOnlyStore, startSaveOnlyStore)
  return files.ready && saves.ready
}

export function groupLibraryGames(
  files: GameLibraryFile[],
  subscriptions: Subscription[]
): LibraryGame[] {
  const followed = new Map(subscriptions.map((game) => [game.threadId, game]))
  const byThread = new Map<number, GameLibraryFile[]>()
  for (const file of files) {
    if (!file.hasArchive && !file.isInstalled) continue
    const list = byThread.get(file.threadId)
    if (list) list.push(file)
    else byThread.set(file.threadId, [file])
  }

  const games: LibraryGame[] = []
  for (const [threadId, items] of byThread) {
    const sub = followed.get(threadId)
    const latestInstalled = latestInstalledLibraryFile(items, {
      catalogVersion: sub?.version,
      playedVersions: sub?.playedVersions
    })
    let newest = items[0]
    let lastPlayed = items[0]
    for (const file of items) {
      if ((file.downloadedAt || 0) > (newest.downloadedAt || 0)) newest = file
      if ((file.lastPlayedAt || 0) >= (lastPlayed.lastPlayedAt || 0)) lastPlayed = file
    }
    const coverUrl =
      items.map((file) => file.coverUrl).find(Boolean) || sub?.coverUrl || null
    const prefixes =
      items.map((file) => file.prefixes).find((list) => list?.length) ||
      sub?.prefixes ||
      []
    const tags = items.map((file) => file.tags).find((list) => list?.length) || sub?.tags || []
    const screens =
      items.map((file) => file.screens).find((list) => list?.length) || sub?.screens || []
    games.push({
      threadId,
      title: items.map((file) => file.title).find((value) => value?.trim()) || sub?.title || newest.title,
      creator: items.map((file) => file.creator).find((value) => value?.trim()) || sub?.creator || '',
      version: (latestInstalled && libraryFileVersion(latestInstalled)) || newest.version,
      coverUrl,
      rating: Math.max(0, ...items.map((file) => file.rating || 0), sub?.rating || 0),
      likes: maxLikeCount(...items.map((file) => file.likes), sub?.likes),
      views: maxViewCount(...items.map((file) => file.views), sub?.views),
      engine: items.map((file) => file.engine).find(Boolean) || sub?.engine || '',
      prefixes,
      tags,
      screens,
      timestamp: Math.max(
        0,
        ...items.map((file) => file.timestamp || 0),
        sub?.timestamp || 0,
        newest.downloadedAt
      ),
      updatedAt: items.map((file) => file.updatedAt).find(Boolean) || sub?.updatedAt || '',
      threadUrl:
        items.map((file) => file.threadUrl).find(Boolean) ||
        sub?.threadUrl ||
        `https://f95zone.to/threads/${threadId}/`,
      lastPlayedVersion: lastPlayed?.lastPlayedAt
        ? lastPlayed.version
        : sub?.lastPlayedVersion || '',
      lastPlayedAt: Math.max(
        0,
        ...items.map((file) => file.lastPlayedAt || 0),
        sub?.lastPlayedAt || 0
      ),
      playtimeMs: Math.max(
        sub?.playtimeMs || 0,
        items.reduce((sum, file) => sum + (file.playtimeMs || 0), 0)
      ),
      playedVersions: mergeVersionPlayStats(
        versionPlayStatsFromFiles(items),
        sub?.playedVersions
      ),
      downloadedAt: Math.max(...items.map((file) => file.downloadedAt || 0))
    })
  }
  return games
}

/** Append in-progress downloads that do not have a library file yet. Cancelled transfers are omitted by the caller. */
export function mergeDownloadingLibraryGames(
  games: LibraryGame[],
  pending: Map<number, ThreadDownloadProgress>,
  subscriptions: Subscription[]
): LibraryGame[] {
  if (!pending.size) return games
  const existing = new Set(games.map((game) => game.threadId))
  const followed = new Map(subscriptions.map((game) => [game.threadId, game]))
  const extra: LibraryGame[] = []
  for (const [threadId, download] of pending) {
    if (existing.has(threadId)) continue
    const sub = followed.get(threadId)
    extra.push({
      threadId,
      title: (sub?.title || download.title).trim() || `Thread ${threadId}`,
      creator: sub?.creator || download.creator || '',
      version: download.version || sub?.version || '',
      coverUrl: sub?.coverUrl || download.coverUrl,
      rating: sub?.rating || 0,
      likes: sub?.likes || 0,
      views: sub?.views || 0,
      engine: sub?.engine || download.engine || '',
      prefixes: sub?.prefixes || [],
      tags: sub?.tags || [],
      screens: sub?.screens || [],
      timestamp: sub?.timestamp || 0,
      updatedAt: sub?.updatedAt || '',
      threadUrl: sub?.threadUrl || `https://f95zone.to/threads/${threadId}/`,
      lastPlayedVersion: sub?.lastPlayedVersion || '',
      lastPlayedAt: sub?.lastPlayedAt || 0,
      playtimeMs: sub?.playtimeMs || 0,
      playedVersions: sub?.playedVersions || [],
      downloadedAt: download.startedAt || 0
    })
  }
  return extra.length ? [...games, ...extra] : games
}

function emptyLibraryGame(
  threadId: number,
  partial: Partial<LibraryGame> & Pick<LibraryGame, 'title'>
): LibraryGame {
  return {
    threadId,
    creator: '',
    version: '',
    coverUrl: null,
    rating: 0,
    likes: 0,
    views: 0,
    engine: '',
    prefixes: [],
    tags: [],
    timestamp: 0,
    threadUrl: `https://f95zone.to/threads/${threadId}/`,
    screens: [],
    lastPlayedVersion: '',
    lastPlayedAt: 0,
    playtimeMs: 0,
    playedVersions: [],
    downloadedAt: 0,
    ...partial
  }
}

/** Games with identified save folders and no library archive or install. */
export function saveOnlyLibraryGames(
  items: IdentifiedSaveFolder[],
  subscriptions: Subscription[],
  excludeThreadIds: Set<number>
): LibraryGame[] {
  const followed = new Map(subscriptions.map((game) => [game.threadId, game]))
  const byThread = new Map<number, LibraryGame>()
  for (const item of items) {
    if (!item.threadId || excludeThreadIds.has(item.threadId)) continue
    const sub = followed.get(item.threadId)
    const prev = byThread.get(item.threadId)
    byThread.set(
      item.threadId,
      emptyLibraryGame(item.threadId, {
        title: sub?.title || prev?.title || item.title || item.folderName || `Thread ${item.threadId}`,
        creator: sub?.creator || prev?.creator || item.creator || '',
        coverUrl: sub?.coverUrl || prev?.coverUrl || item.coverUrl || null,
        version: sub?.version || prev?.version || item.version || '',
        rating: Math.max(prev?.rating || 0, item.rating || 0, sub?.rating || 0),
        likes: maxLikeCount(prev?.likes, item.likes, sub?.likes),
        views: maxViewCount(prev?.views, item.views, sub?.views),
        engine: sub?.engine || prev?.engine || item.engine || '',
        prefixes: sub?.prefixes?.length
          ? sub.prefixes
          : item.prefixes?.length
            ? item.prefixes
            : prev?.prefixes || [],
        tags: sub?.tags?.length ? sub.tags : item.tags?.length ? item.tags : prev?.tags || [],
        screens: sub?.screens?.length
          ? sub.screens
          : item.screens?.length
            ? item.screens
            : prev?.screens || [],
        timestamp: Math.max(prev?.timestamp || 0, item.timestamp || 0, sub?.timestamp || 0),
        updatedAt: sub?.updatedAt || prev?.updatedAt || item.updatedAt || '',
        threadUrl:
          sub?.threadUrl ||
          prev?.threadUrl ||
          item.threadUrl ||
          `https://f95zone.to/threads/${item.threadId}/`,
        lastPlayedVersion: sub?.lastPlayedVersion || prev?.lastPlayedVersion || '',
        lastPlayedAt: Math.max(prev?.lastPlayedAt || 0, sub?.lastPlayedAt || 0),
        playtimeMs: Math.max(prev?.playtimeMs || 0, sub?.playtimeMs || 0),
        playedVersions: sub?.playedVersions?.length ? sub.playedVersions : prev?.playedVersions || [],
        downloadedAt: Math.max(prev?.downloadedAt || 0, item.identifiedAt || 0),
        savesOnly: true
      })
    )
  }
  return [...byThread.values()]
}

export function useIdentifiedSaveFolders(): IdentifiedSaveFolder[] {
  return useSnapshotStore(saveOnlyStore, startSaveOnlyStore).items
}

export function usePlaySessions(): PlaySessionStatus[] {
  const [sessions, setSessions] = useState<PlaySessionStatus[]>([])

  useEffect(() => {
    let cancelled = false
    void window.api.library.sessions().then((items) => {
      if (!cancelled) setSessions(items)
    })
    const stop = window.api.library.onSessions(setSessions)
    return () => {
      cancelled = true
      stop()
    }
  }, [])

  return sessions
}
