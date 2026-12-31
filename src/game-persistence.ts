import { BOT_DIFFICULTIES, type BotDifficulty } from './engine/bot.ts'
import {
  BOARD_SIZE,
  getRackTileLimit,
  POLISH_ALPHABET,
  RACK_SIZE,
} from './engine/config.ts'
import type {
  Coordinate,
  GameState,
  HistoryEntry,
  LastAction,
  ScoredWord,
  Tile,
} from './engine/types.ts'

export type GameMode = 'two-player' | 'solo'

export interface LastMove {
  playerId: string
  cells: Coordinate[]
  words: string[]
  score: number
}

export interface GameSave {
  version: 3
  gameState: GameState
  gameMode: GameMode
  botDifficulty: BotDifficulty
  dictionaryId: 'standard'
  lastMove: LastMove | null
}

export interface GameStorage {
  getItem(key: string): string | null
  setItem(key: string, value: string): void
  removeItem(key: string): void
}

export type GameSaveReadResult =
  | { ok: true; save: GameSave }
  | { ok: false; reason: 'invalid-json' | 'invalid-schema' | 'unsupported-version' }

function isRecord(value: unknown): value is Record<string, unknown> {
  return typeof value === 'object' && value !== null && !Array.isArray(value)
}

function isNonNegativeInteger(value: unknown): value is number {
  return typeof value === 'number' && Number.isInteger(value) && value >= 0
}

function isInteger(value: unknown): value is number {
  return typeof value === 'number' && Number.isInteger(value)
}

function isCoordinate(value: unknown): value is Coordinate {
  return isRecord(value) &&
    Number.isInteger(value.row) &&
    Number.isInteger(value.col) &&
    Number(value.row) >= 0 &&
    Number(value.row) < BOARD_SIZE &&
    Number(value.col) >= 0 &&
    Number(value.col) < BOARD_SIZE
}

function isTile(value: unknown): value is Tile {
  return isRecord(value) &&
    typeof value.id === 'string' &&
    value.id.length > 0 &&
    typeof value.letter === 'string' &&
    value.letter.length > 0 &&
    isNonNegativeInteger(value.points) &&
    typeof value.isBlank === 'boolean' &&
    (!value.isBlank ||
      (value.points === 0 &&
        (value.letter === ' ' || POLISH_ALPHABET.some((letter) => letter === value.letter))))
}

function isScoredWord(value: unknown): value is ScoredWord {
  return isRecord(value) &&
    typeof value.word === 'string' &&
    isNonNegativeInteger(value.score) &&
    Array.isArray(value.cells) &&
    value.cells.length > 0 &&
    value.cells.every(isCoordinate)
}

function isHistoryEntry(
  value: unknown,
  playerIds: Set<string>,
  rackTileLimit: number,
): value is HistoryEntry {
  if (!isRecord(value) ||
      !isNonNegativeInteger(value.turn) ||
      value.turn < 1 ||
      typeof value.playerId !== 'string' ||
      !playerIds.has(value.playerId)) {
    return false
  }
  if (value.kind === 'pass') return true
  if (value.kind === 'exchange') {
    return isNonNegativeInteger(value.tileCount) &&
      value.tileCount > 0 &&
      value.tileCount <= rackTileLimit
  }
  return value.kind === 'move' &&
    Array.isArray(value.words) &&
    value.words.length > 0 &&
    value.words.every(isScoredWord) &&
    isNonNegativeInteger(value.totalScore)
}

function isLastAction(value: unknown, playerIds: Set<string>): value is LastAction {
  if (!isRecord(value) ||
      typeof value.playerId !== 'string' ||
      !playerIds.has(value.playerId) ||
      !Array.isArray(value.cells) ||
      !Array.isArray(value.words) ||
      !isNonNegativeInteger(value.score)) {
    return false
  }
  if (value.kind === 'move') {
    return value.cells.length > 0 &&
      value.cells.every(isCoordinate) &&
      value.words.length > 0 &&
      value.words.every((word) => typeof word === 'string')
  }
  return (value.kind === 'pass' || value.kind === 'exchange') &&
    value.cells.length === 0 &&
    value.words.length === 0 &&
    value.score === 0
}

