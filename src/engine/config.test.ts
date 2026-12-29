import { describe, expect, it } from 'vitest'
import {
  BOARD_CONFIG,
  BOARD_SIZE,
  MAX_RACK_TILES,
  POLISH_TILE_DISTRIBUTION,
  POLISH_ALPHABET,
  RACK_SIZE,
  SHORT_RACK_TILES,
  createEmptyBoard,
  createEmptyRack,
  createTileBag,
  getRackTileLimit,
} from './config.ts'

describe('engine configuration', () => {
  it('creates a 15 by 15 board', () => {
    const board = createEmptyBoard()

    expect(board).toHaveLength(15)
    expect(board.every((row) => row.length === 15)).toBe(true)
    expect(BOARD_SIZE).toBe(15)
  })

  it('creates a 16-slot rack and applies player-count hand limits', () => {
    const rack = createEmptyRack()

    expect(RACK_SIZE).toBe(16)
    expect(MAX_RACK_TILES).toBe(14)
    expect(SHORT_RACK_TILES).toBe(7)
    expect([2, 3, 4].map(getRackTileLimit)).toEqual([14, 7, 7])
    expect(rack).toHaveLength(16)
  })

  it('places premium squares symmetrically', () => {
    const board = createEmptyBoard()
    const premiumGlyph: Record<string, string> = {
      '2L': 'L',
      '3L': 'T',
      '2W': '2',
      '3W': '3',
    }
    const actualRows = board.map((row) =>
      row.map(({ bonus }) => bonus ? premiumGlyph[bonus] : '.').join(''),
    )
    const expectedRows = [
      '3..L...3...L..3',
      '.2...T...T...2.',
      '..2...L.L...2..',
      'L..2...L...2..L',
      '....2.....2....',
      '.T...T...T...T.',
      '..L...L.L...L..',
      '3..L...2...L..3',
      '..L...L.L...L..',
      '.T...T...T...T.',
      '....2.....2....',
      'L..2...L...2..L',
      '..2...L.L...2..',
      '.2...T...T...2.',
      '3..L...3...L..3',
    ]

    expect(actualRows).toEqual(expectedRows)
    for (let row = 0; row < BOARD_SIZE; row += 1) {
      for (let col = 0; col < BOARD_SIZE; col += 1) {
        expect(board[row][col].bonus).toBe(board[14 - row][14 - col].bonus)
        expect(board[row][col].bonus).toBe(board[row][14 - col].bonus)
        expect(board[row][col].bonus).toBe(board[14 - row][col].bonus)
      }
    }

    const bonuses = board.flat().map(({ bonus }) => bonus).filter(Boolean)
    expect(Object.keys(BOARD_CONFIG.premiums)).toHaveLength(61)
    expect(bonuses.filter((bonus) => bonus === '3W')).toHaveLength(8)
    expect(bonuses.filter((bonus) => bonus === '2W')).toHaveLength(17)
    expect(bonuses.filter((bonus) => bonus === '3L')).toHaveLength(12)
    expect(bonuses.filter((bonus) => bonus === '2L')).toHaveLength(24)
    expect(board[7][7].bonus).toBe('2W')
    for (const [row, col] of [[3, 7], [7, 3], [11, 7], [7, 11]]) {
      expect(board[row][col].bonus).toBe('2L')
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

  it('creates exactly two zero-point blanks only when requested', () => {
    const bag = createTileBag(true)
    const blanks = bag.filter((tile) => tile.isBlank)

    expect(POLISH_ALPHABET).toHaveLength(32)
    expect(POLISH_ALPHABET.some((letter) => ['Q', 'V', 'X'].includes(letter))).toBe(false)
    expect(blanks).toHaveLength(2)
    expect(blanks.every((tile) =>
      tile.letter === ' ' && tile.points === 0,
    )).toBe(true)
    expect(new Set(bag.map((tile) => tile.id)).size).toBe(100)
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
