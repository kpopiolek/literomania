import { findBotMove, type BotOptions, type BotMoveResult } from './engine/bot.ts'
import type { GameState, Rack } from './engine/types.ts'

function withoutBlankTiles(state: GameState): GameState {
  const players = state.players.map((player, index) => {
    if (index !== state.currentPlayerIndex) return player
    const rack = player.rack.map((tile) => tile?.isBlank ? null : tile) as Rack
    return { ...player, rack }
  })

  return {
    ...state,
    bag: state.bag.filter((tile) => !tile.isBlank),
    players,
  }
}

export function findBotMoveWithoutBlanks(
  state: GameState,
  options: BotOptions,
): Promise<BotMoveResult> {
  return findBotMove(withoutBlankTiles(state), options)
}
