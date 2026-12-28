import { describe, expect, it, vi } from 'vitest'
import { findBotMove } from './bot.ts'
import { createEmptyRack } from './config.ts'
import { createInitialGameState } from './setup.ts'
import type { GameState, Tile } from './types.ts'

function makeTile(id: string, letter: string, points = 1, isBlank = false): Tile {
  return { id, letter, points, isBlank }
}

function makeState(tiles: Tile[]): GameState {
  const state = createInitialGameState(['Ala', 'Bot'], () => 0)
  const rack = createEmptyRack()
  tiles.forEach((tile, index) => {
    rack[index] = tile
  })
  state.players[0].rack = rack
  state.bag = []
  return state
}

describe('bot move search', () => {
  it('finds a first word through the center', async () => {
    const state = makeState([makeTile('a', 'A'), makeTile('b', 'B')])
    const result = await findBotMove(state, {
      dictionary: new Set(['AB']),
    })

    expect(result.kind).toBe('move')
    if (result.kind !== 'move') return
    expect(result.proposal.words.map(({ word }) => word)).toContain('AB')
    expect(result.proposal.placements).toEqual(
      expect.arrayContaining([expect.objectContaining({ row: 7, col: 7 })]),
    )
  })

  it('adds a word connected to existing tiles', async () => {
    const state = makeState([makeTile('k', 'K'), makeTile('o', 'O')])
    state.board[7][7].tile = makeTile('t', 'T')
    const result = await findBotMove(state, {
      dictionary: new Set(['KOT']),
    })

    expect(result.kind).toBe('move')
    if (result.kind !== 'move') return
    expect(result.proposal.words.map(({ word }) => word)).toContain('KOT')
    expect(result.proposal.placements.every(({ row, col }) => row === 7 || col === 7)).toBe(true)
  })

  it('validates words formed at a crossing', async () => {
    const state = makeState([makeTile('b', 'B')])
    state.board[7][7].tile = makeTile('a', 'A')
    state.board[6][8].tile = makeTile('c', 'C')
    const result = await findBotMove(state, {
      dictionary: new Set(['AB', 'CB']),
    })

    expect(result.kind).toBe('move')
    if (result.kind !== 'move') return
    expect(result.proposal.words.map(({ word }) => word)).toEqual(
      expect.arrayContaining(['AB', 'CB']),
    )
  })

  it('returns pass when no legal dictionary move exists', async () => {
    const state = makeState([])
    const result = await findBotMove(state, {
      dictionary: new Set(['AB']),
    })

    expect(result).toMatchObject({ kind: 'pass', reason: 'no-move' })
  })

  it('prefers a longer word over a two-letter word while tiles remain in the bag', async () => {
    const state = makeState([
      makeTile('a', 'A', 2),
      makeTile('b', 'B'),
      makeTile('c', 'C'),
      makeTile('d', 'D'),
      makeTile('e', 'E'),
    ])
    state.bag = [makeTile('bag', 'F')]
    const result = await findBotMove(state, {
      dictionary: new Set(['AB', 'CDE']),
    })

    expect(result.kind).toBe('move')
    if (result.kind !== 'move') return
    expect(result.proposal.words.map(({ word }) => word)).toContain('CDE')
  })

  it('keeps a two-letter move available when it is the only legal move', async () => {
    const state = makeState([makeTile('a', 'A'), makeTile('b', 'B')])
    state.bag = [makeTile('bag', 'C')]
    const result = await findBotMove(state, {
      dictionary: new Set(['AB']),
    })

    expect(result.kind).toBe('move')
    if (result.kind !== 'move') return
    expect(result.proposal.words.map(({ word }) => word)).toContain('AB')
  })

  it('does not penalize two-letter words after the bag is empty', async () => {
    const state = makeState([
      makeTile('a', 'A', 2),
      makeTile('b', 'B'),
      makeTile('c', 'C'),
      makeTile('d', 'D'),
      makeTile('e', 'E'),
    ])
    const result = await findBotMove(state, {
      dictionary: new Set(['AB', 'CDE']),
    })

    expect(result.kind).toBe('move')
    if (result.kind !== 'move') return
    expect(result.proposal.words.map(({ word }) => word)).toContain('AB')
  })

  it('finds a word from late slots in a full rack with difficult Polish letters', async () => {
    const state = makeState([])
    const rack = createEmptyRack()
    const letters = [
      ...'ĄBCĆĘFGŹŁÓJH'.split(''),
      'J',
      'Ó',
    ]
    letters.forEach((letter, index) => {
      const rackIndex = index < 7 ? index : index + 1
      rack[rackIndex] = makeTile(`full-${index}`, letter)
    })
    state.players[0].rack = rack

    const result = await findBotMove(state, {
      dictionary: new Set(['HÓJ']),
      strategy: 'casual',
    })

    expect(result.kind).toBe('move')
    if (result.kind !== 'move') return
    expect(result.proposal.words.map(({ word }) => word)).toContain('HÓJ')
  })

  it('respects the candidate limit and can play a blank as a zero-point letter', async () => {
    const state = makeState([
      makeTile('blank', ' ', 0, true),
      makeTile('b', 'B'),
    ])
    const limited = await findBotMove(state, {
      dictionary: new Set(['AB']),
      maxCandidates: 1,
      timeBudgetMs: 1000,
    })
    expect(limited.candidatesEvaluated).toBeLessThanOrEqual(1)

    const withRoom = await findBotMove(state, {
      dictionary: new Set(['AB']),
      maxCandidates: 4000,
      timeBudgetMs: 1000,
    })
    expect(withRoom.kind).toBe('move')
    expect(state.players[0].rack[0]).toMatchObject({ letter: ' ', points: 0 })
    if (withRoom.kind !== 'move') return
    expect(withRoom.proposal.placements.find(({ rackIndex }) => rackIndex === 0)?.tile).toMatchObject({
      letter: 'A',
      points: 0,
      isBlank: true,
    })
  })

  it('stops when its time budget expires', async () => {
    let currentTime = 0
    const now = vi.spyOn(performance, 'now').mockImplementation(() => {
      const time = currentTime
      currentTime += 2
      return time
    })

    try {
      const result = await findBotMove(makeState([makeTile('a', 'A')]), {
        dictionary: new Set(['AA']),
        timeBudgetMs: 1,
      })
      expect(result).toMatchObject({
        kind: 'pass',
        reason: 'time-limit',
        candidatesEvaluated: 0,
      })
    } finally {
      now.mockRestore()
    }
  })
})
