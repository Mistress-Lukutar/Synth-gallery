/**
 * Lightbox album-context tests — the openAlbum contract from the checklist:
 * matching_item_ids filtering (tag search), the empty-album placeholder and
 * the nav-card mapping used by the album bars.
 */
import { createPinia, setActivePinia } from 'pinia'
import { beforeEach, describe, expect, test } from 'vitest'
import type { AlbumDetail, AlbumItem } from '../src/api/endpoints/albums'
import { useLightboxStore } from '../src/stores/lightbox'

function item(id: string, mediaType = 'image'): AlbumItem {
  return {
    id,
    title: `Photo ${id}`,
    media_type: mediaType,
    thumb_width: 100,
    thumb_height: 80,
    taken_at: null,
    position: 0,
  }
}

function album(items: AlbumItem[], name = 'Album'): AlbumDetail {
  return {
    id: 'album-1',
    name,
    created_at: '2026-01-01T00:00:00',
    cover_item_id: items[0]?.id ?? null,
    user_id: 1,
    item_count: items.length,
    items,
    can_edit: true,
  }
}

beforeEach(() => {
  setActivePinia(createPinia())
})

describe('openAlbum', () => {
  test('opens every item when no matching filter is given', () => {
    const lightbox = useLightboxStore()
    lightbox.openAlbum(album([item('a'), item('b'), item('c')]))

    expect(lightbox.open).toBe(true)
    expect(lightbox.emptyAlbum).toBe(false)
    expect(lightbox.albumContext?.photoIds).toEqual(['a', 'b', 'c'])
    expect(lightbox.navCards.map((c) => c.id)).toEqual(['a', 'b', 'c'])
    expect(lightbox.index).toBe(0)
  })

  test('matching_item_ids filters the contents, album order preserved', () => {
    const lightbox = useLightboxStore()
    lightbox.openAlbum(album([item('a'), item('b'), item('c')]), ['c', 'a'])

    expect(lightbox.albumContext?.photoIds).toEqual(['a', 'c'])
    expect(lightbox.navCards.map((c) => c.id)).toEqual(['a', 'c'])
  })

  test('an empty matching list means "no filter" (legacy length > 0 check)', () => {
    const lightbox = useLightboxStore()
    lightbox.openAlbum(album([item('a'), item('b')]), [])

    expect(lightbox.emptyAlbum).toBe(false)
    expect(lightbox.albumContext?.photoIds).toEqual(['a', 'b'])
  })

  test('a genuinely empty album opens the placeholder view', () => {
    const lightbox = useLightboxStore()
    lightbox.openAlbum(album([]))

    expect(lightbox.open).toBe(true)
    expect(lightbox.emptyAlbum).toBe(true)
    expect(lightbox.navCards).toEqual([])
    expect(lightbox.albumContext?.photoIds).toEqual([])
  })

  test('a matching filter with no intersection also opens the placeholder', () => {
    const lightbox = useLightboxStore()
    lightbox.openAlbum(album([item('a'), item('b')]), ['zzz'])

    expect(lightbox.emptyAlbum).toBe(true)
    expect(lightbox.navCards).toEqual([])
  })

  test('resets zoom, details and album editor state', () => {
    const lightbox = useLightboxStore()
    lightbox.zoom.scale = 3
    lightbox.detailsOpen = true
    lightbox.albumEditorOpen = true
    lightbox.openAlbum(album([item('a')]))

    expect(lightbox.zoom.scale).toBe(1)
    expect(lightbox.detailsOpen).toBe(false)
    expect(lightbox.albumEditorOpen).toBe(false)
  })

  test('video items keep their media_type on the nav card', () => {
    const lightbox = useLightboxStore()
    lightbox.openAlbum(album([item('v', 'video')]))

    expect(lightbox.navCards[0]).toMatchObject({ id: 'v', media_type: 'video' })
  })
})

describe('step', () => {
  test('wraps around in both directions', () => {
    const lightbox = useLightboxStore()
    lightbox.openAlbum(album([item('a'), item('b'), item('c')]))

    lightbox.step(1)
    expect(lightbox.current?.id).toBe('b')
    lightbox.step(-1)
    lightbox.step(-1)
    expect(lightbox.current?.id).toBe('c')
    lightbox.step(1)
    expect(lightbox.current?.id).toBe('a')
  })

  test('does nothing on an empty album', () => {
    const lightbox = useLightboxStore()
    lightbox.openAlbum(album([]))
    lightbox.step(1)
    expect(lightbox.navCards).toEqual([])
  })
})