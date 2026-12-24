/**
 * Masonry math tests — port of tests/js/gallery-masonry.test.js (the legacy
 * DOM-item contracts adapted to plain gallery cards).
 */
import { describe, expect, test } from 'vitest'
import type { ItemCardItem } from '../src/api/types'
import {
  MIN_COLUMN_WIDTH,
  clampGalleryAspect,
  distributeToColumns,
  estimateCardHeight,
  getColumnCountForWidth,
  parseGalleryDate,
  sortCardsByDate,
} from '../src/composables/useMasonry'

function card(partial: Partial<ItemCardItem> & { id: string }): ItemCardItem {
  return {
    type: 'item',
    item_type: 'media',
    media_type: 'image',
    title: null,
    original_name: null,
    content_type: null,
    thumb_width: 0,
    thumb_height: 0,
    uploaded_at: null,
    taken_at: null,
    has_thumbnail: false,
    thumbnail_url: null,
    ...partial,
  }
}

describe('parseGalleryDate', () => {
  test('parses ISO strings with microseconds (Python datetime)', () => {
    expect(parseGalleryDate('2026-03-02T11:02:41.820010')).toBe(
      Date.UTC(2026, 2, 2, 11, 2, 41, 820),
    )
  })

  test('normalizes space-separated datetime', () => {
    expect(parseGalleryDate('2026-03-02 11:02:41')).toBe(Date.UTC(2026, 2, 2, 11, 2, 41))
  })

  test('keeps explicit timezone offsets', () => {
    expect(parseGalleryDate('2026-03-02T11:02:41+03:00')).toBe(Date.UTC(2026, 2, 2, 8, 2, 41))
  })

  test('returns 0 for missing or invalid input', () => {
    expect(parseGalleryDate('')).toBe(0)
    expect(parseGalleryDate(undefined)).toBe(0)
    expect(parseGalleryDate('not-a-date')).toBe(0)
  })
})

describe('getColumnCountForWidth', () => {
  test('fits one column per MIN_COLUMN_WIDTH pixels', () => {
    expect(getColumnCountForWidth(MIN_COLUMN_WIDTH * 3)).toBe(3)
    expect(getColumnCountForWidth(MIN_COLUMN_WIDTH * 3 - 1)).toBe(2)
  })

  test('never drops below two columns', () => {
    expect(getColumnCountForWidth(100)).toBe(2)
    expect(getColumnCountForWidth(0)).toBe(2)
  })
})

describe('clampGalleryAspect', () => {
  test('clamps extreme aspect ratios to [0.5, 2.0]', () => {
    expect(clampGalleryAspect(2800, 280)).toBe(2)
    expect(clampGalleryAspect(280, 2800)).toBe(0.5)
    expect(clampGalleryAspect(560, 280)).toBe(2)
  })

  test('defaults to 1 without dimensions', () => {
    expect(clampGalleryAspect(0, 0)).toBe(1)
  })
})

describe('estimateCardHeight', () => {
  test('scales height by aspect ratio', () => {
    // 2:1 landscape in a 280px column -> 140px
    const c = card({ id: 'a', thumb_width: 560, thumb_height: 280 })
    expect(estimateCardHeight(c, 280)).toBe(140)
  })

  test('clamps extreme aspect ratios', () => {
    const panorama = card({ id: 'b', thumb_width: 2800, thumb_height: 280 })
    expect(estimateCardHeight(panorama, 280)).toBe(140)
    const strip = card({ id: 'c', thumb_width: 280, thumb_height: 2800 })
    expect(estimateCardHeight(strip, 280)).toBe(560)
  })

  test('falls back to a square without dimensions', () => {
    const c = card({ id: 'd', thumb_width: 0, thumb_height: 0 })
    expect(estimateCardHeight(c, 280)).toBe(280)
  })

  test('prefers the loaded natural size when provided', () => {
    const c = card({ id: 'e', thumb_width: 0, thumb_height: 0 })
    expect(estimateCardHeight(c, 280, { width: 560, height: 280 })).toBe(140)
  })
})

describe('sortCardsByDate', () => {
  test('sorts newest-first by upload date', () => {
    const older = card({ id: 'old', uploaded_at: '2024-01-15' })
    const newer = card({ id: 'new', uploaded_at: '2024-01-20' })
    expect(sortCardsByDate([older, newer], 'uploaded').map((c) => c.id)).toEqual(['new', 'old'])
  })

  test('taken mode prefers taken_at over uploaded_at', () => {
    const a = card({ id: 'a', uploaded_at: '2024-01-20', taken_at: '2024-01-10' })
    const b = card({ id: 'b', uploaded_at: '2024-01-15', taken_at: '2024-01-25' })
    // By uploaded, a is newer; by taken, b is newer.
    expect(sortCardsByDate([a, b], 'uploaded')[0].id).toBe('a')
    expect(sortCardsByDate([a, b], 'taken')[0].id).toBe('b')
  })

  test('does not mutate the input array', () => {
    const cards = [card({ id: 'x', uploaded_at: '2024-01-15' })]
    sortCardsByDate(cards, 'uploaded')
    expect(cards).toHaveLength(1)
  })
})

describe('distributeToColumns', () => {
  test('places each card into the currently shortest column', () => {
    const tall = card({ id: 'tall', thumb_width: 280, thumb_height: 2800 }) // clamped 0.5 -> h=560
    const wide = card({ id: 'wide', thumb_width: 2800, thumb_height: 280 }) // clamped 2.0 -> h=140
    const columns = distributeToColumns([tall, wide, wide], 2, 280)
    // Column 0 takes 'tall' (560), column 1 takes the first 'wide' (140),
    // the second 'wide' goes to the shorter column 1 (140 < 560).
    expect(columns[0]).toEqual([0])
    expect(columns[1]).toEqual([1, 2])
  })

  test('returns one empty column per requested column', () => {
    const columns = distributeToColumns([], 3, 280)
    expect(columns).toEqual([[], [], []])
  })
})