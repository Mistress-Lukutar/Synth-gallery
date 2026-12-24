<script setup lang="ts">
/**
 * Folder modal — Vue port of #folder-modal (folder-actions.js): create or
 * edit a folder with the name field, set-as-default and delete actions.
 */
import { computed, ref, watch } from 'vue'
import {
  createFolder,
  deleteFolder,
  getDefaultFolder,
  renameFolder,
  setDefaultFolder,
} from '../../api/endpoints/folders'
import { useBackStack } from '../../composables/useBackStack'
import { useUiStore } from '../../stores/ui'

const props = defineProps<{
  open: boolean
  mode: 'create' | 'edit'
  folder?: { id: string; name: string } | null
  parentFolderId?: string | null
}>()
const emit = defineEmits<{ close: []; saved: []; deleted: [] }>()

const ui = useUiStore()

const name = ref('')
const busy = ref(false)
const isDefault = ref(false)

watch(
  () => props.open,
  (open) => {
    if (!open) return
    name.value = props.mode === 'edit' ? (props.folder?.name ?? '') : ''
    isDefault.value = false
    if (props.mode === 'edit' && props.folder) {
      void getDefaultFolder()
        .then((data) => {
          isDefault.value = data.default_folder_id === props.folder?.id
        })
        .catch(() => undefined)
    }
  },
)

useBackStack(computed(() => props.open), 'folder-modal', () => emit('close'))

async function save(): Promise<void> {
  const trimmed = name.value.trim()
  if (!trimmed) {
    ui.showToast('Please enter a folder name', true)
    return
  }
  if (busy.value) return
  busy.value = true
  try {
    if (props.mode === 'edit' && props.folder) {
      await renameFolder(props.folder.id, trimmed)
    } else {
      await createFolder(trimmed, props.parentFolderId ?? null)
    }
    emit('saved')
    emit('close')
  } catch (e) {
    ui.showToast(e instanceof Error ? e.message : 'Failed to save folder', true)
  } finally {
    busy.value = false
  }
}

async function makeDefault(): Promise<void> {
  if (!props.folder || isDefault.value || busy.value) return
  busy.value = true
  try {
    await setDefaultFolder(props.folder.id)
    isDefault.value = true
    ui.showToast('Default folder updated')
  } catch (e) {
    ui.showToast(e instanceof Error ? e.message : 'Failed to set default folder', true)
  } finally {
    busy.value = false
  }
}

async function remove(): Promise<void> {
  if (!props.folder || busy.value) return
  if (!window.confirm(`Delete folder "${props.folder.name}" and everything inside it?`)) return
  busy.value = true
  try {
    await deleteFolder(props.folder.id)
  } catch (e) {
    busy.value = false
    ui.showToast(e instanceof Error ? e.message : 'Failed to delete folder', true)
    return
  }
  busy.value = false
  emit('deleted')
  emit('close')
}
</script>

<template>
  <div v-if="open" class="modal">
    <div class="modal-content folder-modal-content">
      <span class="close" @click="emit('close')">&times;</span>
      <h2 id="folder-modal-title">{{ mode === 'edit' ? 'Edit Folder' : 'Create Folder' }}</h2>
      <div class="form-group">
        <label for="folder-name-input">Folder name:</label>
        <input
          id="folder-name-input"
          v-model="name"
          type="text"
          placeholder="My Folder"
          autocomplete="off"
          @keydown.enter="save"
        />
      </div>
      <div v-if="mode === 'edit'" class="form-group">
        <button
          type="button"
          class="btn btn-secondary"
          :disabled="isDefault || busy"
          @click="makeDefault"
        >
          {{ isDefault ? 'This is your default folder' : 'Set as default folder' }}
        </button>
      </div>
      <div v-if="mode === 'edit'" class="form-group">
        <button type="button" class="btn btn-danger" :disabled="busy" @click="remove">
          Delete Folder
        </button>
      </div>
      <div class="modal-actions">
        <button type="button" class="btn btn-secondary" @click="emit('close')">Cancel</button>
        <button type="button" class="btn" :disabled="busy" @click="save">
          {{ mode === 'edit' ? 'Save' : 'Create' }}
        </button>
      </div>
    </div>
  </div>
</template>