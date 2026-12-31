import { BOARD_SIZE, POLISH_ALPHABET, START_POSITION } from './config.ts'
import { drawTiles, shuffleBag } from './bag.ts'
import type { DictionaryMode, ModeAwareDictionary, WordDictionary } from './dictionary.ts'
import { refillRack } from './rack.ts'
import type {
  Board,
  Coordinate,
  GameState,
  HistoryEntry,
  LastAction,
  MoveAnalysisResult,
  MoveErrorCode,
  MoveProposal,
  Player,
  ScoredWord,
  Tile,
  TilePlacement,
} from './types.ts'

type PlacedTile = TilePlacement & { tile: Tile }
type Direction = Coordinate

const horizontal: Direction = { row: 0, col: 1 }
const vertical: Direction = { row: 1, col: 0 }

function failure(
  code: MoveErrorCode,
  message: string,
  invalidWords?: string[],
): MoveAnalysisResult {
  return {
    ok: false,
    code,
    message,
    ...(invalidWords ? { invalidWords } : {}),
  }
}

function isInBounds({ row, col }: Coordinate): boolean {
  return (
    Number.isInteger(row) &&
    Number.isInteger(col) &&
    row >= 0 &&
    row < BOARD_SIZE &&
    col >= 0 &&
    col < BOARD_SIZE
  )
}

function coordinateKey({ row, col }: Coordinate): string {
  return `${row}:${col}`
}

function getWordCells(
  board: Board,
  placements: ReadonlyMap<string, PlacedTile>,
  start: Coordinate,
  direction: Direction,
): Coordinate[] {
  const hasTile = (coordinate: Coordinate) =>
    placements.has(coordinateKey(coordinate)) ||
    board[coordinate.row][coordinate.col].tile !== null

  let first = { row: start.row, col: start.col }
  while (true) {
    const previous = {
      row: first.row - direction.row,
      col: first.col - direction.col,
    }
    if (!isInBounds(previous) || !hasTile(previous)) break
    first = previous
  }

  const cells: Coordinate[] = []
  let current = first
  while (isInBounds(current) && hasTile(current)) {
    cells.push(current)
    current = {
      row: current.row + direction.row,
      col: current.col + direction.col,
    }
  }
  return cells
}

function getTileAt(
  board: Board,
  placements: ReadonlyMap<string, PlacedTile>,
  coordinate: Coordinate,
): Tile {
  const newlyPlaced = placements.get(coordinateKey(coordinate))
  const tile = newlyPlaced?.tile ?? board[coordinate.row][coordinate.col].tile
  if (tile === null || tile === undefined) {
    throw new Error('Expected a tile in the scored word')
  }
  return tile
}

function scoreWord(
  board: Board,
  placements: ReadonlyMap<string, PlacedTile>,
  cells: Coordinate[],
): ScoredWord {
  let letterTotal = 0
  let word = ''

  for (const cell of cells) {
    const tile = getTileAt(board, placements, cell)
    word += tile.letter
    const placed = placements.has(coordinateKey(cell))
    const bonus = placed ? board[cell.row][cell.col].bonus : null

    const points = tile.isBlank ? 0 : tile.points
    if (bonus === '2L') letterTotal += points * 2
    else if (bonus === '3L') letterTotal += points * 3
    else letterTotal += points
  }

  let wordMultiplier = 1
  for (const cell of cells) {
    if (!placements.has(coordinateKey(cell))) continue
    const bonus = board[cell.row][cell.col].bonus
    if (bonus === '2W') wordMultiplier = Math.max(wordMultiplier, 2)
    else if (bonus === '3W') wordMultiplier = Math.max(wordMultiplier, 3)
  }

  return { word, score: letterTotal * wordMultiplier, cells }
}

