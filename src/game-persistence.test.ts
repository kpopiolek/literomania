import { describe, expect, it } from 'vitest'
import { createInitialGameState } from './engine/setup.ts'
import {
  deserializeGameSave,
  readStoredGameSave,
  serializeGameSave,
  type GameSave,
  type GameStorage,
  writeStoredGameSave,
} from './game-persistence.ts'

function createSave(): GameSave {
  const gameState = createInitialGameState(['Gracz', 'Bot'], () => 0.5)
  const player = gameState.players[0]
  const centerSquare = gameState.board[7]?.[7]
  const tile = player?.rack[0]
  if (!player || !centerSquare || !tile) throw new Error('Expected a tile and board square.')
  const score = tile.points * 2
  player.rack[0] = null
  player.score = score
  centerSquare.tile = tile
  gameState.currentPlayerIndex = 1
  gameState.turn = 2
  gameState.history = [{
    kind: 'move',
    turn: 1,
    playerId: 'player-1',
    words: [{ word: tile.letter, score, cells: [{ row: 7, col: 7 }] }],
    totalScore: score,
  }]

  return {
    version: 3,
    gameState,
    gameMode: 'solo',
    botDifficulty: 'Regularny',
    dictionaryId: 'standard',
    lastMove: {
      playerId: 'player-1',
      cells: [{ row: 7, col: 7 }],
      words: [tile.letter],
      score,
    },
  }
}

describe('game save serialization', () => {
  it('keeps fourteen tiles in a Solo vs Bot save', () => {
    const initialState = createInitialGameState(['Gracz', 'Bot'])
    const save = createSave()

    expect(save.gameMode).toBe('solo')
    expect(initialState.players.map((player) =>
      player.rack.filter(Boolean).length,
    )).toEqual([14, 14])
  })

  it('restores a valid game snapshot without losing its state', () => {
    const save = createSave()
    const result = deserializeGameSave(serializeGameSave(save))

    expect(result).toEqual({ ok: true, save })
  })

  it('accepts earlier saves that predate synchronized last-action data', () => {
    const save = createSave()
    delete save.gameState.lastAction

    expect(deserializeGameSave(serializeGameSave(save))).toEqual({ ok: true, save })
  })

  it('restores a game with an exchange history entry', () => {
    const save = createSave()
    save.gameState.history.push({
      kind: 'exchange',
      turn: 2,
      playerId: 'player-2',
      tileCount: 3,
    })

    expect(deserializeGameSave(serializeGameSave(save))).toEqual({ ok: true, save })
  })

  it('rejects damaged JSON without throwing', () => {
    expect(() => deserializeGameSave('{"version":')).not.toThrow()
    expect(deserializeGameSave('{"version":')).toEqual({
      ok: false,
      reason: 'invalid-json',
    })
  })

  it('rejects unsupported versions and structurally invalid game state', () => {
    expect(deserializeGameSave(JSON.stringify({ ...createSave(), version: 2 }))).toEqual({
      ok: false,
      reason: 'unsupported-version',
    })

    const invalidSave = createSave()
    invalidSave.gameState.board.pop()
    expect(deserializeGameSave(JSON.stringify(invalidSave))).toEqual({
      ok: false,
      reason: 'invalid-schema',
    })
  })

  it.each([2, 3, 4])('round-trips a local game with %i players and its correct rack size', (count) => {
    const gameState = createInitialGameState(
      Array.from({ length: count }, (_, index) => `Gracz ${index + 1}`),
      Math.random,
      { includeBlanks: true },
    )
    gameState.status = 'finished'
    gameState.players[0].score = -3
    const save: GameSave = { ...createSave(), gameState, gameMode: 'two-player' }

    expect(gameState.players.every((player) =>
      player.rack.filter(Boolean).length === (count === 2 ? 14 : 7),
    )).toBe(true)
    expect(deserializeGameSave(serializeGameSave(save))).toEqual({ ok: true, save })
  })

  it('round-trips an unassigned rack blank and an assigned board blank in storage', () => {
    const records = new Map<string, string>()
    const storage: GameStorage = {
      getItem: (key) => records.get(key) ?? null,
      setItem: (key, value) => { records.set(key, value) },
      removeItem: (key) => { records.delete(key) },
    }
    const save = createSave()
    save.gameMode = 'two-player'
    save.gameState.players[0]!.rack[0] = {
      id: 'BLANK-RACK',
      letter: ' ',
      points: 0,
      isBlank: true,
    }
    save.gameState.board[8]![7]!.tile = {
      id: 'BLANK-BOARD',
      letter: 'Ł',
      points: 0,
      isBlank: true,
    }

    writeStoredGameSave(storage, 'game', save)

    expect(readStoredGameSave(storage, 'game')).toEqual({ ok: true, save })
  })

  it('rejects exchange histories larger than the active rack limit', () => {
    const save: GameSave = {
      ...createSave(),
      gameState: createInitialGameState(['Ala', 'Ola', 'Ewa']),
      gameMode: 'two-player',
    }
    save.gameState.history = [{
      kind: 'exchange',
      turn: 1,
      playerId: 'player-1',
      tileCount: 8,
    }]

    expect(deserializeGameSave(serializeGameSave(save))).toEqual({
      ok: false,
      reason: 'invalid-schema',
    })
  })

  it('writes and reads a localStorage-compatible record and discards older versions', () => {
    const records = new Map<string, string>()
    const storage: GameStorage = {
      getItem: (key) => records.get(key) ?? null,
      setItem: (key, value) => { records.set(key, value) },
      removeItem: (key) => { records.delete(key) },
    }
    const save = createSave()

    writeStoredGameSave(storage, 'game', save)
    expect(readStoredGameSave(storage, 'game')).toEqual({ ok: true, save })

    records.set('game', JSON.stringify({ ...save, version: 2 }))
    expect(readStoredGameSave(storage, 'game')).toEqual({
      ok: false,
      reason: 'unsupported-version',
    })
    expect(storage.getItem('game')).toBeNull()
  })
})
