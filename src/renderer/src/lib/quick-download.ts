import type { DownloadEntry, GameFileContext, PackageTagHint } from '@shared/types'
import {
  CONTENT_KIND_IDS,
  OS_KIND_IDS,
  contentKindRequiresVersion,
  osKindFromNavigator
} from '@shared/types'
import { sourceLinksFor } from '@shared/download-links'
import type { DownloadProviderId } from '@shared/download-providers'
import { applyDownloadMetadata } from './download-metadata'
import { defaultPlatformFilter } from './download-layout'
import { listHeaderDownloadPicks } from './download-picks'
import { readDetailsSession, writeDetailsSession } from './details-session-cache'

export const HOST_OS =
  typeof navigator === 'undefined'
    ? null
    : osKindFromNavigator(navigator.platform, navigator.userAgent)

export function packageHintFromEntry(
  entry: DownloadEntry,
  fallbackVersion: string
): PackageTagHint | undefined {
  const os = [...new Set(entry.systems.map((system) => OS_KIND_IDS[system]))].sort((a, b) => a - b)
  const contentKind = CONTENT_KIND_IDS[entry.contentType]
  if (!Number.isFinite(contentKind)) return undefined
  const fromEntry = (entry.version || '').trim()
  const version =
    fromEntry ||
    (contentKindRequiresVersion(contentKind) ? (fallbackVersion || '').trim() : '')
  return { os, contentKind, version }
}

export function downloadEntryContext(
  url: string,
  entry: DownloadEntry | undefined,
  version: string
): Pick<GameFileContext, 'version' | 'packageHint' | 'sourceLinks'> {
  if (!entry) return { version }
  const mirrorUrls = (
    entry.mirrors.some((mirror) => mirror.url === url)
      ? entry.mirrors
      : (entry.parts.find((part) => part.mirrors.some((mirror) => mirror.url === url))?.mirrors ?? [])
  ).map((mirror) => mirror.url)
  const sourceLinks = sourceLinksFor(url, mirrorUrls)
  const entryVersion = (entry.version || '').trim()
  const requiresVersion = contentKindRequiresVersion(CONTENT_KIND_IDS[entry.contentType])
  return {
    version: entryVersion || (requiresVersion ? version : ''),
    packageHint: packageHintFromEntry(entry, version),
    ...(sourceLinks.length ? { sourceLinks } : {})
  }
}

export type QuickDownloadGame = Omit<GameFileContext, 'packageHint' | 'sourceLinks'>

/**
 * Same pick as the details header Download / Update button: the best host of the
 * current build. Returns false when the thread lists nothing the app can start.
 */
export async function quickDownload(
  game: QuickDownloadGame,
  providerOrder: readonly DownloadProviderId[]
): Promise<boolean> {
  let details = readDetailsSession(game.threadId)?.details ?? null
  if (!details) {
    details = await window.api.threads.details(game.threadId)
    writeDetailsSession(game.threadId, { details })
  }
  const meta = await window.api.p2p.threadDownloads(game.threadId).catch(() => null)
  const downloads = applyDownloadMetadata(details.downloads ?? [], meta, {
    p2pEnabled: false,
    currentVersion: game.version || ''
  })
  if (!downloads.length) return false
  const picks = listHeaderDownloadPicks(
    downloads,
    defaultPlatformFilter(downloads, HOST_OS),
    providerOrder
  )
  const pick = picks.find((item) => !item.mirror.p2p && !item.mirror.url.startsWith('p2p:'))
  if (!pick) return false
  const url = pick.mirror.url
  await window.api.shell.open(url, {
    ...game,
    threadUrl: game.threadUrl || details.threadUrl,
    ...downloadEntryContext(url, pick.entry, game.version || '')
  })
  return true
}
