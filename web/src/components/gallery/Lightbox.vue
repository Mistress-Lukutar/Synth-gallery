<script setup lang="ts">
/**
 * Lightbox — Vue port of gallery-lightbox.js: media view (open/close,
 * prev/next, zoom/pan, JXL fallback, unsupported-video overlay, copy link),
 * note reader mode and the album context (bars, edit-album panel, empty
 * album placeholder).
 */
import { onBeforeUnmount, onMounted, ref, watch } from 'vue'
import { apiUrl } from '../../api/client'
import type { ItemCardItem } from '../../api/types'
import { register, unregister } from '../../lib/backStack'
import { useLightboxStore } from '../../stores/lightbox'
import AlbumEditorPanel from './AlbumEditorPanel.vue'
import ItemDetailsPanel from './ItemDetailsPanel.vue'
import NoteReader from './NoteReader.vue'

const props = defineProps<{ folderId: string | null }>()
const emit = defineEmits<{
  'open-details': []
  'album-changed': []
  'album-deleted': []
  'note-changed': []
  'download-item': [itemId: string]
  navigate: [target: { folderId: string | null; photoId: string | null; fragment: string | null }]
}>()

const lightbox = useLightboxStore()

const item = ref<ItemCardItem | null>(null)
const imgFallbackTried = ref(false)
const videoFailed = ref(false)
/** Full image decoded — the thumbnail preview hides underneath it. */
const fullLoaded = ref(false)
/** Preview decoded — the loading spinner hides and the preview shows. */
const previewLoaded = ref(false)
const noteReader = ref<InstanceType<typeof NoteReader> | null>(null)
let dragState: { x: number; y: number } | null = null