export function analyzeMove(
  state: GameState,
  placements: TilePlacement[],
  options?: { dictionary?: WordDictionary; mode?: DictionaryMode },
): MoveAnalysisResult {
  if (placements.length === 0) {
    return failure('EMPTY_MOVE', 'Połóż co najmniej jedną płytkę.')
  }

  const currentPlayer = state.players[state.currentPlayerIndex]
  if (!currentPlayer) {
    return failure('INVALID_RACK_INDEX', 'Nie znaleziono aktualnego gracza.')
  }

  const rackIndexes = new Set<number>()
  const positionKeys = new Set<string>()
  const placedTiles: PlacedTile[] = []

  for (const placement of placements) {
    if (
      !Number.isInteger(placement.rackIndex) ||
      placement.rackIndex < 0 ||
      placement.rackIndex >= currentPlayer.rack.length
    ) {
      return failure('INVALID_RACK_INDEX', 'Indeks stojaka musi być liczbą od 0 do 15.')
    }
    if (rackIndexes.has(placement.rackIndex)) {
      return failure('DUPLICATE_RACK_INDEX', 'Nie można użyć tego samego slotu stojaka dwa razy.')
    }
    rackIndexes.add(placement.rackIndex)

    const tile = currentPlayer.rack[placement.rackIndex]
    if (!tile) {
      return failure('EMPTY_RACK_SLOT', 'Wybrany slot stojaka jest pusty.')
    }
    if (tile.isBlank && !POLISH_ALPHABET.some((letter) => letter === tile.letter)) {
      return failure('BLANK_NOT_ASSIGNED', 'Wybierz literę dla blanka.')
    }

    if (!isInBounds(placement)) {
      return failure('OUT_OF_BOUNDS', 'Płytka musi znaleźć się na planszy.')
    }

    const key = coordinateKey(placement)
    if (positionKeys.has(key)) {
      return failure('DUPLICATE_POSITION', 'Nie można położyć dwóch płytek na tym samym polu.')
    }
    positionKeys.add(key)

    if (state.board[placement.row][placement.col].tile !== null) {
      return failure('OCCUPIED_SQUARE', 'Wybrane pole jest już zajęte.')
    }

    placedTiles.push({
      ...placement,
      tile: tile.isBlank ? { ...tile, points: 0 } : tile,
    })
  }

  const sameRow = placedTiles.every(({ row }) => row === placedTiles[0].row)
  const sameColumn = placedTiles.every(({ col }) => col === placedTiles[0].col)
  if (!sameRow && !sameColumn) {
    return failure('NOT_IN_LINE', 'Wszystkie płytki muszą leżeć w jednym wierszu lub kolumnie.')
  }

  const direction = sameColumn ? vertical : horizontal
  const tileMap = new Map(placedTiles.map((placement) => [
    coordinateKey(placement),
    placement,
  ]))
  const firstInLine = placedTiles.reduce((first, placement) =>
    placement.row * direction.row + placement.col * direction.col <
    first.row * direction.row + first.col * direction.col
      ? placement
      : first,
  )
  const mainCells = getWordCells(state.board, tileMap, firstInLine, direction)
  if (!placedTiles.every(({ row, col }) => mainCells.some((cell) => cell.row === row && cell.col === col))) {
    return failure('GAP_IN_WORD', 'Płytki muszą tworzyć ciągły wyraz bez pustych pól.')
  }

  const boardIsEmpty = state.board.every((row) =>
    row.every((square) => square.tile === null),
  )
  if (boardIsEmpty) {
    if (!placedTiles.some(({ row, col }) => row === START_POSITION.row && col === START_POSITION.col)) {
      return failure('FIRST_MOVE_MUST_COVER_CENTER', 'Pierwszy ruch musi przechodzić przez pole startowe.')
    }
    if (mainCells.length < 2) {
      return failure('FIRST_MOVE_TOO_SHORT', 'Pierwszy ruch musi utworzyć wyraz z co najmniej dwóch liter.')
    }
  } else {
    const touchesExisting = placedTiles.some(({ row, col }) =>
      [
        { row: row - 1, col },
        { row: row + 1, col },
        { row, col: col - 1 },
        { row, col: col + 1 },
      ].some(({ row: neighborRow, col: neighborCol }) =>
        isInBounds({ row: neighborRow, col: neighborCol }) &&
        state.board[neighborRow][neighborCol].tile !== null,
      ),
    )
    if (!touchesExisting) {
      return failure('NOT_CONNECTED', 'Nowa płytka musi stykać się z istniejącą płytką.')
    }
  }

  const words: ScoredWord[] = []
  if (mainCells.length >= 2) {
    words.push(scoreWord(state.board, tileMap, mainCells))
  }

  const crossDirection = direction === horizontal ? vertical : horizontal
  for (const placement of placedTiles) {
    const cells = getWordCells(state.board, tileMap, placement, crossDirection)
    if (cells.length >= 2) {
      const key = cells.map(coordinateKey).join('|')
      if (!words.some((existing) => existing.cells.map(coordinateKey).join('|') === key)) {
        words.push(scoreWord(state.board, tileMap, cells))
      }
    }
  }

  if (options?.dictionary) {
    const modeAwareDictionary = options.dictionary as Partial<ModeAwareDictionary>
    const invalidWords = words
      .map(({ word }) => word)
      .map((word) => word.toLocaleUpperCase('pl-PL'))
      .filter((word) =>
        modeAwareDictionary.hasInMode
          ? !modeAwareDictionary.hasInMode(word, options.mode ?? 'casual')
          : !options.dictionary?.has(word),
      )
    if (invalidWords.length > 0) {
      return failure(
        'UNKNOWN_WORD',
        `Nie znaleziono w słowniku: ${invalidWords.join(', ')}.`,
        invalidWords,
      )
    }
  }

  const proposal: MoveProposal = {
    placements: placedTiles,
    words,
    totalScore: words.reduce((total, word) => total + word.score, 0),
  }
  return { ok: true, proposal }
}

