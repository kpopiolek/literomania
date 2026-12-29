import { describe, expect, it } from 'vitest'
import dictionaryText from '../public/dictionary-common.txt?raw'
import extendedText from '../public/dictionary-extended.txt?raw'
import profanityText from '../public/dictionary-profanity.txt?raw'
import { createUtf8ByteDictionary } from './dictionary/byte-dictionary.ts'
import { parseDictionary } from './engine/dictionary.ts'

const encoder = new TextEncoder()
const commonDictionary = parseDictionary(dictionaryText)
const extendedDictionary = createUtf8ByteDictionary(encoder.encode(extendedText))
const profanityDictionary = parseDictionary(profanityText)
const denylistText = Object.values(
  import.meta.glob<string>('../data/raw/deny.txt', {
    eager: true,
    import: 'default',
    query: '?raw',
  }),
)[0] ?? [
  'AD', 'AR', 'AS', 'AT', 'AZ', 'BE', 'CE', 'DE', 'EE', 'EL',
  'EM', 'EN', 'ER', 'ES', 'ET', 'EW', 'FA', 'GO', 'HA', 'ID',
  'IM', 'IN', 'JE', 'KA', 'KI', 'KM', 'KU', 'LA', 'LI', 'ME',
  'NI', 'NU', 'OS', 'OW', 'OZ', 'RE', 'RH', 'RO', 'SI', 'SU',
  'TV', 'UD', 'UM', 'WA', 'WC', 'WE', 'WF', 'WU', 'ZE',
].join('\n')
const denylist = parseDictionary(denylistText)
const allowedLetters = /^[A-PR-UWYZĄĆĘŁŃÓŚŹŻ]{2,15}$/

function isStrictlyByteSorted(bytes: Uint8Array): boolean {
  let previousStart = 0
  let previousEnd = -1
  let lineStart = 0

  for (let lineEnd = 0; lineEnd <= bytes.length; lineEnd += 1) {
    if (lineEnd !== bytes.length && bytes[lineEnd] !== 0x0a) continue
    if (lineStart === lineEnd) {
      if (lineEnd === bytes.length) break
      return false
    }
    if (previousEnd >= 0) {
      const previousLength = previousEnd - previousStart
      const currentLength = lineEnd - lineStart
      const sharedLength = Math.min(previousLength, currentLength)
      let comparison = 0
      for (let index = 0; index < sharedLength; index += 1) {
        comparison = bytes[previousStart + index] - bytes[lineStart + index]
        if (comparison !== 0) break
      }
      if (
        comparison > 0 ||
        (comparison === 0 && previousLength >= currentLength)
      ) {
        return false
      }
    }
    previousStart = lineStart
    previousEnd = lineEnd
    lineStart = lineEnd + 1
  }
  return true
}

describe('active common dictionary data', () => {
  it('keeps common words available to the bot and hints', () => {
    for (const word of ['KORA', 'KORY', 'RÓŻA', 'MAJA', 'JASNY', 'WEEKEND']) {
      expect(commonDictionary.has(word), word).toBe(true)
    }
  })

  it('accepts everyday words and rejects proper names in the extended dictionary', () => {
    for (const word of [
      'BARSZCZ',
      'BARSZCZU',
      'ŻUREK',
      'BIGOS',
      'PIEROGI',
      'KALAFIOR',
      'SZCZYPIOREK',
      'KOPER',
      'MAKOWIEC',
      'PĄCZEK',
      'GRABIE',
      'MŁOTEK',
      'SŁOIK',
      'OGÓREK',
      'KOMPOT',
      'ŚLEDŹ',
      'KISZKA',
      'BURAK',
      'RĘCZNIK',
      'WIDELEC',
      'TALERZ',
      'KORA',
      'KORY',
      'RÓŻA',
    ]) {
      expect(extendedDictionary.has(word), word).toBe(true)
    }

    for (const word of ['KRAKÓW', 'WARSZAWA', 'WISŁA', 'FACEBOOK']) {
      expect(commonDictionary.has(word), word).toBe(false)
      expect(extendedDictionary.has(word), word).toBe(false)
    }

    for (const word of ['QWERTY', 'VISA', 'XEROX']) {
      expect(commonDictionary.has(word), word).toBe(false)
      expect(extendedDictionary.has(word), word).toBe(false)
    }
  })

  it('applies the denylist and strict Polish-word pattern to both dictionaries', () => {
    expect(denylist.size).toBe(49)
    for (const word of denylist) {
      expect(commonDictionary.has(word), `common: ${word}`).toBe(false)
      expect(extendedDictionary.has(word), `extended: ${word}`).toBe(false)
    }

    expect([...commonDictionary].every((word) => allowedLetters.test(word))).toBe(true)
    const extendedWords = extendedText.split('\n').filter((word) => word.length > 0)
    expect(extendedWords.every((word) => allowedLetters.test(word))).toBe(true)
  })

  it('includes every common word and rejects new two-letter words', () => {
    expect(commonDictionary.has('DNĄ')).toBe(true)
    expect(extendedDictionary.has('DNĄ')).toBe(true)

    for (const word of commonDictionary) {
      expect(extendedDictionary.has(word), `extended: ${word}`).toBe(true)
    }

    const commonTwoLetter = [...commonDictionary]
      .filter((word) => word.length === 2)
      .sort()
    const extendedTwoLetter = extendedText
      .split('\n')
      .filter((word) => word.length === 2)
    expect(extendedTwoLetter).toEqual(commonTwoLetter)

    for (const word of ['IŁ', 'ÓD', 'EŃ']) {
      expect(commonDictionary.has(word), `common: ${word}`).toBe(false)
      expect(extendedDictionary.has(word), `extended: ${word}`).toBe(false)
    }
  })

  it('writes the extended dictionary as strictly UTF-8 byte-sorted LF lines', () => {
    expect(extendedText.includes('\r')).toBe(false)
    expect(isStrictlyByteSorted(encoder.encode(extendedText))).toBe(true)
  })

  it('rejects unrecognized foreign words and profanity stays separate', () => {
    for (const word of [
      'HELLO',
      'COMPUTER',
      'PALERO',
      'PALILIS',
      'MACGREGOREM',
      'SPORTSCOM3',
    ]) {
      expect(commonDictionary.has(word), word).toBe(false)
      expect(extendedDictionary.has(word), word).toBe(false)
    }

    expect(profanityDictionary.size).toBeGreaterThan(0)
    expect([...profanityDictionary].some((word) => commonDictionary.has(word))).toBe(false)
    expect([...profanityDictionary].some((word) => extendedDictionary.has(word))).toBe(false)
  })

})
