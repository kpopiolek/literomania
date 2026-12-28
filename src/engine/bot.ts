import { BOARD_SIZE } from './config.ts'
import type { WordDictionary } from './dictionary.ts'
import { analyzeMove } from './move.ts'
import type {
  Coordinate,
  GameState,
  MoveProposal,
  Rack,
  TilePlacement,
} from './types.ts'

export type BotStrategy = 'casual' | 'strong'

export interface BotOptions {
  dictionary: WordDictionary
  strategy?: BotStrategy
  timeBudgetMs?: number
  maxCandidates?: number
}

export type BotMoveResult =
  | { kind: 'move'; proposal: MoveProposal; candidatesEvaluated: number }
  | {
      kind: 'pass'
      reason: 'no-move' | 'time-limit' | 'candidate-limit'
      candidatesEvaluated: number
    }

const POLISH_LETTERS = [
  'A', 'Ą', 'B', 'C', 'Ć', 'D', 'E', 'Ę', 'F', 'G', 'H',
  'I', 'J', 'K', 'L', 'Ł', 'M', 'N', 'Ń', 'O', 'Ó', 'P',
  'R', 'S', 'Ś', 'T', 'U', 'W', 'Y', 'Z', 'Ź', 'Ż',
]
const DEFAULT_BUDGET_MS: Record<BotStrategy, number> = {
  casual: 600,
  strong: 1000,
}
const DEFAULT_MAX_CANDIDATES: Record<BotStrategy, number> = {
  casual: 6000,
  strong: 12000,
}
const MAX_BUDGET_MS = 1000
const MAX_CANDIDATES = 12000
const YIELD_EVERY = 128

function getNow(): number {
  return performance.now()
}

function makeSearchState(
  state: GameState,
  blankAssignments: ReadonlyMap<number, string>,
): GameState {
  if (blankAssignments.size === 0) return state

  const rack = [...state.players[state.currentPlayerIndex].rack] as Rack
  for (const [rackIndex, letter] of blankAssignments) {
    const tile = rack[rackIndex]
    if (tile?.isBlank) rack[rackIndex] = { ...tile, letter, points: 0 }
  }
  const players = state.players.map((player, index) =>
    index === state.currentPlayerIndex ? { ...player, rack } : player,
  )
  return { ...state, players }
}

function getStartCoordinates(
  board: GameState['board'],
  maxDistance: number,
): Coordinate[] {
  const occupied: Coordinate[] = []
  for (let row = 0; row < BOARD_SIZE; row += 1) {
    for (let col = 0; col < BOARD_SIZE; col += 1) {
      if (board[row][col].tile !== null) occupied.push({ row, col })
    }
  }
  if (occupied.length === 0) return [{ row: 7, col: 7 }]
  const anchors = occupied
  const coordinates = Array.from({ length: BOARD_SIZE * BOARD_SIZE }, (_, index) => ({
    row: Math.floor(index / BOARD_SIZE),
    col: index % BOARD_SIZE,
  }))
  const nearbyCoordinates = coordinates.filter((coordinate) =>
    Math.min(...anchors.map((anchor) =>
      Math.abs(coordinate.row - anchor.row) + Math.abs(coordinate.col - anchor.col),
    )) <= maxDistance,
  )

  return nearbyCoordinates.sort((left, right) => {
    const leftDistance = Math.min(...anchors.map((anchor) =>
      Math.abs(left.row - anchor.row) + Math.abs(left.col - anchor.col),
    ))
    const rightDistance = Math.min(...anchors.map((anchor) =>
      Math.abs(right.row - anchor.row) + Math.abs(right.col - anchor.col),
    ))
    return leftDistance - rightDistance
  })
}

