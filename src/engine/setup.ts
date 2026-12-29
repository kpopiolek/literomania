import { createEmptyBoard, createEmptyRack, getRackTileLimit } from './config.ts'
import { createShuffledTileBag, drawTiles } from './bag.ts'
import type { GameState, Player } from './types.ts'

export function createInitialGameState(
  playerNames: string[],
  rng: () => number = Math.random,
  options: { includeBlanks?: boolean } = {},
): GameState {
  if (playerNames.length < 2 || playerNames.length > 4) {
    throw new RangeError('Gra wymaga od 2 do 4 graczy.')
  }

  const rackTileLimit = getRackTileLimit(playerNames.length)
  let bag = createShuffledTileBag(rng, options.includeBlanks ?? false)
  const players: Player[] = playerNames.map((name, index) => {
    const { drawn, remainingBag } = drawTiles(bag, rackTileLimit)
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
