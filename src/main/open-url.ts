import { app, BrowserWindow, session } from 'electron'
import { isDirectFileHref } from '@shared/direct-file'
import { isF95DownloadGate, isMaskedDownloadLink } from '@shared/download-providers'
import type { GameFileContext, ShellOpenResult } from '@shared/types'
import {
  registerGuestContents,
  shouldBlockDownload,
  shouldBlockPopup,
  unregisterGuestContents
} from './adblock'
import { appIcon } from './app-icon'
import {
  clearDownloadContext,
  getDownloadContext,
  rememberDownloadContext,
  setDownloadContext
} from './download-context'
import { resolveConnectorDownload } from './download-connectors'
import { resolveF95DownloadGate } from './f95/download-gate'
import { resolveF95MaskedUrl } from './f95/masked'
import { isUsableWindow } from './windows'

type GuestInfo = {
  /** Guest window that spawned this one, so a download can dismiss the whole chain. */
  opener: BrowserWindow | null
  downloadStarted: boolean
}

const guests = new Map<BrowserWindow, GuestInfo>()
/** Guest windows that started a download and must stay alive until it is underway. */
const pendingDownloadKeeps = new Map<BrowserWindow, number>()
let primary: BrowserWindow | null = null
let mainWindow: BrowserWindow | null = null
let mainContentsId: number | null = null

const CLOSE_AFTER_DOWNLOAD_MS = 250

function parseHttpUrl(url: string): URL | null {
  try {
    const parsed = new URL(url)
    if (parsed.protocol !== 'http:' && parsed.protocol !== 'https:') return null
    return parsed
  } catch {
    return null
  }
}

function isDirectFileUrl(url: URL): boolean {
  return isDirectFileHref(url.href)
}

function filenameFromUrl(url: URL): string {
  const name = decodeURIComponent(url.pathname).split('/').filter(Boolean).pop()
  return name || ''
}

function refererFromContents(contents: Electron.WebContents): string {
  if (contents.isDestroyed()) return ''
  try {
    const current = contents.getURL()
    return parseHttpUrl(current)?.href || ''
  } catch {
    return ''
  }
}

function sessionDownload(url: string, context?: GameFileContext, referer = ''): void {
  rememberDownloadContext(context)
  const headers: Record<string, string> = {}
  if (referer) headers.Referer = referer
  try {
    session.defaultSession.downloadURL(url, Object.keys(headers).length ? { headers } : undefined)
  } catch (error) {
    console.warn('Could not start download', error)
  }
}

/** Start a download after the current Chromium navigation/open callback returns. */
function queueDownload(
  contents: Electron.WebContents,
  url: string,
  context?: GameFileContext
): void {
  const referer = refererFromContents(contents)
  const next = context ?? getDownloadContext(contents)
  setImmediate(() => {
    sessionDownload(url, next, referer)
  })
}

function closeGuest(win: BrowserWindow): void {
  if (win.isDestroyed()) return
  win.hide()
  win.close()
}

function guestForContents(contents?: Electron.WebContents | null): BrowserWindow | null {
  if (!contents || contents.isDestroyed()) return null
  const win = BrowserWindow.fromWebContents(contents)
  if (!win || win.isDestroyed() || !guests.has(win)) return null
  return win
}

function createGuest(show: boolean, opener: BrowserWindow | null): BrowserWindow {
  const win = new BrowserWindow({
    width: 1180,
    height: 860,
    minWidth: 800,
    minHeight: 600,
    show,
    title: 'Browser',
    icon: appIcon,
    autoHideMenuBar: true,
    backgroundColor: '#12141a',
    webPreferences: {
      sandbox: true,
      contextIsolation: true,
      nodeIntegration: false,
      webgl: false,
      spellcheck: false,
      plugins: false
    }
  })

  const contentsId = win.webContents.id
  registerGuestContents(contentsId)

  win.webContents.on('will-navigate', (event, url) => {
    const parsed = parseHttpUrl(url)
    if (!parsed) {
      event.preventDefault()
      return
    }
    // Let Chromium convert a file navigation into a download itself.
    // preventDefault + downloadURL here crashes on MediaFire CDN redirects.
  })

  win.webContents.on('did-finish-load', () => {
    if (!isUsableWindow(win)) return
    if (guests.get(win)?.downloadStarted) return
    const loaded = win.webContents.getURL()
    if (!loaded || loaded === 'about:blank') return
    if (win.isMinimized()) win.restore()
    if (!win.isVisible()) win.show()
  })

  win.on('page-title-updated', (_event, title) => {
    if (!isUsableWindow(win) || !title.trim()) return
    win.setTitle(title)
  })

  win.on('close', () => {
    clearDownloadContext(contentsId)
  })

  win.on('closed', () => {
    unregisterGuestContents(contentsId)
    guests.delete(win)
    pendingDownloadKeeps.delete(win)
    for (const info of guests.values()) {
      if (info.opener === win) info.opener = null
    }
    if (primary === win) primary = null
  })

  guests.set(win, { opener, downloadStarted: false })
  return win
}

