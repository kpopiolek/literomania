import { describe, expect, it } from 'vitest'
import { createUtf8ByteDictionary } from './byte-dictionary.ts'

const encoder = new TextEncoder()

describe('UTF-8 byte dictionary', () => {
  it('finds the first and last entries in byte-sorted data', () => {
    const dictionary = createUtf8ByteDictionary(encoder.encode('BAR\nŻUREK\n'))

    expect(dictionary.has('BAR')).toBe(true)
    expect(dictionary.has('żurek')).toBe(true)
  })

  it('handles empty and single-entry buffers', () => {
    expect(createUtf8ByteDictionary(new Uint8Array()).has('KOT')).toBe(false)

    const dictionary = createUtf8ByteDictionary(encoder.encode('KOT\n'))
    expect(dictionary.has('KOT')).toBe(true)
    expect(dictionary.has('PIES')).toBe(false)
  })

  it('compares complete UTF-8 words rather than matching prefixes', () => {
    const dictionary = createUtf8ByteDictionary(encoder.encode('BARSZCZ\nŻUREK\n'))

    expect(dictionary.has('barszcz')).toBe(true)
    expect(dictionary.has('bar')).toBe(false)
    expect(dictionary.has('barszczu')).toBe(false)
    expect(dictionary.has('żurek')).toBe(true)
    expect(dictionary.has('żur')).toBe(false)
  })
})
