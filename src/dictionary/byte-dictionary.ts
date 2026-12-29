import type { WordDictionary } from '../engine/dictionary.ts'

const lineFeed = 0x0a
const encoder = new TextEncoder()

function compareWord(
  bytes: Uint8Array,
  start: number,
  end: number,
  word: Uint8Array,
): number {
  const sharedLength = Math.min(end - start, word.length)
  for (let index = 0; index < sharedLength; index += 1) {
    const difference = bytes[start + index] - word[index]
    if (difference !== 0) return difference
  }
  return end - start - word.length
}

export function createUtf8ByteDictionary(bytes: Uint8Array): WordDictionary {
  return {
    has(word: string): boolean {
      const encodedWord = encoder.encode(word.toLocaleUpperCase('pl-PL'))
      if (encodedWord.length === 0) return false

      let low = 0
      let high = bytes.length
      while (low < high) {
        const midpoint = low + Math.floor((high - low) / 2)
        let start = midpoint
        while (start > 0 && bytes[start - 1] !== lineFeed) start -= 1

        let end = midpoint
        while (end < bytes.length && bytes[end] !== lineFeed) end += 1

        const comparison = compareWord(bytes, start, end, encodedWord)
        if (comparison === 0) return true
        if (comparison < 0) {
          low = end < bytes.length ? end + 1 : end
        } else {
          high = start
        }
      }

      return false
    },
  }
}
