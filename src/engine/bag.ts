import { createTileBag } from './config.ts'
import type { Tile } from './types.ts'

export function shuffleBag(bag: Tile[], rng: () => number = Math.random): Tile[] {
  const shuffled = [...bag]

  for (let index = shuffled.length - 1; index > 0; index -= 1) {
    const swapIndex = Math.floor(rng() * (index + 1))
    const tile = shuffled[index]
    shuffled[index] = shuffled[swapIndex]
    shuffled[swapIndex] = tile
  }

  return shuffled
}

export function drawTiles(
  bag: Tile[],
  count: number,
): { drawn: Tile[]; remainingBag: Tile[] } {
  if (!Number.isInteger(count) || count < 0) {
    throw new RangeError('Tile count must be a non-negative integer')
  }

  const drawn = bag.slice(0, count)
  return { drawn, remainingBag: bag.slice(drawn.length) }
}

export function createShuffledTileBag(
  rng: () => number = Math.random,
  includeBlanks = false,
): Tile[] {
  return shuffleBag(createTileBag(includeBlanks), rng)
}
