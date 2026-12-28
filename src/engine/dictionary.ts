export interface WordDictionary {
  has(word: string): boolean
}

export type DictionaryMode = 'casual' | 'full'

export interface ModeAwareDictionary extends WordDictionary {
  hasInMode(word: string, mode: DictionaryMode): boolean
}

export function createValidationDictionary(
  common: WordDictionary,
  profanity: WordDictionary,
): WordDictionary {
  return {
    has(word: string): boolean {
      return common.has(word) || profanity.has(word)
    },
  }
}

export function parseDictionary(rawText: string): Set<string> {
  return new Set(
    rawText
      .split(/\r\n?|\n/)
      .map((word) => word.trim().toLocaleUpperCase('pl-PL'))
      .filter((word) => word.length > 0),
  )
}

export function createModeAwareDictionary(
  common: WordDictionary,
  extended: WordDictionary | null = null,
): ModeAwareDictionary {
  return {
    has(word: string): boolean {
      return common.has(word)
    },
    hasInMode(word: string, mode: DictionaryMode): boolean {
      return common.has(word) || (mode === 'full' && extended?.has(word) === true)
    },
  }
}
