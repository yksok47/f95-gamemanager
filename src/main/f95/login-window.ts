import { BrowserWindow } from 'electron'
import { appIcon } from '../app-icon'
import { recordRequest } from '../request-log'
import { pullCookiesFromElectron, scheduleSaveSession } from '../session-store'
import { isUsableWindow } from '../windows'
import { F95Error } from './errors'

const LOGIN_PAGE_URL = 'https://f95zone.to/login/'
const LOGIN_POST_URL = 'https://f95zone.to/login/login'
const TIMEOUT_MS = 5 * 60 * 1000
const POLL_MS = 300
const SETTLED_CHECKS = new Set(['done', 'broken', 'gaveup'])
const LOG_NOTE =
  "Sent from the hidden F95zone sign-in window so the page can run its own security check. It adds the F95zone cookies and its own browser headers, which aren't listed here. The form fields aren't listed."

export type LoginPage = { url: string; status: number; body: string }

type PageState = {
  loaded: boolean
  form: boolean
  armed: boolean
  check: string | null
  challenge: boolean
}

const STATE_SCRIPT = `(() => {
  const form = document.querySelector('form[action*="/login/login"]')
  const box = form ? form.querySelector('.js-xfts') : null
  const xfv = form ? form.querySelector('input.js-xfv') : null
  const title = (document.title || '').trim().toLowerCase()
  return {
    loaded: document.readyState === 'complete',
    form: Boolean(form),
    armed: Boolean(form) && (!xfv || Boolean(xfv.getAttribute('data-done'))) && (!box || box.hasAttribute('data-state')),
    check: box ? box.getAttribute('data-state') : null,
    challenge: title === 'just a moment...' || title.includes('attention required') || Boolean(window._cf_chl_opt)
  }
})()`

const HTML_SCRIPT = `document.documentElement ? document.documentElement.outerHTML : ''`

function submitScript(login: string, password: string): string {
  return `(() => {
    const form = document.querySelector('form[action*="/login/login"]')
    if (!form) return false
    const set = (name, value) => {
      const input = form.querySelector('[name="' + name + '"]')
      if (input) input.value = value
    }
    set('login', ${JSON.stringify(login)})
    set('password', ${JSON.stringify(password)})
    const remember = form.querySelector('input[name="remember"]')
    if (remember) remember.checked = true
    const button = form.querySelector('button[type="submit"], input[type="submit"]')
    form.requestSubmit(button || undefined)
    return true
  })()`
}

function delay(ms: number): Promise<void> {
  return new Promise((resolve) => setTimeout(resolve, ms))
}

function createWindow(): BrowserWindow {
  const win = new BrowserWindow({
    width: 520,
    height: 680,
    show: false,
    title: 'F95zone sign-in',
    icon: appIcon,
    autoHideMenuBar: true,
    backgroundColor: '#12141a',
    webPreferences: {
      sandbox: true,
      contextIsolation: true,
      nodeIntegration: false
    }
  })
  win.on('page-title-updated', (event) => event.preventDefault())
  return win
}

async function readState(win: BrowserWindow): Promise<PageState | null> {
  try {
    return (await win.webContents.executeJavaScript(STATE_SCRIPT, true)) as PageState
  } catch {
    return null
  }
}

export async function submitLoginInWindow(login: string, password: string): Promise<LoginPage> {
  const startedAt = Date.now()
  const deadline = startedAt + TIMEOUT_MS
  const win = createWindow()
  const contents = win.webContents
  let closed = false
  let loads = 0
  let status = 0
  let failure: string | null = null

  win.on('closed', () => {
    closed = true
  })
  contents.on('did-navigate', (_event, _url, code) => {
    status = code
  })
  contents.on('did-finish-load', () => {
    loads += 1
  })
  contents.on('did-fail-load', (_event, code, description, _url, isMainFrame) => {
    if (isMainFrame && code !== -3) failure = description || 'The F95zone sign-in page did not load.'
  })

  const reveal = (): void => {
    if (closed || win.isVisible()) return
    win.show()
    win.focus()
  }

  const waitUntil = async (done: (state: PageState) => boolean): Promise<void> => {
    for (;;) {
      if (closed || !isUsableWindow(win)) {
        throw new F95Error('Sign-in was cancelled.', 'auth_failed')
      }
      if (failure) throw new F95Error(failure, 'network')
      if (Date.now() > deadline) {
        throw new F95Error('F95zone sign-in timed out. Try again.', 'auth_failed')
      }
      const state = await readState(win)
      if (state) {
        if (state.challenge || state.check === 'interactive') reveal()
        if (done(state)) return
      }
      await delay(POLL_MS)
    }
  }

  try {
    void win.loadURL(LOGIN_PAGE_URL).catch(() => undefined)
    await waitUntil((state) => state.loaded && !state.challenge && state.armed)
    await waitUntil((state) => state.check === null || SETTLED_CHECKS.has(state.check))

    const before = loads
    const submitted = (await contents.executeJavaScript(submitScript(login, password), true)) as boolean
    if (!submitted) {
      throw new F95Error('Could not read the F95zone login form. The site layout may have changed.', 'parse')
    }
    await waitUntil((state) => loads > before && state.loaded && !state.challenge)

    const url = contents.getURL()
    const body = (await contents.executeJavaScript(HTML_SCRIPT, true)) as string
    await pullCookiesFromElectron()
    scheduleSaveSession()
    recordRequest({
      service: 'f95zone',
      method: 'POST',
      url: LOGIN_POST_URL,
      ok: status >= 200 && status < 400,
      status,
      startedAt,
      note: LOG_NOTE,
      responseBody: body
    })
    return { url, status, body }
  } catch (error) {
    recordRequest({
      service: 'f95zone',
      method: 'POST',
      url: LOGIN_POST_URL,
      ok: false,
      status: status || undefined,
      startedAt,
      error,
      note: LOG_NOTE
    })
    throw error
  } finally {
    if (!win.isDestroyed()) win.destroy()
  }
}
