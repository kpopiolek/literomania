import { describe, expect, it, vi } from 'vitest'
import { BOT_DIFFICULTIES, findBotMove } from './bot.ts'
import { createEmptyRack } from './config.ts'
import { commitMove, passTurn } from './move.ts'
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
  it('selects legal proposals within each configured difficulty range', async () => {
    const letters = 'ABCDEFG'.split('')
    const state = makeState(
      letters.map((letter, index) => makeTile(letter, letter, index + 1)),
    )
    const dictionary = new Set(
      letters.flatMap((letter, index) =>
        letters.slice(index + 1).map((nextLetter) => letter + nextLetter),
      ),
    )
    const expectedRanges = [
      [0.3, 0.5],
      [0.5, 0.65],
      [0.65, 0.75],
      [0.75, 0.95],
      [0.95, 1],
    ] as const

    for (const [index, difficulty] of BOT_DIFFICULTIES.entries()) {
      const result = await findBotMove(state, {
        dictionary,
        difficulty,
        random: () => 0,
        maxCandidates: 6000,
        timeBudgetMs: 1000,
      })

      expect(result.kind).toBe('move')
      if (result.kind !== 'move') continue
      const ratio = result.proposal.totalScore / 26
      expect(ratio).toBeGreaterThanOrEqual(expectedRanges[index][0])
      expect(ratio).toBeLessThanOrEqual(expectedRanges[index][1])
    }
  })

  it('chooses the nearest legal score when a difficulty range is empty', async () => {
    const state = makeState([
      makeTile('a', 'A', 1),
      makeTile('b', 'B', 3),
      makeTile('c', 'C', 2),
      makeTile('d', 'D', 3),
    ])
    const result = await findBotMove(state, {
      dictionary: new Set(['AB', 'CD']),
      difficulty: 'Przeciętny',
      random: () => 0,
    })

    expect(result.kind).toBe('move')
    if (result.kind !== 'move') return
    expect(result.proposal.totalScore).toBe(8)
  })

  it('can return the top-scoring proposal regardless of difficulty', async () => {
    const state = makeState([
      makeTile('a', 'A', 1),
      makeTile('b', 'B', 3),
      makeTile('c', 'C', 2),
      makeTile('d', 'D', 3),
    ])
    const result = await findBotMove(state, {
      dictionary: new Set(['AB', 'CD']),
      difficulty: 'Przeciętny',
      bestScoreOnly: true,
    })

    expect(result.kind).toBe('move')
    if (result.kind !== 'move') return
    expect(result.proposal.totalScore).toBe(10)
  })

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
      makeTile('b', 'B', 2),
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

  it('searches a crowded board with a full rack without timing out', async () => {
    const state = makeState(
      Array.from({ length: 14 }, (_, index) => makeTile(`rack-${index}`, 'A')),
    )
    for (let row = 5; row <= 9; row += 1) {
      for (let col = 5; col <= 9; col += 1) {
        state.board[row][col].tile = makeTile(`board-${row}-${col}`, 'A')
      }
    }
    const dictionary = new Set(
      Array.from({ length: 14 }, (_, index) => 'A'.repeat(index + 2)),
    )
    const result = await findBotMove(state, {
      dictionary,
      strategy: 'strong',
      timeBudgetMs: 1000,
    })

    expect(result.kind).toBe('move')
    if (result.kind !== 'move') return
    expect(result.proposal.words.some(({ word }) => word.length >= 4)).toBe(true)
  })

  it('keeps finding long moves in a twelve-turn bot-versus-pass game', async () => {
    const state = createInitialGameState(['Bot', 'Pass'], () => 0)
    const makeRack = (prefix: string) => {
      const rack = createEmptyRack()
      for (let index = 0; index < 14; index += 1) {
        const rackIndex = index < 7 ? index : index + 1
        rack[rackIndex] = makeTile(`${prefix}-${index}`, 'A')
      }
      return rack
    }
    state.players[0].rack = makeRack('bot')
    state.players[1].rack = makeRack('pass')
    state.bag = Array.from({ length: 200 }, (_, index) => makeTile(`bag-${index}`, 'A'))
    const dictionary = new Set(
      Array.from({ length: 14 }, (_, index) => 'A'.repeat(index + 2)),
    )
    let game = state

    for (let turn = 0; turn < 12; turn += 1) {
      if (game.currentPlayerIndex === 0) {
        const result = await findBotMove(game, {
          dictionary,
          strategy: 'strong',
          timeBudgetMs: 1000,
        })
        expect(result.kind).toBe('move')
        if (result.kind !== 'move') return
        expect(result.proposal.words.some(({ word }) => word.length >= 4)).toBe(true)
        game = commitMove(game, result.proposal)
      } else {
        game = passTurn(game)
      }
    }

    expect(game.history.filter(({ kind }) => kind === 'move')).toHaveLength(6)
    expect(game.history.filter(({ kind }) => kind === 'pass')).toHaveLength(6)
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
