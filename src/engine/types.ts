export type Letter = string

export interface Tile {
  id: string
  letter: Letter
  points: number
  isBlank: boolean
}

export type Coordinate = {
  row: number
  col: number
}

export type Bonus = '2L' | '3L' | '2W' | '3W'

export interface BoardSquare {
  tile: Tile | null
  bonus: Bonus | null
}

export type Board = BoardSquare[][]

export type Rack = [
  Tile | null,
  Tile | null,
  Tile | null,
  Tile | null,
  Tile | null,
  Tile | null,
  Tile | null,
  Tile | null,
  Tile | null,
  Tile | null,
  Tile | null,
  Tile | null,
  Tile | null,
  Tile | null,
]

export interface Player {
  id: string
  name: string
  rack: Rack
  score: number
}

export interface GameState {
  board: Board
  bag: Tile[]
  players: Player[]
  currentPlayerIndex: number
  turn: number
}