function getWinnerIds(players: Player[]): string[] {
  const highestScore = Math.max(...players.map((player) => player.score))
  return players
    .filter((player) => player.score === highestScore)
    .map((player) => player.id)
}

function getRackPoints(player: Player): number {
  return player.rack.reduce(
    (total, tile) => total + (tile && !tile.isBlank ? tile.points : 0),
    0,
  )
}

function settleRackPoints(players: Player[], finishingPlayerId?: string): Player[] {
  const rackPoints = players.map(getRackPoints)
  const finishingPlayerIndex = finishingPlayerId
    ? players.findIndex((player) => player.id === finishingPlayerId)
    : -1
  const finishingBonus = finishingPlayerIndex < 0
    ? 0
    : Math.round(
        rackPoints.reduce(
          (total, points, index) => total + (index === finishingPlayerIndex ? 0 : points),
          0,
        ) / (players.length - 1),
      )

  return players.map((player, index) => ({
    ...player,
    score: player.score - (rackPoints[index] ?? 0) +
      (index === finishingPlayerIndex ? finishingBonus : 0),
  }))
}

export function commitMove(state: GameState, proposal: MoveProposal): GameState {
  if (state.status === 'finished') return state

  const currentPlayer = state.players[state.currentPlayerIndex]
  const board = state.board.map((row) => row.map((square) => ({ ...square })))
  const rack = [...currentPlayer.rack] as typeof currentPlayer.rack

  for (const placement of proposal.placements) {
    board[placement.row][placement.col] = {
      ...board[placement.row][placement.col],
      tile: placement.tile,
    }
    rack[placement.rackIndex] = null
  }

  const { rack: refilledRack, remainingBag } = refillRack(
    rack,
    state.bag,
    state.players.length,
  )
  const playersAfterMove = state.players.map((player, index) =>
    index === state.currentPlayerIndex
      ? { ...player, rack: refilledRack, score: player.score + proposal.totalScore }
      : player,
  )
  const scorelessTurns = proposal.totalScore > 0
    ? 0
    : state.consecutivePasses + 1
  const wentOut = remainingBag.length === 0 &&
    refilledRack.every((tile) => tile === null)
  const shouldFinish = wentOut || scorelessTurns >= state.players.length * 2
  const players = shouldFinish
    ? settleRackPoints(playersAfterMove, wentOut ? currentPlayer.id : undefined)
    : playersAfterMove
  const historyEntry: HistoryEntry = {
    kind: 'move',
    turn: state.turn,
    playerId: currentPlayer.id,
    words: proposal.words.map((word) => ({
      ...word,
      cells: word.cells.map((cell) => ({ ...cell })),
    })),
    totalScore: proposal.totalScore,
  }
  const lastAction: LastAction = {
    kind: 'move',
    playerId: currentPlayer.id,
    cells: proposal.placements.map(({ row, col }) => ({ row, col })),
    words: proposal.words.map(({ word }) => word),
    score: proposal.totalScore,
  }

  return {
    ...state,
    board,
    bag: remainingBag,
    players,
    currentPlayerIndex: (state.currentPlayerIndex + 1) % state.players.length,
    turn: state.turn + 1,
    status: shouldFinish ? 'finished' : 'playing',
    consecutivePasses: scorelessTurns,
    history: [...state.history, historyEntry],
    lastAction,
    winnerIds: shouldFinish ? getWinnerIds(players) : [],
  }
}

