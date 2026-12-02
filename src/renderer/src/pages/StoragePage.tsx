import { useCallback, useEffect, useMemo, useRef, useState, type JSX } from 'react'
import type {
  LibraryImportCandidate,
  LibraryStorageGame,
  LibraryStorageItem,
  LibraryStorageKind,
  LibraryStorageStats
} from '@shared/types'
import type { PackageInstallTags } from '@shared/p2p'
import FooterPortal from '../components/FooterPortal'
import { MenuPopover, type MenuItem } from '../components/MenuPopover'
import SelectMenu from '../components/SelectMenu'
import LibraryImportDialog, { type LibraryImportPick } from '../components/LibraryImportDialog'
import SaveFolderIdentifyDialog, {
  type SaveFolderIdentifyPick,
  type SaveFolderIdentifyTarget
} from '../components/SaveFolderIdentifyDialog'
import { SavePeekButton, SavePeekCover } from '../components/SavePeek'
import { RefreshIcon } from '../components/ToolbarIcons'
import { confirm } from '../components/ConfirmDialog'
import { notifyCaught, notifyError } from '../components/ErrorNotifications'
import { formatBytes } from '../lib/downloads'
import { useStorageScan } from '../lib/storage-scan'
import { InlineLoading } from '../components/Spinner'

export type StorageOpenTab = 'files' | 'saves' | 'gallery'

export type StorageOpenGame = {
  threadId: number
  title: string
  creator: string
  coverUrl: string | null
  engine: string
  version?: string
}

type StoragePageProps = {
  onOpen: (game: StorageOpenGame, tab?: StorageOpenTab) => void
}

type ListTab = 'games' | 'archives' | 'installs' | 'saves'
type StorageSort = 'size' | 'game' | 'file' | 'status'

const GAME_SORTS: Array<{ value: StorageSort; label: string }> = [
  { value: 'size', label: 'Size' },
  { value: 'game', label: 'Game name' }
]

const FILE_SORTS: Array<{ value: StorageSort; label: string }> = [
  { value: 'size', label: 'Size' },
  { value: 'game', label: 'Game name' },
  { value: 'file', label: 'File name' },
  { value: 'status', label: 'Identification' }
]

const KIND_META: Record<LibraryStorageKind, { label: string; color: string }> = {
  archive: { label: 'Archives', color: '#f0b429' },
  install: { label: 'Installed', color: '#6ea8fe' },
  saves: { label: 'Saves', color: '#63e6be' }
}

function matchesQuery(haystack: string, query: string): boolean {
  if (!query) return true
  return haystack.toLowerCase().includes(query)
}

function itemFileName(item: LibraryStorageItem): string {
  if (item.kind === 'saves') return item.saveFolderName || item.filename || item.title
  return item.filename || item.title
}

/** Higher rank surfaces first when sorting identification descending (needs attention first). */
function identificationRank(item: LibraryStorageItem): number {
  if (item.identifyFailed && !item.identified) return 6
  if (item.pendingImport) return 5
  if (!item.identified && item.kind === 'saves') return 4
  if (item.layoutMismatch) return 3
  if (item.identified && !item.inLibrary && !item.inFollowed) return 2
  if (item.inFollowed && !item.inLibrary) return 1
  return 0
}

function compareStorageGames(
  a: LibraryStorageGame,
  b: LibraryStorageGame,
  sort: StorageSort,
  descending: boolean
): number {
  let result = 0
  if (sort === 'game') {
    result = a.title.localeCompare(b.title, undefined, { sensitivity: 'base' })
    if (!result) result = a.creator.localeCompare(b.creator, undefined, { sensitivity: 'base' })
  } else {
    result = a.totalBytes - b.totalBytes
  }
  if (!result) result = a.title.localeCompare(b.title, undefined, { sensitivity: 'base' })
  return descending ? -result : result
}

function compareStorageItems(
  a: LibraryStorageItem,
  b: LibraryStorageItem,
  sort: StorageSort,
  descending: boolean
): number {
  let result = 0
  if (sort === 'game') {
    result = a.title.localeCompare(b.title, undefined, { sensitivity: 'base' })
  } else if (sort === 'file') {
    result = itemFileName(a).localeCompare(itemFileName(b), undefined, { sensitivity: 'base' })
  } else if (sort === 'status') {
    result = identificationRank(a) - identificationRank(b)
  } else {
    result = a.bytes - b.bytes
  }
  if (!result) result = a.title.localeCompare(b.title, undefined, { sensitivity: 'base' })
  if (!result) result = itemFileName(a).localeCompare(itemFileName(b), undefined, { sensitivity: 'base' })
  return descending ? -result : result
}

function listSortForTab(tab: ListTab, sort: StorageSort): StorageSort {
  if (tab === 'games' && (sort === 'file' || sort === 'status')) {
    return sort === 'file' ? 'game' : 'size'
  }
  return sort
}

function sortDirectionCopy(sort: StorageSort, descending: boolean): { title: string; label: string } {
  if (sort === 'game' || sort === 'file') {
    return descending
      ? { title: 'Z–A', label: 'Sort Z to A' }
      : { title: 'A–Z', label: 'Sort A to Z' }
  }
  if (sort === 'status') {
    return descending
      ? { title: 'Needs attention first', label: 'Sort needs attention first' }
      : { title: 'Identified first', label: 'Sort identified first' }
  }
  return descending
    ? { title: 'Largest first', label: 'Sort largest first' }
    : { title: 'Smallest first', label: 'Sort smallest first' }
}

function gameSelectionKey(threadId: number): string {
  return `game:${threadId}`
}

function plural(count: number, one: string, many = `${one}s`): string {
  return `${count} ${count === 1 ? one : many}`
}

function RowCheck({
  checked,
  label,
  onToggle
}: {
  checked: boolean
  label: string
  onToggle: (range: boolean) => void
}): JSX.Element {
  return (
    <label className="storage-row-check" title="Select (Shift+click for a range)">
      <input
        type="checkbox"
        checked={checked}
        aria-label={label}
        onChange={(event) => onToggle((event.nativeEvent as MouseEvent).shiftKey === true)}
      />
    </label>
  )
}

function SelectAllCheck({
  total,
  selected,
  onChange
}: {
  total: number
  selected: number
  onChange: (all: boolean) => void
}): JSX.Element {
  const ref = useRef<HTMLInputElement | null>(null)
  const all = total > 0 && selected === total
  useEffect(() => {
    if (ref.current) ref.current.indeterminate = selected > 0 && selected < total
  }, [selected, total])
  return (
    <label className="storage-row-check">
      <input
        ref={ref}
        type="checkbox"
        checked={all}
        aria-label={all ? 'Clear selection' : 'Select all'}
        onChange={() => onChange(!all)}
      />
    </label>
  )
}

