import { useEffect, useMemo, useRef, useState, type JSX } from 'react'
import type {
  F95CheckerImportResult,
  FavoriteTag,
  HatedTag,
  ImportResult,
  Subscription,
  VersionPlayStatus
} from '@shared/types'
import { RARITY_RANK } from '@shared/types'
import {
  formatCatalogWatermark,
  formatRelativeTime,
  latestKnownVersion,
  shouldListOnUpdatesPage,
  usableVersion
} from '@shared/updates'
import { FilterToolbarSplit, LocalAdvancedFilters } from '../components/AdvancedFilterUi'
import GameCard from '../components/GameCard'
import GameDateGroups from '../components/GameDateGroups'
import GroupByUpdateDateButton from '../components/GroupByUpdateDateButton'
import ImportLinksDialog from '../components/ImportLinksDialog'
import LazyMount from '../components/LazyMount'
import { MenuPopover } from '../components/MenuPopover'
import SelectMenu from '../components/SelectMenu'
import FooterPortal from '../components/FooterPortal'
import { FilingCabinetIcon, ImportIcon, RefreshIcon, ThumbDownIcon, ThumbUpIcon } from '../components/ToolbarIcons'
import ToolbarPortal from '../components/ToolbarPortal'
import ToolbarSearch from '../components/ToolbarSearch'
import { notifyCaught, notifyError } from '../components/ErrorNotifications'
import {
  archivedToolbarTitle,
  favoriteToolbarTitle,
  hatedToolbarTitle,
  matchesTriState,
  onTriStateMouse,
  toolbarTriStateClass,
  triStateMouseProps,
  type FilterChipState
} from '../components/FilterChip'
import { useAdvancedFilters } from '../lib/use-advanced-filters'
import { useGroupByUpdateDate } from '../lib/group-by-update-date'
import { useFollowSyncStatus } from '../lib/follow-sync'
import { SIGN_IN_HINT, useSignedIn } from '../lib/auth-mode'
import { useLibraryByThread, usePlaySessions } from '../lib/library'
import { followSyncLabel, followSyncProgress } from '@shared/follow-sync'

type FollowedSort = 'title' | 'date' | 'rating' | 'rarity' | 'likes' | 'views'

const SORTS: Array<{ value: FollowedSort; label: string }> = [
  { value: 'title', label: 'Name' },
  { value: 'date', label: 'Updated' },
  { value: 'rating', label: 'Rating' },
  { value: 'likes', label: 'Likes' },
  { value: 'views', label: 'Views' },
  { value: 'rarity', label: 'Rarity' }
]

const EAGER_CARDS = 12

function updateTime(game: Subscription): number {
  return game.timestamp || game.addedAt || 0
}

function matchesQuery(game: Subscription, query: string): boolean {
  if (!query) return true
  const haystack = `${game.title} ${game.creator} ${game.version}`.toLowerCase()
  return haystack.includes(query)
}

function gameHasPendingUpdate(
  game: Subscription,
  libraryByThread: Map<number, { installedVersion: string | null }>,
  rosterIds: Set<number>
): boolean {
  return shouldListOnUpdatesPage(
    {
      latestVersion: latestKnownVersion(game.version, game.playedVersions),
      installedVersion: libraryByThread.get(game.threadId)?.installedVersion,
      lastPlayedVersion: game.lastPlayedVersion,
      playedVersions: game.playedVersions
    },
    rosterIds.has(game.threadId)
  )
}

function compareGames(
  a: Subscription,
  b: Subscription,
  sort: FollowedSort,
  descending: boolean
): number {
  let result = 0
  if (sort === 'title') {
    result = a.title.localeCompare(b.title, undefined, { sensitivity: 'base' })
    if (!result) result = a.creator.localeCompare(b.creator, undefined, { sensitivity: 'base' })
  } else if (sort === 'rating') {
    result = (a.rating || 0) - (b.rating || 0)
  } else if (sort === 'likes') {
    result = (a.likes || 0) - (b.likes || 0)
  } else if (sort === 'views') {
    result = (a.views || 0) - (b.views || 0)
  } else if (sort === 'rarity') {
    result = RARITY_RANK[a.rarity] - RARITY_RANK[b.rarity]
  } else {
    result = updateTime(a) - updateTime(b)
  }
  if (!result) result = b.addedAt - a.addedAt
  return descending ? -result : result
}

