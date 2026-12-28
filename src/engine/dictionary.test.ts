import { describe, expect, it } from 'vitest'
import { createModeAwareDictionary, parseDictionary } from './dictionary.ts'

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
})