watch(
  () => lightbox.current,
  (card) => {
    item.value = card && card.type === 'item' ? (card as ItemCardItem) : null
    imgFallbackTried.value = false
    videoFailed.value = false
    fullLoaded.value = false
    previewLoaded.value = false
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

function closeLightbox(): void {
  // Leaving the note editor saves first (fire-and-forget, like legacy).
  void noteReader.value?.saveIfEditing()
  lightbox.close()
}

function onKeydown(event: KeyboardEvent): void {
  if (!lightbox.open) return
  // Escape is handled globally by the back stack (topmost modal/lightbox).
  if (!lightbox.isNote && event.key === 'ArrowLeft') lightbox.step(-1)
  else if (!lightbox.isNote && event.key === 'ArrowRight') lightbox.step(1)
  else if (event.key === 'D' && event.shiftKey && item.value && !lightbox.isNote) {
    // Legacy Shift+D: download dialog for the item on screen.
    emit('download-item', item.value.id)
  }
}

onMounted(() => window.addEventListener('keydown', onKeydown))
onBeforeUnmount(() => window.removeEventListener('keydown', onKeydown))

// Back stack: Escape / mobile back close the lightbox when nothing else is
// on top of it (legacy BackButtonManager 'lightbox' registration).
watch(
  () => lightbox.open,
  (isOpen) => {
    if (isOpen) register('lightbox', closeLightbox)
    else unregister('lightbox')
  },
  { immediate: true },
)
onBeforeUnmount(() => {
  if (lightbox.open) unregister('lightbox')
})

function onWheel(event: WheelEvent): void {
  if (!item.value || lightbox.isNote) return
  event.preventDefault()
  lightbox.zoomBy(event.deltaY < 0 ? 1.15 : 1 / 1.15)
}

function onPointerDown(event: PointerEvent): void {
  if (lightbox.isNote) return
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

const copied = ref(false)
let copiedTimer: ReturnType<typeof setTimeout> | undefined

function markCopied(): void {
  // Legacy feedback: green highlight for 1.5s (.lightbox-bottom-btn.copied).
  copied.value = true
  clearTimeout(copiedTimer)
  copiedTimer = setTimeout(() => {
    copied.value = false
  }, 1500)
}

async function copyLink(): Promise<void> {
  const card = lightbox.current
  if (!card) return
  const base = window.__SYNTH_BASE_URL__ ?? '/'
  // Shortened deep link: the SPA resolves folder/album from the item itself.
  const params = new URLSearchParams({ item_id: String(card.id) })
  // Public origin when SYNTH_EXTERNAL_HOST is configured (legacy
  // window.SYNTH_EXTERNAL_HOST), otherwise the origin we are served from.
  const external = window.__SYNTH_EXTERNAL_HOST__
  const origin = external ? `https://${external}` : location.origin
  const url = `${origin}${base}?${params.toString()}`
  try {
    await navigator.clipboard.writeText(url)
    markCopied()
  } catch {
    // Clipboard denied (insecure context) — legacy manual fallback.
    window.prompt('Copy this link manually:', url)
    markCopied()
  }
}

const mediaStyle = () => ({
  transform: `translate(${lightbox.zoom.x}px, ${lightbox.zoom.y}px) scale(${lightbox.zoom.scale})`,
  cursor: lightbox.zoom.scale > 1 ? 'grab' : 'zoom-in',
})
</script>

<template>
  <div
    v-if="lightbox.open && (item || lightbox.emptyAlbum)"
    id="lightbox"
    class="lightbox"
    :class="{ 'note-mode': lightbox.isNote, 'panel-open': lightbox.albumEditorOpen }"
  >
    <div class="lightbox-overlay" @click="closeLightbox"></div>

    <div class="lightbox-top-bar">
      <button class="lightbox-close" title="Close (Esc)" type="button" @click="closeLightbox">
        &times;
      </button>
    </div>

    <div class="lightbox-bottom-bar">
      <div class="lightbox-bottom-spacer"></div>
      <button
        v-if="item"
        class="lightbox-bottom-btn"
        :class="{ copied }"
        :title="copied ? 'Copied!' : 'Copy link'"
        type="button"
        @click="copyLink"
      >
        <svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2">
          <path d="M10 13a5 5 0 0 0 7.54.54l3-3a5 5 0 0 0-7.07-7.07l-1.72 1.71" />
          <path d="M14 11a5 5 0 0 0-7.54-.54l-3 3a5 5 0 0 0 7.07 7.07l1.71-1.71" />
        </svg>
      </button>
      <button
        v-if="lightbox.albumContext"
        class="lightbox-bottom-btn"
        title="Edit Album"
        type="button"
        @click="lightbox.albumEditorOpen = true"
      >
        <svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2">
          <rect x="3" y="3" width="7" height="7" rx="1" />
          <rect x="14" y="3" width="7" height="7" rx="1" />
          <rect x="3" y="14" width="7" height="7" rx="1" />
          <rect x="14" y="14" width="7" height="7" rx="1" />
        </svg>
      </button>
      <button
        v-if="item && !lightbox.isNote"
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
      v-if="!lightbox.isNote && !lightbox.emptyAlbum"
      class="lightbox-nav lightbox-prev"
      title="Previous (←)"
      type="button"
      @click="lightbox.step(-1)"
    >
      ‹
    </button>
    <button
      v-if="!lightbox.isNote && !lightbox.emptyAlbum"
      class="lightbox-nav lightbox-next"
      title="Next (→)"
      type="button"
      @click="lightbox.step(1)"
    >
      ›
    </button>

    <div
      v-if="lightbox.albumContext && !lightbox.emptyAlbum"
      class="lightbox-album-indicator"
    >
      <div class="album-indicator-bars">
        <div
          v-for="(pid, i) in lightbox.albumContext.photoIds"
          :key="pid"
          class="album-bar"
          :class="{ active: i === lightbox.index - lightbox.albumStart }"
        ></div>
      </div>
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
        <div v-if="lightbox.emptyAlbum" class="lightbox-media">
          <div
            class="empty-album-placeholder"
            style="
              display: flex;
              align-items: center;
              justify-content: center;
              height: 100%;
              color: var(--text-muted);
              flex-direction: column;
              gap: 1rem;
            "
          >
            <svg width="64" height="64" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1">
              <rect x="3" y="3" width="7" height="7" rx="1" />
              <rect x="14" y="3" width="7" height="7" rx="1" />
              <rect x="3" y="14" width="7" height="7" rx="1" />
              <rect x="14" y="14" width="7" height="7" rx="1" />
            </svg>
            <span>Empty Album</span>
          </div>
        </div>

        <NoteReader
          v-else-if="lightbox.isNote"
          ref="noteReader"
          @close="closeLightbox"
          @navigate="(target) => emit('navigate', target)"
          @changed="emit('note-changed')"
        />

        <div
          v-else-if="item"
          class="lightbox-media"
          id="lightbox-media"
          :class="{ zoomed: lightbox.zoom.scale > 1 }"
          :style="mediaStyle()"
        >
          <!-- Legacy progressive load: spinner until the cached thumbnail is
               fully decoded, then the preview, then the full image on top. -->
          <div
            v-if="item.media_type !== 'video' && !previewLoaded"
            class="lightbox-loading"
            aria-hidden="true"
          >
            <span class="lightbox-loading-spinner"></span>
          </div>
          <!-- Hidden while zoomed: the .zoomed width:auto rule would shrink
               this absolutely-positioned image to its intrinsic thumbnail
               size in the top-left corner. -->
          <img
            v-if="item.media_type !== 'video'"
            class="lightbox-image lightbox-preview"
            :src="apiUrl(`/files/${item.id}/thumbnail`)"
            alt=""
            aria-hidden="true"
            v-show="previewLoaded && lightbox.zoom.scale <= 1"
            @load="previewLoaded = true"
            @error="previewLoaded = true"
          />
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
          <!-- JXL originals: <picture> so capable browsers get JXL and the
               rest the server-rendered JPEG (legacy renderLightboxImage). -->
          <picture v-else-if="item.content_type === 'image/jxl'" v-show="fullLoaded">
            <source :srcset="mediaUrl(item.id)" type="image/jxl" />
            <img
              class="lightbox-image"
              :src="mediaUrl(item.id, true)"
              :alt="item.title ?? item.original_name ?? ''"
              @load="fullLoaded = true"
              @error="onImageError"
            />
          </picture>
          <img
            v-else
            v-show="fullLoaded"
            class="lightbox-image"
            :src="mediaUrl(item.id, imgFallbackTried)"
            :alt="item.title ?? item.original_name ?? ''"
            @load="fullLoaded = true"
            @error="onImageError"
          />
        </div>
      </div>
    </div>

    <ItemDetailsPanel v-if="item && !lightbox.isNote" />

    <AlbumEditorPanel
      v-if="lightbox.albumEditorOpen && lightbox.albumContext"
      :album-id="lightbox.albumContext.albumId"
      :folder-id="props.folderId"
      @close="lightbox.albumEditorOpen = false"
      @changed="emit('album-changed')"
      @deleted="
        () => {
          lightbox.close()
          emit('album-deleted')
        }
      "
    />
  </div>
</template>

<style scoped>
/* Thumbnail preview under the full image (legacy progressive load). */
.lightbox-preview {
  position: absolute;
  inset: 0;
  z-index: 0;
}

/* Loading spinner shown until the preview is fully decoded. */
.lightbox-loading {
  position: absolute;
  inset: 0;
  display: flex;
  align-items: center;
  justify-content: center;
  z-index: 1;
  pointer-events: none;
}

.lightbox-loading-spinner {
  width: 42px;
  height: 42px;
  border: 3px solid var(--border);
  border-top-color: var(--accent);
  border-radius: 50%;
  animation: lightbox-spin 0.8s linear infinite;
}

@keyframes lightbox-spin {
  to {
    transform: rotate(360deg);
  }
}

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