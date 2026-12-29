import { describe, expect, it } from 'vitest'
import { createInitialGameState } from './engine/setup.ts'
import {
  deserializeGameSave,
  serializeGameSave,
  type GameSave,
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
    version: 1,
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
  it('restores a valid game snapshot without losing its state', () => {
    const save = createSave()
    const result = deserializeGameSave(serializeGameSave(save))

    expect(result).toEqual({ ok: true, save })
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
})
