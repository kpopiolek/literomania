import { describe, expect, it } from 'vitest'
import { createEmptyRack } from './config.ts'
import { analyzeMove, commitMove, exchangeTiles, passTurn } from './move.ts'
import { createInitialGameState } from './setup.ts'
import { createModeAwareDictionary, parseDictionary } from './dictionary.ts'
import type { GameState, Tile } from './types.ts'

function makeTile(id: string, letter: string, points = 1): Tile {
  return { id, letter, points, isBlank: false }
}

function makeBlank(id: string, letter = ' '): Tile {
  return { id, letter, points: 0, isBlank: true }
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
  it('keeps a random starting player and rotates subsequent turns in order', () => {
    const state = createInitialGameState(
      ['Ala', 'Ola', 'Ewa'],
      () => 0.5,
      { startingPlayerIndex: 2 },
    )

    expect(state.currentPlayerIndex).toBe(2)
    const nextTurn = passTurn(state)
    expect(nextTurn.currentPlayerIndex).toBe(0)
    expect(nextTurn.lastAction).toEqual({
      kind: 'pass',
      playerId: 'player-3',
      cells: [],
      words: [],
      score: 0,
    })
    const thirdTurn = passTurn(nextTurn)
    expect(thirdTurn.currentPlayerIndex).toBe(1)
  })
  it('accepts rack index 15 and rejects rack index 16', () => {
    const state = makeState([makeTile('a', 'A')])
    state.players[0].rack[15] = makeTile('b', 'B')

    expect(analyzeMove(state, [
      { row: 7, col: 7, rackIndex: 15 },
    ])).toMatchObject({
      ok: false,
      code: 'FIRST_MOVE_TOO_SHORT',
    })

    expect(analyzeMove(state, [
      { row: 7, col: 7, rackIndex: 16 },
    ])).toMatchObject({
      ok: false,
      code: 'INVALID_RACK_INDEX',
      message: 'Indeks stojaka musi być liczbą od 0 do 15.',
    })
  })

  describe('tile exchange', () => {
    it.each([2, 3, 4])('exchanges every tile in a %i-player rack without changing its size', (playerCount) => {
      const state = createInitialGameState(
        Array.from({ length: playerCount }, (_, index) => `Gracz ${index + 1}`),
      )
      const expectedRackSize = playerCount === 2 ? 14 : 7
      const indexes = state.players[0].rack.flatMap((tile, index) =>
        tile ? [index] : [],
      )

      const nextState = exchangeTiles(state, indexes, () => 0)

      expect(indexes).toHaveLength(expectedRackSize)
      expect(nextState.players[0].rack.filter(Boolean)).toHaveLength(expectedRackSize)
      expect(nextState.history.at(-1)).toMatchObject({
        kind: 'exchange',
        tileCount: expectedRackSize,
      })
      expect(nextState.lastAction).toMatchObject({
        kind: 'exchange',
        playerId: 'player-1',
        score: 0,
      })
    })

    it('draws the selected count, replaces those slots, preserves other slots, and passes the turn', () => {
      const state = createInitialGameState(['Ala', 'Ola'], () => 0.5)
      const rack = state.players[0].rack
      const firstReturnedTile = rack[1]
      const secondReturnedTile = rack[5]
      if (!firstReturnedTile || !secondReturnedTile) throw new Error('Expected occupied slots.')
      const returnedTiles = [firstReturnedTile, secondReturnedTile]
      const bag = [makeTile('new-1', 'X'), makeTile('new-2', 'Y'), makeTile('new-3', 'Z')]
      state.bag = bag
      const originalRack = [...rack]
      const originalState = structuredClone(state)

      const nextState = exchangeTiles(state, [1, 5], () => 0)

      expect(nextState.players[0].rack[1]).toBe(bag[0])
      expect(nextState.players[0].rack[5]).toBe(bag[1])
      originalRack.forEach((tile, index) => {
        if (index !== 1 && index !== 5) {
          expect(nextState.players[0].rack[index]).toBe(tile)
        }
      })
      expect(nextState.bag).toHaveLength(bag.length)
      expect(nextState.bag).not.toEqual([...bag.slice(2), ...returnedTiles])
      expect(nextState.bag.map(({ id }) => id).sort()).toEqual(
        [...bag.slice(2), ...returnedTiles].map((tile) => tile.id).sort(),
      )
      expect(nextState.currentPlayerIndex).toBe(1)
      expect(nextState.turn).toBe(state.turn + 1)
      expect(nextState.consecutivePasses).toBe(1)
      expect(nextState.history.at(-1)).toEqual({
        kind: 'exchange',
        turn: state.turn,
        playerId: state.players[0].id,
        tileCount: 2,
      })
      expect(state).toEqual(originalState)
    })

    it('limits exchange count to the smaller of the bag and occupied rack', () => {
      const state = createInitialGameState(['Ala', 'Ola'], () => 0.5)
      state.bag = [makeTile('bag-only', 'X')]
      expect(() => exchangeTiles(state, [0, 1])).toThrow(RangeError)

      state.bag = Array.from({ length: 5 }, (_, index) =>
        makeTile(`unique-bag-${index}`, 'Z'),
      )
      const rack = createEmptyRack()
      rack[4] = makeTile('only-rack-tile', 'Y')
      state.players[0].rack = rack
      expect(() => exchangeTiles(state, [4, 5])).toThrow(RangeError)
      expect(exchangeTiles(state, [4]).players[0].rack[4]).not.toBeNull()
    })

    it('rejects duplicate and empty rack slots', () => {
      const state = createInitialGameState(['Ala', 'Ola'], () => 0.5)
      expect(() => exchangeTiles(state, [0, 0])).toThrow(RangeError)
      expect(() => exchangeTiles(state, [7])).toThrow(RangeError)
    })
  })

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

  it('keeps accepting words when no dictionary is provided', () => {
    const state = makeState([makeTile('a', 'A'), makeTile('b', 'B')])

    expect(analyzeMove(state, [
      { row: 7, col: 6, rackIndex: 0 },
      { row: 7, col: 7, rackIndex: 1 },
    ])).toMatchObject({ ok: true })
  })

  it('checks dictionary entries case-insensitively with Polish letters', () => {
    const state = makeState([
      makeTile('a', 'ą'),
      makeTile('b', 'ł'),
      makeTile('c', 'ó'),
      makeTile('d', 'ż'),
    ])
    const dictionary = new Set(['ĄŁÓŻ'])

    expect(analyzeMove(state, [
      { row: 7, col: 5, rackIndex: 0 },
      { row: 7, col: 6, rackIndex: 1 },
      { row: 7, col: 7, rackIndex: 2 },
      { row: 7, col: 8, rackIndex: 3 },
    ], { dictionary })).toMatchObject({ ok: true })
  })

  it('requires a blank letter, validates the assigned word, and scores the blank as zero', () => {
    const state = makeState([makeTile('a', 'A'), makeBlank('blank')])

    expect(analyzeMove(state, [
      { row: 7, col: 6, rackIndex: 0 },
      { row: 7, col: 7, rackIndex: 1 },
    ])).toMatchObject({ ok: false, code: 'BLANK_NOT_ASSIGNED' })

    state.players[0].rack[1] = makeBlank('blank', 'B')
    const result = analyzeMove(state, [
      { row: 7, col: 6, rackIndex: 0 },
      { row: 7, col: 7, rackIndex: 1 },
    ], { dictionary: new Set(['AB']) })

    expect(result).toMatchObject({
      ok: true,
      proposal: { words: [{ word: 'AB', score: 2 }], totalScore: 2 },
    })
    if (!result.ok) return
    expect(result.proposal.placements.find(({ tile }) => tile.isBlank)?.tile).toEqual(
      makeBlank('blank', 'B'),
    )
    expect(analyzeMove(state, [
      { row: 7, col: 6, rackIndex: 0 },
      { row: 7, col: 7, rackIndex: 1 },
    ], { dictionary: new Set(['AC']) })).toMatchObject({
      ok: false,
      code: 'UNKNOWN_WORD',
      invalidWords: ['AB'],
    })
  })

  it.each([
    { row: 3, col: 7, bonus: '2L' },
    { row: 1, col: 5, bonus: '3L' },
  ] as const)('keeps a blank at $bonus worth zero points', ({ row, col }) => {
    const state = makeState([makeBlank('blank', 'B')])
    placeExistingTile(state, row, col + 1, makeTile('existing', 'A'))
    const result = analyzeMove(state, [{ row, col, rackIndex: 0 }])

    expect(result).toMatchObject({
      ok: true,
      proposal: { words: [{ word: 'BA', score: 1 }], totalScore: 1 },
    })
  })

  it.each([
    { row: 7, col: 7, score: 2, word: 'AB' },
    { row: 0, col: 0, score: 3, word: 'BA' },
  ])('applies the word premium around a zero-point blank', ({ row, col, score, word }) => {
    const state = makeState([makeBlank('blank', 'B')])
    placeExistingTile(state, row, col === 0 ? 1 : col - 1, makeTile('existing', 'A'))
    const result = analyzeMove(state, [{ row, col, rackIndex: 0 }])

    expect(result).toMatchObject({
      ok: true,
      proposal: { words: [{ word, score }], totalScore: score },
    })
  })

  it('rejects words missing from the provided dictionary', () => {
    const state = makeState([makeTile('a', 'A'), makeTile('b', 'B')])

    expect(analyzeMove(state, [
      { row: 7, col: 6, rackIndex: 0 },
      { row: 7, col: 7, rackIndex: 1 },
    ], { dictionary: new Set(['CD']) })).toMatchObject({
      ok: false,
      code: 'UNKNOWN_WORD',
      invalidWords: ['AB'],
    })
  })

  it('accepts common and extended words according to the selected dictionary mode', () => {
    const state = makeState([makeTile('a', 'A'), makeTile('b', 'B')])
    const dictionary = createModeAwareDictionary(
      parseDictionary('AB'),
      parseDictionary('CD'),
    )

    expect(analyzeMove(state, [
      { row: 7, col: 6, rackIndex: 0 },
      { row: 7, col: 7, rackIndex: 1 },
    ], { dictionary, mode: 'casual' })).toMatchObject({ ok: true })

    const extendedState = makeState([makeTile('c', 'C'), makeTile('d', 'D')])
    expect(analyzeMove(extendedState, [
      { row: 7, col: 6, rackIndex: 0 },
      { row: 7, col: 7, rackIndex: 1 },
    ], { dictionary, mode: 'casual' })).toMatchObject({
      ok: false,
      code: 'UNKNOWN_WORD',
      invalidWords: ['CD'],
    })
    expect(analyzeMove(extendedState, [
      { row: 7, col: 6, rackIndex: 0 },
      { row: 7, col: 7, rackIndex: 1 },
    ], { dictionary, mode: 'full' })).toMatchObject({ ok: true })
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

  it.each([
    { row: 3, col: 7, neighbor: { row: 3, col: 8 } },
    { row: 7, col: 3, neighbor: { row: 8, col: 3 } },
    { row: 11, col: 7, neighbor: { row: 11, col: 8 } },
    { row: 7, col: 11, neighbor: { row: 8, col: 11 } },
  ])('applies only the 2L premium at ($row, $col)', ({ row, col, neighbor }) => {
    const state = makeState([makeTile('new', 'E', 5)])
    placeExistingTile(state, neighbor.row, neighbor.col, makeTile('old', 'A'))

    const result = analyzeMove(state, [{ row, col, rackIndex: 0 }])

    expect(result.ok).toBe(true)
    if (!result.ok) return
    expect(result.proposal.words).toHaveLength(1)
    expect(result.proposal.words[0].score).toBe(11)
    expect(result.proposal.totalScore).toBe(11)
  })

  it('applies a newly covered word premium to every word formed at a crossing', () => {
    const state = makeState([makeTile('new', 'E', 5)])
    placeExistingTile(state, 0, 1, makeTile('vertical', 'A'))
    placeExistingTile(state, 1, 0, makeTile('horizontal', 'B'))

    const result = analyzeMove(state, [{ row: 1, col: 1, rackIndex: 0 }])

    expect(result.ok).toBe(true)
    if (!result.ok) return
    expect(result.proposal.words.map(({ score }) => score)).toEqual([12, 12])
    expect(result.proposal.totalScore).toBe(24)
  })

  it.each([
    { bonuses: ['2W', '2W'], multiplier: 2 },
    { bonuses: ['3W', '3W'], multiplier: 3 },
    { bonuses: ['2W', '3W'], multiplier: 3 },
  ] as const)(
    'uses only the highest word premium for $bonuses',
    ({ bonuses, multiplier }) => {
      const state = makeState([
        makeTile('a', 'A'),
        makeTile('b', 'A'),
        makeTile('c', 'A'),
      ])
      state.board[7]![6]!.bonus = bonuses[0]
      state.board[7]![7]!.bonus = null
      state.board[7]![8]!.bonus = bonuses[1]

      const result = analyzeMove(state, [
        { row: 7, col: 6, rackIndex: 0 },
        { row: 7, col: 7, rackIndex: 1 },
        { row: 7, col: 8, rackIndex: 2 },
      ])

      expect(result.ok).toBe(true)
      if (!result.ok) return
      expect(result.proposal.words[0].score).toBe(3 * multiplier)
    },
  )

  it('combines multiple letter premiums with the highest word premium', () => {
    const state = makeState([
      makeTile('a', 'A', 2),
      makeTile('b', 'A', 3),
      makeTile('c', 'A', 4),
    ])
    state.board[7]![6]!.bonus = '3L'
    state.board[7]![7]!.bonus = '2L'
    state.board[7]![8]!.bonus = '2W'

    const result = analyzeMove(state, [
      { row: 7, col: 6, rackIndex: 0 },
      { row: 7, col: 7, rackIndex: 1 },
      { row: 7, col: 8, rackIndex: 2 },
    ])

    expect(result.ok).toBe(true)
    if (!result.ok) return
    expect(result.proposal.words[0].score).toBe((2 * 3 + 3 * 2 + 4) * 2)
  })

  it('commits placements and score without mutating the previous state', () => {
    const state = makeState([makeTile('a', 'A'), makeTile('b', 'B')])
    state.bag = [makeTile('c', 'C')]
    state.consecutivePasses = 2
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
    expect(nextState.consecutivePasses).toBe(0)
    expect(nextState.history).toEqual([{
      kind: 'move',
      turn: state.turn,
      playerId: state.players[0].id,
      words: result.proposal.words,
      totalScore: result.proposal.totalScore,
    }])
    expect(nextState.lastAction).toEqual({
      kind: 'move',
      playerId: state.players[0].id,
      cells: [{ row: 7, col: 6 }, { row: 7, col: 7 }],
      words: result.proposal.words.map(({ word }) => word),
      score: result.proposal.totalScore,
    })
  })

  it('finishes after the last tile is played with an empty bag and assigns the highest scorer', () => {
    const state = makeState([makeTile('a', 'A')])
    state.players[0].score = 4
    state.players[1].score = 1
    placeExistingTile(state, 7, 7, makeTile('old', 'B'))
    const result = analyzeMove(state, [{ row: 7, col: 8, rackIndex: 0 }])

    expect(result.ok).toBe(true)
    if (!result.ok) return
    const nextState = commitMove(state, result.proposal)

    expect(nextState.status).toBe('finished')
    expect(nextState.players[0].rack.every((tile) => tile === null)).toBe(true)
    expect(nextState.bag).toEqual([])
    expect(nextState.winnerIds).toEqual([state.players[0].id])
    expect(nextState.history[0]).toMatchObject({
      kind: 'move',
      playerId: state.players[0].id,
    })
  })

  it('finishes after two full rounds of passes, records each pass, and supports a tie', () => {
    const state = createInitialGameState(['Ala', 'Ola'], () => 0)
    state.players[0].score = 5
    state.players[1].score = 5
    state.players.forEach((player) => { player.rack = createEmptyRack() })
    const previousState = structuredClone(state)

    let nextState = state
    for (let index = 0; index < 4; index += 1) {
      nextState = passTurn(nextState)
    }

    expect(state).toEqual(previousState)
    expect(nextState.status).toBe('finished')
    expect(nextState.consecutivePasses).toBe(4)
    expect(nextState.currentPlayerIndex).toBe(0)
    expect(nextState.turn).toBe(state.turn + 4)
    expect(nextState.history).toEqual([
      { kind: 'pass', turn: 1, playerId: state.players[0].id },
      { kind: 'pass', turn: 2, playerId: state.players[1].id },
      { kind: 'pass', turn: 3, playerId: state.players[0].id },
      { kind: 'pass', turn: 4, playerId: state.players[1].id },
    ])
    expect(nextState.winnerIds).toEqual(state.players.map((player) => player.id))
  })

  it.each([3, 4])('rotates through %i players for two complete scoreless rounds', (playerCount) => {
    const names = Array.from({ length: playerCount }, (_, index) => `Gracz ${index + 1}`)
    let state = createInitialGameState(names)
    state.players.forEach((player) => { player.rack = createEmptyRack() })
    const expectedPlayerIds = [...state.players, ...state.players]
      .map((player) => player.id)

    for (let turn = 0; turn < playerCount * 2; turn += 1) {
      state = passTurn(state)
    }

    expect(state.status).toBe('finished')
    expect(state.history.map((entry) => entry.playerId)).toEqual(expectedPlayerIds)
    expect(state.currentPlayerIndex).toBe(0)
    expect(state.winnerIds).toEqual(state.players.map((player) => player.id))
  })

  it.each([
    { playerCount: 2, rackPoints: [5], bonus: 5 },
    { playerCount: 3, rackPoints: [2, 3], bonus: 3 },
    { playerCount: 4, rackPoints: [2, 3, 4], bonus: 3 },
  ])('deducts racks and awards the rounded rival average in a $playerCount-player game', ({
    playerCount,
    rackPoints,
    bonus,
  }) => {
    const state = createInitialGameState(
      Array.from({ length: playerCount }, (_, index) => `Gracz ${index + 1}`),
    )
    state.players.forEach((player, index) => {
      const rack = createEmptyRack()
      if (index === 0) rack[0] = makeTile('finish', 'A')
      else rack[0] = makeTile(`left-${index}`, 'C', rackPoints[index - 1]!)
      if (playerCount === 4 && index === 3) rack[1] = makeBlank('left-blank')
      player.rack = rack
      player.score = 10 + index * 10
    })
    state.bag = []
    placeExistingTile(state, 7, 7, makeTile('board', 'B'))

    const result = analyzeMove(state, [{ row: 7, col: 8, rackIndex: 0 }])
    expect(result.ok).toBe(true)
    if (!result.ok) return

    const nextState = commitMove(state, result.proposal)

    expect(nextState.status).toBe('finished')
    expect(nextState.players[0]?.score).toBe(10 + result.proposal.totalScore + bonus)
    expect(nextState.players.slice(1).map((player) => player.score)).toEqual(
      rackPoints.map((points, index) => 10 + (index + 1) * 10 - points),
    )
  })

  it('deducts each rack after four-player scoreless rounds and retains tied winners', () => {
    let state = createInitialGameState(['A', 'B', 'C', 'D'])
    const rackValues = [1, 2, 3, 4]
    state.players.forEach((player, index) => {
      const rack = createEmptyRack()
      rack[0] = makeTile(`rack-${index}`, 'A', rackValues[index]!)
      player.rack = rack
      player.score = 10 + rackValues[index]!
    })

    for (let turn = 0; turn < 8; turn += 1) state = passTurn(state)

    expect(state.players.map((player) => player.score)).toEqual([10, 10, 10, 10])
    expect(state.winnerIds).toEqual(state.players.map((player) => player.id))
  })

  it('does not count a blank against rack points at game end', () => {
    const state = createInitialGameState(['Ala', 'Ola'])
    const firstRack = createEmptyRack()
    const secondRack = createEmptyRack()
    firstRack[0] = { ...makeBlank('blank'), points: 9 }
    secondRack[0] = makeTile('rack-tile', 'A', 3)
    state.players[0].rack = firstRack
    state.players[1].rack = secondRack
    state.consecutivePasses = 3

    const nextState = passTurn(state)

    expect(nextState.status).toBe('finished')
    expect(nextState.players.map((player) => player.score)).toEqual([0, -3])
  })

  it('counts tile exchanges as scoreless turns toward the end condition', () => {
    let state = createInitialGameState(['Ala', 'Ola'])
    for (let turn = 0; turn < 3; turn += 1) state = passTurn(state)

    state = exchangeTiles(state, [0], () => 0)

    expect(state.status).toBe('finished')
    expect(state.consecutivePasses).toBe(4)
    expect(state.history.at(-1)).toMatchObject({
      kind: 'exchange',
      playerId: 'player-2',
    })
    expect(state.players.every((player) =>
      player.score === -player.rack.reduce((total, tile) => total + (tile?.points ?? 0), 0),
    )).toBe(true)
  })

  it('leaves a finished game unchanged for pass and move commits', () => {
    const state = makeState([makeTile('a', 'A'), makeTile('b', 'B')])
    const result = analyzeMove(state, [
      { row: 7, col: 6, rackIndex: 0 },
      { row: 7, col: 7, rackIndex: 1 },
    ])
    expect(result.ok).toBe(true)
    if (!result.ok) return

    const finishedState = { ...state, status: 'finished' as const }

    expect(passTurn(finishedState)).toBe(finishedState)
    expect(commitMove(finishedState, result.proposal)).toBe(finishedState)
  })
})
