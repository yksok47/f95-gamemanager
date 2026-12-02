import { createHash, timingSafeEqual } from 'crypto'
import { execFile as execFileCb, spawn } from 'child_process'
import { createRequire } from 'module'
import { readdirSync } from 'fs'
import {
  chmod,
  cp,
  mkdir,
  open,
  readdir,
  readFile,
  rename,
  stat,
  writeFile
} from 'fs/promises'
import { tmpdir } from 'os'
import { dirname, join, resolve } from 'path'
import { promisify } from 'util'
import { app, BrowserWindow, net } from 'electron'
import {
  APP_EXECUTABLE_NAME,
  APP_UPDATE_GITHUB_OWNER,
  APP_UPDATE_GITHUB_REPO,
  appInstallLabel,
  appUpdateChannel,
  checksumAssetName,
  detectAppInstallKind,
  emptyAppUpdateStatus,
  isRemoteAppVersionNewer,
  locateUpdatePayloadFromEntries,
  normalizeAppVersion,
  parseChecksumFile,
  parseUpdateResultFile,
  selectReleaseAsset,
  type AppInstallKind,
  type AppUpdateStatus,
  type GithubRelease,
  type GithubReleaseAsset
} from '@shared/app-update'
import {
  type PendingUpdateMarker,
  type PreparedApply,
  UPDATE_FILE_VANISHED_MESSAGE,
  friendlyAppUpdateError,
  isTransientFsErrorCode,
  parsePendingUpdateMarker,
  staleUpdateTempNames,
  unixApplyScript,
  unixDetachedLaunchArgs,
  windowsApplyCmdContents,
  windowsApplyCommand,
  windowsCmdStartArgs,
  windowsShellExecuteCommand,
  shouldResumePendingUpdate,
  trashAsarName
} from './app-update-apply'
import { extractArchive } from './extract'
import { getAppPaths } from './paths'
import { pathExists, toFsPath } from './win-path'

const execFile = promisify(execFileCb)
const nodeRequire = createRequire(__filename)
const TEMP_PREFIX = 'f95-gamemanager-update-'
const APPLY_PREFIX = 'f95-gamemanager-apply-update-'
const STALE_CLEANUP_RETRY_MS = [5_000, 20_000, 60_000]
const API_BASE = `https://api.github.com/repos/${APP_UPDATE_GITHUB_OWNER}/${APP_UPDATE_GITHUB_REPO}`
const HELPER_READY_TIMEOUT_MS = 15_000
const BEFORE_EXIT_TIMEOUT_MS = 10_000
const API_TIMEOUT_MS = 30_000
const API_ATTEMPTS = 3
const DOWNLOAD_ATTEMPTS = 3
const DOWNLOAD_STALL_MS = 60_000
const DOWNLOAD_RETRY_DELAY_MS = 2_000
const FS_RETRY_ATTEMPTS = 6
const FS_RETRY_DELAY_MS = 400

function diskFs(): typeof import('fs/promises') {
  try {
    return nodeRequire('original-fs/promises') as typeof import('fs/promises')
  } catch {
    return nodeRequire('fs/promises') as typeof import('fs/promises')
  }
}

type BeforeExitHook = () => Promise<void>

type ChecksumEntry = {
  algorithm: 'sha512' | 'sha256'
  hash: string
}

type DownloadDigest = {
  sha512: string
  sha256: string
  received: number
}

type PendingApply = {
  prepared: PreparedApply
  version: string
}

class GithubHttpError extends Error {
  constructor(
    readonly status: number,
    message: string
  ) {
    super(message)
  }
}

let beforeExitHook: BeforeExitHook | null = null
let applyingUpdate = false

let status: AppUpdateStatus = emptyAppUpdateStatus('0.0.0', 'dev', false)
let installing = false
let checkInFlight: Promise<AppUpdateStatus> | null = null
let lastAsset: GithubReleaseAsset | null = null
let lastChecksum: ChecksumEntry | null = null

function executableName(): string {
  return process.platform === 'win32' ? `${APP_EXECUTABLE_NAME}.exe` : APP_EXECUTABLE_NAME
}

