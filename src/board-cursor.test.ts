import { describe, expect, it } from 'vitest'
import {
  createBoardCursorState,
  resetBoardCursorState,
  selectBoardCell,
  setBoardCursor,
} from './board-cursor.ts'

describe('board cursor direction', () => {
  it('cycles the same field through null, right, down, null, right, down, null', () => {
    let state = createBoardCursorState()
    const directions: Array<'right' | 'down' | null> = [state.cursor?.direction ?? null]

    for (let click = 0; click < 6; click += 1) {
      state = selectBoardCell(state, 7, 7)
      directions.push(state.cursor?.direction ?? null)
    }

    expect(directions).toEqual([null, 'right', 'down', null, 'right', 'down', null])
    expect(state.preferredDirection).toBe('right')
  })

  it('starts another field in down and cycles it through null, right, down, null', () => {
    let state = createBoardCursorState()
    state = selectBoardCell(state, 7, 7)
    state = selectBoardCell(state, 7, 7)
    state = selectBoardCell(state, 4, 5)

    expect(state.cursor).toEqual({ row: 4, col: 5, direction: 'down' })

    const directions: Array<'right' | 'down' | null> = []
    for (let click = 0; click < 4; click += 1) {
      state = selectBoardCell(state, 4, 5)
      directions.push(state.cursor?.direction ?? null)
    }

    expect(directions).toEqual([null, 'right', 'down', null])
  })

  it('preserves preferred down through undo and applies it to the next start field', () => {
    let state = createBoardCursorState()
    state = selectBoardCell(state, 7, 7)
    state = selectBoardCell(state, 7, 7)
    state = setBoardCursor(state, { row: 7, col: 7, direction: 'right' })

    expect(state.preferredDirection).toBe('down')
    state = selectBoardCell(state, 6, 5)

    expect(state.cursor).toEqual({ row: 6, col: 5, direction: 'down' })
    expect(state.preferredDirection).toBe('down')
  })

  it('resets the cursor and preferred direction when the turn ends', () => {
    let state = createBoardCursorState()
    state = selectBoardCell(state, 7, 7)
    state = selectBoardCell(state, 7, 7)

    state = resetBoardCursorState()

    expect(state).toEqual({ cursor: null, preferredDirection: 'right' })
    expect(selectBoardCell(state, 4, 5).cursor).toEqual({
      row: 4,
      col: 5,
      direction: 'right',
    })
  })
})
