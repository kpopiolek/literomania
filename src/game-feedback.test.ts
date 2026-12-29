import { describe, expect, it } from 'vitest'
import {
  findUnknownMoveWords,
  getHintRackIndexes,
  getMoveFeedbackMessage,
  getNoHintMoveMessage,
  getNextMoveApprovalStep,
} from './game-feedback.ts'
import type { MoveAnalysisResult, MoveProposal } from './engine/types.ts'

const proposal: MoveProposal = {
  placements: [
    { row: 7, col: 6, rackIndex: 0, tile: { id: 'a', letter: 'A', points: 1, isBlank: false } },
    { row: 7, col: 7, rackIndex: 1, tile: { id: 'b', letter: 'B', points: 1, isBlank: false } },
  ],
  words: [
    { word: 'AB', score: 4, cells: [{ row: 7, col: 6 }, { row: 7, col: 7 }] },
    { word: 'CA', score: 3, cells: [{ row: 6, col: 6 }, { row: 7, col: 6 }] },
  ],
  totalScore: 7,
}

describe('move feedback', () => {
  it('maps hint placements to their distinct rack slots', () => {
    expect(getHintRackIndexes(proposal)).toEqual([0, 1])
    expect(getHintRackIndexes(null)).toEqual([])
  })

  it('shows a no-hint message matching whether the bag has tiles', () => {
    expect(getNoHintMoveMessage(1))
      .toBe('Nie znaleziono żadnego słowa — pomiń turę lub wymień litery.')
    expect(getNoHintMoveMessage(0))
      .toBe('Nie znaleziono żadnego słowa — brak liter w woreczku, pomiń turę.')
  })

  it('shows a player validation error instead of the previous bot message', () => {
    const invalidMove: MoveAnalysisResult = {
      ok: false,
      code: 'NOT_CONNECTED',
      message: 'Nowa płytka musi stykać się z istniejącą płytką.',
    }

    expect(getMoveFeedbackMessage(invalidMove, '', 'Bot zagrał: KOT (+8 pkt)'))
      .toBe(invalidMove.message)
  })

  it('keeps an explicit rejection message visible over an unknown-word warning', () => {
    const unknownWord: MoveAnalysisResult = {
      ok: false,
      code: 'UNKNOWN_WORD',
      message: 'Nie znaleziono w słowniku: AB.',
      invalidWords: ['AB'],
    }

    expect(getMoveFeedbackMessage(unknownWord, 'Gracz 2 odrzucił słowo AB.', ''))
      .toBe('Gracz 2 odrzucił słowo AB.')
  })

  it('splits an unknown main word from unknown crossing words', () => {
    const result = findUnknownMoveWords(proposal, new Set(['CA']))

    expect(result).toEqual({ mainWord: 'AB', crossWords: [] })
  })

  it('classifies a single-tile vertical word as the main word', () => {
    const result = findUnknownMoveWords({
      placements: [
        { row: 7, col: 7, rackIndex: 0, tile: { id: 'a', letter: 'A', points: 1, isBlank: false } },
      ],
      words: [
        { word: 'AB', score: 2, cells: [{ row: 6, col: 7 }, { row: 7, col: 7 }] },
        { word: 'AC', score: 2, cells: [{ row: 7, col: 7 }, { row: 7, col: 8 }] },
      ],
      totalScore: 4,
    }, new Set())

    expect(result).toEqual({ mainWord: 'AB', crossWords: ['AC'] })
  })

  it('advances through unknown crossings before asking the opponent', () => {
    expect(getNextMoveApprovalStep('main', true, true)).toBe('cross')
    expect(getNextMoveApprovalStep('main', false, true)).toBe('opponent')
    expect(getNextMoveApprovalStep('cross', true, true)).toBe('opponent')
    expect(getNextMoveApprovalStep('cross', true, false)).toBeNull()
    expect(getNextMoveApprovalStep('opponent', false, true)).toBeNull()
  })
})