function resultFilePath(): string {
  return join(getAppPaths().userData, 'app-update-result.txt')
}

function hasUninstaller(execDir: string): boolean {
  try {
    return readdirSync(toFsPath(execDir)).some((name) => /^uninstall.+\.exe$/i.test(name))
  } catch {
    return false
  }
}

function currentInstallKind(): AppInstallKind {
  return detectAppInstallKind({
    packaged: app.isPackaged,
    platform: process.platform,
    env: process.env,
    hasUninstaller: hasUninstaller(dirname(process.execPath))
  })
}

function pathIsProgramFiles(dir: string): boolean {
  const lower = dir.toLowerCase()
  for (const key of ['ProgramFiles', 'ProgramFiles(x86)', 'ProgramW6432']) {
    const value = process.env[key]
    if (value && lower.startsWith(value.toLowerCase())) return true
  }
  return false
}

function appRootForKind(kind: AppInstallKind): string {
  if (kind === 'appimage' && process.env.APPIMAGE) return process.env.APPIMAGE
  if (kind === 'portableExe' && process.env.PORTABLE_EXECUTABLE_FILE) return process.env.PORTABLE_EXECUTABLE_FILE
  if (kind === 'mac') {
    return resolve(process.execPath, '..', '..', '..')
  }
  return dirname(process.execPath)
}

function emitStatus(): void {
  for (const win of BrowserWindow.getAllWindows()) {
    if (!win.isDestroyed()) win.webContents.send('app-update:status', status)
  }
}

function setStatus(patch: Partial<AppUpdateStatus>): AppUpdateStatus {
  status = {
    ...status,
    ...patch,
    canInstall: Boolean(
      (patch.packaged ?? status.packaged) &&
        (patch.available ?? status.available) &&
        ['available', 'error'].includes(patch.phase ?? status.phase)
    )
  }
  emitStatus()
  return status
}

function errorCode(error: unknown): string | null {
  if (!error || typeof error !== 'object' || !('code' in error)) return null
  const code = (error as { code: unknown }).code
  return typeof code === 'string' ? code : null
}

function errorMessage(error: unknown): string {
  return error instanceof Error ? error.message : String(error)
}

function friendlyError(error: unknown): Error {
  return new Error(friendlyAppUpdateError(errorMessage(error), errorCode(error)))
}

async function friendly<T>(task: () => Promise<T>): Promise<T> {
  try {
    return await task()
  } catch (error) {
    throw friendlyError(error)
  }
}

function delay(ms: number): Promise<void> {
  return new Promise((resolveDelay) => setTimeout(resolveDelay, ms))
}

async function withDeadline<T>(task: Promise<T>, ms: number, message: string): Promise<T> {
  let timer: ReturnType<typeof setTimeout> | undefined
  try {
    return await Promise.race([
      task,
      new Promise<never>((_, reject) => {
        timer = setTimeout(() => reject(new Error(message)), ms)
      })
    ])
  } finally {
    if (timer) clearTimeout(timer)
  }
}

async function retryFs<T>(task: () => Promise<T>): Promise<T> {
  for (let attempt = 1; ; attempt++) {
    try {
      return await task()
    } catch (error) {
      if (attempt >= FS_RETRY_ATTEMPTS || !isTransientFsErrorCode(errorCode(error))) throw error
      await delay(FS_RETRY_DELAY_MS * attempt)
    }
  }
}

function githubHeaders(accept: string): Record<string, string> {
  const headers: Record<string, string> = {
    Accept: accept,
    'User-Agent': `F95GameManager/${app.getVersion()}`,
    'X-GitHub-Api-Version': '2022-11-28'
  }
  const token = process.env.GH_TOKEN || process.env.GITHUB_TOKEN
  if (token) headers.Authorization = `Bearer ${token}`
  return headers
}

async function githubFetch(url: string, accept = 'application/vnd.github+json'): Promise<Response> {
  return withDeadline(
    net.fetch(url, { headers: githubHeaders(accept), redirect: 'follow' }),
    API_TIMEOUT_MS,
    'GitHub did not respond in time'
  )
}

