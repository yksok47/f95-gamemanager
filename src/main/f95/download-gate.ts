import { BrowserWindow, shell, type WebContents } from 'electron'
import { isF95DownloadGate } from '@shared/download-providers'
import { freshGateLink, isStaleGateLink } from '@shared/f95-gate-links'
import type { F95GateCountdown } from '@shared/types'
import { appIcon } from '../app-icon'
import { isUsableWindow, sendToRenderer } from '../windows'
import { coalesceInflight } from './inflight'
import { usableDestination } from './masked'
import { rememberedGateLink } from './gate-links'
import { fetchThreadDetails } from './thread'

const CHECK_TIMEOUT_MS = 15 * 60 * 1000
const QUIET_MS = 10_000
const POLL_MS = 250
const CLICK_SETTLE_MS = 300
const CLICK_RETRY_MS = 3_000
const MAX_CLICKS = 3
const REFRESH_MAX_AGE_MS = 5 * 60 * 1000
const FOCUS_TIMEOUT_MS = 3_000

const EXPIRED = 'expired'
type GateOutcome = string | null | typeof EXPIRED

export class GateLinkExpiredError extends Error {
  constructor() {
    super('This download link has expired. Reload the game page and try again.')
    this.name = 'GateLinkExpiredError'
  }
}

const resolved = new Map<string, string>()
const inflight = new Map<string, Promise<GateOutcome>>()

function gateKey(pageUrl: string): string {
  try {
    const url = new URL(pageUrl)
    return `${url.pathname.replace(/\/+$/, '')}:${url.searchParams.get('k') || url.search}`
  } catch {
    return pageUrl
  }
}

export function resolvedGateDestination(pageUrl: string): string | null {
  return resolved.get(gateKey(pageUrl)) ?? null
}

export async function resolveF95DownloadGate(
  pageUrl: string,
  threadId?: number
): Promise<string | null> {
  if (!isF95DownloadGate(pageUrl)) return pageUrl
  const known = resolvedGateDestination(pageUrl)
  if (known) return known
  const canRefresh = Boolean(threadId && threadId > 0)
  let link = pageUrl
  let refreshed = false
  if (canRefresh && isStaleGateLink(link)) {
    refreshed = true
    link = (await refreshGateLink(threadId as number, pageUrl)) ?? link
  }
  let outcome = await passGate(link, pageUrl)
  if (outcome === EXPIRED && canRefresh && !refreshed) {
    const next = await refreshGateLink(threadId as number, pageUrl)
    if (next && next !== link) {
      link = next
      outcome = await passGate(link, pageUrl)
    }
  }
  if (outcome === EXPIRED) throw new GateLinkExpiredError()
  if (outcome) resolved.set(gateKey(pageUrl), outcome)
  return outcome
}

function passGate(pageUrl: string, reportUrl: string): Promise<GateOutcome> {
  const key = gateKey(pageUrl)
  return coalesceInflight(inflight, key, async () => {
    const outcome = await waitForCheck(pageUrl, reportUrl)
    if (outcome && outcome !== EXPIRED) resolved.set(key, outcome)
    return outcome
  })
}

async function refreshGateLink(threadId: number, stale: string): Promise<string | null> {
  const previous = rememberedGateLink(stale)
  try {
    const details = await fetchThreadDetails(threadId, { maxAgeMs: REFRESH_MAX_AGE_MS })
    return freshGateLink(stale, details.downloads, previous)
  } catch (error) {
    console.warn('[f95] could not refresh download link', error)
    return null
  }
}

export function publicSourceLinks(urls: readonly string[]): string[] {
  const out: string[] = []
  for (const url of urls) {
    const link = isF95DownloadGate(url) ? resolvedGateDestination(url) : url
    if (link && !out.includes(link)) out.push(link)
  }
  return out
}

function isCaptchaHost(href: string): boolean {
  try {
    return /(^|\.)hcaptcha\.com$/i.test(new URL(href).hostname)
  } catch {
    return false
  }
}

function destination(href: string | null | undefined): string | null {
  if (!href || isCaptchaHost(href)) return null
  return usableDestination(href)
}

