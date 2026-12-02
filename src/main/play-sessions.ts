import type { PlaySessionStatus } from '@shared/types'
import { addFilePlaytime } from './game-files-store'
import { killProcessesUnder, killProcessTree, pathIsInside, pidAlive, processesUnder } from './processes'
import { syncRpgMakerSaves } from './rpgmaker/saves'
import { addSubscriptionPlaytime } from './subscriptions-store'
import { sendToRenderer } from './windows'

type PlaySession = {
  fileId: string
  threadId: number
  version: string
  pid: number
  installPath: string
  backupSaves: boolean
  kind: 'process' | 'html'
  startedAt: number
  flushedAt: number
  lastSeenAt: number
  missingSince: number | null
}

type HtmlPlayHooks = {
  isOpen: (fileId: string) => boolean
  close: (fileId: string) => Promise<void>
  backup: (fileId: string) => Promise<void>
}

const sessions = new Map<string, PlaySession>()
const stopping = new Map<string, Promise<void>>()
let htmlHooks: HtmlPlayHooks | null = null

export function setHtmlPlayHooks(hooks: HtmlPlayHooks): void {
  htmlHooks = hooks
}

const FLUSH_EVERY_MS = 30_000
const GONE_GRACE_MS = 5_000
const POLL_MS = 2_000

let timer: ReturnType<typeof setInterval> | null = null
let polling = false

function now(): number {
  return Date.now()
}

function present(session: PlaySession): PlaySessionStatus {
  return {
    fileId: session.fileId,
    threadId: session.threadId,
    pid: session.pid,
    startedAt: session.startedAt,
    elapsedMs: Math.max(0, now() - session.startedAt)
  }
}

function broadcast(): void {
  sendToRenderer('play:sessions', [...sessions.values()].map(present))
}

async function addPlaytime(
  fileId: string,
  threadId: number,
  version: string,
  deltaMs: number
): Promise<void> {
  if (deltaMs < 1000) return
  await addFilePlaytime(fileId, deltaMs)
  await addSubscriptionPlaytime(threadId, deltaMs, version)
}

async function backupHtmlSaves(session: PlaySession): Promise<void> {
  if (session.kind !== 'html') return
  try {
    await htmlHooks?.backup(session.fileId)
  } catch (error) {
    console.warn('Could not backup HTML game saves', error)
  }
}

async function backupRpgMakerSaves(session: PlaySession, skipUnstable = false): Promise<void> {
  if (!session.backupSaves) return
  try {
    await syncRpgMakerSaves({
      installPath: session.installPath,
      threadId: session.threadId,
      mode: 'backup',
      skipUnstable
    })
  } catch (error) {
    console.warn('Could not backup RPG Maker saves', error)
  }
}

async function syncCloudSaves(threadId: number): Promise<void> {
  if (!threadId) return
  try {
    const { syncCloudSavesForThread } = await import('./cloud-saves/sync')
    await syncCloudSavesForThread(threadId)
  } catch (error) {
    console.warn('Could not sync cloud saves', error)
  }
}

async function flushSession(session: PlaySession, until = now()): Promise<void> {
  const delta = until - session.flushedAt
  session.flushedAt = until
  await addPlaytime(session.fileId, session.threadId, session.version, delta)
  await backupRpgMakerSaves(session, true)
  await backupHtmlSaves(session)
}

async function wrapUpSession(session: PlaySession, until: number): Promise<void> {
  await flushSession(session, until)
  await backupRpgMakerSaves(session, false)
  await backupHtmlSaves(session)
  await syncCloudSaves(session.threadId)
}

function trackStopping(fileId: string, task: Promise<void>): Promise<void> {
  const tracked = task
    .catch((error) => console.warn('Play session shutdown failed', error))
    .finally(() => {
      if (stopping.get(fileId) === tracked) stopping.delete(fileId)
    })
  stopping.set(fileId, tracked)
  return tracked
}

function endSession(fileId: string): Promise<void> {
  const session = sessions.get(fileId)
  if (!session) return Promise.resolve()
  const until = now()
  sessions.delete(fileId)
  broadcast()
  return trackStopping(fileId, wrapUpSession(session, until))
}

