import { describe, expect, test } from 'bun:test'
import type { CatalogFilters } from '@shared/types'
import { gameUpdateState } from '@shared/updates'
import {
  f95CheckerCatalogMap,
  f95CheckerCoverUrl,
  f95CheckerEventsByGame,
  f95CheckerGame,
  f95CheckerNote,
  isF95CheckerThread,
  type F95CheckerRow
} from './f95checker-map'

const filters: CatalogFilters = {
  prefixes: [
    { id: 7, name: "Ren'Py", group: 'engine' },
    { id: 3, name: 'Unity', group: 'engine' },
    { id: 14, name: 'Others', group: 'engine' },
    { id: 18, name: 'Completed', group: 'status' },
    { id: 20, name: 'Onhold', group: 'status' },
    { id: 22, name: 'Abandoned', group: 'status' }
  ],
  tags: [
    { id: 107, name: '3dcg' },
    { id: 130, name: 'female domination' },
    { id: 173, name: 'male protagonist' },
    { id: 258, name: 'ntr' }
  ]
}

function row(partial: F95CheckerRow): F95CheckerRow {
  return {
    id: 69735,
    custom: 0,
    name: 'Guilty Pleasure',
    version: 'v0.63',
    developer: 'Quonix',
    type: 14,
    status: 1,
    url: 'https://f95zone.to/threads/69735',
    added_on: 1788821693,
    last_updated: 1788523200,
    last_launched: 0,
    score: 3.2,
    rating: 0,
    finished: '',
    installed: '',
    archived: 0,
    executables: '[]',
    tags: '[]',
    unknown_tags: '[]',
    labels: '[]',
    tab: null,
    notes: '',
    image_url: 'https://attachments.f95zone.to/2021/03/1106505_J88DRKs.png',
    previews_urls: '[]',
    playtime: 0,
    ...partial
  }
}