async function githubText(url: string, accept = 'application/vnd.github+json'): Promise<string> {
  let lastError: unknown = null
  for (let attempt = 1; attempt <= API_ATTEMPTS; attempt++) {
    try {
      const response = await githubFetch(url, accept)
      const body = await withDeadline(response.text(), API_TIMEOUT_MS, 'GitHub did not respond in time')
      if (!response.ok) {
        throw new GithubHttpError(
          response.status,
          `GitHub returned ${response.status}${body ? `: ${body.slice(0, 180)}` : ''}`
        )
      }
      return body
    } catch (error) {
      lastError = error
      const retryable = !(error instanceof GithubHttpError) || error.status >= 500
      if (!retryable || attempt >= API_ATTEMPTS) break
      await delay(1_000 * attempt)
    }
  }
  throw lastError
}

async function githubJson<T>(url: string): Promise<T> {
  return JSON.parse(await githubText(url)) as T
}

async function fetchLatestRelease(): Promise<GithubRelease> {
  try {
    const latest = await githubJson<GithubRelease>(`${API_BASE}/releases/latest`)
    if (!latest?.tag_name) throw new Error('GitHub latest release is missing a tag')
    return latest
  } catch (error) {
    if (!(error instanceof GithubHttpError) || error.status !== 404) throw error
    const list = await githubJson<GithubRelease[]>(`${API_BASE}/releases?per_page=10`)
    const pick = list.find((item) => !item.draft && !item.prerelease) ?? list.find((item) => !item.draft)
    if (!pick) throw new Error('No GitHub releases were found')
    return pick
  }
}

function hashesMatch(expected: string, actual: string): boolean {
  try {
    const left = Buffer.from(expected.trim().toLowerCase(), 'hex')
    const right = Buffer.from(actual.trim().toLowerCase(), 'hex')
    if (!left.length || left.length !== right.length) return false
    return timingSafeEqual(left, right)
  } catch {
    return false
  }
}

async function readChunk(
  reader: ReadableStreamDefaultReader<Uint8Array>
): Promise<ReadableStreamReadResult<Uint8Array>> {
  return withDeadline(
    reader.read(),
    DOWNLOAD_STALL_MS,
    'The download stalled. Check your internet connection and try again.'
  )
}

async function writeResponseToFile(
  response: Response,
  dest: string,
  onProgress?: (received: number, total: number) => void
): Promise<DownloadDigest> {
  const total = Number(response.headers.get('content-length')) || 0
  const reader = response.body?.getReader()
  if (!reader) throw new Error('The download was empty')
  await mkdir(dirname(dest), { recursive: true })
  const handle = await open(toFsPath(dest), 'w')
  const sha512 = createHash('sha512')
  const sha256 = createHash('sha256')
  let received = 0
  try {
    for (;;) {
      const { done, value } = await readChunk(reader)
      if (done) break
      if (!value) continue
      sha512.update(value)
      sha256.update(value)
      received += value.byteLength
      let offset = 0
      while (offset < value.byteLength) {
        const { bytesWritten } = await handle.write(value, offset, value.byteLength - offset)
        if (!bytesWritten) throw new Error('Could not write the download to disk')
        offset += bytesWritten
      }
      onProgress?.(received, total)
    }
    await handle.sync().catch(() => undefined)
  } catch (error) {
    await reader.cancel().catch(() => undefined)
    throw error
  } finally {
    await handle.close()
  }
  return { sha512: sha512.digest('hex'), sha256: sha256.digest('hex'), received }
}

async function downloadAsset(
  url: string,
  dest: string,
  onProgress?: (received: number, total: number) => void
): Promise<DownloadDigest> {
  const response = await githubFetch(url, 'application/octet-stream')
  if (!response.ok) {
    throw new Error(`Download failed (${response.status})`)
  }
  return writeResponseToFile(response, dest, onProgress)
}

async function fetchChecksums(release: GithubRelease): Promise<Map<string, ChecksumEntry>> {
  const asset = release.assets.find((item) => checksumAssetName(item.name))
  if (!asset) return new Map()
  try {
    return parseChecksumFile(await githubText(asset.browser_download_url, 'application/octet-stream'))
  } catch (error) {
    console.warn('[app-update] could not load release checksums', error)
    return new Map()
  }
}

