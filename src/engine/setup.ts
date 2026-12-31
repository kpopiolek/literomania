import { createEmptyBoard, createEmptyRack, getRackTileLimit } from './config.ts'
import { createShuffledTileBag, drawTiles } from './bag.ts'
import type { GameState, Player } from './types.ts'

export function drawStartingPlayerIndex(
  playerCount: number,
  rng: () => number = Math.random,
): number {
  if (!Number.isInteger(playerCount) || playerCount < 2 || playerCount > 4) {
    throw new RangeError('Gra wymaga od 2 do 4 graczy.')
  }
  const randomValue = rng()
  if (!Number.isFinite(randomValue) || randomValue < 0 || randomValue >= 1) {
    throw new RangeError('Generator losujący musi zwracać wartość z zakresu [0, 1).')
  }
  return Math.floor(randomValue * playerCount)
}

export function createInitialGameState(
  playerNames: string[],
  rng: () => number = Math.random,
  options: { includeBlanks?: boolean; startingPlayerIndex?: number } = {},
): GameState {
  if (playerNames.length < 2 || playerNames.length > 4) {
    throw new RangeError('Gra wymaga od 2 do 4 graczy.')
  }
  const startingPlayerIndex = options.startingPlayerIndex ?? 0
  if (!Number.isInteger(startingPlayerIndex) ||
      startingPlayerIndex < 0 ||
      startingPlayerIndex >= playerNames.length) {
    throw new RangeError('startingPlayerIndex musi wskazywać jednego z graczy.')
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
    currentPlayerIndex: startingPlayerIndex,
    startingPlayerName: players[startingPlayerIndex]?.name,
    turn: 1,
    status: 'playing',
    consecutivePasses: 0,
    history: [],
    lastAction: null,
    winnerIds: [],
  }
}
