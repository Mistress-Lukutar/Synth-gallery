<script setup lang="ts">
/**
 * Lightbox — Vue port of gallery-lightbox.js (media view core: open/close,
 * prev/next, zoom/pan, JXL fallback, unsupported-video overlay, copy link).
 * Album context, note reader and the details panel arrive in later stages.
 */
import { onBeforeUnmount, onMounted, ref, watch } from 'vue'
import { apiUrl } from '../../api/client'
import type { ItemCardItem } from '../../api/types'
import { useLightboxStore } from '../../stores/lightbox'
import ItemDetailsPanel from './ItemDetailsPanel.vue'

const emit = defineEmits<{ 'open-details': [] }>()

const lightbox = useLightboxStore()

const item = ref<ItemCardItem | null>(null)
const imgFallbackTried = ref(false)
const videoFailed = ref(false)
let dragState: { x: number; y: number } | null = null

watch(
  () => lightbox.current,
  (card) => {
    item.value = card && card.type === 'item' ? (card as ItemCardItem) : null
    imgFallbackTried.value = false
    videoFailed.value = false
  },
  { immediate: true },
)

function mediaUrl(id: string, jpeg = false): string {
  return apiUrl(`/files/${id}${jpeg ? '?format=jpeg' : ''}`)
}

function onImageError(): void {
  // JXL (or any format the browser cannot decode) → JPEG fallback route.
  if (!imgFallbackTried.value) {
    imgFallbackTried.value = true
  }
}

function onKeydown(event: KeyboardEvent): void {
  if (!lightbox.open) return
  if (event.key === 'Escape') lightbox.close()
  else if (event.key === 'ArrowLeft') lightbox.step(-1)
  else if (event.key === 'ArrowRight') lightbox.step(1)
}

onMounted(() => window.addEventListener('keydown', onKeydown))
onBeforeUnmount(() => window.removeEventListener('keydown', onKeydown))

function onWheel(event: WheelEvent): void {
  if (!item.value) return
  event.preventDefault()
  lightbox.zoomBy(event.deltaY < 0 ? 1.15 : 1 / 1.15)
}

function onPointerDown(event: PointerEvent): void {
  dragState = { x: event.clientX, y: event.clientY }
  ;(event.target as HTMLElement).setPointerCapture?.(event.pointerId)
}

function onPointerMove(event: PointerEvent): void {
  if (!dragState) return
  lightbox.pan(event.clientX - dragState.x, event.clientY - dragState.y)
  dragState = { x: event.clientX, y: event.clientY }
}

function onPointerUp(): void {
  dragState = null
}

async function copyLink(): Promise<void> {
  const card = lightbox.current
  if (!card) return
  const base = window.__SYNTH_BASE_URL__ ?? '/'
  const params = new URLSearchParams({ photo_id: String(card.id) })
  const folderId = new URLSearchParams(location.search).get('folder_id')
  if (folderId) params.set('folder_id', folderId)
  const url = `${location.origin}${base}?${params.toString()}`
  try {
    await navigator.clipboard.writeText(url)
  } catch {
    // Clipboard denied (insecure context) — ignore, same as legacy fallback.
  }
}

const mediaStyle = () => ({
  transform: `translate(${lightbox.zoom.x}px, ${lightbox.zoom.y}px) scale(${lightbox.zoom.scale})`,
  cursor: lightbox.zoom.scale > 1 ? 'grab' : 'zoom-in',
})
</script>

<template>
  <div v-if="lightbox.open && item" id="lightbox" class="lightbox">
    <div class="lightbox-overlay" @click="lightbox.close()"></div>

    <div class="lightbox-top-bar">
      <button class="lightbox-close" title="Close (Esc)" type="button" @click="lightbox.close()">
        &times;
      </button>
    </div>

    <div class="lightbox-bottom-bar">
      <div class="lightbox-bottom-spacer"></div>
      <button
        class="lightbox-bottom-btn"
        title="Copy link"
        type="button"
        @click="copyLink"
      >
        <svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2">
          <path d="M10 13a5 5 0 0 0 7.54.54l3-3a5 5 0 0 0-7.07-7.07l-1.72 1.71" />
          <path d="M14 11a5 5 0 0 0-7.54-.54l-3 3a5 5 0 0 0 7.07 7.07l1.71-1.71" />
        </svg>
      </button>
      <button class="lightbox-bottom-btn hidden" title="Edit Album" type="button">
        <svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2">
          <rect x="3" y="3" width="7" height="7" rx="1" />
          <rect x="14" y="3" width="7" height="7" rx="1" />
          <rect x="3" y="14" width="7" height="7" rx="1" />
          <rect x="14" y="14" width="7" height="7" rx="1" />
        </svg>
      </button>
      <button
        class="lightbox-bottom-btn"
        title="Edit Details"
        type="button"
        @click="emit('open-details')"
      >
        <svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2">
          <path d="M11 4H4a2 2 0 0 0-2 2v14a2 2 0 0 0 2 2h14a2 2 0 0 0 2-2v-7" />
          <path d="M18.5 2.5a2.121 2.121 0 0 1 3 3L12 15l-4 1 1-4 9.5-9.5z" />
        </svg>
      </button>
    </div>

    <button
      class="lightbox-nav lightbox-prev"
      title="Previous (←)"
      type="button"
      @click="lightbox.step(-1)"
    >
      ‹
    </button>
    <button
      class="lightbox-nav lightbox-next"
      title="Next (→)"
      type="button"
      @click="lightbox.step(1)"
    >
      ›
    </button>

    <div class="lightbox-album-indicator hidden">
      <div class="album-indicator-bars"></div>
    </div>

    <div class="lightbox-main">
      <div
        class="lightbox-content"
        @wheel="onWheel"
        @pointerdown="onPointerDown"
        @pointermove="onPointerMove"
        @pointerup="onPointerUp"
        @dblclick="lightbox.toggleZoom()"
      >
        <div class="lightbox-media" id="lightbox-media" :style="mediaStyle()">
          <video
            v-if="item.media_type === 'video'"
            :src="mediaUrl(item.id)"
            controls
            autoplay
            @error="videoFailed = true"
          ></video>
          <div v-if="videoFailed" class="video-unsupported-overlay">
            <p>This video format cannot be played in the browser.</p>
            <a :href="mediaUrl(item.id)" download>Download</a>
          </div>
          <img
            v-else
            :src="mediaUrl(item.id, imgFallbackTried)"
            :alt="item.title ?? item.original_name ?? ''"
            @error="onImageError"
          />
        </div>
      </div>
    </div>

    <ItemDetailsPanel />
  </div>
</template>

<style scoped>
.lightbox-media {
  position: relative;
}

.video-unsupported-overlay {
  position: absolute;
  inset: 0;
  display: flex;
  flex-direction: column;
  align-items: center;
  justify-content: center;
  gap: 0.75rem;
  background: rgba(0, 0, 0, 0.75);
  color: var(--text);
  text-align: center;
  padding: 1rem;
}

.video-unsupported-overlay a {
  color: var(--accent);
}
</style>