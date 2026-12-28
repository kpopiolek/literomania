import { BOARD_SIZE } from './config.ts'
import {
  getWordTrie,
  type IterableWordDictionary,
  type TrieNode,
} from './dictionary.ts'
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
  dictionary: IterableWordDictionary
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

type Direction = 'horizontal' | 'vertical'

function getNow(): number {
  return performance.now()
}

function coordinateAt(direction: Direction, lane: number, index: number): Coordinate {
  return direction === 'horizontal'
    ? { row: lane, col: index }
    : { row: index, col: lane }
}

function getTile(
  state: GameState,
  coordinate: Coordinate,
): GameState['board'][number][number]['tile'] {
  return state.board[coordinate.row][coordinate.col].tile
}

function getTrieChild(node: TrieNode, letter: string): TrieNode | undefined {
  return node.children.get(letter)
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

function getAnchors(state: GameState): Set<string> {
  const anchors = new Set<string>()
  let hasTiles = false
  for (let row = 0; row < BOARD_SIZE; row += 1) {
    for (let col = 0; col < BOARD_SIZE; col += 1) {
      if (state.board[row][col].tile) {
        hasTiles = true
        continue
      }
      const adjacentTiles = [
        { row: row - 1, col },
        { row: row + 1, col },
        { row, col: col - 1 },
        { row, col: col + 1 },
      ].some(({ row: adjacentRow, col: adjacentCol }) =>
        adjacentRow >= 0 &&
        adjacentRow < BOARD_SIZE &&
        adjacentCol >= 0 &&
        adjacentCol < BOARD_SIZE &&
        state.board[adjacentRow][adjacentCol].tile !== null,
      )
      if (adjacentTiles) anchors.add(`${row}:${col}`)
    }
  }
  if (!hasTiles) anchors.add('7:7')
  return anchors
}

function makeCrossChecks(
  state: GameState,
  trie: TrieNode,
): Record<Direction, Set<string>[][]> {
  function allowedLetters(prefix: string[], suffix: string[]): Set<string> {
    if (prefix.length === 0 && suffix.length === 0) {
      return new Set(POLISH_LETTERS)
    }
    return new Set(POLISH_LETTERS.filter((letter) => {
      let node: TrieNode | undefined = trie
      for (const character of [...prefix, letter, ...suffix]) {
        node = node && getTrieChild(node, character)
        if (!node) return false
      }
      return node.terminal
    }))
  }

  const horizontal: Set<string>[][] = []
  const vertical: Set<string>[][] = []
  for (let row = 0; row < BOARD_SIZE; row += 1) {
    horizontal[row] = []
    vertical[row] = []
    for (let col = 0; col < BOARD_SIZE; col += 1) {
      if (state.board[row][col].tile !== null) {
        horizontal[row][col] = new Set()
        vertical[row][col] = new Set()
        continue
      }

      const verticalBefore: string[] = []
      let index = 1
      while (row - index >= 0) {
        const neighbor = state.board[row - index][col].tile
        if (!neighbor) break
        verticalBefore.unshift(neighbor.letter)
        index += 1
      }
      const verticalAfter: string[] = []
      index = 1
      while (row + index < BOARD_SIZE) {
        const neighbor = state.board[row + index][col].tile
        if (!neighbor) break
        verticalAfter.push(neighbor.letter)
        index += 1
      }

      const horizontalBefore: string[] = []
      index = 1
      while (col - index >= 0) {
        const neighbor = state.board[row][col - index].tile
        if (!neighbor) break
        horizontalBefore.unshift(neighbor.letter)
        index += 1
      }
      const horizontalAfter: string[] = []
      index = 1
      while (col + index < BOARD_SIZE) {
        const neighbor = state.board[row][col + index].tile
        if (!neighbor) break
        horizontalAfter.push(neighbor.letter)
        index += 1
      }

      horizontal[row][col] = allowedLetters(verticalBefore, verticalAfter)
      vertical[row][col] = allowedLetters(horizontalBefore, horizontalAfter)
    }
  }
  return { horizontal, vertical }
}

function getCrossCheck(
  crossChecks: Record<Direction, Set<string>[][]>,
  direction: Direction,
  coordinate: Coordinate,
): Set<string> {
  return crossChecks[direction][coordinate.row][coordinate.col]
}

function makeSearchStateKey(
  placements: readonly TilePlacement[],
  rack: Rack,
  blankAssignments: ReadonlyMap<number, string>,
): string {
  return placements
    .map(({ row, col, rackIndex }) =>
      `${row}:${col}:${rackIndex}:${blankAssignments.get(rackIndex) ?? rack[rackIndex]?.letter ?? ''}`,
    )
    .sort()
    .join('|')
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

  const trie = getWordTrie(options.dictionary)
  const rack = currentPlayer.rack
  const rackTileCount = rack.filter((tile) => tile !== null).length
  if (rackTileCount === 0) {
    return { kind: 'pass', reason: 'no-move', candidatesEvaluated: 0 }
  }

  const deadline = getNow() + Math.min(timeBudgetMs, MAX_BUDGET_MS)
  const candidateLimit = Math.min(maxCandidates, MAX_CANDIDATES)
  const anchors = getAnchors(state)
  const crossChecks = makeCrossChecks(state, trie)
  const seen = new Set<string>()
  let candidatesEvaluated = 0
  let bestProposal: MoveProposal | null = null
  let bestHeuristicScore = Number.NEGATIVE_INFINITY
  let stopReason: 'time-limit' | 'candidate-limit' | null = null
  let operations = 0

  async function evaluateCandidate(
    placements: TilePlacement[],
    blankAssignments: Map<number, string>,
  ): Promise<void> {
    if (placements.length === 0) return
    if (!placements.some(({ row, col }) => anchors.has(`${row}:${col}`))) return

    const key = makeSearchStateKey(placements, rack, blankAssignments)
    if (seen.has(key)) return
    if (candidatesEvaluated >= candidateLimit) {
      stopReason = 'candidate-limit'
      return
    }
    if (getNow() >= deadline) {
      stopReason = 'time-limit'
      return
    }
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
      const lengthBonus = Math.max(0, placements.length - 3)
      const heuristicScore = result.proposal.totalScore - shortWordPenalty + lengthBonus
      if (heuristicScore > bestHeuristicScore) {
        bestHeuristicScore = heuristicScore
        bestProposal = result.proposal
      }
    }
    if (candidatesEvaluated % YIELD_EVERY === 0) {
      await new Promise<void>((resolve) => setTimeout(resolve, 0))
    }
  }

  async function searchLine(
    direction: Direction,
    lane: number,
    index: number,
    node: TrieNode,
    wordLength: number,
    placements: TilePlacement[],
    usedRackIndexes: Set<number>,
    blankAssignments: Map<number, string>,
  ): Promise<void> {
    if (stopReason) return
    operations += 1
    if (getNow() >= deadline) {
      stopReason = 'time-limit'
      return
    }
    if (operations % YIELD_EVERY === 0) {
      await new Promise<void>((resolve) => setTimeout(resolve, 0))
      if (getNow() >= deadline) {
        stopReason = 'time-limit'
        return
      }
    }

    if (index === BOARD_SIZE) {
      if (node.terminal && wordLength >= 2) {
        await evaluateCandidate(placements, blankAssignments)
      }
      return
    }

    const coordinate = coordinateAt(direction, lane, index)
    const occupiedTile = getTile(state, coordinate)
    if (occupiedTile) {
      const nextNode = getTrieChild(node, occupiedTile.letter)
      if (!nextNode) return
      await searchLine(
        direction,
        lane,
        index + 1,
        nextNode,
        wordLength + 1,
        placements,
        usedRackIndexes,
        blankAssignments,
      )
      return
    }

    if (node.terminal && wordLength >= 2) {
      await evaluateCandidate(placements, blankAssignments)
    }
    if (stopReason) return

    const allowedLetters = getCrossCheck(crossChecks, direction, coordinate)
    for (let rackIndex = 0; rackIndex < rack.length; rackIndex += 1) {
      const tile = rack[rackIndex]
      if (!tile || usedRackIndexes.has(rackIndex)) continue

      const equivalentEarlierTileAvailable = rack.some((other, otherIndex) =>
        otherIndex < rackIndex &&
        other !== null &&
        !usedRackIndexes.has(otherIndex) &&
        other.letter === tile.letter &&
        other.points === tile.points &&
        other.isBlank === tile.isBlank,
      )
      if (equivalentEarlierTileAvailable) continue

      const letters = tile.isBlank ? POLISH_LETTERS : [tile.letter]
      for (const letter of letters) {
        if (!allowedLetters.has(letter)) continue
        const nextNode = getTrieChild(node, letter)
        if (!nextNode) continue

        usedRackIndexes.add(rackIndex)
        if (tile.isBlank) blankAssignments.set(rackIndex, letter)
        placements.push({ ...coordinate, rackIndex })
        await searchLine(
          direction,
          lane,
          index + 1,
          nextNode,
          wordLength + 1,
          placements,
          usedRackIndexes,
          blankAssignments,
        )
        placements.pop()
        usedRackIndexes.delete(rackIndex)
        if (tile.isBlank) blankAssignments.delete(rackIndex)
        if (stopReason) return
      }
    }
  }

  for (const direction of ['horizontal', 'vertical'] as const) {
    for (let lane = 0; lane < BOARD_SIZE && !stopReason; lane += 1) {
      for (let startIndex = 0; startIndex < BOARD_SIZE; startIndex += 1) {
        if (startIndex > 0 && getTile(state, coordinateAt(direction, lane, startIndex - 1))) {
          continue
        }
        let hasReachableAnchor = false
        let emptySquaresToAnchor = 0
        for (let anchorIndex = startIndex; anchorIndex < BOARD_SIZE; anchorIndex += 1) {
          if (!getTile(state, coordinateAt(direction, lane, anchorIndex))) {
            emptySquaresToAnchor += 1
          }
          const coordinate = coordinateAt(direction, lane, anchorIndex)
          if (
            anchors.has(`${coordinate.row}:${coordinate.col}`) &&
            emptySquaresToAnchor <= rackTileCount
          ) {
            hasReachableAnchor = true
            break
          }
        }
        if (!hasReachableAnchor) continue

        await searchLine(
          direction,
          lane,
          startIndex,
          trie,
          0,
          [],
          new Set(),
          new Map(),
        )
      }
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
