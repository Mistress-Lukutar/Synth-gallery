/**
 * Search query helper tests — port of tests/js/gallery-search.test.js.
 */
import { describe, expect, test } from 'vitest'
import { applySuggestionToInput, parseSearchQuery } from '../src/lib/searchQuery'

describe('parseSearchQuery', () => {
  test('returns the last word as the current word', () => {
    const parsed = parseSearchQuery('cat sitting')
    expect(parsed.currentWord).toBe('sitting')
    expect(parsed.isNegative).toBe(false)
    expect(parsed.searchWord).toBe('sitting')
  })

  test('detects a negative tag search', () => {
    const parsed = parseSearchQuery('cat -wat')
    expect(parsed.currentWord).toBe('-wat')
    expect(parsed.isNegative).toBe(true)
    expect(parsed.searchWord).toBe('wat')
  })

  test('lowercases the current word', () => {
    expect(parseSearchQuery('CAT').currentWord).toBe('cat')
  })

  test('splits on any whitespace run', () => {
    expect(parseSearchQuery('a  b\tc').words).toEqual(['a', 'b', 'c'])
  })
})

describe('applySuggestionToInput', () => {
  test('replaces the last word and keeps a trailing space', () => {
    expect(applySuggestionToInput('cat sit', 'sitting', false)).toBe('cat sitting ')
  })

  test('preserves the negative marker', () => {
    expect(applySuggestionToInput('cat -wat', 'water', true)).toBe('cat -water ')
  })

  test('handles a single-word input', () => {
    expect(applySuggestionToInput('ca', 'cat', false)).toBe('cat ')
  })
})