<script setup lang="ts">
/**
 * One gallery card — album, note or media variant. DOM/class names mirror
 * the legacy renderFolderContent output 1:1 (style.css drives the looks).
 */
import { computed, ref } from 'vue'
import { apiUrl } from '../../api/client'
import type { AlbumCardItem, GalleryCard, ItemCardItem } from '../../api/types'
import { clampGalleryAspect } from '../../composables/useMasonry'

const props = defineProps<{ card: GalleryCard; selected?: boolean }>()
const emit = defineEmits<{
  open: [card: GalleryCard]
  'toggle-select': [card: GalleryCard]
  'natural-size': [id: string, width: number, height: number]
}>()

const imgLoaded = ref(false)
const imgFailed = ref(false)

const isAlbum = computed(() => props.card.type === 'album')
const albumCard = computed(() => (isAlbum.value ? (props.card as AlbumCardItem) : null))
const itemCard = computed(() => (isAlbum.value ? null : (props.card as ItemCardItem)))
const isNote = computed(
  () => props.card.type === 'item' && (props.card as ItemCardItem).item_type === 'note',
)
const isVideo = computed(
  () =>
    props.card.type === 'item' &&
    (props.card as ItemCardItem).media_type === 'video',
)

function thumbUrl(id: string | number): string {
  return apiUrl(`/files/${id}/thumbnail`)
}

/** Card aspect from cover/thumb dims (legacy clamp 0.5–2.0, rounded). */
const aspect = computed(() => {
  let w = 0
  let h = 0
  if (albumCard.value) {
    w = albumCard.value.cover_thumb_width ?? 280
    h = albumCard.value.cover_thumb_height ?? 280
  } else if (itemCard.value) {
    const item = itemCard.value
    if (isNote.value && !item.has_thumbnail) {
      w = 280
      h = 210
    } else {
      w = item.thumb_width ?? 0
      h = item.thumb_height ?? 0
    }
  }
  const ratio = clampGalleryAspect(w || 1, h || 1)
  return { width: Math.round(ratio * 100) / 100, height: 1 }
})

const coverId = computed(() =>
  albumCard.value ? albumCard.value.cover_item_id : (itemCard.value?.id ?? null),
)

/** Note extension: last dot-segment of original_name/title, else txt. */
const noteExt = computed(() => {
  const item = props.card as ItemCardItem
  const source = item.original_name || item.title || 'Untitled'
  const parts = source.split('.')
  const ext = parts.length > 1 ? parts[parts.length - 1].toLowerCase() : 'txt'
  return ext
})

const noteName = computed(() => {
  const item = props.card as ItemCardItem
  return item.title || item.original_name || 'Untitled'
})

function onImgLoad(event: Event): void {
  imgLoaded.value = true
  const img = event.target as HTMLImageElement
  if (img.naturalWidth && img.naturalHeight) {
    emit('natural-size', coverId.value ?? '', img.naturalWidth, img.naturalHeight)
  }
}

function onImgError(): void {
  imgFailed.value = true
}

// Legacy: a card whose thumbnail failed (403 / locked shared content) never
// opens — handleImageError marked it `data-access="denied"` and the click
// handlers bailed out.
function onCardClick(): void {
  if (imgFailed.value) return
  emit('open', props.card)
}
</script>

