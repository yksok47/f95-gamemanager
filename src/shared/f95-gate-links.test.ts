import { describe, expect, test } from 'bun:test'
import {
  GATE_LINK_FRESH_MS,
  freshGateLink,
  gateLinkIdentity,
  gateLinkIssuedAt,
  gateLinkSlots,
  isStaleGateLink
} from './f95-gate-links'
import type { DownloadEntry, DownloadMirror, DownloadSection } from './types'

const gate = (post: number, k: string, r: number, t = 'tok'): string =>
  `https://f95zone.to/dl/${post}/?u=1&k=${k}&r=${r}&t=${t}`

const entry = (mirrors: DownloadMirror[], parts: DownloadEntry['parts'] = []): DownloadEntry => ({
  contentType: 'game',
  systems: [],
  variants: [],
  version: null,
  title: null,
  unofficial: false,
  mirrors,
  parts
})

const section = (entries: DownloadEntry[], sections: DownloadSection[] = []): DownloadSection => ({
  title: null,
  kind: 'current',
  sections,
  entries
})

describe('gate link age', () => {
  test('reads the issue time from r', () => {
    expect(gateLinkIssuedAt(gate(5, 'aa', 1793884596))).toBe(1793884596000)
    expect(gateLinkIssuedAt('https://pixeldrain.com/u/abc?r=1')).toBeNull()
  })

  test('is stale once the fresh window has passed', () => {
    const url = gate(5, 'aa', 1_000)
    expect(isStaleGateLink(url, 1_000_000 + GATE_LINK_FRESH_MS - 1)).toBe(false)
    expect(isStaleGateLink(url, 1_000_000 + GATE_LINK_FRESH_MS + 1)).toBe(true)
    expect(isStaleGateLink('https://f95zone.to/dl/5/?k=aa', Date.now())).toBe(false)
  })

  test('identity ignores the time and token', () => {
    expect(gateLinkIdentity(gate(5, 'aa', 1, 'x'))).toBe(gateLinkIdentity(gate(5, 'aa', 2, 'y')))
    expect(gateLinkIdentity(gate(5, 'aa', 1))).not.toBe(gateLinkIdentity(gate(5, 'bb', 1)))
    expect(gateLinkIdentity(gate(5, 'aa', 1))).not.toBe(gateLinkIdentity(gate(6, 'aa', 1)))
  })
})

describe('freshGateLink', () => {
  const stale = [
    section(
      [
        entry([
          { label: 'MEGA', url: gate(5, 'a1', 100) },
          { label: 'PIXELDRAIN', url: gate(5, 'a2', 100) }
        ]),
        entry([], [{ index: 1, total: 2, label: 'Part 1', mirrors: [{ label: 'GOFILE', url: gate(5, 'a3', 100) }] }])
      ],
      [section([entry([{ label: 'PIXELDRAIN', url: gate(5, 'a4', 100) }, { label: 'X', url: 'https://x.com/f' }])])]
    )
  ]

  test('lists gate links with stable slots', () => {
    expect(gateLinkSlots(stale).map((slot) => [slot.slot, slot.label])).toEqual([
      ['/s0/e0/m0', 'MEGA'],
      ['/s0/e0/m1', 'PIXELDRAIN'],
      ['/s0/e1/p0/m0', 'GOFILE'],
      ['/s0/s0/e0/m0', 'PIXELDRAIN']
    ])
  })

  test('matches the same link key in the reloaded post', () => {
    const fresh = [
      section([
        entry([
          { label: 'PIXELDRAIN', url: gate(5, 'a2', 900, 'new') },
          { label: 'MEGA', url: gate(5, 'a1', 900, 'new') }
        ])
      ])
    ]
    expect(freshGateLink(gate(5, 'a2', 100), fresh)).toBe(gate(5, 'a2', 900, 'new'))
  })

  test('falls back to the same slot and label when keys change', () => {
    const fresh = [
      section(
        [
          entry([
            { label: 'MEGA', url: gate(5, 'b1', 900) },
            { label: 'PIXELDRAIN', url: gate(5, 'b2', 900) }
          ])
        ],
        [section([entry([{ label: 'PIXELDRAIN', url: gate(5, 'b4', 900) }])])]
      )
    ]
    const previous = gateLinkSlots(stale).find((slot) => slot.url === gate(5, 'a4', 100))
    expect(freshGateLink(gate(5, 'a4', 100), fresh, previous)).toBe(gate(5, 'b4', 900))
  })

  test('gives up when the slot now holds another host', () => {
    const fresh = [section([entry([{ label: 'MEGA', url: gate(5, 'b1', 900) }, { label: 'GOFILE', url: gate(5, 'b2', 900) }])])]
    const previous = gateLinkSlots(stale).find((slot) => slot.url === gate(5, 'a2', 100))
    expect(freshGateLink(gate(5, 'a2', 100), fresh, previous)).toBeNull()
    expect(freshGateLink(gate(5, 'a2', 100), fresh)).toBeNull()
  })
})
