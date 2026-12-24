<script setup lang="ts">
/**
 * Note cover picker — Vue port of the #note-cover-modal block from
 * gallery-notes.js: image grid from the note's folder, click to set,
 * button to remove.
 */
import { computed } from 'vue'
import { apiUrl } from '../../api/client'
import { useBackStack } from '../../composables/useBackStack'

const props = defineProps<{
  open: boolean
  images: { id: string; name: string }[]
  currentCover: string | null
}>()

const emit = defineEmits<{
  close: []
  select: [itemId: string]
  remove: []
}>()

useBackStack(computed(() => props.open), 'note-cover-modal', () => emit('close'))

function thumbUrl(id: string): string {
  return apiUrl(`/files/${id}/thumbnail`)
}
</script>

<template>
  <div v-if="open" class="modal">
    <div class="modal-content">
      <div class="modal-header">
        <h3>Set Note Cover</h3>
        <button class="btn-close" type="button" @click="emit('close')">&times;</button>
      </div>
      <div class="modal-body">
        <p class="note-cover-hint">
          Pick an image from this folder to represent the note in the gallery.
        </p>
        <div class="available-photos-grid">
          <p v-if="!images.length" class="no-photos">No images in this folder</p>
          <div
            v-for="img in images"
            :key="img.id"
            class="photo-grid-item note-cover-item"
            :class="{ 'is-cover': img.id === currentCover }"
            :title="img.id === currentCover ? 'Current cover' : 'Click to set as cover'"
            @click="emit('select', img.id)"
          >
            <img :src="thumbUrl(img.id)" :alt="img.name" loading="lazy" />
          </div>
        </div>
      </div>
      <div class="modal-actions">
        <button
          v-if="currentCover"
          class="btn btn-danger"
          type="button"
          @click="emit('remove')"
        >
          Remove Cover
        </button>
        <button class="btn btn-secondary" type="button" @click="emit('close')">Close</button>
      </div>
    </div>
  </div>
</template>