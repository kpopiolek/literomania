import { describe, expect, it } from 'vitest'
import { findBotMoveWithoutBlanks } from './bot-safety.ts'
import { createEmptyRack } from './engine/config.ts'
import { createInitialGameState } from './engine/setup.ts'

describe('bot safety adapter', () => {
  it('does not pass rack or bag blanks to bot search', async () => {
    const state = createInitialGameState(['Gracz', 'Bot'])
    const rack = createEmptyRack()
    const blank = { id: 'blank', letter: ' ', points: 0, isBlank: true }
    rack[0] = blank
    state.players[0]!.rack = rack
    state.bag = [blank]

    const result = await findBotMoveWithoutBlanks(state, {
      dictionary: new Set(['AB']),
      timeBudgetMs: 100,
    })

    expect(result).toMatchObject({ kind: 'pass', reason: 'no-move' })
    expect(state.players[0]!.rack[0]).toBe(blank)
    expect(state.bag).toEqual([blank])
  })
})