export type FollowedPageProps = {
  games: Subscription[]
  favoriteTags: FavoriteTag[]
  hatedTags: HatedTag[]
  mode?: 'followed' | 'updates'
  rosterIds: Set<number>
  onRemove: (threadId: number) => Promise<void>
  onToggleRoster: (game: Subscription) => Promise<void>
  onOpen: (game: Subscription) => void
  onImported: () => Promise<void>
  onSessionExpired: () => Promise<void>
  hiddenThreadIds?: ReadonlySet<number>
}

function formatImport(result: ImportResult): string {
  const label =
    result.source === 'watched'
      ? 'watched threads'
      : result.source === 'links'
        ? 'thread links'
        : 'bookmarks'
  return `Imported ${result.added} ${label} (${result.alreadyFollowed} already followed, ${result.found} found).`
}

function plural(count: number, singular: string, many = `${singular}s`): string {
  return `${count} ${count === 1 ? singular : many}`
}

function formatF95CheckerImport(result: F95CheckerImportResult): string {
  const parts = [`${plural(result.added, 'new game')} followed`]
  if (result.merged) parts.push(`${plural(result.merged, 'followed game')} updated`)
  if (result.notes) parts.push(plural(result.notes, 'note'))
  if (result.rated) parts.push(plural(result.rated, 'rating'))
  if (result.installs) parts.push(`${plural(result.installs, 'install')} added to the library`)
  if (result.missingInstalls) parts.push(`${plural(result.missingInstalls, 'install')} not found on disk`)
  if (result.libraryDirs || result.archiveDirs) {
    parts.push(`${plural(result.libraryDirs + result.archiveDirs, 'folder')} added to library scanning`)
  }
  if (result.favoriteTags || result.hatedTags) {
    parts.push(`${plural(result.favoriteTags, 'favorite tag')}, ${plural(result.hatedTags, 'hated tag')}`)
  }
  if (result.skippedTagHighlights) {
    parts.push(`${plural(result.skippedTagHighlights, 'tag highlight')} skipped (log in to F95zone and import again)`)
  }
  if (result.skippedCustom) parts.push(`${plural(result.skippedCustom, 'custom game')} skipped`)
  return `F95Checker import: ${parts.join(', ')} (${result.found} found).`
}

/** Filters only change the shown count. The total stays the full list. */
function formatShownTotal(shown: number, total: number, singular: string, plural = singular): string {
  const label = total === 1 ? singular : plural
  return shown === total ? `${total} ${label}` : `${shown}/${total} ${label}`
}

