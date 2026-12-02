import { app } from 'electron'
import { existsSync, statSync } from 'fs'
import { dirname, isAbsolute, join } from 'path'
import { DatabaseSync } from 'node:sqlite'
import {
  TAGS_PER_TIER_LIMIT,
  TAG_TIERS,
  type CatalogFilters,
  type F95CheckerImportResult,
  type FavoriteTag,
  type HatedTag,
  type Subscription
} from '@shared/types'
import { fetchCatalogFilters } from './f95/catalog'
import {
  f95CheckerCatalogMap,
  f95CheckerEventsByGame,
  f95CheckerGame,
  f95CheckerInstalledVersion,
  f95CheckerNote,
  f95CheckerTagName,
  isF95CheckerThread,
  jsonValue,
  namesById,
  tagKey,
  type F95CheckerRow
} from './f95checker-map'
import { folderBytes } from './disk-usage'
import { isSamePath } from './extra-library-dirs'
import { addImportedLibraryFile } from './game-files-store'
import { getGameNote, setGameNote } from './game-notes-store'
import { getSettings, saveSettings } from './settings-store'
import { enrichIncompleteSubscriptions, mergeImportedSubscriptions } from './subscriptions-store'

const HIGHLIGHT_POSITIVE = 1
const OS_KEYS: Record<string, string> = { win32: '1', linux: '2', darwin: '3' }

export function defaultF95CheckerDbPath(): string {
  return join(app.getPath('appData'), 'f95checker', 'db.sqlite3')
}

function text(value: unknown): string {
  return typeof value === 'string' ? value.trim() : ''
}

function num(value: unknown): number {
  const n = Number(value)
  return Number.isFinite(n) ? n : 0
}

function tableExists(db: DatabaseSync, name: string): boolean {
  return Boolean(db.prepare("select 1 from sqlite_master where type='table' and name=?").get(name))
}

function readRows(db: DatabaseSync, table: string): F95CheckerRow[] {
  if (!tableExists(db, table)) return []
  return db.prepare(`select * from ${table}`).all() as F95CheckerRow[]
}

function osDir(value: unknown): string {
  const dirs = jsonValue<Record<string, string>>(value, {})
  return text(dirs[OS_KEYS[process.platform] ?? '1'])
}

function isDir(path: string): boolean {
  try {
    return statSync(path).isDirectory()
  } catch {
    return false
  }
}

async function importNote(threadId: number, note: string): Promise<boolean> {
  if (!note) return false
  const existing = await getGameNote(threadId)
  if (existing.includes(note)) return false
  await setGameNote(threadId, existing ? `${existing}\n\n${note}` : note)
  return true
}

function resolveExecutable(row: F95CheckerRow, exeDir: string): string {
  for (const exe of jsonValue<unknown[]>(row.executables, [])) {
    const value = text(exe)
    if (!value) continue
    const full = isAbsolute(value) ? value : exeDir ? join(exeDir, value) : ''
    if (full && existsSync(full)) return full
  }
  return ''
}

async function importInstall(game: Subscription, row: F95CheckerRow, exePath: string): Promise<void> {
  const installPath = dirname(exePath)
  await addImportedLibraryFile({
    kind: 'install',
    path: installPath,
    hash: '',
    size: await folderBytes(installPath),
    executablePath: exePath,
    context: {
      threadId: game.threadId,
      title: game.title,
      version: f95CheckerInstalledVersion(row) || game.version,
      engine: game.engine,
      creator: game.creator,
      threadUrl: game.threadUrl,
      timestamp: game.timestamp,
      rating: game.rating,
      screens: game.screens
    }
  })
}

async function importDirs(
  settingsRow: F95CheckerRow | undefined
): Promise<{ libraryDirs: number; archiveDirs: number }> {
  const settings = await getSettings()
  const libraryDir = osDir(settingsRow?.default_exe_dir)
  const archiveDir = osDir(settingsRow?.downloads_dir)
  const extraLibraryDirs = [...settings.extraLibraryDirs]
  const extraArchiveDirs = [...settings.extraArchiveDirs]
  let libraryDirs = 0
  let archiveDirs = 0
  if (
    libraryDir &&
    isDir(libraryDir) &&
    !isSamePath(libraryDir, settings.libraryDir) &&
    !extraLibraryDirs.some((dir) => isSamePath(dir, libraryDir))
  ) {
    extraLibraryDirs.push(libraryDir)
    libraryDirs = 1
  }
  if (
    archiveDir &&
    isDir(archiveDir) &&
    !isSamePath(archiveDir, settings.downloadsDir) &&
    !extraArchiveDirs.some((dir) => isSamePath(dir, archiveDir))
  ) {
    extraArchiveDirs.push(archiveDir)
    archiveDirs = 1
  }
  if (libraryDirs || archiveDirs) await saveSettings({ extraLibraryDirs, extraArchiveDirs })
  return { libraryDirs, archiveDirs }
}