export function passTurn(state: GameState): GameState {
  if (state.status === 'finished') return state

  const currentPlayer = state.players[state.currentPlayerIndex]
  const scorelessTurns = state.consecutivePasses + 1
  const shouldFinish = scorelessTurns >= state.players.length * 2
  const players = shouldFinish ? settleRackPoints(state.players) : state.players
  const historyEntry: HistoryEntry = {
    kind: 'pass',
    turn: state.turn,
    playerId: currentPlayer.id,
  }

  return {
    ...state,
    players,
    currentPlayerIndex: (state.currentPlayerIndex + 1) % state.players.length,
    turn: state.turn + 1,
    status: shouldFinish ? 'finished' : 'playing',
    consecutivePasses: scorelessTurns,
    history: [...state.history, historyEntry],
    lastAction: {
      kind: 'pass',
      playerId: currentPlayer.id,
      cells: [],
      words: [],
      score: 0,
    },
    winnerIds: shouldFinish ? getWinnerIds(players) : [],
  }
}

export function exchangeTiles(
  state: GameState,
  rackIndexes: number[],
  rng: () => number = Math.random,
): GameState {
  if (state.status === 'finished') return state

  const currentPlayer = state.players[state.currentPlayerIndex]
  if (!currentPlayer) throw new Error('Nie znaleziono aktualnego gracza.')
  const availableCount = currentPlayer.rack.filter((tile) => tile !== null).length
  const exchangeLimit = Math.min(state.bag.length, availableCount)
  if (
    rackIndexes.length === 0 ||
    rackIndexes.length > exchangeLimit ||
    new Set(rackIndexes).size !== rackIndexes.length ||
    rackIndexes.some((index) =>
      !Number.isInteger(index) ||
      index < 0 ||
      index >= currentPlayer.rack.length ||
      currentPlayer.rack[index] === null,
    )
  ) {
    throw new RangeError('Invalid rack slots for tile exchange')
  }

  const { drawn, remainingBag } = drawTiles(state.bag, rackIndexes.length)
  const rack = [...currentPlayer.rack] as typeof currentPlayer.rack
  const returnedTiles = rackIndexes.map((index) => {
    const tile = rack[index]
    if (!tile) throw new Error('Nie znaleziono płytki na wskazanym slocie.')
    rack[index] = null
    return tile
  })
  rackIndexes.forEach((index, tileIndex) => {
    const tile = drawn[tileIndex]
    if (!tile) throw new Error('Nie udało się dobrać płytki z woreczka.')
    rack[index] = tile
  })

  const players = state.players.map((player, index) =>
    index === state.currentPlayerIndex ? { ...player, rack } : player,
  )
  const scorelessTurns = state.consecutivePasses + 1
  const shouldFinish = scorelessTurns >= state.players.length * 2
  const settledPlayers = shouldFinish ? settleRackPoints(players) : players

  return {
    ...state,
    bag: shuffleBag([...remainingBag, ...returnedTiles], rng),
    players: settledPlayers,
    currentPlayerIndex: (state.currentPlayerIndex + 1) % state.players.length,
    turn: state.turn + 1,
    status: shouldFinish ? 'finished' : 'playing',
    consecutivePasses: scorelessTurns,
    history: [
      ...state.history,
      {
        kind: 'exchange',
        turn: state.turn,
        playerId: currentPlayer.id,
        tileCount: rackIndexes.length,
      },
    ],
    lastAction: {
      kind: 'exchange',
      playerId: currentPlayer.id,
      cells: [],
      words: [],
      score: 0,
    },
    winnerIds: shouldFinish ? getWinnerIds(settledPlayers) : [],
  }
}