async function neutralizeAsars(target: string): Promise<void> {
  const fs = diskFs()
  let st
  try {
    st = await fs.stat(toFsPath(target))
  } catch {
    return
  }
  if (st.isFile()) {
    const trashed = trashAsarName(target)
    if (trashed) await fs.rename(toFsPath(target), toFsPath(trashed)).catch(() => undefined)
    return
  }
  if (!st.isDirectory()) return
  let names: string[]
  try {
    names = await fs.readdir(toFsPath(target))
  } catch {
    return
  }
  for (const name of names) {
    await neutralizeAsars(join(target, name))
  }
}

async function rmrf(target: string): Promise<void> {
  const fs = diskFs()
  await neutralizeAsars(target)
  await fs.rm(toFsPath(target), { recursive: true, force: true, maxRetries: 3 }).catch(() => undefined)
}

async function copyOrRename(from: string, to: string): Promise<void> {
  await rmrf(to)
  await mkdir(dirname(to), { recursive: true })
  try {
    await retryFs(() => rename(toFsPath(from), toFsPath(to)))
  } catch (error) {
    if (errorCode(error) === 'ENOENT') throw error
    await retryFs(() => cp(toFsPath(from), toFsPath(to), { recursive: true, force: true }))
    await rmrf(from)
  }
}

async function assertFileSize(path: string, expectedSize: number): Promise<void> {
  let size: number
  try {
    size = (await stat(toFsPath(path))).size
  } catch (error) {
    if (errorCode(error) === 'ENOENT') throw new Error(UPDATE_FILE_VANISHED_MESSAGE)
    throw error
  }
  if (expectedSize > 0 && size !== expectedSize) {
    throw new Error(`The update file on disk is the wrong size (${size} of ${expectedSize} bytes)`)
  }
}

function verifyDigest(digest: DownloadDigest, asset: GithubReleaseAsset, checksum: ChecksumEntry | null): void {
  if (asset.size > 0 && digest.received !== asset.size) {
    throw new Error(`The download was incomplete (${digest.received} of ${asset.size} bytes)`)
  }
  if (!checksum) return
  const actual = checksum.algorithm === 'sha256' ? digest.sha256 : digest.sha512
  if (!hashesMatch(checksum.hash, actual)) {
    throw new Error('The downloaded update failed checksum verification')
  }
}

async function downloadVerifiedAsset(
  asset: GithubReleaseAsset,
  checksum: ChecksumEntry | null,
  dir: string
): Promise<string> {
  const finalPath = join(dir, asset.name)
  const partPath = `${finalPath}.part`
  let lastError: unknown = null
  for (let attempt = 1; attempt <= DOWNLOAD_ATTEMPTS; attempt++) {
    try {
      await rmrf(partPath)
      await rmrf(finalPath)
      setStatus({
        phase: 'downloading',
        percent: 0,
        bytesReceived: 0,
        bytesTotal: asset.size,
        error: null
      })
      const digest = await downloadAsset(asset.browser_download_url, partPath, (received, total) => {
        const bytesTotal = total || asset.size
        const percent = bytesTotal > 0 ? Math.min(69, Math.round((received / bytesTotal) * 69)) : 0
        if (percent === status.percent && received !== bytesTotal) return
        setStatus({
          phase: 'downloading',
          bytesReceived: received,
          bytesTotal,
          percent
        })
      })
      verifyDigest(digest, asset, checksum)
      await assertFileSize(partPath, asset.size)
      await retryFs(() => rename(toFsPath(partPath), toFsPath(finalPath)))
      await assertFileSize(finalPath, asset.size)
      return finalPath
    } catch (error) {
      lastError = error
      console.warn(`[app-update] download attempt ${attempt} of ${DOWNLOAD_ATTEMPTS} failed`, error)
      if (attempt < DOWNLOAD_ATTEMPTS) await delay(DOWNLOAD_RETRY_DELAY_MS * attempt)
    }
  }
  throw friendlyError(lastError)
}

async function waitForPath(target: string, timeoutMs: number): Promise<boolean> {
  const started = Date.now()
  while (Date.now() - started < timeoutMs) {
    if (pathExists(target)) return true
    await delay(100)
  }
  return pathExists(target)
}

