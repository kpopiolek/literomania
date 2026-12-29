export type BoardDirection = 'right' | 'down'

export interface BoardCursor {
  row: number
  col: number
  direction: BoardDirection
}

export interface BoardCursorState {
  cursor: BoardCursor | null
  preferredDirection: BoardDirection
}

export function createBoardCursorState(): BoardCursorState {
  return { cursor: null, preferredDirection: 'right' }
}

export function setBoardCursor(
  state: BoardCursorState,
  cursor: BoardCursor | null,
): BoardCursorState {
  return {
    cursor,
    preferredDirection: state.preferredDirection,
  }
}

export function selectBoardCell(
  state: BoardCursorState,
  row: number,
  col: number,
): BoardCursorState {
  if (state.cursor?.row === row && state.cursor.col === col) {
    if (state.cursor.direction === 'right') {
      return {
        cursor: { row, col, direction: 'down' },
        preferredDirection: 'down',
      }
    }
    return {
      cursor: null,
      preferredDirection: 'right',
    }
  }

  return {
    cursor: { row, col, direction: state.preferredDirection },
    preferredDirection: state.preferredDirection,
  }
}

export function resetBoardCursorState(): BoardCursorState {
  return createBoardCursorState()
}
