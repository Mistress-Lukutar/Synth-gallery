<script setup lang="ts">
/**
 * "Move to" / "Copy to" destination folder picker — Vue port of the legacy
 * #folder-picker-modal (gallery-selection.js showFolderPicker). Rows come
 * from the shared folders store, so the collapse state is server-persisted
 * and shared with the sidebar (legacy parity). Deliberate difference from
 * legacy: no "Root level" row — items and albums always need a real
 * destination folder.
 */
import { computed, watch } from 'vue'
import type { Folder } from '../../api/types'
import { useFoldersStore } from '../../stores/folders'
import { useBackStack } from '../../composables/useBackStack'
import { buildFolderPickerRows } from '../../lib/folderPicker'

const props = defineProps<{ open: boolean; title: string }>()
const emit = defineEmits<{ select: [folderId: string]; close: [] }>()

const folders = useFoldersStore()

const rows = computed(() => buildFolderPickerRows(folders.tree, folders.isCollapsed))

useBackStack(computed(() => props.open), 'folder-picker', () => emit('close'))

watch(
  () => props.open,
  (open) => {
    if (open && !folders.loaded) void folders.load()
  },
  { immediate: true },
)
</script>

<template>
  <div v-if="open" id="folder-picker-modal" class="modal" @click.self="emit('close')">
    <div class="modal-content folder-picker-content">
      <button class="btn-close" type="button" @click="emit('close')">&times;</button>
      <h3 id="folder-picker-title">{{ title }}</h3>
      <div id="folder-picker-list" class="folder-picker-list">
        <div class="folder-section">
          <div class="folder-section-header">My Folders</div>
          <div
            v-for="row in rows"
            :key="row.folder.id"
            class="folder-item-wrapper picker-folder-item"
            :style="{ paddingLeft: `${row.level * 16}px` }"
          >
            <button
              v-if="row.hasChildren"
              class="folder-expand-btn"
              :class="{ collapsed: folders.isCollapsed(row.folder.id) }"
              type="button"
              @click.stop="folders.toggleCollapse(row.folder.id)"
            >
              <svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2">
                <polyline points="6 9 12 15 18 9" />
              </svg>
            </button>
            <span v-else class="folder-expand-placeholder"></span>
            <div
              class="folder-item"
              :class="folders.folderClass(row.folder as Folder)"
              :data-folder-id="row.folder.id"
              @click="emit('select', row.folder.id)"
            >
              <svg class="folder-icon" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2">
                <path d="M22 19a2 2 0 0 1-2 2H4a2 2 0 0 1-2-2V5a2 2 0 0 1 2-2h5l2 3h9a2 2 0 0 1 2 2z" />
              </svg>
              <span class="folder-name">{{ row.folder.name }}</span>
              <span class="folder-count">{{ row.folder.item_count || 0 }}</span>
            </div>
          </div>
          <p v-if="!rows.length" class="no-folders">No other folders</p>
        </div>
      </div>
      <div class="modal-actions">
        <button class="btn btn-secondary" type="button" @click="emit('close')">Cancel</button>
      </div>
    </div>
  </div>
</template>