function StorageCover({ url, title }: { url: string | null; title: string }): JSX.Element {
  const [broken, setBroken] = useState(!url)
  useEffect(() => {
    setBroken(!url)
  }, [url])
  if (broken) {
    return (
      <span className="storage-cover storage-cover-fallback" aria-hidden="true">
        {(title.trim()[0] || '?').toUpperCase()}
      </span>
    )
  }
  return (
    <img
      className="storage-cover"
      src={url || ''}
      alt=""
      onError={() => setBroken(true)}
    />
  )
}

function SizeBar({
  archiveBytes,
  installBytes,
  saveBytes,
  maxBytes
}: {
  archiveBytes: number
  installBytes: number
  saveBytes: number
  maxBytes: number
}): JSX.Element {
  const total = archiveBytes + installBytes + saveBytes
  const width = maxBytes > 0 ? Math.max(4, (total / maxBytes) * 100) : 0
  const parts = [
    { key: 'archive', bytes: archiveBytes, color: KIND_META.archive.color },
    { key: 'install', bytes: installBytes, color: KIND_META.install.color },
    { key: 'saves', bytes: saveBytes, color: KIND_META.saves.color }
  ].filter((part) => part.bytes > 0)
  return (
    <div className="storage-bar" title={formatBytes(total)}>
      <div className="storage-bar-fill" style={{ width: `${width}%` }}>
        {parts.map((part) => (
          <span
            key={part.key}
            style={{
              flex: `${Math.max(part.bytes, 1)} 1 0%`,
              background: part.color
            }}
          />
        ))}
      </div>
    </div>
  )
}

function DonutChart({ stats }: { stats: LibraryStorageStats }): JSX.Element {
  const slices = [
    { kind: 'archive' as const, bytes: stats.archiveBytes },
    { kind: 'install' as const, bytes: stats.installBytes },
    { kind: 'saves' as const, bytes: stats.saveBytes }
  ]
  const total = stats.totalBytes
  const r = 42
  const c = 2 * Math.PI * r
  let offset = 0
  return (
    <div className="storage-donut">
      <svg viewBox="0 0 120 120" aria-hidden="true">
        <circle className="storage-donut-track" cx="60" cy="60" r={r} />
        {total > 0
          ? slices
              .filter((slice) => slice.bytes > 0)
              .map((slice) => {
                const len = (slice.bytes / total) * c
                const dashOffset = -offset
                offset += len
                return (
                  <circle
                    key={slice.kind}
                    cx="60"
                    cy="60"
                    r={r}
                    fill="none"
                    stroke={KIND_META[slice.kind].color}
                    strokeWidth="16"
                    strokeDasharray={`${len} ${c}`}
                    strokeDashoffset={dashOffset}
                    transform="rotate(-90 60 60)"
                  />
                )
              })
          : null}
      </svg>
      <div className="storage-donut-label">
        <strong>{formatBytes(total)}</strong>
        <span className="muted">on disk</span>
      </div>
    </div>
  )
}

