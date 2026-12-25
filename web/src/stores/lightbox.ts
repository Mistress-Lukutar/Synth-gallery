import { defineStore } from 'pinia'
import { computed, reactive, ref } from 'vue'
import type { AlbumDetail } from '../api/endpoints/albums'
import type { GalleryCard, ItemCardItem } from '../api/types'

const MAX_ZOOM = 5

/** Album context for the lightbox bars + edit-album button. */
export interface AlbumContext {
  albumId: string
  albumName: string
  photoIds: string[]
}

/**
 * Lightbox state: the open item, its navigation order (media items of the
 * current view or an album), album context, zoom/pan and the album editor
 * toggle. Mirrors gallery-lightbox.js + gallery-albums.js module state.
 */
export const useLightboxStore = defineStore('lightbox', () => {
  const open = ref(false)
  const navCards = ref<GalleryCard[]>([])
  const index = ref(0)
  const detailsOpen = ref(false)
  const zoom = reactive({ scale: 1, x: 0, y: 0 })
  const albumContext = ref<AlbumContext | null>(null)
  const emptyAlbum = ref(false)
  const albumEditorOpen = ref(false)

  const current = computed<GalleryCard | null>(() => navCards.value[index.value] ?? null)
  const isNote = computed(
    () => current.value?.type === 'item' && (current.value as ItemCardItem).item_type === 'note',
  )

  function resetZoom(): void {
    zoom.scale = 1
    zoom.x = 0
    zoom.y = 0
  }

  function openWith(card: GalleryCard, order: GalleryCard[]): void {
    navCards.value = order
    const at = order.findIndex((c) => c.id === card.id)
    index.value = at >= 0 ? at : 0
    open.value = true
    detailsOpen.value = false
    albumContext.value = null
    emptyAlbum.value = false
    albumEditorOpen.value = false
    resetZoom()
  }

  /** Album item -> lightbox nav card (media rendering only needs these). */
  function albumNavCard(item: AlbumDetail['items'][number]): ItemCardItem {
    return {
      type: 'item',
      item_type: 'media',
      id: item.id,
      title: item.title || null,
      original_name: item.title || null,
      media_type: item.media_type === 'video' ? 'video' : 'image',
      content_type: null,
      thumb_width: item.thumb_width,
      thumb_height: item.thumb_height,
      uploaded_at: null,
      taken_at: item.taken_at,
      has_thumbnail: true,
      thumbnail_url: null,
    }
  }

  /**
   * Open an album in the lightbox. `matchingItemIds` (tag search) filters
   * the album down to the items that matched the query. `focusItemId`
   * (deep links) starts at that member instead of the first one. Empty
   * albums open the placeholder view.
   */
  function openAlbum(
    album: AlbumDetail,
    matchingItemIds?: string[] | null,
    focusItemId?: string | null,
  ): void {
    let items = album.items
    if (matchingItemIds && matchingItemIds.length) {
      const allowed = new Set(matchingItemIds)
      items = items.filter((it) => allowed.has(it.id))
    }
    albumContext.value = { albumId: album.id, albumName: album.name, photoIds: items.map((i) => i.id) }
    detailsOpen.value = false
    albumEditorOpen.value = false
    resetZoom()
    if (!items.length) {
      emptyAlbum.value = true
      navCards.value = []
      index.value = 0
      open.value = true
      return
    }
    emptyAlbum.value = false
    navCards.value = items.map(albumNavCard)
    const focusAt = focusItemId ? items.findIndex((it) => it.id === focusItemId) : -1
    index.value = focusAt >= 0 ? focusAt : 0
    open.value = true
  }

  function step(delta: number): void {
    if (!navCards.value.length) return
    index.value = (index.value + delta + navCards.value.length) % navCards.value.length
    detailsOpen.value = false
    resetZoom()
  }

  function close(): void {
    open.value = false
    detailsOpen.value = false
    albumContext.value = null
    emptyAlbum.value = false
    albumEditorOpen.value = false
    resetZoom()
  }

  function zoomBy(factor: number): void {
    const next = Math.min(MAX_ZOOM, Math.max(1, zoom.scale * factor))
    zoom.scale = next
    if (next === 1) {
      zoom.x = 0
      zoom.y = 0
    }
  }

  function toggleZoom(): void {
    if (zoom.scale > 1) resetZoom()
    else zoom.scale = 2
  }

  function pan(dx: number, dy: number): void {
    if (zoom.scale <= 1) return
    zoom.x += dx
    zoom.y += dy
  }

  return {
    open,
    navCards,
    index,
    detailsOpen,
    zoom,
    current,
    isNote,
    albumContext,
    emptyAlbum,
    albumEditorOpen,
    openWith,
    openAlbum,
    step,
    close,
    zoomBy,
    toggleZoom,
    pan,
    resetZoom,
  }
})