export default function FollowedPage({
  games,
  favoriteTags,
  hatedTags,
  mode = 'followed',
  rosterIds,
  onRemove,
  onToggleRoster,
  onOpen,
  onImported,
  onSessionExpired,
  hiddenThreadIds
}: FollowedPageProps): JSX.Element {
  const signedIn = useSignedIn()
  const libraryByThread = useLibraryByThread()
  const sessions = usePlaySessions()
  const advanced = useAdvancedFilters(favoriteTags, hatedTags)
  const prefixCatalog = advanced.filters.prefixes
  const [busy, setBusy] = useState<'watched' | 'bookmarks' | 'links' | 'f95checker' | null>(null)
  const [importOpen, setImportOpen] = useState(false)
  const [linksOpen, setLinksOpen] = useState(false)
  const [message, setMessage] = useState<string | null>(null)
  const [query, setQuery] = useState('')
  const [sort, setSort] = useState<FollowedSort>('date')
  const [descending, setDescending] = useState(true)
  const [groupByUpdateDate, toggleGroupByUpdateDate] = useGroupByUpdateDate()
  const updatesOnly = mode === 'updates'
  const [archiveFilter, setArchiveFilter] = useState<FilterChipState>('exclude')
  const sync = useFollowSyncStatus()
  const [catalogWatermark, setCatalogWatermark] = useState<number | null>(null)
  const importBtnRef = useRef<HTMLButtonElement>(null)

  useEffect(() => {
    if (!updatesOnly) return
    let cancelled = false
    void window.api.subscriptions.catalogWatermark().then((next) => {
      if (!cancelled) setCatalogWatermark(next)
    })
    const stop = window.api.subscriptions.onCatalogWatermark(setCatalogWatermark)
    return () => {
      cancelled = true
      stop()
    }
  }, [updatesOnly])

  useEffect(() => {
    if (sync?.lastError) notifyError(sync.lastError)
  }, [sync?.lastError])

  async function runImport(
    kind: 'watched' | 'bookmarks' | 'links' | 'f95checker',
    links = ''
  ): Promise<void> {
    setImportOpen(false)
    setLinksOpen(false)
    setBusy(kind)
    setMessage(null)
    try {
      if (kind === 'f95checker') {
        const imported = await window.api.subscriptions.importF95Checker()
        if (!imported) return
        await onImported()
        setMessage(formatF95CheckerImport(imported))
        return
      }
      const result =
        kind === 'watched'
          ? await window.api.subscriptions.importWatched()
          : kind === 'links'
            ? await window.api.subscriptions.importLinks(links)
            : await window.api.subscriptions.importBookmarks()
      await onImported()
      setMessage(formatImport(result))
    } catch (err) {
      const text = err instanceof Error ? err.message : 'Import failed.'
      if (text.includes('Not logged in')) {
        await onSessionExpired()
        return
      }
      notifyError(text)
    } finally {
      setBusy(null)
    }
  }

  const needle = query.trim().toLowerCase()
  const playingByThread = useMemo(() => {
    const ids = new Set<number>()
    for (const session of sessions) ids.add(session.threadId)
    return ids
  }, [sessions])
  const pendingUpdates = useMemo(
    () =>
      games.filter(
        (game) =>
          !game.archived &&
          !hiddenThreadIds?.has(game.threadId) &&
          gameHasPendingUpdate(game, libraryByThread, rosterIds)
      ),
    [games, libraryByThread, rosterIds, hiddenThreadIds]
  )
  const totalCount = updatesOnly ? pendingUpdates.length : games.length
  const watermarkDisplay =
    updatesOnly && catalogWatermark !== null ? formatCatalogWatermark(catalogWatermark) : null
  const visible = useMemo(
    () =>
      games
        .filter((game) => matchesQuery(game, needle))
        .filter((game) => advanced.matches(game))
        .filter((game) => {
          if (hiddenThreadIds?.has(game.threadId) && updatesOnly) return false
          if (updatesOnly ? game.archived : !matchesTriState(Boolean(game.archived), archiveFilter)) {
            return false
          }
          if (!updatesOnly) return true
          return gameHasPendingUpdate(game, libraryByThread, rosterIds)
        })
        .sort((a, b) => compareGames(a, b, sort, descending)),
    [
      games,
      needle,
      sort,
      descending,
      updatesOnly,
      advanced.matches,
      archiveFilter,
      libraryByThread,
      rosterIds,
      hiddenThreadIds
    ]
  )

  async function playThread(game: Subscription): Promise<void> {
    try {
      await window.api.library.playLatest(game.threadId, game.engine)
    } catch (err) {
      const text = err instanceof Error ? err.message : 'Could not start the game.'
      if (text.includes('Not logged in')) {
        await onSessionExpired()
        throw err
      }
      notifyCaught(err, 'Could not start the game.')
      throw err instanceof Error ? err : new Error(text)
    }
  }

  async function setLatestVersionStatus(
    game: Subscription,
    status: VersionPlayStatus
  ): Promise<void> {
    const version = usableVersion(game.version)
    if (!version) return
    try {
      await window.api.subscriptions.setVersionStatus(game.threadId, version, status)
    } catch (err) {
      notifyCaught(err, 'Could not update version status.')
    }
  }

  async function stopThread(threadId: number): Promise<void> {
    try {
      const active = sessions.filter((session) => session.threadId === threadId)
      for (const session of active) {
        await window.api.library.stop(session.fileId)
      }
    } catch (err) {
      notifyCaught(err, 'Could not stop the game.')
    }
  }

  async function checkUpdates(): Promise<void> {
    if (sync?.running) {
      await window.api.subscriptions.cancelSync()
      return
    }
    try {
      const next = await window.api.subscriptions.sync()
      if (next.cancelled) {
        setMessage(
          next.updated
            ? `Stopped after refreshing ${next.updated} followed game${next.updated === 1 ? '' : 's'}.`
            : 'Update check stopped.'
        )
        return
      }
      setMessage(
        next.updated
          ? `Refreshed metadata for ${next.updated} followed game${next.updated === 1 ? '' : 's'} from the catalog.`
          : 'No followed games were found in the catalog.'
      )
    } catch (err) {
      const text = err instanceof Error ? err.message : 'Could not check for updates.'
      if (text.includes('Not logged in')) {
        await onSessionExpired()
        return
      }
      notifyError(text)
    }
  }

  return (
    <div className="catalog-page">
      <ToolbarPortal>
        <ToolbarSearch
          value={query}
          onChange={setQuery}
          placeholder={updatesOnly ? 'Filter updates' : 'Filter followed'}
          addon={
            <FilterToolbarSplit
              open={advanced.filtersOpen}
              count={advanced.activeFilterCount}
              onToggle={advanced.toggleFilters}
              onClear={advanced.clearFilters}
            />
          }
        />
        <SelectMenu
          value={sort}
          options={SORTS}
          ariaLabel={updatesOnly ? 'Sort updates' : 'Sort followed'}
          onChange={(next) => {
            setSort(next)
            setDescending(next !== 'title')
          }}
          addon={
            <button
              className="ghost-btn icon-btn sort-split-dir"
              type="button"
              title={
                sort === 'title'
                  ? descending
                    ? 'Z–A'
                    : 'A–Z'
                  : sort === 'rating' || sort === 'rarity' || sort === 'likes' || sort === 'views'
                    ? descending
                      ? 'Highest first'
                      : 'Lowest first'
                    : descending
                      ? 'Newest first'
                      : 'Oldest first'
              }
              aria-label={
                sort === 'title'
                  ? descending
                    ? 'Sort Z to A'
                    : 'Sort A to Z'
                  : sort === 'rating' || sort === 'rarity' || sort === 'likes' || sort === 'views'
                    ? descending
                      ? 'Highest first'
                      : 'Lowest first'
                    : descending
                      ? 'Newest first'
                      : 'Oldest first'
              }
              onClick={() => setDescending((value) => !value)}
            >
              {descending ? '↓' : '↑'}
            </button>
          }
        />
        <GroupByUpdateDateButton enabled={groupByUpdateDate} onToggle={toggleGroupByUpdateDate} />
        <button
          className={toolbarTriStateClass(advanced.favoritesFilter)}
          type="button"
          aria-pressed={advanced.favoritesFilter === 'include'}
          disabled={!favoriteTags.length}
          title={favoriteToolbarTitle(advanced.favoritesFilter, favoriteTags.length > 0)}
          aria-label="Filter by favorite tags"
          {...triStateMouseProps(advanced.cycleFavoritesFilter)}
        >
          <ThumbUpIcon />
        </button>
        <button
          className={toolbarTriStateClass(advanced.hatedFilter)}
          type="button"
          aria-pressed={advanced.hatedFilter === 'include'}
          disabled={!hatedTags.length}
          title={hatedToolbarTitle(advanced.hatedFilter, hatedTags.length > 0)}
          aria-label="Filter by hated tags"
          {...triStateMouseProps(advanced.cycleHatedFilter)}
        >
          <ThumbDownIcon />
        </button>
        {updatesOnly ? null : (
          <button
            className={toolbarTriStateClass(archiveFilter)}
            type="button"
            aria-pressed={archiveFilter === 'include'}
            title={archivedToolbarTitle(archiveFilter)}
            aria-label="Filter archived games"
            {...triStateMouseProps((event) => onTriStateMouse(event, setArchiveFilter))}
          >
            <FilingCabinetIcon />
          </button>
        )}
        <div className="toolbar-actions">
          <button
            className={sync?.running ? 'ghost-btn icon-btn sync-btn is-running' : 'ghost-btn icon-btn sync-btn'}
            type="button"
            aria-label={
              sync?.running
                ? `Stop update check, ${followSyncLabel(sync)}`
                : 'Check updates'
            }
            title={
              !signedIn
                ? 'Sign in to F95zone to check for updates'
                : sync?.running
                  ? `Click to stop · ${followSyncLabel(sync)}`
                  : sync?.lastRunAt
                    ? `Last check ${formatRelativeTime(sync.lastRunAt)}`
                    : 'Refresh all followed games from the catalog'
            }
            disabled={!signedIn && !sync?.running}
            onClick={() => void checkUpdates()}
          >
            {sync?.running ? (
              <span
                className="sync-progress"
                style={{
                  ['--p' as string]: followSyncProgress(sync)
                }}
              />
            ) : null}
            <RefreshIcon spinning={Boolean(sync?.running)} />
          </button>
          {updatesOnly ? null : (
            <div className="import-menu">
              <button
                ref={importBtnRef}
                className="ghost-btn icon-btn"
                type="button"
                aria-haspopup="menu"
                aria-expanded={importOpen}
                aria-label={busy ? 'Importing' : 'Import'}
                title={busy ? 'Importing…' : 'Import watched threads, bookmarks, thread links or F95Checker'}
                disabled={busy !== null}
                onClick={() => setImportOpen((open) => !open)}
              >
                <ImportIcon />
              </button>
              {importOpen && importBtnRef.current ? (
                <MenuPopover
                  anchor={importBtnRef.current}
                  items={[
                    {
                      id: 'watched',
                      label: 'Watched threads',
                      disabled: !signedIn,
                      hint: signedIn ? undefined : 'Sign in',
                      title: signedIn ? undefined : SIGN_IN_HINT,
                      onClick: () => void runImport('watched')
                    },
                    {
                      id: 'bookmarks',
                      label: 'Bookmarks',
                      disabled: !signedIn,
                      hint: signedIn ? undefined : 'Sign in',
                      title: signedIn ? undefined : SIGN_IN_HINT,
                      onClick: () => void runImport('bookmarks')
                    },
                    {
                      id: 'links',
                      label: 'Thread links…',
                      onClick: () => {
                        setImportOpen(false)
                        setLinksOpen(true)
                      }
                    },
                    {
                      id: 'f95checker',
                      label: 'F95Checker',
                      onClick: () => void runImport('f95checker')
                    }
                  ]}
                  onClose={() => setImportOpen(false)}
                />
              ) : null}
              {linksOpen ? (
                <ImportLinksDialog
                  onImport={(text) => void runImport('links', text)}
                  onClose={() => setLinksOpen(false)}
                />
              ) : null}
            </div>
          )}
        </div>
      </ToolbarPortal>
      <FooterPortal>
        <div className="footer-cluster">
          <span className="muted pager-label">
            {updatesOnly
              ? formatShownTotal(visible.length, totalCount, 'update', 'updates')
              : formatShownTotal(visible.length, totalCount, 'followed')}
          </span>
          {watermarkDisplay ? (
            <span className="muted pager-label" title={watermarkDisplay.title}>
              {watermarkDisplay.label}
            </span>
          ) : null}
        </div>
      </FooterPortal>

      <LocalAdvancedFilters
        advanced={advanced}
        favoriteTags={favoriteTags}
        hatedTags={hatedTags}
      />

      {message ? <p className="catalog-status muted">{message}</p> : null}
      {games.length === 0 ? (
        <div className="empty-state">
          {updatesOnly
            ? 'Follow games to see available updates here.'
            : 'Nothing followed yet. Use Follow on a catalog card, or import watched threads, bookmarks or a list of thread links.'}
        </div>
      ) : visible.length === 0 ? (
        <div className="empty-state">
          {updatesOnly && !needle && advanced.activeFilterCount === 0
            ? 'No followed games have a newer version than the install or last play.'
            : !updatesOnly &&
                archiveFilter === 'exclude' &&
                !needle &&
                advanced.activeFilterCount === 0 &&
                games.some((game) => game.archived)
              ? 'Archived followed games are hidden.'
              : advanced.favoritesFilter === 'include' && !needle
              ? 'No followed games match your favorite tags.'
              : advanced.favoritesFilter === 'exclude' && !needle
                ? 'No followed games remain after hiding favorite tags.'
                : advanced.hatedFilter === 'include' && !needle
                  ? 'No followed games match your hated tags.'
                  : advanced.hatedFilter === 'exclude' && !needle
                    ? 'No followed games remain after hiding hated tags.'
                    : 'No followed games match that filter.'}
        </div>
      ) : (
        <GameDateGroups games={visible} grouped={groupByUpdateDate}>
          {(game, index) => (
            <LazyMount key={game.threadId} eager={index < EAGER_CARDS}>
              <GameCard
                game={game}
                subscribed
                favoriteTags={favoriteTags}
                hatedTags={hatedTags}
                onToggle={() => void onRemove(game.threadId)}
                onOpen={() => onOpen(game)}
                onPlay={
                  libraryByThread.get(game.threadId)?.isInstalled
                    ? () => playThread(game)
                    : undefined
                }
                onStop={
                  libraryByThread.get(game.threadId)?.isInstalled
                    ? () => stopThread(game.threadId)
                    : undefined
                }
                library={libraryByThread.get(game.threadId)}
                playing={playingByThread.has(game.threadId)}
                prefixCatalog={prefixCatalog}
                coverEager={index < EAGER_CARDS}
                inRoster={rosterIds.has(game.threadId)}
                archived={Boolean(game.archived)}
                onToggleRoster={() => onToggleRoster(game)}
                onMarkPlayed={
                  updatesOnly && usableVersion(game.version)
                    ? () => setLatestVersionStatus(game, 'played')
                    : undefined
                }
                onIgnoreUpdate={
                  updatesOnly && usableVersion(game.version)
                    ? () => setLatestVersionStatus(game, 'skipped')
                    : undefined
                }
              />
            </LazyMount>
          )}
        </GameDateGroups>
      )}
    </div>
  )
}
