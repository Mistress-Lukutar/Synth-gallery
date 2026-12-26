<script setup lang="ts">
/**
 * Album editor panel — Vue port of #album-editor-panel (gallery-albums.js):
 * photo grid with click-to-set-cover, drag-to-reorder, remove buttons and
 * the add-photos entry point. Rendered inside the lightbox.
 */
import { onBeforeUnmount, onMounted, ref, watch } from 'vue'
import { apiUrl } from '../../api/client'
import {
  deleteAlbum,
  getAlbum,
  removeAlbumItems,
  reorderAlbumItems,
  setAlbumCover,
  type AlbumDetail,
} from '../../api/endpoints/albums'
import { register, unregister } from '../../lib/backStack'
import AddPhotosModal from './AddPhotosModal.vue'

const props = defineProps<{ albumId: string; folderId: string | null }>()
const emit = defineEmits<{ close: []; changed: []; deleted: [] }>()

const album = ref<AlbumDetail | null>(null)
const items = ref<AlbumDetail['items']>([])
const addOpen = ref(false)
let draggedId: string | null = null

watch(
  () => props.albumId,
  (id) => {
    if (id) void load(id)
  },
  { immediate: true },
)

async function load(albumId: string): Promise<void> {
  const data = await getAlbum(albumId)
  album.value = data
  items.value = [...data.items]
}

function effectiveCoverId(): string | null {
  return album.value?.cover_item_id || items.value[0]?.id || null
}

async function handleItemClick(itemId: string, event: MouseEvent): Promise<void> {
  if ((event.target as HTMLElement).closest('.remove-btn')) return
  if (!album.value) return
  try {
    await setAlbumCover(album.value.id, itemId)
    album.value.cover_item_id = itemId
    emit('changed')
  } catch {
    // Cover set failure is non-fatal; grid keeps its order.
  }
}

async function removeItem(itemId: string): Promise<void> {
  if (!album.value) return
  try {
    await removeAlbumItems(album.value.id, [itemId])
    items.value = items.value.filter((it) => it.id !== itemId)
    emit('changed')
  } catch {
    window.alert('Failed to remove item')
  }
}

// --- Drag & drop reorder ----------------------------------------------------

function onDragStart(itemId: string, event: DragEvent): void {
  draggedId = itemId
  if (event.dataTransfer) event.dataTransfer.effectAllowed = 'move'
}

function onDragOver(targetId: string, event: DragEvent): void {
  event.preventDefault()
  if (!draggedId || draggedId === targetId) return
  const list = document.getElementById('album-photos-list')
  const target = list?.querySelector(`[data-item-id="${targetId}"]`)
  if (!target || !list) return
  const dragged = list.querySelector(`[data-item-id="${draggedId}"]`)
  if (!dragged) return
  const rect = target.getBoundingClientRect()
  const midpoint = rect.left + rect.width / 2
  if (event.clientX < midpoint) list.insertBefore(dragged, target)
  else list.insertBefore(dragged, target.nextSibling)
}

async function onDragEnd(): Promise<void> {
  if (!album.value || !draggedId) return
  draggedId = null
  const list = document.getElementById('album-photos-list')
  if (!list) return
  const ordered = [...list.querySelectorAll('.photo-grid-item:not(.add-item)')]
    .map((el) => (el as HTMLElement).dataset.itemId)
    .filter((id): id is string => Boolean(id))
  // Mirror the DOM order into state, then persist it.
  const byId = new Map(items.value.map((it) => [it.id, it]))
  items.value = ordered.map((id) => byId.get(id)!).filter(Boolean)
  try {
    await reorderAlbumItems(album.value.id, ordered)
    emit('changed')
  } catch {
    // Reorder persistence failure leaves the local order as-is.
  }
}

function onAdded(): void {
  addOpen.value = false
  if (album.value) void load(album.value.id)
  emit('changed')
}

async function onDeleteAlbum(): Promise<void> {
  if (!album.value) return
  const name = album.value.name || 'this album'
  // Deleting an album deletes every item inside it as well (files included).
  const count = album.value.item_count
  const noun = count === 1 ? 'item' : 'items'
  if (
    !window.confirm(
      `Delete album "${name}"? All ${count} ${noun} inside it will be deleted too, including their files.`,
    )
  ) {
    return
  }
  try {
    await deleteAlbum(album.value.id)
  } catch (e) {
    window.alert(`Failed to delete album: ${e instanceof Error ? e.message : e}`)
    return
  }
  emit('deleted')
  emit('close')
}

// The panel is conditionally rendered inside the lightbox — its lifetime is
// the mount, so register/unregister here (legacy BackButtonManager parity).
onMounted(() => register('album-editor', () => emit('close')))
onBeforeUnmount(() => unregister('album-editor'))

function thumbUrl(id: string): string {
  return apiUrl(`/files/${id}/thumbnail`)
}
</script>

<template>
  <div id="album-editor-panel" class="album-editor-panel open">
    <div class="album-editor-header">
      <h3>Edit Album: {{ album?.name || 'Untitled' }}</h3>
      <button class="btn-close album-editor-close" type="button" @click="emit('close')">&times;</button>
    </div>
    <div class="album-editor-body">
      <div class="album-editor-section photos-section">
        <label>
          Photos <span id="album-photo-count">({{ items.length }})</span>
          <small>(click to set cover, drag to reorder)</small>
        </label>
        <div id="album-photos-list" class="album-photos-list photo-grid">
          <div
            v-for="item in items"
            :key="item.id"
            class="photo-grid-item"
            :class="{ 'is-cover': item.id === effectiveCoverId() }"
            :data-item-id="item.id"
            draggable="true"
            :title="item.id === effectiveCoverId() ? 'Current cover' : 'Click to set as cover'"
            @dragstart="onDragStart(item.id, $event)"
            @dragover="onDragOver(item.id, $event)"
            @dragend="onDragEnd"
            @click="handleItemClick(item.id, $event)"
          >
            <img :src="thumbUrl(item.id)" :alt="item.title" loading="lazy" />
            <button
              class="remove-btn"
              title="Remove from album"
              type="button"
              @click="removeItem(item.id)"
            >
              &times;
            </button>
          </div>
          <div class="photo-grid-item add-item" title="Add Photos" @click="addOpen = true">
            <span class="add-icon">+</span>
          </div>
        </div>
      </div>
    </div>
    <div class="album-editor-footer">
      <button class="btn btn-danger" type="button" @click="onDeleteAlbum">Delete Album</button>
      <button class="btn btn-secondary" type="button" @click="emit('close')">Close</button>
    </div>

    <AddPhotosModal
      :open="addOpen"
      :album-id="album?.id ?? null"
      :folder-id="folderId"
      @close="addOpen = false"
      @added="onAdded"
    />
  </div>
</template>