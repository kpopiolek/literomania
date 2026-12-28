import { describe, expect, it } from 'vitest'
import { parseDictionary } from './dictionary.ts'

describe('dictionary parsing', () => {
  it('trims, normalizes, and deduplicates entries including Polish letters', () => {
    expect(parseDictionary(' kot \r\nKOT\nżółć\nŻÓŁĆ\n')).toEqual(
      new Set(['KOT', 'ŻÓŁĆ']),
    )
  })

  it('ignores empty lines', () => {
    expect(parseDictionary('\n \r\n')).toEqual(new Set())
  })
})