export default function StoragePage({ onOpen }: StoragePageProps): JSX.Element {
  const { stats, scanning, hasScan, ensure, refresh } = useStorageScan()
  const [acting, setActing] = useState<string | null>(null)
  const [query, setQuery] = useState('')
  const [tab, setTab] = useState<ListTab>('games')
  const [sort, setSort] = useState<StorageSort>('size')
  const [descending, setDescending] = useState(true)
  const [menuFor, setMenuFor] = useState<number | null>(null)
  const [identifyTarget, setIdentifyTarget] = useState<SaveFolderIdentifyTarget | null>(null)
  const [importCandidate, setImportCandidate] = useState<LibraryImportCandidate | null>(null)
  const [importing, setImporting] = useState(false)
  const [selected, setSelected] = useState<Set<string>>(() => new Set())
  const [bulkProgress, setBulkProgress] = useState<{ label: string; done: number; total: number } | null>(
    null
  )
  const menuAnchor = useRef<HTMLButtonElement | null>(null)
  const selectionAnchor = useRef<string | null>(null)

  useEffect(() => {
    void ensure()
  }, [ensure])

  useEffect(() => {
    setSelected(new Set())
    selectionAnchor.current = null
  }, [tab])

  const needle = query.trim().toLowerCase()
  const listSort = listSortForTab(tab, sort)
  const sortOptions = tab === 'games' ? GAME_SORTS : FILE_SORTS
  const sortDir = sortDirectionCopy(listSort, descending)
  const games = useMemo(() => {
    const filtered = stats.games.filter((game) =>
      matchesQuery(`${game.title} ${game.creator} ${game.engine}`, needle)
    )
    return filtered.sort((a, b) => compareStorageGames(a, b, listSort, descending))
  }, [stats.games, needle, listSort, descending])
  const itemsByKind = useCallback(
    (kind: LibraryStorageKind) =>
      stats.items
        .filter(
          (item) =>
            item.kind === kind &&
            matchesQuery(
              `${item.title} ${item.filename} ${item.version} ${item.saveFolderName || ''} ${item.engine}`,
              needle
            )
        )
        .sort((a, b) => compareStorageItems(a, b, listSort, descending)),
    [stats.items, needle, listSort, descending]
  )
  const archives = useMemo(() => itemsByKind('archive'), [itemsByKind])
  const installs = useMemo(() => itemsByKind('install'), [itemsByKind])
  const saves = useMemo(() => itemsByKind('saves'), [itemsByKind])
  const matchedSavesByThread = useMemo(() => {
    const map = new Map<number, Array<{ folderName: string; savePath: string }>>()
    for (const item of stats.items) {
      if (item.kind !== 'saves' || !item.identified || !item.threadId || !item.savePath) continue
      const list = map.get(item.threadId) || []
      list.push({
        folderName: item.saveFolderName || item.title,
        savePath: item.savePath
      })
      map.set(item.threadId, list)
    }
    return map
  }, [stats.items])
  const maxGameBytes = useMemo(
    () => games.reduce((max, game) => Math.max(max, game.totalBytes), 0),
    [games]
  )
  const topGames = useMemo(
    () =>
      games
        .slice()
        .sort((a, b) => b.totalBytes - a.totalBytes || a.title.localeCompare(b.title))
        .slice(0, 10),
    [games]
  )
  const redundantArchives = useMemo(
    () => stats.items.filter((item) => item.kind === 'archive' && item.isInstalled && item.fileId),
    [stats.items]
  )
  const mismatchedInstalls = useMemo(
    () => stats.items.filter((item) => item.kind === 'install' && item.layoutMismatch && item.fileId),
    [stats.items]
  )
  const pendingImports = useMemo(
    () => stats.items.filter((item) => item.pendingImport && item.importPath),
    [stats.items]
  )
  const tabItems = tab === 'archives' ? archives : tab === 'installs' ? installs : tab === 'saves' ? saves : null
  const visibleIds = useMemo(
    () => (tabItems ? tabItems.map((item) => item.id) : games.map((game) => gameSelectionKey(game.threadId))),
    [tabItems, games]
  )
  const selectedGames = useMemo(
    () => (tab === 'games' ? games.filter((game) => selected.has(gameSelectionKey(game.threadId))) : []),
    [tab, games, selected]
  )
  const selectedItems = useMemo(
    () => (tabItems ? tabItems.filter((item) => selected.has(item.id)) : []),
    [tabItems, selected]
  )
  const selectedCount = tab === 'games' ? selectedGames.length : selectedItems.length
  const selectedBytes =
    tab === 'games'
      ? selectedGames.reduce((sum, game) => sum + game.totalBytes, 0)
      : selectedItems.reduce((sum, item) => sum + item.bytes, 0)

  function toggleSelected(id: string, range: boolean): void {
    const anchor = selectionAnchor.current
    selectionAnchor.current = id
    setSelected((prev) => {
      const next = new Set(prev)
      const from = range && anchor ? visibleIds.indexOf(anchor) : -1
      const to = visibleIds.indexOf(id)
      if (from >= 0 && to >= 0 && from !== to) {
        const value = !prev.has(id)
        for (let i = Math.min(from, to); i <= Math.max(from, to); i++) {
          if (value) next.add(visibleIds[i])
          else next.delete(visibleIds[i])
        }
        return next
      }
      if (next.has(id)) next.delete(id)
      else next.add(id)
      return next
    })
  }

  function setAllSelected(all: boolean): void {
    selectionAnchor.current = null
    setSelected(all ? new Set(visibleIds) : new Set())
  }

  async function runBulk<T>(
    label: string,
    targets: T[],
    work: (target: T) => Promise<unknown>,
    failed: string
  ): Promise<void> {
    if (!targets.length) return
    setActing('bulk-selection')
    setBulkProgress({ label, done: 0, total: targets.length })
    let failures = 0
    let lastError: unknown = null
    try {
      for (let i = 0; i < targets.length; i++) {
        try {
          await work(targets[i])
        } catch (err) {
          failures++
          lastError = err
        }
        setBulkProgress({ label, done: i + 1, total: targets.length })
      }
      await refresh()
    } catch (err) {
      notifyCaught(err, 'Could not refresh storage.')
    } finally {
      setActing(null)
      setBulkProgress(null)
      setSelected(new Set())
      selectionAnchor.current = null
    }
    if (failures) {
      const detail = lastError instanceof Error && lastError.message ? ` Last error: ${lastError.message}` : ''
      notifyError(`${failed} ${failures} of ${targets.length} failed.${detail}`)
    }
  }

  async function confirmBulk(title: string, message: string, confirmLabel: string): Promise<boolean> {
    return confirm({ title, message, confirmLabel, danger: true })
  }

  async function bulkDeleteArchives(ids: string[], bytes: number): Promise<void> {
    if (!ids.length) return
    if (
      !(await confirmBulk(
        'Delete archives',
        `Delete ${plural(ids.length, 'archive')} (${formatBytes(bytes)})? Installed copies are kept.`,
        'Delete'
      ))
    ) {
      return
    }
    await runBulk('Deleting archives', ids, (id) => window.api.library.removeArchive(id), 'Some archives could not be deleted.')
  }

  async function bulkUninstall(ids: string[], bytes: number, what: string): Promise<void> {
    if (!ids.length) return
    if (
      !(await confirmBulk(
        'Uninstall',
        `Uninstall ${what} (${formatBytes(bytes)})? Extracted folders will be deleted. Archives and saves are kept.`,
        'Uninstall'
      ))
    ) {
      return
    }
    await runBulk('Uninstalling', ids, (id) => window.api.library.uninstall(id), 'Some games could not be uninstalled.')
  }

  async function bulkDeleteSaves(
    targets: Array<{ threadId: number; savePath?: string }>,
    bytes: number,
    what: string
  ): Promise<void> {
    if (!targets.length) return
    if (
      !(await confirmBulk(
        'Delete saves',
        `Delete ${what} (${formatBytes(bytes)})? This cannot be undone.`,
        'Delete saves'
      ))
    ) {
      return
    }
    await runBulk(
      'Deleting saves',
      targets,
      (target) => window.api.library.clearSaves(target.threadId, target.savePath),
      'Some saves could not be deleted.'
    )
  }

  async function bulkSkipImports(paths: string[]): Promise<void> {
    if (!paths.length) return
    await runBulk('Skipping', paths, (path) => window.api.library.dismissImport(path), 'Some files could not be skipped.')
  }

  function bulkActions(): Array<{ id: string; label: string; danger: boolean; run: () => void }> {
    const actions: Array<{ id: string; label: string; danger: boolean; run: () => void }> = []
    if (tab === 'games') {
      const archiveIds = selectedGames.flatMap((game) => game.archiveIds)
      const installIds = selectedGames.flatMap((game) => game.installIds)
      const withSaves = selectedGames.filter((game) => game.saveBytes > 0 || game.savePath)
      const archiveBytes = selectedGames.reduce((sum, game) => sum + game.archiveBytes, 0)
      const installBytes = selectedGames.reduce((sum, game) => sum + game.installBytes, 0)
      const saveBytes = withSaves.reduce((sum, game) => sum + game.saveBytes, 0)
      if (archiveIds.length) {
        actions.push({
          id: 'archives',
          label: `Delete archives (${formatBytes(archiveBytes)})`,
          danger: true,
          run: () => void bulkDeleteArchives(archiveIds, archiveBytes)
        })
      }
      if (installIds.length) {
        const gameCount = selectedGames.filter((game) => game.installIds.length).length
        actions.push({
          id: 'installs',
          label: `Uninstall (${formatBytes(installBytes)})`,
          danger: true,
          run: () => void bulkUninstall(installIds, installBytes, plural(gameCount, 'game'))
        })
      }
      if (withSaves.length) {
        actions.push({
          id: 'saves',
          label: `Delete saves (${formatBytes(saveBytes)})`,
          danger: true,
          run: () =>
            void bulkDeleteSaves(
              withSaves.map((game) => ({ threadId: game.threadId })),
              saveBytes,
              `saves for ${plural(withSaves.length, 'game')}`
            )
        })
      }
      return actions
    }
    const pending = selectedItems.filter((item) => item.pendingImport && item.importPath)
    const managed = selectedItems.filter((item) => !item.pendingImport && item.fileId)
    const managedBytes = managed.reduce((sum, item) => sum + item.bytes, 0)
    if (tab === 'archives' && managed.length) {
      actions.push({
        id: 'archives',
        label: `Delete ${plural(managed.length, 'archive')}`,
        danger: true,
        run: () =>
          void bulkDeleteArchives(
            managed.map((item) => item.fileId as string),
            managedBytes
          )
      })
    }
    if (tab === 'installs' && managed.length) {
      actions.push({
        id: 'installs',
        label: `Uninstall ${plural(managed.length, 'version')}`,
        danger: true,
        run: () =>
          void bulkUninstall(
            managed.map((item) => item.fileId as string),
            managedBytes,
            plural(managed.length, 'version')
          )
      })
    }
    if (tab === 'saves' && selectedItems.length) {
      actions.push({
        id: 'saves',
        label: `Delete ${plural(selectedItems.length, 'save folder')}`,
        danger: true,
        run: () =>
          void bulkDeleteSaves(
            selectedItems.map((item) => ({ threadId: item.threadId, savePath: item.savePath || undefined })),
            selectedBytes,
            plural(selectedItems.length, 'save folder')
          )
      })
    }
    if (pending.length) {
      actions.unshift({
        id: 'skip',
        label: `Skip ${plural(pending.length, 'import')}`,
        danger: false,
        run: () => void bulkSkipImports(pending.map((item) => item.importPath as string))
      })
    }
    return actions
  }

  function openGame(
    game: Pick<StorageOpenGame, 'threadId' | 'title' | 'creator' | 'coverUrl' | 'engine'> & {
      version?: string
    },
    tab?: StorageOpenTab
  ): void {
    onOpen(
      {
        threadId: game.threadId,
        title: game.title,
        creator: game.creator,
        coverUrl: game.coverUrl,
        engine: game.engine,
        version: game.version
      },
      tab
    )
  }

  async function runAction(
    id: string,
    work: () => Promise<void>,
    failed = 'Could not free that space.'
  ): Promise<void> {
    setActing(id)
    try {
      await work()
      await refresh()
    } catch (err) {
      notifyCaught(err, failed)
    } finally {
      setActing(null)
    }
  }

  async function removeArchive(item: LibraryStorageItem): Promise<void> {
    if (!item.fileId) return
    const keepInstall = item.isInstalled
    if (
      !(await confirm({
        title: keepInstall ? 'Delete archive' : 'Delete archive',
        message: keepInstall
          ? `Delete the archive for ${item.title}? The installed copy will stay.`
          : `Delete the archive for ${item.title}? This is the only local copy.`,
        confirmLabel: 'Delete',
        danger: true
      }))
    ) {
      return
    }
    await runAction(item.id, () => window.api.library.removeArchive(item.fileId as string).then(() => undefined))
  }

  async function uninstallItem(item: LibraryStorageItem): Promise<void> {
    if (!item.fileId) return
    if (
      !(await confirm({
        title: 'Uninstall version',
        message: `Uninstall ${item.title}${item.version ? ` ${item.version}` : ''}? The extracted folder will be deleted.`,
        confirmLabel: 'Uninstall',
        danger: true
      }))
    ) {
      return
    }
    await runAction(item.id, () => window.api.library.uninstall(item.fileId as string).then(() => undefined))
  }

  async function deleteSaves(item: LibraryStorageGame | LibraryStorageItem): Promise<void> {
    if (
      !(await confirm({
        title: 'Delete saves',
        message: `Delete all saves for ${item.title}? This cannot be undone.`,
        confirmLabel: 'Delete saves',
        danger: true
      }))
    ) {
      return
    }
    const savePath = 'savePath' in item ? item.savePath || undefined : undefined
    const actionId = 'id' in item ? item.id : `saves:${item.threadId}`
    await runAction(actionId, () => window.api.library.clearSaves(item.threadId, savePath))
  }

  async function openSaveFolder(savePath: string | null | undefined): Promise<void> {
    if (!savePath) return
    setActing(`folder:${savePath}`)
    try {
      await window.api.library.openSaveFolder(savePath)
    } catch (err) {
      notifyCaught(err, 'Could not open that folder.')
    } finally {
      setActing(null)
    }
  }

  async function openInstallFolder(fileId: string | null | undefined): Promise<void> {
    if (!fileId) return
    setActing(`folder:${fileId}`)
    try {
      await window.api.library.showInstall(fileId)
    } catch (err) {
      notifyCaught(err, 'Could not open that folder.')
    } finally {
      setActing(null)
    }
  }

  function openIdentifyPicker(item: LibraryStorageItem): void {
    if (!item.savePath) return
    setIdentifyTarget({
      id: item.id,
      savePath: item.savePath,
      folderName: item.saveFolderName || item.title,
      mappedTitle: item.identified ? item.title : undefined,
      mappedThreadId: item.identified ? item.threadId : undefined
    })
  }

  async function identifySaveFolder(item: LibraryStorageItem): Promise<void> {
    if (!item.savePath) return
    if (item.identifyFailed) {
      openIdentifyPicker(item)
      return
    }
    setActing(`identify:${item.id}`)
    try {
      const next = await window.api.library.identifySaveFolder(item.savePath)
      const row = next.items.find((entry) => entry.id === item.id)
      if (row && row.identifyFailed && !row.identified) {
        openIdentifyPicker({ ...item, ...row, savePath: row.savePath || item.savePath })
      }
    } catch (err) {
      notifyCaught(err, 'Could not identify that save folder.')
    } finally {
      setActing(null)
    }
  }

  async function unmapIdentifiedGame(): Promise<void> {
    if (!identifyTarget) return
    setActing(`identify:${identifyTarget.id}`)
    try {
      await window.api.library.unmapSaveFolder(identifyTarget.savePath)
      setIdentifyTarget(null)
    } catch (err) {
      notifyCaught(err, 'Could not unmap that save folder.')
    } finally {
      setActing(null)
    }
  }

  async function assignIdentifiedGame(game: SaveFolderIdentifyPick): Promise<void> {
    if (!identifyTarget) return
    setActing(`identify:${identifyTarget.id}`)
    try {
      await window.api.library.assignSaveFolder(identifyTarget.savePath, game)
      setIdentifyTarget(null)
    } catch (err) {
      notifyCaught(err, 'Could not assign that game.')
    } finally {
      setActing(null)
    }
  }

  async function importExternalLibraries(): Promise<void> {
    setImporting(true)
    try {
      const result = await window.api.library.importExternal()
      if (result.truncated) {
        notifyError('Stopped after 400 files. Split folders or import again after reviewing.')
      } else if (!result.pending) {
        notifyError('No unidentified archives or games found in the library folders.')
      }
    } catch (err) {
      notifyCaught(err, 'Could not import libraries.')
    } finally {
      setImporting(false)
    }
  }

  async function openImportReview(item: LibraryStorageItem): Promise<void> {
    if (!item.importPath) return
    setActing(`import:${item.id}`)
    try {
      const next =
        (await window.api.library.identifyImport(item.importPath)) ||
        (await window.api.library.getImport(item.importPath))
      if (!next) {
        notifyCaught(new Error('That file is no longer waiting to be imported.'), 'Could not open that import.')
        return
      }
      setImportCandidate(next)
    } catch (err) {
      notifyCaught(err, 'Could not identify that file.')
    } finally {
      setActing(null)
    }
  }

  async function approveImport(game: LibraryImportPick, tags: PackageInstallTags): Promise<void> {
    if (!importCandidate) return
    setActing(`import:${importCandidate.id}`)
    try {
      await window.api.library.approveImport(importCandidate.path, game, tags)
      setImportCandidate(null)
    } catch (err) {
      notifyCaught(err, 'Could not add that file to the library.')
    } finally {
      setActing(null)
    }
  }

  async function dismissImport(item: LibraryStorageItem): Promise<void> {
    if (!item.importPath) return
    await runAction(item.id, () => window.api.library.dismissImport(item.importPath as string).then(() => undefined))
  }

  async function revealImport(item: LibraryStorageItem): Promise<void> {
    if (!item.importPath) return
    setActing(`folder:${item.importPath}`)
    try {
      await window.api.library.revealImport(item.importPath)
    } catch (err) {
      notifyCaught(err, 'Could not show that file.')
    } finally {
      setActing(null)
    }
  }

  async function removeGameArchives(game: LibraryStorageGame): Promise<void> {
    if (!game.archiveIds.length) return
    if (
      !(await confirm({
        title: 'Delete archives',
        message: `Delete ${game.archiveIds.length === 1 ? 'the archive' : `${game.archiveIds.length} archives`} for ${game.title}? Installed copies are kept.`,
        confirmLabel: 'Delete',
        danger: true
      }))
    ) {
      return
    }
    await runAction(`archives:${game.threadId}`, async () => {
      for (const id of game.archiveIds) await window.api.library.removeArchive(id)
    })
  }

  async function uninstallGame(game: LibraryStorageGame): Promise<void> {
    if (!game.installIds.length) return
    if (
      !(await confirm({
        title: 'Uninstall game',
        message: `Uninstall ${game.title}? Extracted folders will be deleted. Archives and saves are kept.`,
        confirmLabel: 'Uninstall',
        danger: true
      }))
    ) {
      return
    }
    await runAction(`installs:${game.threadId}`, async () => {
      for (const id of game.installIds) await window.api.library.uninstall(id)
    })
  }

  async function removeRedundantArchives(): Promise<void> {
    if (!redundantArchives.length) return
    const bytes = redundantArchives.reduce((sum, item) => sum + item.bytes, 0)
    if (
      !(await confirm({
        title: 'Delete installed archives',
        message: `Delete ${redundantArchives.length} archive${redundantArchives.length === 1 ? '' : 's'} (${formatBytes(bytes)}) for games that are already installed?`,
        confirmLabel: 'Delete archives',
        danger: true
      }))
    ) {
      return
    }
    await runAction('bulk-archives', async () => {
      for (const item of redundantArchives) {
        if (item.fileId) await window.api.library.removeArchive(item.fileId)
      }
    })
  }

  async function relocateInstall(item: LibraryStorageItem): Promise<void> {
    if (!item.fileId) return
    const from = item.installPath || 'the current folder'
    const to = item.expectedInstallPath || 'Title / Version'
    if (
      !(await confirm({
        title: 'Fix folder layout',
        message: `Move ${item.title}${item.version ? ` ${item.version}` : ''} into the standard library folder?\n\nFrom:\n${from}\n\nTo:\n${to}\n\nSave and launch paths that pointed at the old folder will be updated.`,
        confirmLabel: 'Move folder'
      }))
    ) {
      return
    }
    await runAction(
      item.id,
      () => window.api.library.relocateInstall(item.fileId as string).then(() => undefined),
      'Could not move that folder.'
    )
  }

  async function relocateMismatchedInstalls(): Promise<void> {
    if (!mismatchedInstalls.length) return
    if (
      !(await confirm({
        title: 'Fix folder layout',
        message: `Move ${mismatchedInstalls.length} installed game${mismatchedInstalls.length === 1 ? '' : 's'} into Title / Version folders under the library? Save and launch paths that pointed at the old folders will be updated.`,
        confirmLabel: 'Move folders'
      }))
    ) {
      return
    }
    await runAction(
      'bulk-layout',
      async () => {
        for (const item of mismatchedInstalls) {
          if (item.fileId) await window.api.library.relocateInstall(item.fileId)
        }
      },
      'Could not move those folders.'
    )
  }

  function gameMenuItems(game: LibraryStorageGame): MenuItem[] {
    const items: MenuItem[] = []
    if (game.archiveBytes > 0) {
      items.push({
        id: 'archives',
        label: `Delete archives (${formatBytes(game.archiveBytes)})`,
        onClick: () => void removeGameArchives(game)
      })
    }
    if (game.installBytes > 0) {
      items.push({
        id: 'installs',
        label: `Uninstall (${formatBytes(game.installBytes)})`,
        onClick: () => void uninstallGame(game)
      })
    }
    if (game.saveBytes > 0 || game.savePath) {
      items.push({
        id: 'saves',
        label: `Delete saves (${formatBytes(game.saveBytes)})`,
        onClick: () => void deleteSaves(game)
      })
    }
    return items
  }

  const listCounts: Record<ListTab, number> = {
    games: games.length,
    archives: archives.length,
    installs: installs.length,
    saves: saves.length
  }

  return (
    <div className="storage-page">
      <FooterPortal>
        <span className="muted pager-label">
          {scanning
            ? hasScan
              ? `Measuring… · ${formatBytes(stats.totalBytes)} across ${stats.games.length} games`
              : 'Measuring…'
            : importing
              ? 'Importing libraries…'
              : pendingImports.length
                ? `${formatBytes(stats.totalBytes)} across ${stats.games.length} games · ${pendingImports.length} to review`
                : mismatchedInstalls.length
                  ? `${formatBytes(stats.totalBytes)} across ${stats.games.length} games · ${mismatchedInstalls.length} folder${mismatchedInstalls.length === 1 ? '' : 's'} to fix`
                  : `${formatBytes(stats.totalBytes)} across ${stats.games.length} games`}
        </span>
      </FooterPortal>

      <section className="storage-hero">
        <div className="downloads-page-header">
          <div>
            <h1>Storage</h1>
            <p className="muted settings-lead">
              See how much archives, installed games, and saves weigh, then free space or open a game.
            </p>
          </div>
          <div className="downloads-page-actions">
            <button
              className="ghost-btn"
              type="button"
              disabled={importing || Boolean(acting)}
              onClick={() => void importExternalLibraries()}
            >
              {importing ? 'Importing…' : 'Import libraries'}
            </button>
            <button
              className="ghost-btn"
              type="button"
              disabled={!mismatchedInstalls.length || Boolean(acting)}
              onClick={() => void relocateMismatchedInstalls()}
            >
              Fix folder layout
              {mismatchedInstalls.length ? ` (${mismatchedInstalls.length})` : ''}
            </button>
            <button
              className="ghost-btn"
              type="button"
              disabled={!redundantArchives.length || Boolean(acting)}
              onClick={() => void removeRedundantArchives()}
            >
              Delete installed archives
              {redundantArchives.length ? ` (${redundantArchives.length})` : ''}
            </button>
            <button
              className="ghost-btn icon-btn"
              type="button"
              title="Refresh"
              aria-label="Refresh storage"
              disabled={scanning}
              onClick={() => void refresh()}
            >
              <RefreshIcon spinning={scanning} />
            </button>
          </div>
        </div>

        <div className="storage-overview">
          <div className="storage-card storage-card-chart">
            <DonutChart stats={stats} />
            <ul className="storage-legend">
              {(['archive', 'install', 'saves'] as const).map((kind) => {
                const bytes =
                  kind === 'archive' ? stats.archiveBytes : kind === 'install' ? stats.installBytes : stats.saveBytes
                const share = stats.totalBytes ? Math.round((bytes / stats.totalBytes) * 100) : 0
                return (
                  <li key={kind}>
                    <button
                      type="button"
                      className="storage-legend-btn"
                      onClick={() =>
                        setTab(kind === 'archive' ? 'archives' : kind === 'install' ? 'installs' : 'saves')
                      }
                    >
                      <span className="storage-swatch" style={{ background: KIND_META[kind].color }} />
                      <span>
                        {KIND_META[kind].label}
                        <em className="muted"> {share}%</em>
                      </span>
                      <strong>{formatBytes(bytes)}</strong>
                    </button>
                  </li>
                )
              })}
            </ul>
          </div>

          <div className="storage-card">
            <div className="storage-card-head">
              <h2>Largest games</h2>
              <span className="muted">{topGames.length ? 'Top 10 by disk use' : 'Nothing to chart yet'}</span>
            </div>
            {topGames.length ? (
              <ol className="storage-top-list">
                {topGames.map((game) => (
                  <li key={game.threadId}>
                    <button
                      className="storage-top-btn"
                      type="button"
                      onClick={() => openGame(game)}
                    >
                      <span className="storage-top-label">
                        <span className="storage-top-title">{game.title}</span>
                        <span className="muted">{formatBytes(game.totalBytes)}</span>
                      </span>
                      <SizeBar
                        archiveBytes={game.archiveBytes}
                        installBytes={game.installBytes}
                        saveBytes={game.saveBytes}
                        maxBytes={maxGameBytes}
                      />
                    </button>
                  </li>
                ))}
              </ol>
            ) : scanning && !hasScan ? (
              <InlineLoading label="Scanning folders" />
            ) : (
              <p className="muted">Download or install a game to see usage here.</p>
            )}
          </div>
        </div>
      </section>

      <section className="storage-card storage-lists">
        <div className="storage-list-toolbar">
          <div className="downloads-p2p-tabs" role="tablist">
            {(
              [
                ['games', 'Games'],
                ['archives', 'Archives'],
                ['installs', 'Installed'],
                ['saves', 'Saves']
              ] as Array<[ListTab, string]>
            ).map(([id, label]) => (
              <button
                key={id}
                className={tab === id ? 'details-tab details-tab-active' : 'details-tab'}
                type="button"
                role="tab"
                aria-selected={tab === id}
                onMouseDown={(event) => event.preventDefault()}
                onClick={() => setTab(id)}
              >
                {label}
                <span className="details-tab-count">{listCounts[id]}</span>
              </button>
            ))}
          </div>
          <div className="storage-list-tools">
            <SelectMenu
              value={listSort}
              options={sortOptions}
              ariaLabel="Sort storage"
              onChange={(next) => {
                setSort(next)
                setDescending(next !== 'game' && next !== 'file')
              }}
              addon={
                <button
                  className="ghost-btn icon-btn sort-split-dir"
                  type="button"
                  title={sortDir.title}
                  aria-label={sortDir.label}
                  onClick={() => setDescending((value) => !value)}
                >
                  {descending ? '↓' : '↑'}
                </button>
              }
            />
            <input
              className="folder-path storage-search"
              type="search"
              data-page-search=""
              value={query}
              placeholder="Filter by name"
              onChange={(event) => setQuery(event.target.value)}
            />
          </div>
        </div>

        {visibleIds.length ? (
          <div className={selectedCount ? 'storage-select-bar storage-select-bar-active' : 'storage-select-bar'}>
            <SelectAllCheck total={visibleIds.length} selected={selectedCount} onChange={setAllSelected} />
            <span className="storage-select-summary">
              {bulkProgress
                ? `${bulkProgress.label}… ${bulkProgress.done} of ${bulkProgress.total}`
                : selectedCount
                  ? `${selectedCount} selected · ${formatBytes(selectedBytes)}`
                  : <span className="muted">Select all</span>}
            </span>
            {selectedCount && !bulkProgress ? (
              <div className="storage-select-actions">
                {bulkActions().map((action) => (
                  <button
                    key={action.id}
                    className={action.danger ? 'stop-btn' : 'ghost-btn'}
                    type="button"
                    disabled={Boolean(acting)}
                    onClick={action.run}
                  >
                    {action.label}
                  </button>
                ))}
                <button
                  className="ghost-btn"
                  type="button"
                  disabled={Boolean(acting)}
                  onClick={() => setAllSelected(false)}
                >
                  Clear
                </button>
              </div>
            ) : null}
          </div>
        ) : null}

        {tab === 'games' ? (
          games.length ? (
            <ul className="storage-rows">
              {games.map((game) => {
                const menuItems = gameMenuItems(game)
                const key = gameSelectionKey(game.threadId)
                const checked = selected.has(key)
                return (
                  <li
                    key={game.threadId}
                    className={checked ? 'storage-row storage-row-selected' : 'storage-row'}
                  >
                    <RowCheck
                      checked={checked}
                      label={`Select ${game.title}`}
                      onToggle={(range) => toggleSelected(key, range)}
                    />
                    <button
                      className="storage-row-main"
                      type="button"
                      onClick={() => openGame(game)}
                    >
                      <StorageCover url={game.coverUrl} title={game.title} />
                      <span className="storage-row-copy">
                        <strong>{game.title}</strong>
                        <span className="muted">
                          {[game.creator, game.engine].filter(Boolean).join(' · ') || 'Game'}
                        </span>
                        <SizeBar
                          archiveBytes={game.archiveBytes}
                          installBytes={game.installBytes}
                          saveBytes={game.saveBytes}
                          maxBytes={maxGameBytes || game.totalBytes}
                        />
                      </span>
                    </button>
                    <div className="storage-row-meta">
                      <span className="storage-row-size">{formatBytes(game.totalBytes)}</span>
                      <span className="muted storage-row-breakdown">
                        {game.archiveBytes ? `Archives ${formatBytes(game.archiveBytes)}` : null}
                        {game.archiveBytes && (game.installBytes || game.saveBytes) ? ' · ' : null}
                        {game.installBytes ? `Installed ${formatBytes(game.installBytes)}` : null}
                        {game.installBytes && game.saveBytes ? ' · ' : null}
                        {game.saveBytes ? `Saves ${formatBytes(game.saveBytes)}` : null}
                      </span>
                    </div>
                    <div className="storage-row-actions">
                      {game.savePath ? (
                        <button
                          className="ghost-btn"
                          type="button"
                          disabled={Boolean(acting)}
                          title="Open save folder"
                          onClick={() => void openSaveFolder(game.savePath)}
                        >
                          Folder
                        </button>
                      ) : null}
                      {menuItems.length ? (
                        <button
                          className="ghost-btn"
                          type="button"
                          disabled={Boolean(acting)}
                          onClick={(event) => {
                            menuAnchor.current = event.currentTarget
                            setMenuFor(game.threadId)
                          }}
                        >
                          Free space
                        </button>
                      ) : null}
                      {menuFor === game.threadId && menuAnchor.current ? (
                        <MenuPopover
                          anchor={menuAnchor.current}
                          items={menuItems}
                          onClose={() => setMenuFor(null)}
                        />
                      ) : null}
                    </div>
                  </li>
                )
              })}
            </ul>
          ) : scanning && !hasScan ? (
            <InlineLoading label="Scanning folders" />
          ) : (
            <p className="muted">No games match that filter.</p>
          )
        ) : null}

        {tab === 'archives' ? (
          <StorageItemList
            items={archives}
            empty="No archives on disk."
            loading={scanning && !hasScan}
            actionLabel="Delete archive"
            busyId={acting}
            selected={selected}
            onToggle={toggleSelected}
            onOpen={(item) =>
              item.pendingImport ? void openImportReview(item) : openGame(item, 'files')
            }
            onAction={(item) =>
              item.pendingImport ? void dismissImport(item) : void removeArchive(item)
            }
            onIdentify={(item) => void openImportReview(item)}
            onReveal={(item) => void revealImport(item)}
          />
        ) : null}

        {tab === 'installs' ? (
          <StorageItemList
            items={installs}
            empty="No installed games on disk."
            loading={scanning && !hasScan}
            actionLabel="Uninstall"
            busyId={acting}
            selected={selected}
            onToggle={toggleSelected}
            onOpen={(item) =>
              item.pendingImport ? void openImportReview(item) : openGame(item, 'files')
            }
            onAction={(item) =>
              item.pendingImport ? void dismissImport(item) : void uninstallItem(item)
            }
            onIdentify={(item) => void openImportReview(item)}
            onReveal={(item) => void revealImport(item)}
            onShowInstall={(item) => void openInstallFolder(item.fileId)}
            onFixLayout={(item) => void relocateInstall(item)}
          />
        ) : null}

        {tab === 'saves' ? (
          <StorageSavesList
            items={saves}
            empty="No save folders found."
            loading={scanning && !hasScan}
            busyId={acting}
            selected={selected}
            onToggle={toggleSelected}
            onOpenGame={(item) => openGame(item, 'saves')}
            onOpenFolder={(item) => void openSaveFolder(item.savePath)}
            onIdentify={(item) => void identifySaveFolder(item)}
            onChange={(item) => openIdentifyPicker(item)}
            onDelete={(item) => void deleteSaves(item)}
          />
        ) : null}
      </section>

      {identifyTarget ? (
        <SaveFolderIdentifyDialog
          target={identifyTarget}
          busy={Boolean(acting)}
          matchedSavesByThread={matchedSavesByThread}
          onClose={() => {
            if (acting) return
            setIdentifyTarget(null)
          }}
          onPick={(game) => void assignIdentifiedGame(game)}
          onUnmap={() => void unmapIdentifiedGame()}
          onOpenGame={(game) =>
            openGame(
              {
                threadId: game.threadId,
                title: game.title,
                creator: game.creator || '',
                coverUrl: game.coverUrl,
                engine: game.engine || ''
              },
              'gallery'
            )
          }
        />
      ) : null}
      {importCandidate ? (
        <LibraryImportDialog
          candidate={importCandidate}
          busy={Boolean(acting)}
          onClose={() => {
            if (acting) return
            setImportCandidate(null)
          }}
          onApprove={(game, tags) => void approveImport(game, tags)}
          onOpenGame={(game) =>
            openGame(
              {
                threadId: game.threadId,
                title: game.title,
                creator: game.creator || '',
                coverUrl: game.coverUrl,
                engine: game.engine || ''
              },
              'gallery'
            )
          }
        />
      ) : null}
    </div>
  )
}