<template>
  <div
    class="gallery-item"
    :class="{
      'album-item': isAlbum,
      'note-item': isNote,
      selected: selected,
      'has-error': imgFailed,
    }"
    :data-item-id="card.type === 'item' ? card.id : undefined"
    :data-album-id="isAlbum ? card.id : undefined"
    data-item-type="item"
    :data-media-type="isAlbum ? undefined : (card as ItemCardItem).media_type"
    @click="onCardClick"
  >
    <div class="gallery-link" :style="{ aspectRatio: `${aspect.width} / ${aspect.height}` }">
      <template v-if="isAlbum">
        <template v-if="albumCard?.cover_item_id">
          <div
            class="gallery-placeholder"
            :class="{ 'gallery-placeholder-error': imgFailed }"
            v-show="!imgLoaded"
          >
            <template v-if="imgFailed">
              <svg
                class="error-icon"
                viewBox="0 0 24 24"
                fill="none"
                stroke="currentColor"
                stroke-width="1.5"
              >
                <path d="M12 22s8-4 8-10V5l-8-3-8 3v7c0 6 8 10 8 10z" />
              </svg>
              <span class="error-text">Access denied</span>
            </template>
          </div>
          <img
            :data-item-id="albumCard.cover_item_id"
            :alt="albumCard.name"
            loading="lazy"
            :style="{ opacity: imgLoaded ? 1 : 0 }"
            :src="thumbUrl(albumCard.cover_item_id)"
            @load="onImgLoad"
            @error="onImgError"
          />
        </template>
        <div v-else class="album-placeholder"><span>Empty Album</span></div>
        <div class="album-badge">
          <svg viewBox="0 0 24 24" fill="currentColor" width="12" height="12">
            <rect x="3" y="3" width="7" height="7" rx="1" />
            <rect x="14" y="3" width="7" height="7" rx="1" />
            <rect x="3" y="14" width="7" height="7" rx="1" />
            <rect x="14" y="14" width="7" height="7" rx="1" />
          </svg>
          <span>{{ albumCard?.item_count }}</span>
        </div>
      </template>

      <template v-else-if="isNote">
        <template v-if="(card as ItemCardItem).has_thumbnail">
          <div
            class="note-placeholder note-cover-fallback"
            :class="{ hidden: imgLoaded }"
          >
            <svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.5" width="40" height="40">
              <path d="M14 2H6a2 2 0 0 0-2 2v16a2 2 0 0 0 2 2h12a2 2 0 0 0 2-2V8z" />
              <polyline points="14 2 14 8 20 8" />
              <line x1="16" y1="13" x2="8" y2="13" />
              <line x1="16" y1="17" x2="8" y2="17" />
            </svg>
            <span class="note-ext">{{ noteExt }}</span>
          </div>
          <img
            class="note-cover-img"
            :alt="noteName"
            loading="lazy"
            :src="thumbUrl(card.id)"
            @load="onImgLoad"
            @error="onImgError"
          />
          <span class="note-cover-badge">{{ noteExt }}</span>
        </template>
        <div v-else class="note-placeholder">
          <svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.5" width="40" height="40">
            <path d="M14 2H6a2 2 0 0 0-2 2v16a2 2 0 0 0 2 2h12a2 2 0 0 0 2-2V8z" />
            <polyline points="14 2 14 8 20 8" />
            <line x1="16" y1="13" x2="8" y2="13" />
            <line x1="16" y1="17" x2="8" y2="17" />
          </svg>
          <span class="note-ext">{{ noteExt }}</span>
          <span class="note-filename" :title="noteName">{{ noteName }}</span>
        </div>
      </template>

      <template v-else>
        <div
          class="gallery-placeholder"
          :class="{ 'gallery-placeholder-error': imgFailed }"
          v-show="!imgLoaded"
        ></div>
        <img
          :alt="itemCard?.title ?? ''"
          loading="lazy"
          :style="{ opacity: imgLoaded ? 1 : 0 }"
          :src="thumbUrl(card.id)"
          @load="onImgLoad"
          @error="onImgError"
        />
        <div v-if="isVideo" class="video-badge">
          <svg viewBox="0 0 24 24" fill="currentColor" width="16" height="16">
            <polygon points="5 3 19 12 5 21 5 3" />
          </svg>
        </div>
      </template>
    </div>

    <div
      class="select-indicator"
      title="Select"
      @click.stop="emit('toggle-select', card)"
    >
      <svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2">
        <polyline points="20 6 9 17 4 12" />
      </svg>
    </div>
  </div>
</template>