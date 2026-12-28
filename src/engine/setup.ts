import { createEmptyBoard, createEmptyRack } from './config.ts'
import { createShuffledTileBag, drawTiles } from './bag.ts'
import type { GameState, Player } from './types.ts'

export function createInitialGameState(
  playerNames: string[],
  rng: () => number = Math.random,
): GameState {
  let bag = createShuffledTileBag(rng)
  const players: Player[] = playerNames.map((name, index) => {
    const { drawn, remainingBag } = drawTiles(bag, 14)
    bag = remainingBag
    const rack = createEmptyRack()
    drawn.forEach((tile, tileIndex) => {
      rack[tileIndex < 7 ? tileIndex : tileIndex + 1] = tile
    })

    return {
      id: `player-${index + 1}`,
      name,
      rack,
      score: 0,
    }
  })

  return {
    board: createEmptyBoard(),
    bag,
    players,
    currentPlayerIndex: 0,
    turn: 1,
    status: 'playing',
    consecutivePasses: 0,
    history: [],
    winnerIds: [],
  }
}