function saveStatusPills(item: LibraryStorageItem): Array<{ key: string; label: string; tone: string }> {
  const pills: Array<{ key: string; label: string; tone: string }> = []
  if (item.inLibrary) pills.push({ key: 'library', label: 'In library', tone: 'library' })
  if (item.inFollowed) pills.push({ key: 'followed', label: 'Followed', tone: 'followed' })
  if (!item.inLibrary && !item.inFollowed && item.identified) {
    pills.push({ key: 'identified', label: 'Identified', tone: 'identified' })
  }
  if (item.identifyFailed && !item.identified) {
    pills.push({ key: 'unknown', label: 'Not mapped', tone: 'unknown' })
  }
  return pills
}

function StorageSavesList({
  items,
  empty,
  loading = false,
  busyId,
  selected,
  onToggle,
  onOpenGame,
  onOpenFolder,
  onIdentify,
  onChange,
  onDelete
}: {
  items: LibraryStorageItem[]
  empty: string
  loading?: boolean
  busyId: string | null
  selected: Set<string>
  onToggle: (id: string, range: boolean) => void
  onOpenGame: (item: LibraryStorageItem) => void
  onOpenFolder: (item: LibraryStorageItem) => void
  onIdentify: (item: LibraryStorageItem) => void
  onChange: (item: LibraryStorageItem) => void
  onDelete: (item: LibraryStorageItem) => void
}): JSX.Element {
  if (!items.length) {
    return loading ? <InlineLoading label="Scanning folders" /> : <p className="muted">{empty}</p>
  }
  const maxBytes = items.reduce((max, item) => Math.max(max, item.bytes), 0)
  return (
    <ul className="storage-rows">
      {items.map((item) => {
        const pills = saveStatusPills(item)
        const canOpenGame = item.threadId > 0
        const identifying = busyId === `identify:${item.id}`
        const checked = selected.has(item.id)
        return (
          <li key={item.id} className={checked ? 'storage-row storage-row-selected' : 'storage-row'}>
            <RowCheck
              checked={checked}
              label={`Select ${item.saveFolderName || item.title}`}
              onToggle={(range) => onToggle(item.id, range)}
            />
            <button
              className="storage-row-main"
              type="button"
              onClick={() => (canOpenGame ? onOpenGame(item) : onOpenFolder(item))}
            >
              <SavePeekCover
                url={item.coverUrl}
                title={item.title}
                savePath={item.savePath}
                identified={item.identified}
              />
              <span className="storage-row-copy">
                <strong>{item.title}</strong>
                <span className="muted">
                  {[item.saveFolderName, item.engine].filter(Boolean).join(' · ')}
                </span>
                {pills.length ? (
                  <span className="storage-status">
                    {pills.map((pill) => (
                      <span key={pill.key} className={`storage-status-pill storage-status-${pill.tone}`}>
                        {pill.label}
                      </span>
                    ))}
                  </span>
                ) : null}
                <SizeBar
                  archiveBytes={0}
                  installBytes={0}
                  saveBytes={item.bytes}
                  maxBytes={maxBytes}
                />
              </span>
            </button>
            <div className="storage-row-meta">
              <span className="storage-row-size">{formatBytes(item.bytes)}</span>
            </div>
            <div className="storage-row-actions">
              {item.savePath ? (
                <button
                  className="ghost-btn"
                  type="button"
                  disabled={Boolean(busyId)}
                  title="Open save folder"
                  onClick={() => onOpenFolder(item)}
                >
                  Folder
                </button>
              ) : null}
              {item.savePath ? (
                <SavePeekButton savePath={item.savePath} disabled={Boolean(busyId)} />
              ) : null}
              {!item.identified ? (
                <button
                  className="ghost-btn"
                  type="button"
                  disabled={Boolean(busyId) || !item.savePath}
                  onClick={() => onIdentify(item)}
                >
                  {identifying ? 'Identifying…' : item.identifyFailed ? 'Find game' : 'Identify'}
                </button>
              ) : (
                <button
                  className="ghost-btn"
                  type="button"
                  disabled={Boolean(busyId) || !item.savePath}
                  onClick={() => onChange(item)}
                >
                  Change
                </button>
              )}
              <button
                className="stop-btn"
                type="button"
                disabled={Boolean(busyId)}
                onClick={() => onDelete(item)}
              >
                Delete saves
              </button>
            </div>
          </li>
        )
      })}
    </ul>
  )
}