async function importTagHighlights(
  settingsRow: F95CheckerRow | undefined,
  filters: CatalogFilters | null
): Promise<{ favoriteTags: number; hatedTags: number; skippedTagHighlights: number }> {
  const entries = Object.entries(jsonValue<Record<string, number>>(settingsRow?.tags_highlights, {}))
  if (!entries.length) return { favoriteTags: 0, hatedTags: 0, skippedTagHighlights: 0 }
  if (!filters?.tags.length) {
    return { favoriteTags: 0, hatedTags: 0, skippedTagHighlights: entries.length }
  }
  const byKey = new Map(filters.tags.map((tag) => [tagKey(tag.name), tag]))
  const settings = await getSettings()
  const favorites: FavoriteTag[] = [...settings.favoriteTags]
  const hated: HatedTag[] = [...settings.hatedTags]
  const known = new Set([...favorites, ...hated].map((tag) => tag.id))
  let favoriteTags = 0
  let hatedTags = 0
  for (const [key, highlight] of entries) {
    const name = f95CheckerTagName(Number(key))
    const tag = name ? byKey.get(tagKey(name)) : undefined
    if (!tag || known.has(tag.id)) continue
    if (num(highlight) === HIGHLIGHT_POSITIVE) {
      const tier = TAG_TIERS.find(
        (candidate) => favorites.filter((item) => item.tier === candidate).length < TAGS_PER_TIER_LIMIT
      )
      if (!tier) continue
      favorites.push({ id: tag.id, name: tag.name, tier })
      favoriteTags += 1
    } else {
      hated.push({ id: tag.id, name: tag.name })
      hatedTags += 1
    }
    known.add(tag.id)
  }
  if (favoriteTags || hatedTags) await saveSettings({ favoriteTags: favorites, hatedTags: hated })
  return { favoriteTags, hatedTags, skippedTagHighlights: 0 }
}

export async function importF95Checker(dbPath: string): Promise<F95CheckerImportResult> {
  if (!existsSync(dbPath)) throw new Error('F95Checker database not found.')
  const db = new DatabaseSync(dbPath, { readOnly: true })
  let games: F95CheckerRow[]
  let events: F95CheckerRow[]
  let labels: F95CheckerRow[]
  let tabs: F95CheckerRow[]
  let settingsRow: F95CheckerRow | undefined
  try {
    if (!tableExists(db, 'games')) throw new Error('That file is not an F95Checker database.')
    games = readRows(db, 'games')
    events = readRows(db, 'timeline_events')
    labels = readRows(db, 'labels')
    tabs = readRows(db, 'tabs')
    settingsRow = readRows(db, 'settings')[0]
  } finally {
    db.close()
  }

  const filters = await fetchCatalogFilters().catch((error) => {
    console.warn('[f95checker] catalog filters unavailable', error)
    return null
  })
  const catalog = f95CheckerCatalogMap(filters)
  const eventMap = f95CheckerEventsByGame(events)
  const threads = games.filter(isF95CheckerThread)
  const entries = threads.map((row) => f95CheckerGame(row, eventMap.get(num(row.id)), catalog))
  const { added, merged, rated, addedIds } = await mergeImportedSubscriptions(entries)

  const labelNames = namesById(labels)
  const tabNames = namesById(tabs)
  let notes = 0
  for (const row of threads) {
    if (await importNote(num(row.id), f95CheckerNote(row, labelNames, tabNames))) notes += 1
  }

  const exeDir = osDir(settingsRow?.default_exe_dir)
  let installs = 0
  let missingInstalls = 0
  for (const [index, row] of threads.entries()) {
    if (!jsonValue<unknown[]>(row.executables, []).length) continue
    const exePath = resolveExecutable(row, exeDir)
    if (!exePath) {
      missingInstalls += 1
      continue
    }
    try {
      await importInstall(entries[index], row, exePath)
      installs += 1
    } catch (error) {
      console.warn('[f95checker] install import failed', row.id, error)
      missingInstalls += 1
    }
  }

  const dirs = await importDirs(settingsRow)
  const tags = await importTagHighlights(settingsRow, filters).catch((error) => {
    console.warn('[f95checker] tag highlight import failed', error)
    const skippedTagHighlights = Object.keys(
      jsonValue<Record<string, number>>(settingsRow?.tags_highlights, {})
    ).length
    return { favoriteTags: 0, hatedTags: 0, skippedTagHighlights }
  })

  void enrichIncompleteSubscriptions(addedIds).catch(() => undefined)

  return {
    found: games.length,
    added,
    merged,
    skippedCustom: games.length - threads.length,
    notes,
    rated,
    installs,
    missingInstalls,
    ...dirs,
    ...tags
  }
}