function applyAttemptPath(): string {
  return join(getAppPaths().userData, 'app-update-apply-attempt.txt')
}

function pendingNsisSetupPath(): string {
  return join(getAppPaths().userData, 'pending-app-update-setup.exe')
}

function pendingMarkerPath(): string {
  return join(getAppPaths().userData, 'pending-app-update.json')
}

async function readPendingMarker(): Promise<PendingUpdateMarker | null> {
  try {
    return parsePendingUpdateMarker(await readFile(toFsPath(pendingMarkerPath()), 'utf8'))
  } catch {
    return null
  }
}

async function writePendingMarker(marker: PendingUpdateMarker): Promise<void> {
  const file = pendingMarkerPath()
  await mkdir(dirname(file), { recursive: true })
  await writeFile(toFsPath(file), JSON.stringify(marker), 'utf8')
}

async function clearPendingMarker(): Promise<void> {
  await rmrf(pendingMarkerPath())
}

async function readApplyAttemptMs(): Promise<number | null> {
  try {
    const raw = (await readFile(toFsPath(applyAttemptPath()), 'utf8')).trim()
    const value = Number(raw)
    return Number.isFinite(value) ? value : null
  } catch {
    return null
  }
}

async function writeApplyAttempt(): Promise<void> {
  const file = applyAttemptPath()
  await mkdir(dirname(file), { recursive: true })
  await writeFile(toFsPath(file), String(Date.now()), 'utf8')
}

export function setAppUpdateBeforeExitHook(hook: BeforeExitHook): void {
  beforeExitHook = hook
}

export function isApplyingAppUpdate(): boolean {
  return applyingUpdate
}

async function spawnDetached(command: string, args: string[], options: { cwd: string; windowsHide?: boolean }): Promise<void> {
  await new Promise<void>((resolveSpawn, reject) => {
    const child = spawn(command, args, {
      detached: true,
      stdio: 'ignore',
      cwd: options.cwd,
      windowsHide: options.windowsHide
    })
    child.once('error', reject)
    child.once('spawn', () => {
      child.unref()
      resolveSpawn()
    })
  })
}

async function launchWindowsApplyHelper(cmdPath: string, readyFile: string): Promise<void> {
  const workDir = dirname(cmdPath)
  try {
    await execFile(
      'powershell.exe',
      ['-NoProfile', '-NonInteractive', '-Command', windowsShellExecuteCommand(cmdPath, workDir)],
      { windowsHide: true, timeout: 20_000 }
    )
  } catch (error) {
    console.warn('[app-update] ShellExecute helper launch failed, using cmd start', error)
  }
  if (await waitForPath(readyFile, 8_000)) return
  await spawnDetached('cmd.exe', windowsCmdStartArgs(cmdPath), {
    cwd: workDir,
    windowsHide: false
  })
}

async function spawnApplyHelper(config: PreparedApply, version: string): Promise<string> {
  const resultFile = resultFilePath()
  await mkdir(dirname(resultFile), { recursive: true })
  await rmrf(resultFile)
  const dir = join(app.getPath('temp'), `${APPLY_PREFIX}${process.pid}-${Date.now()}`)
  await mkdir(dir, { recursive: true })
  const readyFile = join(dir, 'ready.txt')
  const payload = { ...config, pid: process.pid, version, resultFile, readyFile }

  if (process.platform === 'win32') {
    const ps1 = join(dir, 'apply.ps1')
    const cmd = join(dir, 'apply.cmd')
    await writeFile(ps1, `﻿${windowsApplyCommand(payload)}`, 'utf8')
    await writeFile(cmd, windowsApplyCmdContents(), 'utf8')
    await launchWindowsApplyHelper(cmd, readyFile)
    return readyFile
  }

  const sh = join(dir, 'apply.sh')
  await writeFile(sh, unixApplyScript(payload), 'utf8')
  await chmod(sh, 0o755)
  const launch = unixDetachedLaunchArgs(sh)
  await spawnDetached(launch.command, launch.args, { cwd: app.getPath('temp') })
  return readyFile
}