function StorageItemList({
  items,
  empty,
  loading = false,
  actionLabel,
  busyId,
  selected,
  onToggle,
  onOpen,
  onAction,
  onIdentify,
  onReveal,
  onShowInstall,
  onFixLayout
}: {
  items: LibraryStorageItem[]
  empty: string
  loading?: boolean
  actionLabel: string
  busyId: string | null
  selected: Set<string>
  onToggle: (id: string, range: boolean) => void
  onOpen: (item: LibraryStorageItem) => void
  onAction: (item: LibraryStorageItem) => void
  onIdentify?: (item: LibraryStorageItem) => void
  onReveal?: (item: LibraryStorageItem) => void
  onShowInstall?: (item: LibraryStorageItem) => void
  onFixLayout?: (item: LibraryStorageItem) => void
}): JSX.Element {
  if (!items.length) {
    return loading ? <InlineLoading label="Scanning folders" /> : <p className="muted">{empty}</p>
  }
  const maxBytes = items.reduce((max, item) => Math.max(max, item.bytes), 0)
  return (
    <ul className="storage-rows">
      {items.map((item) => {
        const reviewing = busyId === `import:${item.id}`
        const fixing = busyId === item.id
        const showFolder =
          (item.pendingImport && item.importPath && onReveal) ||
          (item.layoutMismatch && item.fileId && onShowInstall)
        const checked = selected.has(item.id)
        return (
          <li key={item.id} className={checked ? 'storage-row storage-row-selected' : 'storage-row'}>
            <RowCheck
              checked={checked}
              label={`Select ${item.filename || item.title}`}
              onToggle={(range) => onToggle(item.id, range)}
            />
            <button className="storage-row-main" type="button" onClick={() => onOpen(item)}>
              <StorageCover url={item.coverUrl} title={item.title} />
              <span className="storage-row-copy">
                <strong>{item.title}</strong>
                <span className="muted">
                  {[item.version, item.filename !== 'Saves' ? item.filename : null, item.engine]
                    .filter(Boolean)
                    .join(' · ')}
                </span>
                {item.pendingImport || item.layoutMismatch ? (
                  <span className="storage-status">
                    {item.pendingImport ? (
                      <span
                        className={`storage-status-pill storage-status-${item.identifyFailed ? 'unknown' : 'identified'}`}
                      >
                        {item.identifyFailed ? 'Unable to identify' : 'Needs review'}
                      </span>
                    ) : null}
                    {item.layoutMismatch ? (
                      <span className="storage-status-pill storage-status-layout">Wrong folder</span>
                    ) : null}
                  </span>
                ) : null}
                <SizeBar
                  archiveBytes={item.kind === 'archive' ? item.bytes : 0}
                  installBytes={item.kind === 'install' ? item.bytes : 0}
                  saveBytes={item.kind === 'saves' ? item.bytes : 0}
                  maxBytes={maxBytes}
                />
              </span>
            </button>
            <div className="storage-row-meta">
              <span className="storage-row-size">{formatBytes(item.bytes)}</span>
            </div>
            <div className="storage-row-actions">
              {showFolder ? (
                <button
                  className="ghost-btn"
                  type="button"
                  disabled={Boolean(busyId)}
                  title={item.installPath || item.importPath || 'Show in folder'}
                  onClick={() =>
                    item.pendingImport && onReveal ? onReveal(item) : onShowInstall?.(item)
                  }
                >
                  Folder
                </button>
              ) : null}
              {item.pendingImport && onIdentify ? (
                <button
                  className="ghost-btn"
                  type="button"
                  disabled={Boolean(busyId) || !item.importPath}
                  onClick={() => onIdentify(item)}
                >
                  {reviewing ? 'Identifying…' : item.identifyFailed ? 'Find game' : 'Review'}
                </button>
              ) : null}
              {item.layoutMismatch && onFixLayout ? (
                <button
                  className="ghost-btn"
                  type="button"
                  disabled={Boolean(busyId) || !item.fileId}
                  title={item.expectedInstallPath || 'Move to Title / Version'}
                  onClick={() => onFixLayout(item)}
                >
                  {fixing ? 'Moving…' : 'Fix folder'}
                </button>
              ) : null}
              <button
                className="stop-btn"
                type="button"
                disabled={Boolean(busyId)}
                onClick={() => onAction(item)}
              >
                {item.pendingImport
                  ? 'Skip'
                  : busyId === item.id && actionLabel === 'Uninstall'
                    ? 'Uninstalling…'
                    : actionLabel}
              </button>
            </div>
          </li>
        )
      })}
    </ul>
  )
}
