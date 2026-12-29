import type { WordDictionary } from './engine/dictionary.ts'
import type { MoveAnalysisResult, MoveProposal } from './engine/types.ts'

export interface UnknownMoveWords {
  mainWord: string | null
  crossWords: string[]
}

export type MoveApprovalStep = 'main' | 'cross' | 'opponent'

export function getNextMoveApprovalStep(
  currentStep: MoveApprovalStep,
  hasUnknownCrossWords: boolean,
  requireOpponentAcceptance: boolean,
): MoveApprovalStep | null {
  if (currentStep === 'main' && hasUnknownCrossWords) return 'cross'
  if (currentStep !== 'opponent' && requireOpponentAcceptance) return 'opponent'
  return null
}

export function findUnknownMoveWords(
  proposal: MoveProposal,
  dictionary: WordDictionary,
): UnknownMoveWords {
  const firstPlacement = proposal.placements[0]
  if (!firstPlacement) return { mainWord: null, crossWords: [] }

  const isVertical = proposal.placements.every(({ col }) => col === firstPlacement.col)
  const placementKeys = new Set(
    proposal.placements.map(({ row, col }) => `${row}:${col}`),
  )
  const mainWord = proposal.words.find(({ cells }) =>
    cells.every(({ col }) => isVertical ? col === firstPlacement.col : true) &&
    cells.every(({ row }) => isVertical || row === firstPlacement.row) &&
    [...placementKeys].every((key) => cells.some(({ row, col }) => `${row}:${col}` === key)),
  )
  const unknown = proposal.words
    .filter(({ word }) => !dictionary.has(word.toLocaleUpperCase('pl-PL')))

  return {
    mainWord: mainWord && unknown.includes(mainWord) ? mainWord.word : null,
    crossWords: unknown
      .filter((word) => word !== mainWord)
      .map(({ word }) => word),
  }
}

export function getMoveFeedbackMessage(
  analysis: MoveAnalysisResult | null,
  validationMessage: string,
  botMessage: string,
): string | null {
  if (analysis && !analysis.ok && analysis.code !== 'UNKNOWN_WORD') {
    return analysis.message
  }
  if (validationMessage) return validationMessage
  if (analysis && !analysis.ok) return analysis.message
  return botMessage || null
}

export function getHintRackIndexes(proposal: MoveProposal | null): number[] {
  if (!proposal) return []
  return [...new Set(proposal.placements.map(({ rackIndex }) => rackIndex))]
}

export function getNoHintMoveMessage(bagTileCount: number): string {
  return bagTileCount > 0
    ? 'Nie znaleziono żadnego słowa — pomiń turę lub wymień litery.'
    : 'Nie znaleziono żadnego słowa — brak liter w woreczku, pomiń turę.'
}