async function adoptInstallProcess(session: PlaySession): Promise<boolean> {
  const found = await processesUnder(session.installPath)
  if (!found.length) return false
  const current = found.find((item) => item.pid === session.pid) ?? found[0]
  session.pid = current.pid
  session.lastSeenAt = now()
  session.missingSince = null
  return true
}

async function poll(): Promise<void> {
  const stamp = now()
  for (const session of [...sessions.values()]) {
    if (sessions.get(session.fileId) !== session) continue
    const alive =
      session.kind === 'html'
        ? Boolean(htmlHooks?.isOpen(session.fileId))
        : pidAlive(session.pid)
    if (alive) {
      session.lastSeenAt = stamp
      session.missingSince = null
    } else if (session.kind === 'process') {
      const adopted = await adoptInstallProcess(session)
      if (!adopted) {
        session.missingSince ??= stamp
        if (stamp - session.missingSince >= GONE_GRACE_MS) {
          void endSession(session.fileId)
          continue
        }
      }
    } else {
      session.missingSince ??= stamp
      if (stamp - session.missingSince >= GONE_GRACE_MS) {
        void endSession(session.fileId)
        continue
      }
    }
    if (sessions.get(session.fileId) !== session) continue
    if (stamp - session.flushedAt >= FLUSH_EVERY_MS) {
      await flushSession(session, stamp)
    }
  }
  if (sessions.size) broadcast()
}

function ensureTimer(): void {
  if (timer) return
  timer = setInterval(() => {
    if (polling) return
    polling = true
    void poll()
      .catch((error) => console.warn('Play session poll failed', error))
      .finally(() => {
        polling = false
      })
  }, POLL_MS)
  timer.unref()
}

export function listPlaySessions(): PlaySessionStatus[] {
  return [...sessions.values()].map(present)
}

export function getPlaySession(fileId: string): PlaySessionStatus | null {
  const session = sessions.get(fileId)
  return session ? present(session) : null
}

export function hasPlaySessionUnder(installPath: string): boolean {
  if (!installPath) return false
  for (const session of sessions.values()) {
    if (pathIsInside(installPath, session.installPath) || pathIsInside(session.installPath, installPath)) {
      return true
    }
  }
  return false
}

export function startPlaySession(input: {
  fileId: string
  threadId: number
  version?: string
  pid: number
  installPath: string
  backupSaves?: boolean
  kind?: 'process' | 'html'
}): void {
  const existing = sessions.get(input.fileId)
  const startedAt = existing?.startedAt ?? now()
  const flushedAt = existing?.flushedAt ?? startedAt
  sessions.set(input.fileId, {
    fileId: input.fileId,
    threadId: input.threadId,
    version: (input.version || existing?.version || '').trim(),
    pid: input.pid,
    installPath: input.installPath,
    backupSaves: Boolean(input.backupSaves || existing?.backupSaves),
    kind: input.kind || existing?.kind || 'process',
    startedAt,
    flushedAt,
    lastSeenAt: now(),
    missingSince: null
  })
  ensureTimer()
  broadcast()
}

export async function finishPlaySession(fileId: string): Promise<void> {
  await endSession(fileId)
}

export async function waitForPlaySessionStop(fileId: string): Promise<void> {
  await stopping.get(fileId)
}

async function terminateSession(session: PlaySession, until: number): Promise<void> {
  if (session.kind === 'html') {
    await htmlHooks?.close(session.fileId)
  } else {
    await Promise.all([killProcessTree(session.pid), killProcessesUnder(session.installPath)])
  }
  await wrapUpSession(session, until)
}

export function stopPlaySession(fileId: string): void {
  const session = sessions.get(fileId)
  if (!session) return
  const until = now()
  sessions.delete(fileId)
  broadcast()
  void trackStopping(fileId, terminateSession(session, until))
}

export async function flushPlaySessions(): Promise<void> {
  await Promise.all([...stopping.values()])
  const threadIds = [...new Set([...sessions.values()].map((session) => session.threadId))]
  for (const session of sessions.values()) {
    await flushSession(session)
    await backupRpgMakerSaves(session, false)
    await backupHtmlSaves(session)
  }
  for (const threadId of threadIds) {
    await syncCloudSaves(threadId)
  }
}
