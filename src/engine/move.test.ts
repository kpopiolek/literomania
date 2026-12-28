import { describe, expect, it } from 'vitest'
import { createEmptyRack } from './config.ts'
import { analyzeMove, commitMove } from './move.ts'
import { createInitialGameState } from './setup.ts'
import type { GameState, Tile } from './types.ts'

function makeTile(id: string, letter: string, points = 1): Tile {
  return { id, letter, points, isBlank: false }
}

function makeState(tiles: Tile[]): GameState {
  const state = createInitialGameState(['Ala', 'Ola'], () => 0)
  const rack = createEmptyRack()
  tiles.forEach((tile, index) => {
    rack[index] = tile
  })
  state.players[0].rack = rack
  state.bag = []
  return state
}

function placeExistingTile(
  state: GameState,
  row: number,
  col: number,
  tile: Tile,
): void {
  state.board[row][col].tile = tile
}

describe('move analysis', () => {
  it('accepts a first word through the center and applies its double-word bonus', () => {
    const state = makeState([makeTile('a', 'A'), makeTile('b', 'B')])
    const result = analyzeMove(state, [
      { row: 7, col: 6, rackIndex: 0 },
      { row: 7, col: 7, rackIndex: 1 },
    ])

    expect(result.ok).toBe(true)
    if (!result.ok) return
    expect(result.proposal.words).toEqual([
      { word: 'AB', score: 4, cells: [{ row: 7, col: 6 }, { row: 7, col: 7 }] },
    ])
    expect(result.proposal.totalScore).toBe(4)
  })

  it('rejects a first word that misses the center or contains only one letter', () => {
    const state = makeState([makeTile('a', 'A'), makeTile('b', 'B')])

    expect(analyzeMove(state, [
      { row: 7, col: 5, rackIndex: 0 },
      { row: 7, col: 6, rackIndex: 1 },
    ])).toMatchObject({ ok: false, code: 'FIRST_MOVE_MUST_COVER_CENTER' })
    expect(analyzeMove(state, [{ row: 7, col: 7, rackIndex: 0 }])).toMatchObject({
      ok: false,
      code: 'FIRST_MOVE_TOO_SHORT',
    })
  })

  it('rejects gaps, diagonal placements, occupied squares, and disconnected moves', () => {
    const tiles = [makeTile('a', 'A'), makeTile('b', 'B'), makeTile('c', 'C')]
    const gapState = makeState(tiles)
    expect(analyzeMove(gapState, [
      { row: 7, col: 7, rackIndex: 0 },
      { row: 7, col: 9, rackIndex: 1 },
    ])).toMatchObject({ ok: false, code: 'GAP_IN_WORD' })

    const diagonalState = makeState(tiles)
    expect(analyzeMove(diagonalState, [
      { row: 7, col: 7, rackIndex: 0 },
      { row: 8, col: 8, rackIndex: 1 },
    ])).toMatchObject({ ok: false, code: 'NOT_IN_LINE' })

    const occupiedState = makeState(tiles)
    placeExistingTile(occupiedState, 7, 7, makeTile('old', 'O'))
    expect(analyzeMove(occupiedState, [{ row: 7, col: 7, rackIndex: 0 }])).toMatchObject({
      ok: false,
      code: 'OCCUPIED_SQUARE',
    })

    const disconnectedState = makeState(tiles)
    placeExistingTile(disconnectedState, 0, 0, makeTile('old', 'O'))
    expect(analyzeMove(disconnectedState, [{ row: 7, col: 7, rackIndex: 0 }])).toMatchObject({
      ok: false,
      code: 'NOT_CONNECTED',
    })
  })

  it('scores the main word and each word formed at a crossing', () => {
    const state = makeState([makeTile('a', 'A'), makeTile('e', 'E')])
    placeExistingTile(state, 7, 4, makeTile('b', 'B'))
    placeExistingTile(state, 6, 3, makeTile('c', 'C'))
    placeExistingTile(state, 8, 5, makeTile('d', 'D'))

    const result = analyzeMove(state, [
      { row: 7, col: 3, rackIndex: 0 },
      { row: 7, col: 5, rackIndex: 1 },
    ])

    expect(result.ok).toBe(true)
    if (!result.ok) return
    expect(result.proposal.words.map(({ word, score }) => ({ word, score }))).toEqual([
      { word: 'ABE', score: 4 },
      { word: 'CA', score: 3 },
      { word: 'ED', score: 2 },
    ])
    expect(result.proposal.totalScore).toBe(9)
  })

  it('does not reapply a premium beneath an existing tile', () => {
    const state = makeState([makeTile('e', 'E')])
    placeExistingTile(state, 7, 7, makeTile('old', 'A', 5))

    const result = analyzeMove(state, [{ row: 7, col: 8, rackIndex: 0 }])

    expect(result.ok).toBe(true)
    if (!result.ok) return
    expect(result.proposal.totalScore).toBe(6)
  })

  it('multiplies word premiums applied to the same word', () => {
    const tiles = Array.from({ length: 8 }, (_, index) =>
      makeTile(`tile-${index}`, 'A'),
    )
    const state = makeState(tiles)
    const placements = tiles.map((_, index) => ({
      row: index,
      col: 7,
      rackIndex: index,
    }))

    const result = analyzeMove(state, placements)

    expect(result.ok).toBe(true)
    if (!result.ok) return
    expect(result.proposal.words[0].score).toBe(54)
  })

  it('commits placements and score without mutating the previous state', () => {
    const state = makeState([makeTile('a', 'A'), makeTile('b', 'B')])
    state.bag = [makeTile('c', 'C')]
    const result = analyzeMove(state, [
      { row: 7, col: 6, rackIndex: 0 },
      { row: 7, col: 7, rackIndex: 1 },
    ])
    expect(result.ok).toBe(true)
    if (!result.ok) return

    const previousState = structuredClone(state)
    const nextState = commitMove(state, result.proposal)

    expect(state).toEqual(previousState)
    expect(nextState.board[7][6].tile).toEqual(makeTile('a', 'A'))
    expect(nextState.players[0].score).toBe(4)
    expect(nextState.players[0].rack[0]).toEqual(makeTile('c', 'C'))
    expect(nextState.players[0].rack[1]).toBeNull()
    expect(nextState.bag).toEqual([])
    expect(nextState.currentPlayerIndex).toBe(1)
    expect(nextState.turn).toBe(state.turn + 1)
  })
})