function isGameState(value: unknown): value is GameState {
  if (!isRecord(value) ||
      !Array.isArray(value.board) ||
      value.board.length !== BOARD_SIZE ||
      !Array.isArray(value.bag) ||
      !Array.isArray(value.players) ||
      value.players.length < 2 ||
      value.players.length > 4 ||
      !Number.isInteger(value.currentPlayerIndex) ||
      Number(value.currentPlayerIndex) < 0 ||
      Number(value.currentPlayerIndex) >= value.players.length ||
      !isNonNegativeInteger(value.turn) ||
      value.turn < 1 ||
      (value.status !== 'playing' && value.status !== 'finished') ||
      !isNonNegativeInteger(value.consecutivePasses) ||
      !Array.isArray(value.history) ||
      !Array.isArray(value.winnerIds) ||
      !value.winnerIds.every((id) => typeof id === 'string')) {
    return false
  }

  const tileIds = new Set<string>()
  const isUniqueTile = (tile: unknown): tile is Tile => {
    if (!isTile(tile) || tileIds.has(tile.id)) return false
    tileIds.add(tile.id)
    return true
  }
  if (!value.bag.every(isUniqueTile)) return false

  const playerIds = new Set<string>()
  const rackTileLimit = getRackTileLimit(value.players.length)
  for (const player of value.players) {
    if (!isRecord(player) ||
        typeof player.id !== 'string' ||
        player.id.length === 0 ||
        playerIds.has(player.id) ||
        typeof player.name !== 'string' ||
        !Array.isArray(player.rack) ||
        player.rack.length !== RACK_SIZE ||
        player.rack.filter((tile) => tile !== null).length > rackTileLimit ||
        !player.rack.every((tile) => tile === null || isUniqueTile(tile)) ||
        !isInteger(player.score)) {
      return false
    }
    playerIds.add(player.id)
  }

  for (const row of value.board) {
    if (!Array.isArray(row) ||
        row.length !== BOARD_SIZE ||
        !row.every((square) =>
          isRecord(square) &&
          (square.tile === null || isUniqueTile(square.tile)) &&
          (square.bonus === null ||
            square.bonus === '2L' ||
            square.bonus === '3L' ||
            square.bonus === '2W' ||
            square.bonus === '3W'),
        )) {
      return false
    }
  }

  return value.history.every((entry) => isHistoryEntry(entry, playerIds, rackTileLimit)) &&
    (value.lastAction === undefined ||
      value.lastAction === null ||
      isLastAction(value.lastAction, playerIds))
}

function isLastMove(value: unknown, playerIds: Set<string>): value is LastMove | null {
  if (value === null) return true
  return isRecord(value) &&
    typeof value.playerId === 'string' &&
    playerIds.has(value.playerId) &&
    Array.isArray(value.cells) &&
    value.cells.length > 0 &&
    value.cells.every(isCoordinate) &&
    Array.isArray(value.words) &&
    value.words.length > 0 &&
    value.words.every((word) => typeof word === 'string') &&
    isNonNegativeInteger(value.score)
}

export function serializeGameSave(save: GameSave): string {
  return JSON.stringify(save)
}

export function deserializeGameSave(serialized: string): GameSaveReadResult {
  let value: unknown
  try {
    value = JSON.parse(serialized)
  } catch {
    return { ok: false, reason: 'invalid-json' }
  }

  if (!isRecord(value)) return { ok: false, reason: 'invalid-schema' }
  if (value.version !== 3) return { ok: false, reason: 'unsupported-version' }
  if (!isGameSave(value)) {
    return { ok: false, reason: 'invalid-schema' }
  }

  return { ok: true, save: value }
}

export function readStoredGameSave(
  storage: GameStorage,
  key: string,
): GameSaveReadResult | { ok: true; save: null } {
  const serialized = storage.getItem(key)
  if (serialized === null) return { ok: true, save: null }

  const result = deserializeGameSave(serialized)
  if (!result.ok) {
    storage.removeItem(key)
    return result
  }
  return result
}

export function writeStoredGameSave(storage: GameStorage, key: string, save: GameSave): void {
  storage.setItem(key, serializeGameSave(save))
}

function isGameSave(value: Record<string, unknown>): value is Record<string, unknown> & GameSave {
  if (!isGameState(value.gameState) ||
      (value.gameMode !== 'solo' && value.gameMode !== 'two-player') ||
      !BOT_DIFFICULTIES.some((difficulty) => difficulty === value.botDifficulty) ||
      value.dictionaryId !== 'standard') {
    return false
  }
  const playerIds = new Set(value.gameState.players.map((player) => player.id))
  return isLastMove(value.lastMove, playerIds)
}
