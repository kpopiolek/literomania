import { createEmptyRack, getRackTileLimit } from './config.ts'
import { drawTiles, shuffleBag } from './bag.ts'
import type { Rack, Tile } from './types.ts'

export function refillRack(
  rack: Rack,
  bag: Tile[],
  playerCount = 2,
): { rack: Rack; remainingBag: Tile[] } {
  const nextRack = [...rack] as Rack
  const emptySlots = nextRack.reduce<number[]>((slots, tile, index) => {
    if (tile === null) slots.push(index)
    return slots
  }, [])
  const occupiedCount = nextRack.reduce(
    (count, tile) => count + (tile === null ? 0 : 1),
    0,
  )
  const missingCount = Math.max(0, getRackTileLimit(playerCount) - occupiedCount)
  const { drawn, remainingBag } = drawTiles(bag, missingCount)

  drawn.forEach((tile, index) => {
    nextRack[emptySlots[index]] = tile
  })

  return { rack: nextRack, remainingBag }
}

export function swapRackSlots(rack: Rack, fromIndex: number, toIndex: number): Rack {
  if (
    !Number.isInteger(fromIndex) ||
    !Number.isInteger(toIndex) ||
    fromIndex < 0 ||
    fromIndex >= rack.length ||
    toIndex < 0 ||
    toIndex >= rack.length
  ) {
    throw new RangeError('Rack slot index must be an integer from 0 to 15')
  }

  const nextRack = [...rack] as Rack
  const tile = nextRack[fromIndex]
  nextRack[fromIndex] = nextRack[toIndex]
  nextRack[toIndex] = tile
  return nextRack
}

export function shuffleRack(rack: Rack, rng: () => number = Math.random): Rack {
  const slots = rack.reduce<number[]>((occupied, tile, index) => {
    if (tile !== null) occupied.push(index)
    return occupied
  }, [])
  const shuffledTiles = shuffleBag(
    slots.map((slot) => rack[slot] as Tile),
    rng,
  )
  const nextRack = createEmptyRack()

  slots.forEach((slot, index) => {
    nextRack[slot] = shuffledTiles[index]
  })

  return nextRack
}
