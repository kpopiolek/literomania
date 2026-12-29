import { describe, expect, it } from 'vitest'
import { createEmptyRack, createTileBag } from './config.ts'
import { refillRack, shuffleRack, swapRackSlots } from './rack.ts'
import type { Rack } from './types.ts'

describe('rack operations', () => {
  it('refills only empty slots without mutating the rack or bag', () => {
    const tiles = createTileBag()
    const rack = createEmptyRack()
    rack[1] = tiles[0]
    rack[5] = tiles[1]
    const originalRack = [...rack]
    const bag = tiles.slice(2, 6)
    const originalBag = [...bag]

    const result = refillRack(rack, bag)

    expect(result.rack).toHaveLength(16)
    expect(result.rack[1]).toBe(tiles[0])
    expect(result.rack[5]).toBe(tiles[1])
    expect(result.rack.filter((tile) => tile !== null)).toHaveLength(6)
    expect(result.rack[0]).toBe(bag[0])
    expect(result.rack[2]).toBe(bag[1])
    expect(result.rack.filter((tile) => tile === null)).toHaveLength(10)
    expect(result.remainingBag).toEqual([])
    expect(rack).toEqual(originalRack)
    expect(bag).toEqual(originalBag)
  })

  it('swaps occupied or empty slots without shifting other slots', () => {
    const rack = createEmptyRack()
    const [first, second] = createTileBag()
    rack[2] = first
    rack[8] = second

    const swapped = swapRackSlots(rack, 2, 4)

    expect(swapped[2]).toBeNull()
    expect(swapped[4]).toBe(first)
    expect(swapped[8]).toBe(second)
    expect(rack[2]).toBe(first)
    expect(swapRackSlots(rack, 2, 8)[2]).toBe(second)
  })

  it.each([
    { playerCount: 2, rackTileLimit: 14 },
    { playerCount: 3, rackTileLimit: 7 },
    { playerCount: 4, rackTileLimit: 7 },
  ])('draws to the $rackTileLimit-tile hand limit for $playerCount players', ({
    playerCount,
    rackTileLimit,
  }) => {
    const rack = createEmptyRack()
    const tiles = createTileBag()
    rack[0] = tiles[0]
    rack[1] = tiles[1]
    rack[2] = tiles[2]

    const result = refillRack(rack, tiles.slice(3, 20), playerCount)

    expect(result.rack.filter((tile) => tile !== null)).toHaveLength(rackTileLimit)
    expect(result.remainingBag).toHaveLength(17 - (rackTileLimit - 3))
  })

  it('shuffles occupied tiles while preserving empty slot positions', () => {
    const rack: Rack = createEmptyRack()
    const tiles = createTileBag().slice(0, 3)
    rack[1] = tiles[0]
    rack[6] = tiles[1]
    rack[12] = tiles[2]
    const originalRack = [...rack]

    const shuffled = shuffleRack(rack, () => 0)

    expect(shuffled).toHaveLength(16)
    expect(shuffled.map((tile) => tile === null)).toEqual(
      rack.map((tile) => tile === null),
    )
    expect(shuffled.filter((tile) => tile !== null)).toEqual([
      tiles[1],
      tiles[2],
      tiles[0],
    ])
    expect(rack).toEqual(originalRack)
  })

  it('rejects indices outside the fixed rack', () => {
    const rack = createEmptyRack()
    expect(() => swapRackSlots(rack, -1, 0)).toThrow(RangeError)
    expect(() => swapRackSlots(rack, 0, 16)).toThrow(RangeError)
  })
})
