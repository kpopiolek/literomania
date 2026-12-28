export interface WordDictionary {
  has(word: string): boolean
}

export function parseDictionary(rawText: string): Set<string> {
  return new Set(
    rawText
      .split(/\r\n?|\n/)
      .map((word) => word.trim().toLocaleUpperCase('pl-PL'))
      .filter((word) => word.length > 0),
  )
}
