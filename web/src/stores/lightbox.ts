import { defineStore } from 'pinia'
import { computed, reactive, ref } from 'vue'
import type { GalleryCard } from '../api/types'

const MAX_ZOOM = 5

/**
 * Lightbox state: the open item, its navigation order (media items of the
 * current view) and zoom/pan. Mirrors gallery-lightbox.js module state.
 */
export const useLightboxStore = defineStore('lightbox', () => {
  const open = ref(false)
  const navCards = ref<GalleryCard[]>([])
  const index = ref(0)
  const detailsOpen = ref(false)
  const zoom = reactive({ scale: 1, x: 0, y: 0 })

  const current = computed<GalleryCard | null>(() => navCards.value[index.value] ?? null)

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
    resetZoom()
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

  return { open, navCards, index, detailsOpen, zoom, current, openWith, step, close, zoomBy, toggleZoom, pan, resetZoom }
})