async function runApplyAndExit(config: PreparedApply, version: string): Promise<void> {
  applyingUpdate = true
  await writeApplyAttempt()
  if (beforeExitHook) {
    await withDeadline(beforeExitHook(), BEFORE_EXIT_TIMEOUT_MS, 'timed out').catch((error) => {
      console.warn('[app-update] pre-exit cleanup failed', error)
    })
  }
  const readyFile = await spawnApplyHelper(config, version)
  releaseAppDirLock()
  if (!(await waitForPath(readyFile, HELPER_READY_TIMEOUT_MS))) {
    applyingUpdate = false
    throw new Error('The update helper did not start. The current app was left running.')
  }
  app.exit(0)
}

function stagedApply(kind: AppInstallKind): PreparedApply | null {
  const exeName = executableName()
  if (kind === 'dev') return null
  if (kind === 'nsis') {
    const src = pendingNsisSetupPath()
    if (!pathExists(src)) return null
    const dst = dirname(process.execPath)
    return {
      mode: 'nsis',
      src,
      dst,
      exeName,
      tempRoot: '',
      oldDir: '',
      nextDir: src,
      elevate: pathIsProgramFiles(dst)
    }
  }
  if (kind === 'appimage' || kind === 'portableExe') {
    const dst = appRootForKind(kind)
    const next = `${dst}.new`
    if (!pathExists(next)) return null
    return {
      mode: 'file',
      src: next,
      dst,
      exeName,
      tempRoot: '',
      oldDir: `${dst}.old`,
      nextDir: next,
      elevate: false
    }
  }
  const root = appRootForKind(kind)
  const nextDir = `${root}.next`
  if (!pathExists(join(nextDir, exeName))) return null
  return {
    mode: 'dir',
    src: nextDir,
    dst: root,
    exeName,
    tempRoot: '',
    oldDir: `${root}.old`,
    nextDir,
    elevate: false
  }
}

async function discardStagedUpdate(prepared: PreparedApply | null): Promise<void> {
  if (prepared?.nextDir) await rmrf(prepared.nextDir)
  await clearPendingMarker()
}

async function pendingPreparedApply(kind: AppInstallKind): Promise<PendingApply | null> {
  const prepared = stagedApply(kind)
  if (!prepared) return null
  const marker = await readPendingMarker()
  if (!marker || marker.kind !== kind || !isRemoteAppVersionNewer(app.getVersion(), marker.version)) {
    await discardStagedUpdate(prepared)
    return null
  }
  return { prepared, version: marker.version }
}

function releaseAppDirLock(): void {
  try {
    process.chdir(app.getPath('temp'))
  } catch {
    try {
      process.chdir(tmpdir())
    } catch {
      /* ignore */
    }
  }
}

async function consumeUpdateResult(): Promise<void> {
  const file = resultFilePath()
  try {
    const parsed = parseUpdateResultFile(await readFile(toFsPath(file), 'utf8'))
    await rmrf(file)
    if (!parsed.ok) {
      setStatus({
        phase: 'error',
        error: parsed.error || 'The previous update failed',
        latestVersion: parsed.version || status.latestVersion
      })
    }
  } catch {
    /* no leftover result */
  }
}

async function cleanupNamed(target: string): Promise<void> {
  if (!target || !pathExists(target)) return
  await rmrf(target)
}

let staleCleanupFollowup = false

async function cleanupStaleOnce(): Promise<void> {
  if (applyingUpdate) return
  const kind = currentInstallKind()
  const root = appRootForKind(kind)
  await cleanupNamed(`${root}.old`)
  const temp = app.getPath('temp')
  try {
    const names = await readdir(temp)
    await Promise.all(
      staleUpdateTempNames(names, [TEMP_PREFIX, APPLY_PREFIX], process.pid).map((name) =>
        rmrf(join(temp, name))
      )
    )
  } catch {
    /* ignore */
  }
}

export async function cleanupStaleAppUpdates(): Promise<void> {
  await cleanupStaleOnce()
  if (staleCleanupFollowup) return
  staleCleanupFollowup = true
  for (const ms of STALE_CLEANUP_RETRY_MS) {
    setTimeout(() => {
      void cleanupStaleOnce().catch((error) =>
        console.warn('[app-update] leftover cleanup failed', error)
      )
    }, ms)
  }
}

