import type { CatalogFilters, GameRarity, Subscription, VersionPlayStat } from '@shared/types'
import { normalizeEngine } from '@shared/engines'
import { FALLBACK_PREFIXES } from '@shared/prefixes'
import { asText } from '@shared/text'
import { titleFromThreadSlug } from '@shared/thread-links'
import {
  addVersionPlaytime,
  catalogTimestamp,
  ensureKnownVersion,
  setVersionPlayStatus,
  touchVersionPlayStat,
  usableVersion
} from '@shared/updates'
import { threadUrl } from './f95/parse'
import { F95CHECKER_TAG_NAMES } from './f95checker-tags'

export type F95CheckerRow = Record<string, unknown>

export type F95CheckerEvents = { history: string[] }

export type F95CheckerCatalogMap = {
  tagIds: Map<string, number>
  statusPrefixes: Map<number, number>
  enginePrefixes: Map<number, number>
}

const EVENT_FINISHED = 3
const EVENT_INSTALLED = 4
const STATUS_COMPLETED = 2
const STATUS_ON_HOLD = 3
const STATUS_ABANDONED = 4
const STATUS_CUSTOM = 6
const TYPE_OTHERS = 9

export const ENGINE_BY_TYPE: Record<number, string> = {
  2: 'Adrift',
  4: 'Flash',
  5: 'HTML',
  6: 'Java',
  10: 'QSP',
  11: 'RAGS',
  13: 'RPG Maker',
  14: "Ren'Py",
  16: 'Tads',
  19: 'Unity',
  20: 'Unreal',
  21: 'WebGL',
  22: 'Wolf RPG',
  31: 'Godot'
}

const RARITY_BY_RATING: Record<number, GameRarity> = {
  1: 'infamous',
  2: 'regular',
  3: 'rare',
  4: 'epic',
  5: 'legendary'
}

const TAG_ALIASES: Record<string, string> = {
  netorare: 'ntr',
  ntr: 'netorare'
}

const STATUS_PREFIX_NAMES: Record<number, RegExp> = {
  [STATUS_COMPLETED]: /^completed?$/i,
  [STATUS_ON_HOLD]: /^on[\s-]?hold$/i,
  [STATUS_ABANDONED]: /^abandoned$/i
}

function text(value: unknown): string {
  return typeof value === 'string' ? value.trim() : ''
}

function num(value: unknown): number {
  const n = Number(value)
  return Number.isFinite(n) ? n : 0
}

export function jsonValue<T>(value: unknown, fallback: T): T {
  if (typeof value !== 'string' || !value) return fallback
  try {
    return JSON.parse(value) as T
  } catch {
    return fallback
  }
}

export function tagKey(name: string): string {
  return name.toLowerCase().replace(/[^a-z0-9]/g, '')
}

function versionOf(value: unknown): string {
  const version = text(value)
  return version === 'Unchecked' ? '' : usableVersion(version)
}

function finishedOf(row: F95CheckerRow): string {
  const finished = text(row.finished)
  if (finished === 'True') return versionOf(row.installed) || versionOf(row.version)
  if (finished === 'False') return ''
  return versionOf(finished)
}

export function f95CheckerCatalogMap(filters: CatalogFilters | null): F95CheckerCatalogMap {
  const tagIds = new Map<string, number>()
  for (const tag of filters?.tags ?? []) tagIds.set(tagKey(tag.name), tag.id)

  const prefixes = [...(filters?.prefixes ?? []), ...FALLBACK_PREFIXES]
  const statusPrefixes = new Map<number, number>()
  for (const [status, pattern] of Object.entries(STATUS_PREFIX_NAMES)) {
    const match = prefixes.find((prefix) => pattern.test(prefix.name.trim()))
    if (match) statusPrefixes.set(Number(status), match.id)
  }

  const enginePrefixes = new Map<number, number>()
  const engineTypes = [...Object.keys(ENGINE_BY_TYPE).map(Number), TYPE_OTHERS]
  for (const type of engineTypes) {
    const engine = ENGINE_BY_TYPE[type]
    const match = prefixes.find((prefix) => {
      if (prefix.group === 'status') return false
      if (type === TYPE_OTHERS) return /^others?$/i.test(prefix.name.trim())
      return normalizeEngine(prefix.name) === engine
    })
    if (match) enginePrefixes.set(type, match.id)
  }

  return { tagIds, statusPrefixes, enginePrefixes }
}

export function f95CheckerTagName(id: number): string {
  return F95CHECKER_TAG_NAMES[id] ?? ''
}

function tagsFor(row: F95CheckerRow, catalog: F95CheckerCatalogMap): number[] {
  const names = [
    ...jsonValue<unknown[]>(row.tags, []).map((id) => f95CheckerTagName(num(id))),
    ...jsonValue<unknown[]>(row.unknown_tags, []).map(text)
  ]
  const ids = new Set<number>()
  for (const name of names) {
    const key = name ? tagKey(name) : ''
    const id = catalog.tagIds.get(key) ?? catalog.tagIds.get(TAG_ALIASES[key] ?? '')
    if (id) ids.add(id)
  }
  return [...ids]
}

function prefixesFor(row: F95CheckerRow, catalog: F95CheckerCatalogMap): number[] {
  const out: number[] = []
  const engine = catalog.enginePrefixes.get(num(row.type))
  if (engine) out.push(engine)
  const status = catalog.statusPrefixes.get(num(row.status))
  if (status) out.push(status)
  return out
}

