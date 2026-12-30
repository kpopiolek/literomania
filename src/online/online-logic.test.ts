import { describe, expect, it } from 'vitest'
import { createInitialGameState } from '../engine/setup.ts'
import {
  createOnlineInitialGameState,
  formatRoomCode,
  getRoomExpirationDelay,
  isMyTurn,
  isRoomCommitConflict,
  isValidRoomCode,
  mapRoomRpcError,
  normalizeRoomCode,
} from './online-logic.ts'

describe('room code helpers', () => {
  it('normalizes and formats codes while validating exactly six digits', () => {
    expect(normalizeRoomCode('123- 456')).toBe('123456')
    expect(formatRoomCode('123456')).toBe('123 456')
    expect(isValidRoomCode('123-456')).toBe(true)
    expect(isValidRoomCode('12345A')).toBe(false)
    expect(isValidRoomCode('12345')).toBe(false)
  })
})

describe('room RPC errors', () => {
  it('maps known database codes to Polish messages and preserves unknown errors', () => {
    const codes = [
      'INVALID_CODE',
      'ROOM_NOT_FOUND',
      'ROOM_FULL',
      'GAME_ALREADY_STARTED',
      'INVALID_NAME',
      'MIN_TWO_PLAYERS',
      'TOO_MANY_PLAYERS_JOINED',
      'ONLY_HOST',
    ]
    for (const code of codes) {
      expect(mapRoomRpcError({ message: `P0001: ${code}` })).not.toContain(code)
    }
    expect(mapRoomRpcError(new Error('P0001: ROOM_FULL'))).toContain('wolnych miejsc')
    expect(mapRoomRpcError({ message: 'ROOM_NOT_FOUND' })).toContain('Nie znaleziono pokoju')
    expect(mapRoomRpcError(new Error('network unavailable'))).toBe('network unavailable')
  })

  it('maps terminal room codes to distinct Polish messages', () => {
    expect(mapRoomRpcError({ message: 'ROOM_CLOSED' })).toBe('Host zamknął pokój.')
    expect(mapRoomRpcError({ message: 'ROOM_EXPIRED' })).toContain('braku aktywności')
    expect(mapRoomRpcError({ message: 'ROOM_ALREADY_FINISHED' })).toContain('już zakończona')
  })
})

describe('room inactivity expiration', () => {
  const now = Date.parse('2026-12-30T10:00:00.000Z')

  it('uses 30 minutes for lobby rooms and 3 hours for playing rooms', () => {
    expect(getRoomExpirationDelay('lobby', '2026-12-30T09:40:00.000Z', now))
      .toBe(10 * 60 * 1000)
    expect(getRoomExpirationDelay('playing', '2026-12-30T08:30:00.000Z', now))
      .toBe(90 * 60 * 1000)
  })

  it('returns zero for overdue rooms and no timer for terminal statuses', () => {
    expect(getRoomExpirationDelay('lobby', '2026-12-30T09:00:00.000Z', now)).toBe(0)
    expect(getRoomExpirationDelay('finished', 'invalid', now)).toBeNull()
    expect(getRoomExpirationDelay('closed', 'invalid', now)).toBeNull()
    expect(getRoomExpirationDelay('expired', 'invalid', now)).toBeNull()
  })
})

describe('online turn and optimistic locking helpers', () => {
  it('detects only the active playing seat and identifies stale commits', () => {
    const state = createInitialGameState(['Ala', 'Ola'])
    expect(isMyTurn(state, 0)).toBe(true)
    expect(isMyTurn(state, 1)).toBe(false)
    expect(isRoomCommitConflict({ ok: false, current_version: 4 })).toBe(true)
    expect(isRoomCommitConflict({ ok: true, current_version: 4 })).toBe(false)
  })
})

describe('online initial game state', () => {
  it('stores the selected starting player and keeps room seat order', () => {
    const players = Array.from({ length: 4 }, (_, seat_index) => ({
      id: `row-${seat_index}`,
      room_id: 'room',
      user_id: `user-${seat_index}`,
      name: `Gracz ${seat_index + 1}`,
      seat_index,
      joined_at: '',
    }))

    const state = createOnlineInitialGameState(players, () => 0.5, 3)

    expect(state.currentPlayerIndex).toBe(3)
    expect(state.startingPlayerName).toBe('Gracz 4')
  })

  it('uses the room seats, the rack size for the player count, and exactly two blanks', () => {
    const players = Array.from({ length: 3 }, (_, seat_index) => ({
      id: `row-${seat_index}`,
      room_id: 'room',
      user_id: `user-${seat_index}`,
      name: `Gracz ${seat_index + 1}`,
      seat_index,
      joined_at: '',
    }))
    const state = createOnlineInitialGameState(players)
    const allTiles = [...state.bag, ...state.players.flatMap((player) => player.rack)]

    expect(state.players.map((player) => player.id)).toEqual(players.map((player) => player.user_id))
    expect(state.players.map((player) => player.rack.filter(Boolean).length)).toEqual([7, 7, 7])
    expect(allTiles.filter((tile) => tile?.isBlank)).toHaveLength(2)
    expect(allTiles.filter((tile) => tile?.isBlank).every((tile) => tile?.points === 0)).toBe(true)

    const twoPlayerState = createOnlineInitialGameState(players.slice(0, 2))
    expect(twoPlayerState.players.map((player) => player.rack.filter(Boolean).length)).toEqual([14, 14])
  })
})