export async function findBotMove(
  state: GameState,
  options: BotOptions,
): Promise<BotMoveResult> {
  const strategy = options.strategy ?? 'casual'
  const timeBudgetMs = options.timeBudgetMs ?? DEFAULT_BUDGET_MS[strategy]
  const maxCandidates = options.maxCandidates ?? DEFAULT_MAX_CANDIDATES[strategy]
  if (!Number.isFinite(timeBudgetMs) || timeBudgetMs <= 0) {
    throw new RangeError('Bot time budget must be a positive finite number.')
  }
  if (!Number.isInteger(maxCandidates) || maxCandidates <= 0) {
    throw new RangeError('Bot candidate limit must be a positive integer.')
  }

  const currentPlayer = state.players[state.currentPlayerIndex]
  if (state.status === 'finished' || !currentPlayer) {
    return { kind: 'pass', reason: 'no-move', candidatesEvaluated: 0 }
  }

  const rackTileCount = currentPlayer.rack.filter((tile) => tile !== null).length
  const deadline = getNow() + Math.min(timeBudgetMs, MAX_BUDGET_MS)
  const candidateLimit = Math.min(maxCandidates, MAX_CANDIDATES)
  const directions: Coordinate[] = [{ row: 0, col: 1 }, { row: 1, col: 0 }]
  const seen = new Set<string>()
  let candidatesEvaluated = 0
  let bestProposal: MoveProposal | null = null
  let bestHeuristicScore = Number.NEGATIVE_INFINITY
  let stopReason: 'time-limit' | 'candidate-limit' | null = null

  async function searchLine(
    row: number,
    col: number,
    direction: Coordinate,
    placements: TilePlacement[],
    usedRackIndexes: Set<number>,
    blankAssignments: Map<number, string>,
    maxPlacements: number,
  ): Promise<void> {
    if (stopReason) return
    if (getNow() >= deadline) {
      stopReason = 'time-limit'
      return
    }
    if (row >= BOARD_SIZE || col >= BOARD_SIZE) return

    const occupiedTile = state.board[row][col].tile
    if (occupiedTile) {
      await searchLine(
        row + direction.row,
        col + direction.col,
        direction,
        placements,
        usedRackIndexes,
        blankAssignments,
        maxPlacements,
      )
      return
    }

    for (let rackIndex = 0; rackIndex < currentPlayer.rack.length; rackIndex += 1) {
      const tile = currentPlayer.rack[rackIndex]
      if (!tile || usedRackIndexes.has(rackIndex)) continue
      const letters = tile.isBlank ? POLISH_LETTERS : [tile.letter]
      for (const letter of letters) {
        if (stopReason) return

        usedRackIndexes.add(rackIndex)
        if (tile.isBlank) blankAssignments.set(rackIndex, letter)
        placements.push({ row, col, rackIndex })

        const key = placements
          .map(({ row: placedRow, col: placedCol, rackIndex: placedRackIndex }) =>
            `${placedRow}:${placedCol}:${placedRackIndex}:${blankAssignments.get(placedRackIndex) ?? ''}`,
          )
          .sort()
          .join('|')
        if (!seen.has(key)) {
          if (candidatesEvaluated >= candidateLimit) {
            stopReason = 'candidate-limit'
          } else if (getNow() >= deadline) {
            stopReason = 'time-limit'
          } else {
            seen.add(key)
            candidatesEvaluated += 1
            const result = analyzeMove(
              makeSearchState(state, blankAssignments),
              placements,
              { dictionary: options.dictionary },
            )
            if (result.ok) {
              const shortWordPenalty = state.bag.length > 0
                ? result.proposal.words.filter(({ word }) => word.length === 2).length * 6
                : 0
              const heuristicScore = result.proposal.totalScore - shortWordPenalty
              if (heuristicScore > bestHeuristicScore) {
                bestHeuristicScore = heuristicScore
                bestProposal = result.proposal
              }
            }
            if (candidatesEvaluated % YIELD_EVERY === 0) {
              await new Promise<void>((resolve) => setTimeout(resolve, 0))
            }
          }
        }

        if (!stopReason && placements.length < maxPlacements) {
          await searchLine(
            row + direction.row,
            col + direction.col,
            direction,
            placements,
            usedRackIndexes,
            blankAssignments,
            maxPlacements,
          )
        }

        placements.pop()
        usedRackIndexes.delete(rackIndex)
        if (tile.isBlank) blankAssignments.delete(rackIndex)
      }
    }
  }

  for (let maxPlacements = 1; maxPlacements <= rackTileCount; maxPlacements += 1) {
    const starts = getStartCoordinates(state.board, maxPlacements)
    for (const start of starts) {
      for (const direction of directions) {
        await searchLine(
          start.row,
          start.col,
          direction,
          [],
          new Set(),
          new Map(),
          maxPlacements,
        )
        if (stopReason) break
      }
      if (stopReason) break
    }
    if (stopReason) break
  }

  if (bestProposal) {
    return { kind: 'move', proposal: bestProposal, candidatesEvaluated }
  }
  return {
    kind: 'pass',
    reason: stopReason ?? 'no-move',
    candidatesEvaluated,
  }
}
