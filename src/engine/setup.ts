import { createEmptyBoard, createEmptyRack } from './config.ts'
import { createShuffledTileBag } from './bag.ts'
import { refillRack } from './rack.ts'
import type { GameState, Player } from './types.ts'

export function createInitialGameState(
  playerNames: string[],
  rng: () => number = Math.random,
): GameState {
  let bag = createShuffledTileBag(rng)
  const players: Player[] = playerNames.map((name, index) => {
    const result = refillRack(createEmptyRack(), bag)
    bag = result.remainingBag

    return {
      id: `player-${index + 1}`,
      name,
      rack: result.rack,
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
