import { describe, expect, it } from 'vitest'
import { createInitialGameState } from './setup.ts'

describe('initial game setup', () => {
  it('deals 14 tiles to each of two players and leaves 70 in the bag', () => {
    const state = createInitialGameState(['Ala', 'Ola'], () => 0.5)

    expect(state.players.map((player) => player.name)).toEqual(['Ala', 'Ola'])
    expect(state.players.every((player) => player.rack.length === 16)).toBe(true)
    expect(state.players.every((player) => {
      const occupiedIndexes = player.rack
        .map((tile, index) => tile === null ? -1 : index)
        .filter((index) => index >= 0)
      return (
        occupiedIndexes.length === 14 &&
        occupiedIndexes.every((index, position) =>
          position < 7 ? index === position : index === position + 1,
        )
      )
    })).toBe(true)
    expect(state.bag).toHaveLength(70)
    expect(state.players.map((player) => player.score)).toEqual([0, 0])
    expect(state.currentPlayerIndex).toBe(0)
    expect(state.turn).toBe(1)
    expect(state.status).toBe('playing')
    expect(state.consecutivePasses).toBe(0)
    expect(state.history).toEqual([])
    expect(state.winnerIds).toEqual([])
  })

  it('produces unique tile IDs across player racks and the remaining bag', () => {
    const state = createInitialGameState(['Ala', 'Ola'], () => 0.1)
    const tileIds = [
      ...state.players.flatMap((player) =>
        player.rack.flatMap((tile) => (tile === null ? [] : [tile.id])),
      ),
      ...state.bag.map((tile) => tile.id),
    ]

    expect(tileIds).toHaveLength(98)
    expect(new Set(tileIds).size).toBe(tileIds.length)
  })

  it('is deterministic with the same RNG and does not mutate player names', () => {
    const names = ['Ala', 'Ola']
    const originalNames = [...names]
    const first = createInitialGameState(names, () => 0.37)
    const second = createInitialGameState(names, () => 0.37)

    expect(first).toEqual(second)
    expect(names).toEqual(originalNames)
  })
})
