import { describe, expect, it } from 'vitest'
import { createTileBag } from './config.ts'
import { drawTiles, shuffleBag } from './bag.ts'

describe('tile bag operations', () => {
  it('shuffles deterministically without mutating the input', () => {
    const bag = createTileBag()
    const original = [...bag]
    const firstShuffle = shuffleBag(bag, () => 0.25)
    const secondShuffle = shuffleBag(bag, () => 0.25)

    expect(firstShuffle).toEqual(secondShuffle)
    expect(firstShuffle).not.toEqual(bag)
    expect(bag).toEqual(original)
    expect(firstShuffle.map((tile) => tile.id).sort()).toEqual(
      original.map((tile) => tile.id).sort(),
    )
  })

  it('draws up to the requested count and leaves the input unchanged', () => {
    const bag = createTileBag()
    const original = [...bag]
    const { drawn, remainingBag } = drawTiles(bag, 14)

    expect(drawn).toHaveLength(14)
    expect(remainingBag).toHaveLength(84)
    expect([...drawn, ...remainingBag]).toEqual(original)
    expect(bag).toEqual(original)
    expect(drawTiles(drawn, 20)).toEqual({ drawn, remainingBag: [] })
  })

  it('rejects invalid draw counts', () => {
    expect(() => drawTiles(createTileBag(), -1)).toThrow(RangeError)
    expect(() => drawTiles(createTileBag(), 1.5)).toThrow(RangeError)
  })

  it('creates a bag with unique tile IDs', () => {
    const bag = createTileBag()
    expect(new Set(bag.map((tile) => tile.id)).size).toBe(bag.length)
  })
})
