export interface WordDictionary {
  has(word: string): boolean
}

export interface IterableWordDictionary extends WordDictionary, Iterable<string> {
  readonly size?: number
}

export interface TrieNode {
  children: Map<string, TrieNode>
  terminal: boolean
}

export type DictionaryMode = 'casual' | 'full'

export interface ModeAwareDictionary extends WordDictionary {
  hasInMode(word: string, mode: DictionaryMode): boolean
}

const trieCache = new WeakMap<
  IterableWordDictionary,
  { size: number | undefined; trie: TrieNode }
>()

export function getWordTrie(dictionary: IterableWordDictionary): TrieNode {
  if (!(Symbol.iterator in dictionary) || typeof dictionary[Symbol.iterator] !== 'function') {
    throw new TypeError('The bot dictionary must be iterable to build its word trie.')
  }

  const size = dictionary.size
  const cached = trieCache.get(dictionary)
  if (cached && cached.size === size) return cached.trie

  const root: TrieNode = { children: new Map(), terminal: false }
  for (const entry of dictionary) {
    let node = root
    for (const letter of entry.toLocaleUpperCase('pl-PL')) {
      let child = node.children.get(letter)
      if (!child) {
        child = { children: new Map(), terminal: false }
        node.children.set(letter, child)
      }
      node = child
    }
    if (entry.length > 0) node.terminal = true
  }

  trieCache.set(dictionary, { size, trie: root })
  return root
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