type GateSnapshot = {
  found: boolean
  href: string | null
  disabled: boolean
  check: boolean
  expired: boolean
  timed: boolean
  real: boolean
  front: boolean
  seconds: number | null
  generating: boolean
}

const READ_GATE = `(() => {
  var text = function (el) {
    return String(el.textContent || el.value || '').replace(/\\s+/g, ' ').trim()
  }
  var nodes = Array.prototype.slice.call(
    document.querySelectorAll('a, button, input[type="submit"], input[type="button"], [role="button"]')
  )
  var el = nodes.find(function (node) { return /^continue to\\b/i.test(text(node)) }) ||
    document.querySelector('.js-f95dlContinue, a.host_link, .host_link')
  var check = Boolean(
    document.querySelector(
      'iframe[src*="hcaptcha"], iframe[src*="recaptcha"], iframe[src*="turnstile"], iframe[src*="challenges.cloudflare"], .h-captcha, .g-recaptcha, .cf-turnstile, #challenge-form, form[action*="login"]'
    )
  )
  var expired = /download link has expired/i.test(document.body ? document.body.innerText || '' : '')
  var page = document.querySelector('.f95dl-page')
  var timed = Boolean(page && (page.getAttribute('data-front') === '1' || page.getAttribute('data-wait')))
  var real = Boolean(page && page.getAttribute('data-real') === '1')
  var front = document.visibilityState === 'visible' && document.hasFocus()
  var countdown = page && page.querySelector('.js-f95dlCountdown')
  var secondsEl = page && page.querySelector('.js-f95dlSeconds')
  var seconds = countdown && secondsEl && !countdown.classList.contains('u-hidden')
    ? parseInt(secondsEl.textContent || '', 10)
    : NaN
  var base = {
    check: check,
    expired: expired,
    timed: timed,
    real: real,
    front: front,
    seconds: isFinite(seconds) ? seconds : null,
    generating: Boolean(el && el.getAttribute('aria-busy') === 'true')
  }
  if (!el) return Object.assign({ found: false, href: null, disabled: false }, base)
  var href =
    el.getAttribute('data-href') ||
    el.getAttribute('data-url') ||
    (el.tagName === 'A' ? el.href : '') ||
    (el.form && el.form.method.toLowerCase() === 'get' ? el.form.action : '') ||
    ''
  var disabled = Boolean(
    el.disabled ||
      el.getAttribute('aria-disabled') === 'true' ||
      /\\bis-disabled\\b|\\bdisabled\\b/.test(el.className || '')
  )
  return Object.assign({ found: true, href: href, disabled: disabled }, base)
})()`

const CLICK_GATE = `(() => {
  var text = function (el) {
    return String(el.textContent || el.value || '').replace(/\\s+/g, ' ').trim()
  }
  var nodes = Array.prototype.slice.call(
    document.querySelectorAll('a, button, input[type="submit"], input[type="button"], [role="button"]')
  )
  var el = nodes.find(function (node) { return /^continue to\\b/i.test(text(node)) }) ||
    document.querySelector('a.host_link, .host_link')
  if (!el) return false
  if (el.tagName === 'A') el.removeAttribute('target')
  el.click()
  return true
})()`

function sleep(ms: number): Promise<void> {
  return new Promise((resolve) => setTimeout(resolve, ms))
}

function countdownOf(url: string, snap: GateSnapshot): F95GateCountdown {
  if (snap.generating) return { url, state: 'generating', seconds: 0 }
  if (snap.seconds == null) return { url, state: 'waiting', seconds: null }
  return { url, state: snap.front ? 'counting' : 'paused', seconds: snap.seconds }
}

async function emulateFocus(win: BrowserWindow): Promise<void> {
  const contents: WebContents = win.webContents
  try {
    await win.loadURL('about:blank')
    if (!contents.debugger.isAttached()) contents.debugger.attach('1.3')
    await Promise.race([
      contents.debugger.sendCommand('Emulation.setFocusEmulationEnabled', { enabled: true }),
      sleep(FOCUS_TIMEOUT_MS).then(() => {
        throw new Error('timed out')
      })
    ])
  } catch (error) {
    console.warn('[f95] could not keep the download page in front', error)
  }
}

