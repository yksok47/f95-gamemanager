import { isF95DownloadGate } from './download-providers'
import type { DownloadMirror, DownloadSection } from './types'

export const GATE_LINK_FRESH_MS = 60 * 60 * 1000

export type GateLinkSlot = {
  slot: string
  label: string
  url: string
}

function parse(url: string): URL | null {
  try {
    return new URL(url)
  } catch {
    return null
  }
}

export function gateLinkIssuedAt(url: string): number | null {
  if (!isF95DownloadGate(url)) return null
  const raw = Number(parse(url)?.searchParams.get('r'))
  return Number.isFinite(raw) && raw > 0 ? raw * 1000 : null
}

export function isStaleGateLink(url: string, now = Date.now()): boolean {
  const issued = gateLinkIssuedAt(url)
  return issued != null && now - issued > GATE_LINK_FRESH_MS
}

export function gateLinkIdentity(url: string): string | null {
  if (!isF95DownloadGate(url)) return null
  const parsed = parse(url)
  const k = parsed?.searchParams.get('k')
  if (!parsed || !k) return null
  return `${parsed.pathname.replace(/\/+$/, '')}:${k}`
}

function mirrorSlots(prefix: string, mirrors: readonly DownloadMirror[], out: GateLinkSlot[]): void {
  mirrors.forEach((mirror, index) => {
    if (isF95DownloadGate(mirror.url)) {
      out.push({ slot: `${prefix}/m${index}`, label: mirror.label, url: mirror.url })
    }
  })
}

export function gateLinkSlots(sections: readonly DownloadSection[]): GateLinkSlot[] {
  const out: GateLinkSlot[] = []
  const walk = (list: readonly DownloadSection[], prefix: string): void => {
    list.forEach((section, sectionIndex) => {
      const base = `${prefix}/s${sectionIndex}`
      section.entries.forEach((entry, entryIndex) => {
        const entryBase = `${base}/e${entryIndex}`
        mirrorSlots(entryBase, entry.mirrors, out)
        entry.parts.forEach((part, partIndex) => {
          mirrorSlots(`${entryBase}/p${partIndex}`, part.mirrors, out)
        })
      })
      walk(section.sections, base)
    })
  }
  walk(sections, '')
  return out
}

export function freshGateLink(
  stale: string,
  fresh: readonly DownloadSection[],
  previous?: GateLinkSlot | null
): string | null {
  const slots = gateLinkSlots(fresh)
  const identity = gateLinkIdentity(stale)
  if (identity) {
    const byIdentity = slots.find((slot) => gateLinkIdentity(slot.url) === identity)
    if (byIdentity) return byIdentity.url
  }
  if (previous) {
    const post = parse(stale)?.pathname.replace(/\/+$/, '')
    const bySlot = slots.find(
      (slot) =>
        slot.slot === previous.slot &&
        slot.label === previous.label &&
        parse(slot.url)?.pathname.replace(/\/+$/, '') === post
    )
    if (bySlot) return bySlot.url
  }
  return null
}
