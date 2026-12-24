/**
 * Search query helpers — pure port of gallery-search.js (Jest contract in
 * tests/js/gallery-search.test.js preserved as vitest tests).
 */

export interface ParsedSearchQuery {
  words: string[]
  currentWord: string
  isNegative: boolean
  searchWord: string
}

/** Split into words and describe the word being typed ("-word" = negative). */
export function parseSearchQuery(query: string): ParsedSearchQuery {
  const words = query.split(/\s+/)
  const currentWord = (words[words.length - 1] ?? '').toLowerCase()
  const isNegative = currentWord.startsWith('-')
  const searchWord = isNegative ? currentWord.substring(1) : currentWord
  return { words, currentWord, isNegative, searchWord }
}

/** Replace the last word with a picked suggestion, keeping the negative marker. */
export function applySuggestionToInput(value: string, tag: string, wasNegative: boolean): string {
  const words = value.trim().split(/\s+/)
  words[words.length - 1] = (wasNegative ? '-' : '') + tag
  return words.join(' ') + ' '
}