import { describe, expect, it } from 'vitest'
import { removeDraftPlacement, type DraftPlacement } from './draft-placement.ts'

describe('draft placement cleanup', () => {
  it('clears a blank letter assignment when that tile is undone', () => {
    const placements: DraftPlacement[] = [
      { row: 7, col: 7, tileId: 'blank', assignedLetter: 'Ł' },
      { row: 7, col: 8, tileId: 'tile', assignedLetter: null },
    ]

    expect(removeDraftPlacement(placements, 'blank')).toEqual([
      { row: 7, col: 8, tileId: 'tile', assignedLetter: null },
    ])
    expect(placements[0]?.assignedLetter).toBe('Ł')
  })
})