function waitForCheck(pageUrl: string, reportUrl: string): Promise<GateOutcome> {
  const parent = BrowserWindow.getFocusedWindow()
  const win = new BrowserWindow({
    width: 1000,
    height: 820,
    minWidth: 640,
    minHeight: 560,
    show: false,
    ...(isUsableWindow(parent) ? { parent } : {}),
    title: 'F95zone download check',
    icon: appIcon,
    autoHideMenuBar: true,
    backgroundColor: '#12141a',
    webPreferences: {
      sandbox: true,
      contextIsolation: true,
      nodeIntegration: false,
      backgroundThrottling: false
    }
  })

  return new Promise((resolve) => {
    let settled = false
    let revealed = false
    let reported = ''
    const timer = setTimeout(() => finish(null), CHECK_TIMEOUT_MS)

    function report(next: F95GateCountdown): boolean {
      const key = `${next.state}:${next.seconds}`
      if (key === reported) return false
      reported = key
      sendToRenderer('f95gate:countdown', next)
      return true
    }

    function finish(href: GateOutcome): void {
      if (settled) return
      settled = true
      clearTimeout(timer)
      if (reported) report({ url: reportUrl, state: 'done', seconds: null })
      if (isUsableWindow(win)) win.close()
      resolve(href)
    }

    function reveal(): void {
      if (settled || revealed || !isUsableWindow(win)) return
      revealed = true
      win.show()
      win.focus()
    }

    const contents = win.webContents
    contents.setWindowOpenHandler(({ url }) => {
      const dest = destination(url)
      if (dest) {
        finish(dest)
        return { action: 'deny' }
      }
      if (revealed && /^https?:\/\//i.test(url)) void shell.openExternal(url)
      return { action: 'deny' }
    })
    contents.on('will-navigate', (event) => {
      if (!event.isMainFrame) return
      const dest = destination(event.url)
      if (!dest) return
      event.preventDefault()
      finish(dest)
    })
    contents.on('will-redirect', (event) => {
      if (!event.isMainFrame) return
      const dest = destination(event.url)
      if (!dest) return
      event.preventDefault()
      finish(dest)
    })
    contents.on('did-navigate', (_event, url) => {
      const dest = destination(url)
      if (dest) finish(dest)
    })
    win.on('closed', () => finish(null))

    let quietUntil = Date.now() + QUIET_MS
    void (async () => {
      await emulateFocus(win)
      await win.loadURL(pageUrl).catch(() => {})
      let readySince = 0
      let clicks = 0
      let lastClick = 0
      while (!settled && isUsableWindow(win)) {
        if (!revealed && Date.now() > quietUntil) reveal()
        try {
          const now = destination(contents.getURL())
          if (now) {
            finish(now)
            return
          }
          const snap = (await contents.executeJavaScript(READ_GATE)) as GateSnapshot | null
          if (settled) return
          const fromLink = snap?.href ? destination(snap.href) : null
          if (fromLink) {
            finish(fromLink)
            return
          }
          if (snap?.expired && !snap.found) {
            finish(EXPIRED)
            return
          }
          if (snap?.check && (!snap.found || snap.disabled)) reveal()
          if (snap?.timed) {
            const countdown = countdownOf(reportUrl, snap)
            const moving = countdown.state === 'counting' || countdown.state === 'generating'
            if (report(countdown) && moving) quietUntil = Date.now() + QUIET_MS
          }
          if (snap?.found && !snap.disabled && !snap.real) {
            if (!readySince) readySince = Date.now()
            const due = clicks === 0 ? CLICK_SETTLE_MS : CLICK_RETRY_MS
            if (clicks < MAX_CLICKS && Date.now() - Math.max(readySince, lastClick) >= due) {
              clicks += 1
              lastClick = Date.now()
              await contents.executeJavaScript(CLICK_GATE)
            }
          } else {
            readySince = 0
          }
        } catch {
          if (settled) return
        }
        await sleep(POLL_MS)
      }
    })()
  })
}
