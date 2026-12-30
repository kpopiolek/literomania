import { describe, expect, it } from 'vitest'
import { createInitialGameState, drawStartingPlayerIndex } from './setup.ts'

describe('initial game setup', () => {
  it('uses the requested starting player and rejects indexes outside the player range', () => {
    const state = createInitialGameState(
      ['Ala', 'Ola', 'Ewa'],
      () => 0.5,
      { startingPlayerIndex: 2 },
    )

    expect(state.currentPlayerIndex).toBe(2)
    expect(state.startingPlayerName).toBe('Ewa')
    expect(() => createInitialGameState(['Ala', 'Ola'], () => 0.5, { startingPlayerIndex: 2 }))
      .toThrow(RangeError)
  })

  it.each([2, 3, 4])('draws the starting player in range for %i players', (playerCount) => {
    const values = [0, 0.249999, 0.5, 0.749999, 0.999999]
    const indexes = values.map((value) => drawStartingPlayerIndex(playerCount, () => value))

    expect(indexes.every((index) => Number.isInteger(index) && index >= 0 && index < playerCount))
      .toBe(true)
  })
  it.each([2, 3, 4])('deals the correct number of tiles to each of %i players', (playerCount) => {
    const names = Array.from({ length: playerCount }, (_, index) => `Gracz ${index + 1}`)
    const state = createInitialGameState(names, () => 0.5)
    const rackTileLimit = playerCount === 2 ? 14 : 7

    expect(state.players.map((player) => player.name)).toEqual(names)
    expect(state.players.every((player) => player.rack.filter(Boolean).length === rackTileLimit)).toBe(true)
    expect(state.bag).toHaveLength(98 - playerCount * rackTileLimit)
    expect(state.players.every((player) =>
      player.rack.filter((tile, index) => tile && index === 7).length === 0,
    )).toBe(true)
    const tileIds = [
      ...state.players.flatMap((player) =>
        player.rack.flatMap((tile) => tile ? [tile.id] : []),
      ),
      ...state.bag.map((tile) => tile.id),
    ]
    expect(tileIds).toHaveLength(98)
    expect(new Set(tileIds).size).toBe(98)
  })

  it.each([2, 3, 4])('adds two blanks to a local game with %i players', (playerCount) => {
    const names = Array.from({ length: playerCount }, (_, index) => `Gracz ${index + 1}`)
    const state = createInitialGameState(names, () => 0.5, { includeBlanks: true })
    const allTiles = [
      ...state.players.flatMap((player) => player.rack.filter((tile) => tile !== null)),
      ...state.bag,
    ]

    expect(allTiles.filter((tile) => tile.isBlank)).toHaveLength(2)
    expect(allTiles.filter((tile) => tile.isBlank).every((tile) => tile.points === 0)).toBe(true)
    expect(state.bag).toHaveLength(100 - playerCount * (playerCount === 2 ? 14 : 7))
  })

  it('keeps the Solo vs Bot bag blank-free by default', () => {
    const state = createInitialGameState(['Gracz', 'Bot'], () => 0.5)
    const allTiles = [...state.players.flatMap((player) => player.rack), ...state.bag]

    expect(allTiles.filter((tile) => tile?.isBlank)).toHaveLength(0)
    expect(allTiles.filter((tile) => tile !== null)).toHaveLength(98)
  })

  it('creates the initial two-player state with fixed rack slots', () => {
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

  it('rejects player counts outside two through four', () => {
    expect(() => createInitialGameState(['Ala'])).toThrow(RangeError)
    expect(() => createInitialGameState(['Ala', 'Ola', 'Ewa', 'Jan', 'Iga'])).toThrow(RangeError)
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
