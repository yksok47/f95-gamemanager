import { createContext, useContext } from 'react'
import type { GameDetailsTab, GameRarity } from '@shared/types'
import type { QuickDownloadGame } from './quick-download'

export type CardActions = {
  setRarity?: (threadId: number, rarity: GameRarity) => Promise<void>
  setIgnored?: (threadId: number, ignored: boolean) => Promise<void>
  showDetailsTab?: (threadId: number, tab: GameDetailsTab) => void
  downloadLatest?: (game: QuickDownloadGame) => Promise<boolean>
}

const CardActionsContext = createContext<CardActions>({})

export const CardActionsProvider = CardActionsContext.Provider

export function useCardActions(): CardActions {
  return useContext(CardActionsContext)
}
