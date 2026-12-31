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

export interface TilePlacement extends Coordinate {
  rackIndex: number
}

export interface ScoredWord {
  word: string
  score: number
  cells: Coordinate[]
}

export type GameStatus = 'playing' | 'finished'

export type HistoryEntry =
  | {
      kind: 'move'
      turn: number
      playerId: string
      words: ScoredWord[]
      totalScore: number
    }
  | {
      kind: 'exchange'
      turn: number
      playerId: string
      tileCount: number
    }
  | {
      kind: 'pass'
      turn: number
      playerId: string
    }

export type LastAction =
  | {
      kind: 'move'
      playerId: string
      cells: Coordinate[]
      words: string[]
      score: number
    }
  | {
      kind: 'exchange' | 'pass'
      playerId: string
      cells: []
      words: []
      score: 0
    }

export interface MoveProposal {
  placements: Array<TilePlacement & { tile: Tile }>
  words: ScoredWord[]
  totalScore: number
}

export type MoveErrorCode =
  | 'EMPTY_MOVE'
  | 'INVALID_RACK_INDEX'
  | 'EMPTY_RACK_SLOT'
  | 'BLANK_NOT_ASSIGNED'
  | 'DUPLICATE_RACK_INDEX'
  | 'OUT_OF_BOUNDS'
  | 'DUPLICATE_POSITION'
  | 'OCCUPIED_SQUARE'
  | 'NOT_IN_LINE'
  | 'GAP_IN_WORD'
  | 'FIRST_MOVE_MUST_COVER_CENTER'
  | 'FIRST_MOVE_TOO_SHORT'
  | 'NOT_CONNECTED'
  | 'UNKNOWN_WORD'

export type MoveAnalysisResult =
  | { ok: true; proposal: MoveProposal }
  | { ok: false; code: MoveErrorCode; message: string; invalidWords?: string[] }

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
  startingPlayerName?: string
  turn: number
  status: GameStatus
  consecutivePasses: number
  history: HistoryEntry[]
  lastAction?: LastAction | null
  winnerIds: string[]
}
