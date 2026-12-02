import { app } from 'electron'
import { readFile, rm, writeFile } from 'fs/promises'
import { join } from 'path'

function guestModeFile(): string {
  return join(app.getPath('userData'), 'guest-mode.json')
}

export async function getGuestMode(): Promise<boolean> {
  try {
    return JSON.parse(await readFile(guestModeFile(), 'utf8'))?.enabled === true
  } catch {
    return false
  }
}

export async function setGuestMode(enabled: boolean): Promise<boolean> {
  if (enabled) await writeFile(guestModeFile(), JSON.stringify({ enabled: true }))
  else await rm(guestModeFile(), { force: true })
  return enabled
}