function rootGuest(start: BrowserWindow): BrowserWindow {
  let root = start
  const seen = new Set<BrowserWindow>([root])
  for (;;) {
    const opener = guests.get(root)?.opener
    if (!opener || opener.isDestroyed() || !guests.has(opener) || seen.has(opener)) return root
    root = opener
    seen.add(root)
  }
}

/** Every guest window spawned from the same original link, in any direction. */
function guestTree(start: BrowserWindow): BrowserWindow[] {
  const tree = [rootGuest(start)]
  for (let index = 0; index < tree.length; index += 1) {
    for (const [win, info] of guests) {
      if (info.opener && tree.includes(info.opener) && !tree.includes(win)) tree.push(win)
    }
  }
  if (!tree.includes(start)) tree.push(start)
  return tree
}

function isBlankGuest(win: BrowserWindow): boolean {
  if (!isUsableWindow(win)) return false
  const url = win.webContents.getURL()
  return !url || url === 'about:blank'
}

/**
 * A download is all we wanted from the provider, so hide the window that started it
 * plus everything it opened along the way, and any leftover blank popup.
 *
 * The initiating WebContents must stay alive until Chromium finishes starting the
 * download (MediaFire CDN hops). Closing it from `will-download` crashes the app.
 */
export function dismissGuestsAfterDownload(contents?: Electron.WebContents | null): void {
  const source = guestForContents(contents)
  const doomed = source ? guestTree(source) : []
  for (const win of guests.keys()) {
    if (!doomed.includes(win) && isBlankGuest(win)) doomed.push(win)
  }
  if (!doomed.length) return

  for (const win of doomed) {
    const info = guests.get(win)
    if (info) info.downloadStarted = true
    if (!win.isDestroyed() && win.isVisible()) win.hide()
  }

  if (source && !source.isDestroyed()) {
    pendingDownloadKeeps.set(source, (pendingDownloadKeeps.get(source) ?? 0) + 1)
  }

  setTimeout(() => {
    for (const win of doomed) {
      if (win === source) continue
      if ((pendingDownloadKeeps.get(win) ?? 0) > 0) continue
      closeGuest(win)
    }
  }, CLOSE_AFTER_DOWNLOAD_MS)
}

/** Close the hidden initiator once the Session owns the download. */
export function releaseGuestsAfterDownload(contents?: Electron.WebContents | null): void {
  const source = guestForContents(contents)
  if (!source) return
  const current = pendingDownloadKeeps.get(source)
  if (!current) return
  const remaining = current - 1
  if (remaining > 0) {
    pendingDownloadKeeps.set(source, remaining)
    return
  }
  pendingDownloadKeeps.delete(source)
  closeGuest(source)
}

function startDirectDownload(
  url: string,
  options: {
    context?: GameFileContext
    opener?: BrowserWindow | null
  } = {}
): void {
  const opener = options.opener && isUsableWindow(options.opener) ? options.opener : null
  const referer = opener ? refererFromContents(opener.webContents) : ''
  sessionDownload(url, options.context, referer)
}

