import { gateLinkSlots, type GateLinkSlot } from '@shared/f95-gate-links'
import type { DownloadSection } from '@shared/types'

const MAX_REMEMBERED = 5000

const remembered = new Map<string, GateLinkSlot>()

export function rememberGateLinks(downloads: readonly DownloadSection[]): void {
  for (const slot of gateLinkSlots(downloads)) {
    remembered.delete(slot.url)
    remembered.set(slot.url, slot)
  }
  while (remembered.size > MAX_REMEMBERED) {
    const oldest = remembered.keys().next().value
    if (oldest === undefined) break
    remembered.delete(oldest)
  }
}

export function rememberedGateLink(url: string): GateLinkSlot | null {
  return remembered.get(url) ?? null
}
