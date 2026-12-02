import { useSyncExternalStore } from 'react'
import type { F95GateCountdown } from '@shared/types'

const current = new Map<string, F95GateCountdown>()
const listeners = new Set<() => void>()
let unsubscribe: (() => void) | null = null

function subscribe(listener: () => void): () => void {
  listeners.add(listener)
  if (!unsubscribe) {
    unsubscribe = window.api.shell.onGateCountdown((next) => {
      if (next.state === 'done') current.delete(next.url)
      else current.set(next.url, next)
      for (const notify of listeners) notify()
    })
  }
  return () => {
    listeners.delete(listener)
  }
}

export function useGateCountdown(url: string | null | undefined): F95GateCountdown | undefined {
  return useSyncExternalStore(
    subscribe,
    () => (url ? current.get(url) : undefined),
    () => undefined
  )
}

export const GATE_PAUSED_TITLE =
  "F95zone's download page only counts down while its window is in front"

export function startingLabel(countdown: F95GateCountdown | undefined): string {
  if (!countdown) return 'Starting…'
  switch (countdown.state) {
    case 'counting':
      return `Starting ${countdown.seconds}s…`
    case 'paused':
      return `Paused · ${countdown.seconds} s`
    case 'generating':
      return 'Generating link…'
    case 'waiting':
      return 'Continue on F95zone…'
    default:
      return 'Starting…'
  }
}

export function startingTitle(countdown: F95GateCountdown | undefined): string | undefined {
  if (countdown?.state === 'paused') return GATE_PAUSED_TITLE
  if (countdown?.state === 'waiting') return 'Click Continue in the F95zone window'
  return undefined
}