export function f95CheckerCoverUrl(value: unknown): string | null {
  const url = text(value)
  return /^https?:\/\//i.test(url) ? url : null
}

function screensFor(value: unknown): string[] {
  const urls = jsonValue<unknown[]>(value, []).map(text).filter((url) => /^https?:\/\//i.test(url))
  return [...new Set(urls)]
}

export function f95CheckerEventsByGame(rows: F95CheckerRow[]): Map<number, F95CheckerEvents> {
  const out = new Map<number, F95CheckerEvents>()
  const sorted = [...rows].sort((a, b) => num(a.timestamp) - num(b.timestamp))
  for (const row of sorted) {
    const id = num(row.game_id)
    const type = num(row.type)
    if (!id || (type !== EVENT_INSTALLED && type !== EVENT_FINISHED)) continue
    const version = versionOf(jsonValue<unknown[]>(row.arguments, [])[0])
    if (!version) continue
    const entry = out.get(id) ?? { history: [] }
    entry.history.push(version)
    out.set(id, entry)
  }
  return out
}

export function isF95CheckerThread(row: F95CheckerRow): boolean {
  if (num(row.custom) || num(row.status) === STATUS_CUSTOM) return false
  if (num(row.id) <= 0) return false
  const url = text(row.url)
  return !url || /f95zone\.to\/threads\//i.test(url)
}

export function f95CheckerInstalledVersion(row: F95CheckerRow): string {
  return versionOf(row.installed)
}

function playHistoryFor(
  row: F95CheckerRow,
  events: F95CheckerEvents | undefined
): { playedVersions: VersionPlayStat[]; lastPlayedVersion: string; lastPlayedAt: number; playtimeMs: number } {
  const installed = versionOf(row.installed)
  const finished = finishedOf(row)
  const lastPlayedAt = catalogTimestamp(num(row.last_launched))
  const playtimeMs = Math.max(0, Math.round(num(row.playtime) * 1000))
  const eventHistory = events?.history ?? []
  const lastPlayedVersion = installed || eventHistory[eventHistory.length - 1] || finished || ''

  let stats = ensureKnownVersion([], versionOf(row.version), catalogTimestamp(num(row.last_updated)))
  const seen = new Set([...eventHistory, installed, finished].filter(Boolean))
  for (const version of seen) stats = setVersionPlayStatus(stats, version, 'played')
  if (lastPlayedVersion && lastPlayedAt) stats = touchVersionPlayStat(stats, lastPlayedVersion, lastPlayedAt)
  if (lastPlayedVersion && playtimeMs) {
    stats = addVersionPlaytime(stats, lastPlayedVersion, playtimeMs, lastPlayedAt)
  }
  return { playedVersions: stats, lastPlayedVersion, lastPlayedAt, playtimeMs }
}

export function f95CheckerGame(
  row: F95CheckerRow,
  events: F95CheckerEvents | undefined,
  catalog: F95CheckerCatalogMap,
  now = Date.now()
): Subscription {
  const threadId = num(row.id)
  const history = playHistoryFor(row, events)
  const timestamp = catalogTimestamp(num(row.last_updated))
  return {
    threadId,
    title: asText(row.name) || titleFromThreadSlug('', threadId),
    creator: text(row.developer),
    version: versionOf(row.version),
    coverUrl: f95CheckerCoverUrl(row.image_url),
    rating: num(row.score),
    likes: 0,
    views: 0,
    updatedAt: '',
    timestamp,
    threadUrl: threadUrl(threadId),
    source: 'manual',
    addedAt: catalogTimestamp(num(row.added_on)) || now,
    rarity: RARITY_BY_RATING[num(row.rating)] ?? 'regular',
    tags: tagsFor(row, catalog),
    prefixes: prefixesFor(row, catalog),
    screens: screensFor(row.previews_urls),
    engine: ENGINE_BY_TYPE[num(row.type)] ?? '',
    lastPlayedVersion: history.lastPlayedVersion,
    lastPlayedAt: history.lastPlayedAt,
    playtimeMs: history.playtimeMs,
    playedVersions: history.playedVersions,
    checkedAt: 0,
    archived: Boolean(num(row.archived))
  }
}

export function f95CheckerNote(
  row: F95CheckerRow,
  labels: Map<number, string>,
  tabs: Map<number, string>
): string {
  const parts: string[] = []
  const notes = text(row.notes)
  if (notes) parts.push(notes)
  const labelNames = jsonValue<unknown[]>(row.labels, [])
    .map((id) => labels.get(num(id)) ?? '')
    .filter(Boolean)
  const meta: string[] = []
  if (labelNames.length) meta.push(`F95Checker labels: ${labelNames.join(', ')}`)
  const tab = row.tab == null ? '' : (tabs.get(num(row.tab)) ?? '')
  if (tab) meta.push(`F95Checker tab: ${tab}`)
  if (meta.length) parts.push(meta.join('\n'))
  return parts.join('\n\n')
}

export function namesById(rows: F95CheckerRow[]): Map<number, string> {
  const out = new Map<number, string>()
  for (const row of rows) {
    const name = text(row.name)
    if (name) out.set(num(row.id), name)
  }
  return out
}