export async function openInAppWindow(
  url: string,
  options: {
    reuse?: boolean
    context?: GameFileContext
    show?: boolean
    opener?: BrowserWindow | null
    download?: boolean
    skipConnector?: boolean
  } = {}
): Promise<ShellOpenResult> {
  let parsed = parseHttpUrl(url)
  if (!parsed) {
    throw new Error('Invalid link')
  }

  if (isF95DownloadGate(parsed.href)) {
    const passed = parseHttpUrl(
      (await resolveF95DownloadGate(parsed.href, options.context?.threadId)) || ''
    )
    if (!passed) return { downloaded: false }
    parsed = passed
  }

  if (options.download || isDirectFileUrl(parsed)) {
    startDirectDownload(parsed.href, options)
    return { downloaded: true }
  }

  let href = parsed.href
  if (isMaskedDownloadLink(href)) {
    try {
      const unmasked = await resolveF95MaskedUrl(href)
      if (unmasked) href = unmasked
    } catch (error) {
      console.warn('[open-url] could not unmask F95 link', error)
    }
  }

  if (!options.skipConnector) {
    const direct = await resolveConnectorDownload(href, options.context)
    if (direct === 'cancel') return { downloaded: false }
    if (direct === 'started') return { downloaded: true }
    if (direct) {
      sessionDownload(direct, options.context, href)
      return { downloaded: true }
    }
  }

  const reuse = options.reuse !== false
  const show = options.show !== false
  let win = reuse && isUsableWindow(primary) ? primary : null
  if (!win) {
    win = createGuest(show, options.opener ?? null)
    if (reuse || !primary || !isUsableWindow(primary)) primary = win
  }

  if (!isUsableWindow(win)) return { downloaded: false }
  if (options.context) setDownloadContext(win.webContents.id, options.context)
  else clearDownloadContext(win.webContents.id)

  if (show) {
    if (win.isMinimized()) win.restore()
    win.show()
    win.focus()
  }

  try {
    await win.loadURL(href)
  } catch {
    // A navigation that turned into a download is dismissed by dismissGuestsAfterDownload.
    if (isUsableWindow(win) && !win.isVisible() && !guests.get(win)?.downloadStarted) {
      closeGuest(win)
    }
    return { downloaded: Boolean(guests.get(win)?.downloadStarted) }
  }
  return { downloaded: false }
}

export function closeAllInAppWindows(): void {
  for (const win of [...guests.keys()]) {
    if (!win.isDestroyed()) win.close()
  }
  guests.clear()
  pendingDownloadKeeps.clear()
  primary = null
}

export function attachMainWindowGuards(
  window: BrowserWindow,
  isRendererUrl: (url: string) => boolean
): void {
  mainWindow = window
  mainContentsId = window.webContents.id
  window.webContents.on('will-navigate', (event, url) => {
    if (isRendererUrl(url)) return
    event.preventDefault()
    void openInAppWindow(url).catch(() => undefined)
  })

  window.on('close', () => {
    if (mainWindow === window) mainWindow = null
    closeAllInAppWindows()
  })
}

export function attachGuestWindowOpenHandler(): void {
  app.on('web-contents-created', (_event, contents) => {
    contents.setWindowOpenHandler((details) => {
      if (contents.isDestroyed()) return { action: 'deny' }
      const parsed = parseHttpUrl(details.url)
      if (!parsed) return { action: 'deny' }

      const opener = guestForContents(contents)
      // The opener already handed us a download and is on its way out.
      if (opener && guests.get(opener)?.downloadStarted) return { action: 'deny' }

      const fromAppRenderer = contents.id === mainContentsId
      const context = getDownloadContext(contents)
      const pageUrl = contents.getURL()
      const fromGuest = Boolean(opener)

      if (isDirectFileUrl(parsed)) {
        if (
          fromGuest &&
          shouldBlockDownload({
            url: parsed.href,
            pageUrl,
            filename: filenameFromUrl(parsed)
          })
        ) {
          return { action: 'deny' }
        }
        queueDownload(contents, parsed.href, context)
        return { action: 'deny' }
      }

      if (fromGuest && shouldBlockPopup(parsed.href, pageUrl)) {
        return { action: 'deny' }
      }

      void openInAppWindow(details.url, {
        reuse: fromAppRenderer,
        context,
        show: fromAppRenderer,
        opener
      }).catch(() => undefined)
      return { action: 'deny' }
    })
  })
}
