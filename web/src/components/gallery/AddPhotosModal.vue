<script setup lang="ts">
/**
 * Add-photos modal — Vue port of #add-photos-modal: pick media items from
 * the current folder, confirm to add them to the album being edited.
 */
import { computed, ref, watch } from 'vue'
import { apiUrl } from '../../api/client'
import { getFolderContent } from '../../api/endpoints/folders'
import { addAlbumItems } from '../../api/endpoints/albums'
import type { ItemCardItem } from '../../api/types'
import { useBackStack } from '../../composables/useBackStack'

const props = defineProps<{ open: boolean; albumId: string | null; folderId: string | null }>()
const emit = defineEmits<{ close: []; added: [] }>()

interface AvailablePhoto {
  id: string
  original_name: string
}

const photos = ref<AvailablePhoto[]>([])
const selected = ref<Set<string>>(new Set())
const loading = ref(false)

useBackStack(computed(() => props.open), 'add-photos-modal', () => emit('close'))

watch(
  () => props.open,
  (open) => {
    if (open) void loadAvailable()
    else selected.value = new Set()
  },
)

async function loadAvailable(): Promise<void> {
  if (!props.folderId) return
  loading.value = true
  try {
    const data = await getFolderContent(props.folderId)
    photos.value = data.items
      .filter((it): it is ItemCardItem => it.type === 'item' && it.item_type === 'media')
      .map((it) => ({ id: it.id, original_name: it.original_name || it.title || '' }))
  } finally {
    loading.value = false
  }
}

function toggle(id: string): void {
  const next = new Set(selected.value)
  if (next.has(id)) next.delete(id)
  else next.add(id)
  selected.value = next
}

function close(): void {
  selected.value = new Set()
  emit('close')
}

async function confirm(): Promise<void> {
  if (!props.albumId || !selected.value.size) return
  try {
    await addAlbumItems(props.albumId, [...selected.value])
    close()
    emit('added')
  } catch {
    window.alert('Failed to add photos')
  }
}

function thumbUrl(id: string): string {
  return apiUrl(`/files/${id}/thumbnail`)
}
</script>

<template>
  <div v-if="open" class="modal">
    <div class="modal-content">
      <div class="modal-header">
        <h3>Add Photos to Album</h3>
        <button class="btn-close" type="button" @click="close">&times;</button>
      </div>
      <div class="modal-body">
        <p v-if="loading">Loading…</p>
        <div v-else class="available-photos-grid">
          <p v-if="!photos.length" class="no-photos">No available photos</p>
          <div
            v-for="photo in photos"
            :key="photo.id"
            class="available-photo-item"
            :class="{ selected: selected.has(photo.id) }"
            @click="toggle(photo.id)"
          >
            <img :src="thumbUrl(photo.id)" :alt="photo.original_name" loading="lazy" />
          </div>
        </div>
        <div class="selected-count">{{ selected.size }} selected</div>
      </div>
      <div class="modal-actions">
        <button class="btn btn-secondary" type="button" @click="close">Cancel</button>
        <button class="btn" type="button" :disabled="!selected.size" @click="confirm">
          Add Selected
        </button>
      </div>
    </div>
  </div>
</template>