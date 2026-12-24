/**
 * Masonry math — pure port of gallery-masonry.js helpers (Jest contract in
 * tests/js/gallery-masonry.test.js preserved as vitest tests).
 */
import type { GalleryCard } from '../api/types'

export const MIN_COLUMN_WIDTH = 280
const COLUMN_GAP = 16

/** Column count for a gallery width (legacy: max(2, floor(width / 280))). */
export function getColumnCountForWidth(width: number): number {
  return Math.max(2, Math.floor(width / MIN_COLUMN_WIDTH))
}

/** Clamp an aspect ratio to the legacy 0.5–2.0 gallery bounds. */
export function clampGalleryAspect(width: number, height: number): number {
  if (!width || !height) return 1
  const ratio = width / height
  return Math.min(2, Math.max(0.5, ratio))
}

/**
 * Parse a Python datetime string (space separator, microseconds, optional
 * offset) into epoch ms; 0 for missing/invalid input.
 */
export function parseGalleryDate(value: string | null | undefined): number {
  if (!value) return 0
  let normalized = value.trim().replace(' ', 'T')
  if (!normalized.endsWith('Z') && !/[+-]\d{2}:?\d{2}$/.test(normalized)) {
    normalized += 'Z'
  }
  // Microseconds → milliseconds (Date parses 3 fractional digits max).
  normalized = normalized.replace(
    /(\.\d{3})\d+/,
    (_m, ms: string) => ms,
  )
  const parsed = Date.parse(normalized)
  return Number.isNaN(parsed) ? 0 : parsed
}

export type SortMode = 'uploaded' | 'taken'

/** Legacy date key per sort mode: taken → taken_at||uploaded_at, else reverse. */
export function cardDateKey(card: GalleryCard, mode: SortMode): number {
  const uploaded = parseGalleryDate(card.uploaded_at)
  const taken = parseGalleryDate(card.taken_at)
  if (mode === 'taken') return taken || uploaded
  return uploaded || taken
}

/** Sort cards newest-first (mutates a copy; subfolders are never passed here). */
export function sortCardsByDate(cards: GalleryCard[], mode: SortMode): GalleryCard[] {
  return [...cards].sort((a, b) => cardDateKey(b, mode) - cardDateKey(a, mode))
}

/** Estimated rendered height of a card at a given column width. */
export function estimateCardHeight(
  card: GalleryCard,
  columnWidth: number,
  naturalSize?: { width: number; height: number } | null,
): number {
  let ratio: number
  if (naturalSize && naturalSize.width && naturalSize.height) {
    ratio = clampGalleryAspect(naturalSize.width, naturalSize.height)
  } else {
    const thumbW = 'thumb_width' in card ? card.thumb_width : (card as GalleryCard & { cover_thumb_width?: number | null }).cover_thumb_width
    const thumbH = 'thumb_height' in card ? card.thumb_height : (card as GalleryCard & { cover_thumb_height?: number | null }).cover_thumb_height
    ratio = clampGalleryAspect(thumbW ?? 0, thumbH ?? 0)
  }
  return columnWidth / ratio
}

/**
 * Distribute sorted cards into the shortest column (heights tracked in px,
 * gap included). Returns the card indices per column.
 */
export function distributeToColumns(
  cards: GalleryCard[],
  columnCount: number,
  columnWidth: number,
  naturalSizes?: Map<string, { width: number; height: number }>,
): number[][] {
  const columns: number[][] = Array.from({ length: columnCount }, () => [])
  const heights = new Array<number>(columnCount).fill(0)
  cards.forEach((card, index) => {
    let target = 0
    for (let c = 1; c < columnCount; c++) {
      if (heights[c] < heights[target]) target = c
    }
    columns[target].push(index)
    const natural = naturalSizes?.get(String(card.id)) ?? null
    heights[target] += estimateCardHeight(card, columnWidth, natural) + COLUMN_GAP
  })
  return columns
}