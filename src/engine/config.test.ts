import { describe, expect, it } from 'vitest'
import {
  BOARD_CONFIG,
  BOARD_SIZE,
  MAX_RACK_TILES,
  POLISH_TILE_DISTRIBUTION,
  RACK_SIZE,
  createEmptyBoard,
  createEmptyRack,
  createTileBag,
} from './config.ts'

describe('engine configuration', () => {
  it('creates a 15 by 15 board', () => {
    const board = createEmptyBoard()

    expect(board).toHaveLength(15)
    expect(board.every((row) => row.length === 15)).toBe(true)
    expect(BOARD_SIZE).toBe(15)
  })

  it('creates a 16-slot rack with a 14-tile hand limit', () => {
    const rack = createEmptyRack()

    expect(RACK_SIZE).toBe(16)
    expect(MAX_RACK_TILES).toBe(14)
    expect(rack).toHaveLength(16)
  })

  it('places premium squares symmetrically', () => {
    const board = createEmptyBoard()

    for (let row = 0; row < BOARD_SIZE; row += 1) {
      for (let col = 0; col < BOARD_SIZE; col += 1) {
        expect(board[row][col].bonus).toBe(board[14 - row][14 - col].bonus)
      }
    }

    expect(BOARD_CONFIG.start).toEqual({ row: 7, col: 7 })
  })

  it('contains exactly 98 Polish tiles', () => {
    const configuredCount = POLISH_TILE_DISTRIBUTION.reduce(
      (total, entry) => total + entry.count,
      0,
    )

    expect(configuredCount).toBe(98)
    expect(createTileBag()).toHaveLength(98)
  })

  it('calculates the total tile points correctly', () => {
    const totalPoints = POLISH_TILE_DISTRIBUTION.reduce(
      (total, entry) => total + entry.points * entry.count,
      0,
    )
    const bagPoints = createTileBag().reduce((total, tile) => total + tile.points, 0)

    expect(totalPoints).toBe(190)
    expect(bagPoints).toBe(190)
  })
})