export async function resumeInterruptedAppUpdate(): Promise<boolean> {
  if (!app.isPackaged || installing) return false
  const pending = await pendingPreparedApply(currentInstallKind())
  if (!pending) return false
  const lastAttemptMs = await readApplyAttemptMs()
  if (
    !shouldResumePendingUpdate({
      hasPending: true,
      lastAttemptMs,
      nowMs: Date.now()
    })
  ) {
    return false
  }
  installing = true
  setStatus({ phase: 'restarting', percent: 100, error: null })
  try {
    await runApplyAndExit(pending.prepared, pending.version)
    return true
  } catch (error) {
    installing = false
    applyingUpdate = false
    setStatus({
      phase: 'error',
      available: true,
      latestVersion: pending.version,
      error: errorMessage(error)
    })
    return false
  }
}

function resetStatus(): void {
  const kind = currentInstallKind()
  status = emptyAppUpdateStatus(app.getVersion(), kind, app.isPackaged)
}

export function getAppUpdateStatus(): AppUpdateStatus {
  return status
}

async function runUpdateCheck(): Promise<AppUpdateStatus> {
  lastAsset = null
  lastChecksum = null
  setStatus({ phase: 'checking', error: null, percent: 0, bytesReceived: 0, bytesTotal: 0 })
  try {
    const release = await fetchLatestRelease()
    const latestVersion = normalizeAppVersion(release.tag_name)
    const kind = currentInstallKind()
    const available = isRemoteAppVersionNewer(app.getVersion(), latestVersion)
    const asset = available
      ? selectReleaseAsset(release.assets, {
          platform: process.platform as 'win32' | 'linux' | 'darwin',
          arch: process.arch,
          kind: appUpdateChannel(kind, process.platform)
        })
      : null
    if (available && asset) {
      lastAsset = asset
      const checksums = await fetchChecksums(release)
      lastChecksum = checksums.get(asset.name) ?? null
    }
    const error =
      available && !asset
        ? 'A newer version is on GitHub, but there is no build for this system yet.'
        : null
    return setStatus({
      currentVersion: app.getVersion(),
      latestVersion,
      available: Boolean(available && asset),
      packaged: app.isPackaged,
      installKind: kind,
      installLabel: appInstallLabel(kind),
      phase: error ? 'error' : available && asset ? 'available' : 'upToDate',
      assetName: asset?.name ?? null,
      releaseUrl: release.html_url,
      bytesTotal: asset?.size ?? 0,
      error
    })
  } catch (error) {
    return setStatus({
      phase: 'error',
      error: friendlyAppUpdateError(errorMessage(error), null)
    })
  }
}

export function checkForAppUpdate(): Promise<AppUpdateStatus> {
  if (installing) return Promise.resolve(status)
  if (!checkInFlight) {
    checkInFlight = runUpdateCheck().finally(() => {
      checkInFlight = null
    })
  }
  return checkInFlight
}

