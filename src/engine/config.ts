import type { Bonus, Board, Coordinate, Rack, Tile } from './types.ts'

export const BOARD_SIZE = 15
export const START_POSITION: Coordinate = { row: 7, col: 7 }
export const STARTING_POSITION = START_POSITION
export const RACK_SIZE = 16
export const MAX_RACK_TILES = 14
export const SHORT_RACK_TILES = 7
export const POLISH_ALPHABET = [
  'A', 'Ą', 'B', 'C', 'Ć', 'D', 'E', 'Ę', 'F', 'G', 'H',
  'I', 'J', 'K', 'L', 'Ł', 'M', 'N', 'Ń', 'O', 'Ó', 'P',
  'R', 'S', 'Ś', 'T', 'U', 'W', 'Y', 'Z', 'Ź', 'Ż',
] as const

export function getRackTileLimit(playerCount: number): number {
  if (!Number.isInteger(playerCount) || playerCount < 2 || playerCount > 4) {
    throw new RangeError('Gra wymaga od 2 do 4 graczy.')
  }
  return playerCount <= 2 ? MAX_RACK_TILES : SHORT_RACK_TILES
}

const tripleWordPositions: ReadonlyArray<readonly [number, number]> = [
  [0, 0], [0, 7], [0, 14],
  [7, 0], [7, 14],
  [14, 0], [14, 7], [14, 14],
]

const doubleWordPositions: ReadonlyArray<readonly [number, number]> = [
  [1, 1], [1, 13],
  [2, 2], [2, 12],
  [3, 3], [3, 11],
  [4, 4], [4, 10],
  [7, 7],
  [10, 4], [10, 10],
  [11, 3], [11, 11],
  [12, 2], [12, 12],
  [13, 1], [13, 13],
]

const tripleLetterPositions: ReadonlyArray<readonly [number, number]> = [
  [1, 5], [1, 9],
  [5, 1], [5, 5], [5, 9], [5, 13],
  [9, 1], [9, 5], [9, 9], [9, 13],
  [13, 5], [13, 9],
]

const doubleLetterPositions: ReadonlyArray<readonly [number, number]> = [
  [0, 3], [0, 11],
  [2, 6], [2, 8],
  [3, 0], [3, 7], [3, 14],
  [6, 2], [6, 6], [6, 8], [6, 12],
  [7, 3], [7, 11],
  [8, 2], [8, 6], [8, 8], [8, 12],
  [11, 0], [11, 7], [11, 14],
  [12, 6], [12, 8],
  [14, 3], [14, 11],
]

export type PremiumPosition = Readonly<Record<string, Bonus>>

function createBoardPremiums(): PremiumPosition {
  const premiums: Record<string, Bonus> = {}
  const groups: Array<[ReadonlyArray<readonly [number, number]>, Bonus]> = [
    [tripleWordPositions, '3W'],
    [doubleWordPositions, '2W'],
    [tripleLetterPositions, '3L'],
    [doubleLetterPositions, '2L'],
  ]

  for (const [positions, bonus] of groups) {
    for (const [row, col] of positions) {
      const key = `${row}:${col}`
      if (premiums[key] !== undefined) {
        throw new Error(`Duplicate board premium at ${key}`)
      }
      premiums[key] = bonus
    }
  }

  return premiums
}

export const BOARD_PREMIUMS = createBoardPremiums()

export const BOARD_CONFIG = {
  size: BOARD_SIZE,
  start: START_POSITION,
  premiums: BOARD_PREMIUMS,
} as const

export function createEmptyBoard(): Board {
  return Array.from({ length: BOARD_SIZE }, (_, row) =>
    Array.from({ length: BOARD_SIZE }, (_, col) => ({
      tile: null,
      bonus: BOARD_PREMIUMS[`${row}:${col}`] ?? null,
    })),
  )
}

export function createEmptyRack(): Rack {
  return Array(RACK_SIZE).fill(null) as Rack
}

export interface TileDistributionEntry {
  letter: string
  points: number
  count: number
}

export const POLISH_TILE_DISTRIBUTION: readonly TileDistributionEntry[] = [
  { letter: 'A', points: 1, count: 9 },
  { letter: 'E', points: 1, count: 7 },
  { letter: 'I', points: 1, count: 8 },
  { letter: 'N', points: 1, count: 5 },
  { letter: 'O', points: 1, count: 6 },
  { letter: 'R', points: 1, count: 4 },
  { letter: 'S', points: 1, count: 4 },
  { letter: 'W', points: 1, count: 4 },
  { letter: 'Z', points: 1, count: 5 },
  { letter: 'C', points: 2, count: 3 },
  { letter: 'D', points: 2, count: 3 },
  { letter: 'K', points: 2, count: 3 },
  { letter: 'L', points: 2, count: 3 },
  { letter: 'M', points: 2, count: 3 },
  { letter: 'P', points: 2, count: 3 },
  { letter: 'T', points: 2, count: 3 },
  { letter: 'Y', points: 2, count: 4 },
  { letter: 'B', points: 3, count: 2 },
  { letter: 'G', points: 3, count: 2 },
  { letter: 'H', points: 3, count: 2 },
  { letter: 'J', points: 3, count: 2 },
  { letter: 'Ł', points: 3, count: 2 },
  { letter: 'U', points: 3, count: 2 },
  { letter: 'Ą', points: 5, count: 1 },
  { letter: 'Ę', points: 5, count: 1 },
  { letter: 'F', points: 5, count: 1 },
  { letter: 'Ó', points: 5, count: 1 },
  { letter: 'Ś', points: 5, count: 1 },
  { letter: 'Ż', points: 5, count: 1 },
  { letter: 'Ć', points: 6, count: 1 },
  { letter: 'Ń', points: 7, count: 1 },
  { letter: 'Ź', points: 9, count: 1 },
]

export const TILE_DISTRIBUTION = POLISH_TILE_DISTRIBUTION

export function createTileBag(includeBlanks = false): Tile[] {
  const tiles = POLISH_TILE_DISTRIBUTION.flatMap(({ letter, points, count }) =>
    Array.from({ length: count }, (_, index) => ({
      id: `${letter}-${index + 1}`,
      letter,
      points,
      isBlank: false,
    })),
  )
  if (!includeBlanks) return tiles

  return [
    ...tiles,
    ...Array.from({ length: 2 }, (_, index) => ({
      id: `BLANK-${index + 1}`,
      letter: ' ',
      points: 0,
      isBlank: true,
    })),
  ]
}
