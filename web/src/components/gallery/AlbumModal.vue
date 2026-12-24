<script setup lang="ts">
/**
 * Album create/rename modal — Vue port of #album-modal: name input with
 * Enter-to-save; create posts a new album, edit renames in place.
 */
import { computed, ref, watch } from 'vue'
import { createAlbum, renameAlbum } from '../../api/endpoints/albums'
import { useBackStack } from '../../composables/useBackStack'

const props = defineProps<{
  open: boolean
  mode: 'create' | 'edit'
  albumId?: string | null
  initialName?: string
  folderId: string | null
}>()
const emit = defineEmits<{ close: []; saved: [] }>()

const name = ref('')
const saving = ref(false)

useBackStack(computed(() => props.open), 'album-modal', () => emit('close'))

watch(
  () => props.open,
  (open) => {
    if (open) name.value = props.initialName || ''
  },
)

async function save(): Promise<void> {
  const trimmed = name.value.trim()
  if (!trimmed) {
    window.alert('Please enter an album name')
    return
  }
  if (saving.value) return
  saving.value = true
  try {
    if (props.mode === 'edit' && props.albumId) {
      await renameAlbum(props.albumId, trimmed)
    } else if (props.folderId) {
      await createAlbum(trimmed, props.folderId)
    } else {
      return
    }
    emit('saved')
    emit('close')
  } catch (e) {
    window.alert(`Failed to save album: ${e instanceof Error ? e.message : e}`)
  } finally {
    saving.value = false
  }
}
</script>

<template>
  <div v-if="open" class="modal" @click.self="emit('close')">
    <div class="modal-content">
      <h2 id="album-modal-title">{{ mode === 'edit' ? 'Edit Album' : 'Create Album' }}</h2>
      <div class="form-group">
        <label for="album-name-input">Album name:</label>
        <input
          id="album-name-input"
          v-model="name"
          type="text"
          placeholder="My Album"
          autocomplete="off"
          @keydown.enter="save"
        />
      </div>
      <div class="modal-actions">
        <button type="button" class="btn btn-secondary" @click="emit('close')">Cancel</button>
        <button type="button" class="btn" :disabled="saving" @click="save">
          {{ mode === 'edit' ? 'Save' : 'Create' }}
        </button>
      </div>
    </div>
  </div>
</template>