describe('f95CheckerGame', () => {
  const catalog = f95CheckerCatalogMap(filters)

  test('maps core metadata', () => {
    const game = f95CheckerGame(row({ tags: '[4, 53, 77, 90]', status: 2 }), undefined, catalog)
    expect(game.threadId).toBe(69735)
    expect(game.title).toBe('Guilty Pleasure')
    expect(game.creator).toBe('Quonix')
    expect(game.version).toBe('v0.63')
    expect(game.engine).toBe("Ren'Py")
    expect(game.rating).toBe(3.2)
    expect(game.addedAt).toBe(1788821693000)
    expect(game.timestamp).toBe(1788523200000)
    expect(game.coverUrl).toBe('https://attachments.f95zone.to/2021/03/1106505_J88DRKs.png')
    expect(game.threadUrl).toBe('https://f95zone.to/threads/69735/')
    expect(game.tags.sort()).toEqual([107, 130, 173, 258])
    expect(game.prefixes).toEqual([7, 18])
  })

  test('maps the 1-5 star rating onto rarity', () => {
    const rarities = [0, 1, 2, 3, 4, 5].map(
      (rating) => f95CheckerGame(row({ rating }), undefined, catalog).rarity
    )
    expect(rarities).toEqual(['regular', 'infamous', 'regular', 'rare', 'epic', 'legendary'])
  })

  test('maps status to prefixes and falls back to known ids without catalog filters', () => {
    const offline = f95CheckerCatalogMap(null)
    expect(f95CheckerGame(row({ status: 4 }), undefined, offline).prefixes).toEqual([7, 22])
    expect(f95CheckerGame(row({ status: 3 }), undefined, offline).prefixes).toEqual([7, 20])
    expect(f95CheckerGame(row({ type: 20 }), undefined, offline).prefixes).toEqual([31])
    expect(f95CheckerGame(row({ type: 31 }), undefined, offline).prefixes).toEqual([116])
    expect(f95CheckerGame(row({ type: 13, status: 2 }), undefined, offline).prefixes).toEqual([2, 18])
    expect(f95CheckerGame(row({ status: 3 }), undefined, catalog).prefixes).toEqual([7, 20])
    expect(f95CheckerGame(row({ status: 1, type: 9 }), undefined, catalog).prefixes).toEqual([14])
    expect(f95CheckerGame(row({ type: 19 }), undefined, offline).engine).toBe('Unity')
    expect(f95CheckerGame(row({ tags: '[4]' }), undefined, offline).tags).toEqual([])
  })

  test('an installed version that matches the latest counts as up to date', () => {
    const game = f95CheckerGame(row({ installed: 'v0.63' }), undefined, catalog)
    const state = gameUpdateState({
      latestVersion: game.version,
      lastPlayedVersion: game.lastPlayedVersion,
      playedVersions: game.playedVersions
    })
    expect(game.lastPlayedVersion).toBe('v0.63')
    expect(state.unplayedUpdate).toBe(false)
  })

  test('an older installed version leaves the newer one as an unplayed update', () => {
    const game = f95CheckerGame(row({ version: 'v0.65', installed: 'v0.63' }), undefined, catalog)
    const state = gameUpdateState({
      latestVersion: game.version,
      lastPlayedVersion: game.lastPlayedVersion,
      playedVersions: game.playedVersions
    })
    expect(state.unplayedUpdate).toBe(true)
    expect(game.playedVersions.find((item) => item.version === 'v0.63')?.status).toBe('played')
  })

  test('carries launch time and playtime onto the installed version', () => {
    const game = f95CheckerGame(
      row({ installed: 'v0.63', last_launched: 1788821973, playtime: 125.5 }),
      undefined,
      catalog
    )
    expect(game.lastPlayedAt).toBe(1788821973000)
    expect(game.playtimeMs).toBe(125500)
    const stat = game.playedVersions.find((item) => item.version === 'v0.63')
    expect(stat?.playtimeMs).toBe(125500)
    expect(stat?.lastPlayedAt).toBe(1788821973000)
  })

  test('marks finished and previously installed versions as played', () => {
    const events = f95CheckerEventsByGame([
      { game_id: 6084, timestamp: 20, arguments: '["v11"]', type: 3 },
      { game_id: 6084, timestamp: 10, arguments: '["v10"]', type: 4 },
      { game_id: 6084, timestamp: 5, arguments: '["\\"Game.exe\\""]', type: 2 }
    ])
    const game = f95CheckerGame(
      row({ id: 6084, version: 'v11', finished: 'v11' }),
      events.get(6084),
      catalog
    )
    const status = Object.fromEntries(game.playedVersions.map((item) => [item.version, item.status]))
    expect(status).toEqual({ v11: 'played', v10: 'played' })
    expect(game.lastPlayedVersion).toBe('v11')
  })

  test('handles legacy boolean finished values', () => {
    const done = f95CheckerGame(row({ finished: 'True', installed: 'v0.5' }), undefined, catalog)
    expect(done.playedVersions.find((item) => item.version === 'v0.5')?.status).toBe('played')
    const notDone = f95CheckerGame(row({ finished: 'False' }), undefined, catalog)
    expect(notDone.playedVersions.every((item) => item.status !== 'played')).toBe(true)
  })

  test('treats unchecked games as versionless and keeps archived', () => {
    const game = f95CheckerGame(
      row({ name: '', version: 'Unchecked', image_url: '', archived: 1 }),
      undefined,
      catalog
    )
    expect(game.version).toBe('')
    expect(game.title).toBe('Thread 69735')
    expect(game.coverUrl).toBeNull()
    expect(game.playedVersions).toEqual([])
    expect(game.archived).toBe(true)
  })
})

describe('isF95CheckerThread', () => {
  test('skips custom and non-F95 games', () => {
    expect(isF95CheckerThread(row({}))).toBe(true)
    expect(isF95CheckerThread(row({ custom: 1 }))).toBe(false)
    expect(isF95CheckerThread(row({ status: 6 }))).toBe(false)
    expect(isF95CheckerThread(row({ id: -3 }))).toBe(false)
    expect(isF95CheckerThread(row({ url: 'https://example.com/game' }))).toBe(false)
  })
})

describe('f95CheckerNote', () => {
  test('keeps the note and appends labels and tab', () => {
    const labels = new Map([
      [1, 'To play'],
      [2, 'Favourite']
    ])
    const tabs = new Map([[4, 'Backlog']])
    expect(f95CheckerNote(row({ notes: ' Good route ', labels: '[2, 1, 9]', tab: 4 }), labels, tabs)).toBe(
      'Good route\n\nF95Checker labels: Favourite, To play\nF95Checker tab: Backlog'
    )
    expect(f95CheckerNote(row({}), labels, tabs)).toBe('')
  })
})

describe('f95CheckerCoverUrl', () => {
  test('keeps http urls and rejects placeholders', () => {
    expect(f95CheckerCoverUrl('https://attachments.f95zone.to/2019/01/a.jpg')).toBe(
      'https://attachments.f95zone.to/2019/01/a.jpg'
    )
    expect(f95CheckerCoverUrl('missing')).toBeNull()
  })
})
