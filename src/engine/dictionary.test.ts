import { describe, expect, it } from 'vitest'
import {
  createModeAwareDictionary,
  createValidationDictionary,
  getWordTrie,
  parseDictionary,
} from './dictionary.ts'

describe('dictionary parsing', () => {
  it('trims, normalizes, and deduplicates entries including Polish letters', () => {
    expect(parseDictionary(' kot \r\nKOT\nżółć\nŻÓŁĆ\n')).toEqual(
      new Set(['KOT', 'ŻÓŁĆ']),
    )
  })

  it('ignores empty lines', () => {
    expect(parseDictionary('\n \r\n')).toEqual(new Set())
  })

  it('checks casual and full modes across common and extended dictionaries', () => {
    const dictionary = createModeAwareDictionary(
      parseDictionary('KOT\nPIES'),
      parseDictionary('AŁMAZ\nRAZ'),
    )

    expect(dictionary.hasInMode('KOT', 'casual')).toBe(true)
    expect(dictionary.hasInMode('RAZ', 'casual')).toBe(false)
    expect(dictionary.hasInMode('RAZ', 'full')).toBe(true)
  })

  it('creates validation dictionary without merging sets', () => {
    const common = parseDictionary('KOT\nPIES')
    const profanity = parseDictionary('CHOLERA')
    const dictionary = createValidationDictionary(common, profanity)

    expect(dictionary.has('KOT')).toBe(true)
    expect(dictionary.has('CHOLERA')).toBe(true)
    expect(dictionary.has('BRAK')).toBe(false)
  })

  it('caches a trie and rebuilds it when the source set changes size', () => {
    const words = parseDictionary('KOT\nPIES')
    const trie = getWordTrie(words)

    expect(getWordTrie(words)).toBe(trie)
    words.add('DOM')
    expect(getWordTrie(words)).not.toBe(trie)
    expect(getWordTrie(words).children.get('D')?.terminal).toBe(false)
    expect(getWordTrie(words).children.get('D')?.children.get('O')?.children.get('M')?.terminal)
      .toBe(true)
  })
})