async function preparePayload(
  kind: AppInstallKind,
  archivePath: string,
  tempRoot: string,
  expectedSize: number
): Promise<PreparedApply> {
  const exeName = executableName()
  const root = appRootForKind(kind)

  if (kind === 'nsis') {
    const pending = pendingNsisSetupPath()
    await friendly(async () => {
      await copyOrRename(archivePath, pending)
      await assertFileSize(pending, expectedSize)
    })
    const dst = dirname(process.execPath)
    return {
      mode: 'nsis',
      src: pending,
      dst,
      exeName,
      tempRoot,
      oldDir: '',
      nextDir: pending,
      elevate: pathIsProgramFiles(dst)
    }
  }

  if (kind === 'appimage' || kind === 'portableExe') {
    const dst = root
    const next = `${dst}.new`
    await friendly(async () => {
      await copyOrRename(archivePath, next)
      await assertFileSize(next, expectedSize)
    })
    await chmod(next, 0o755).catch(() => undefined)
    return {
      mode: 'file',
      src: next,
      dst,
      exeName,
      tempRoot,
      oldDir: `${dst}.old`,
      nextDir: next,
      elevate: false
    }
  }

  const extracted = join(tempRoot, 'extracted')
  await mkdir(extracted, { recursive: true })
  await extractArchive(archivePath, extracted, (percent) => {
    setStatus({ phase: 'preparing', percent: Math.min(99, 70 + Math.round(percent * 0.2)) })
  }, { unwrap: false })

  const entries: string[] = []
  async function walk(dir: string, prefix: string): Promise<void> {
    const names = await readdir(toFsPath(dir), { withFileTypes: true })
    for (const entry of names) {
      const rel = prefix ? `${prefix}/${entry.name}` : entry.name
      const full = join(dir, entry.name)
      if (entry.isDirectory()) await walk(full, rel)
      else entries.push(rel)
    }
  }
  await walk(extracted, '')
  const located = locateUpdatePayloadFromEntries(entries, {
    platform: process.platform,
    executableName: APP_EXECUTABLE_NAME
  })
  if (!located) {
    throw new Error('The downloaded archive did not contain the app files')
  }
  const payload = located.root ? join(extracted, located.root) : extracted
  const nextDir = `${root}.next`
  await friendly(() => copyOrRename(payload, nextDir))
  return {
    mode: 'dir',
    src: nextDir,
    dst: root,
    exeName,
    tempRoot,
    oldDir: `${root}.old`,
    nextDir,
    elevate: false
  }
}

export async function downloadAndInstallAppUpdate(): Promise<AppUpdateStatus> {
  if (installing) return status
  if (!app.isPackaged) {
    return setStatus({ phase: 'error', error: 'Packaged builds can install updates. Dev mode is already running from source.' })
  }
  installing = true
  let tempRoot = ''
  try {
    if (checkInFlight) await checkInFlight
    const kind = currentInstallKind()
    let pending = await pendingPreparedApply(kind)
    if (pending && status.latestVersion && isRemoteAppVersionNewer(pending.version, status.latestVersion)) {
      await discardStagedUpdate(pending.prepared)
      pending = null
    }

    let prepared: PreparedApply
    let version: string
    if (pending) {
      prepared = pending.prepared
      version = pending.version
      setStatus({ phase: 'preparing', percent: 90, error: null })
    } else {
      if (!status.available || !lastAsset) {
        const checked = await runUpdateCheck()
        if (!checked.available || !lastAsset) {
          installing = false
          return checked
        }
      }
      const asset = lastAsset
      const checksum = lastChecksum
      const targetVersion = status.latestVersion
      if (!asset || !targetVersion) {
        throw new Error('No update file is available for this system.')
      }
      tempRoot = join(app.getPath('temp'), `${TEMP_PREFIX}${process.pid}-${Date.now()}`)
      await mkdir(tempRoot, { recursive: true })
      const downloaded = await downloadVerifiedAsset(asset, checksum, tempRoot)
      setStatus({ phase: 'preparing', percent: 75 })
      await writePendingMarker({ version: targetVersion, kind })
      prepared = await preparePayload(kind, downloaded, tempRoot, asset.size)
      version = targetVersion
    }
    setStatus({ phase: 'restarting', percent: 100 })
    await runApplyAndExit(prepared, version)
    return status
  } catch (error) {
    if (tempRoot) await rmrf(tempRoot)
    installing = false
    applyingUpdate = false
    return setStatus({
      phase: 'error',
      error: errorMessage(error)
    })
  }
}

export function initAppUpdateStatus(): void {
  resetStatus()
}

export async function startAppUpdateService(): Promise<void> {
  resetStatus()
  await consumeUpdateResult()
  emitStatus()
  await checkForAppUpdate().catch((error) => {
    console.warn('[app-update] check failed', error)
  })
  if (installing) return
  const pending = await pendingPreparedApply(currentInstallKind())
  if (pending) {
    setStatus({
      available: true,
      latestVersion: status.latestVersion || pending.version,
      phase: status.phase === 'error' ? 'error' : 'available',
      error:
        status.phase === 'error'
          ? status.error || 'The last update downloaded but did not replace the app files. Click Update and restart to finish applying it.'
          : null
    })
  }
}
