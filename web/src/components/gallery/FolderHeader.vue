<script setup lang="ts">
/**
 * Folder header: sidebar toggle, title, action buttons (upload/sort/share/
 * edit/create album), selection menu, search container. Visibility rules
 * follow the legacy navigateToFolder/renderFolderContent conditionals.
 */
import { onBeforeUnmount, ref } from 'vue'
import type { FolderInfo } from '../../api/types'
import { useAuthStore } from '../../stores/auth'
import { useGalleryStore, type SortMode } from '../../stores/gallery'

const props = defineProps<{ folder: FolderInfo | null; sortMode: SortMode }>()
const emit = defineEmits<{
  'toggle-sidebar': []
  'sort-change': [mode: SortMode]
  upload: []
  share: []
  'edit-folder': []
  'create-album': []
  'add-folder': []
}>()

const auth = useAuthStore()
const gallery = useGalleryStore()

const sortMenuOpen = ref(false)
const sortBtnRef = ref<HTMLElement | null>(null)

const canUpload =
  props.folder != null &&
  (props.folder.permission === 'owner' || props.folder.permission === 'editor')
const isOwner =
  props.folder != null && auth.user != null && props.folder.user_id === auth.user.id

function onSortOption(mode: SortMode): void {
  sortMenuOpen.value = false
  if (mode !== props.sortMode) emit('sort-change', mode)
}

function onDocumentClick(event: MouseEvent): void {
  if (sortMenuOpen.value && sortBtnRef.value && !sortBtnRef.value.contains(event.target as Node)) {
    sortMenuOpen.value = false
  }
}

if (typeof document !== 'undefined') {
  document.addEventListener('click', onDocumentClick)
}
onBeforeUnmount(() => {
  document.removeEventListener('click', onDocumentClick)
})

const sortLabel = `Sort: ${props.sortMode === 'taken' ? 'Date Taken' : 'Date Uploaded'}`
</script>

<template>
  <div class="folder-header">
    <div class="folder-header-left">
      <button class="sidebar-toggle" title="Toggle folders" type="button" @click="emit('toggle-sidebar')">
        <svg width="20" height="20" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2">
          <path d="M3 12h18M3 6h18M3 18h18" />
        </svg>
      </button>
      <div class="folder-title">
        <h2>Gallery</h2>
      </div>
      <div class="folder-actions">
        <button
          v-if="canUpload"
          class="folder-action-btn"
          title="Upload"
          type="button"
          @click="emit('upload')"
        >
          <svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" width="22" height="22">
            <path d="M21 15v4a2 2 0 0 1-2 2H5a2 2 0 0 1-2-2v-4" />
            <polyline points="17 8 12 3 7 8" />
            <line x1="12" y1="3" x2="12" y2="15" />
          </svg>
        </button>

        <div class="sort-dropdown" ref="sortBtnRef">
          <button class="folder-action-btn" :title="sortLabel" type="button" @click="sortMenuOpen = !sortMenuOpen">
            <svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" width="22" height="22">
              <path d="M7 4v16M7 4l-4 4M7 4l4 4" />
              <path d="M17 20V4M17 20l-4-4M17 20l4-4" />
            </svg>
          </button>
          <div class="sort-menu" :class="{ hidden: !sortMenuOpen }">
            <button
              class="sort-option"
              :class="{ active: sortMode === 'taken' }"
              type="button"
              @click="onSortOption('taken')"
            >
              Capture date
            </button>
            <button
              class="sort-option"
              :class="{ active: sortMode === 'uploaded' }"
              type="button"
              @click="onSortOption('uploaded')"
            >
              Upload date
            </button>
          </div>
        </div>

        <button
          v-if="isOwner"
          class="folder-action-btn"
          title="Share"
          type="button"
          @click="emit('share')"
        >
          <svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" width="22" height="22">
            <circle cx="18" cy="5" r="3" />
            <circle cx="6" cy="12" r="3" />
            <circle cx="18" cy="19" r="3" />
            <line x1="8.59" y1="13.51" x2="15.42" y2="17.49" />
            <line x1="15.41" y1="6.51" x2="8.59" y2="10.49" />
          </svg>
        </button>

        <button
          v-if="isOwner"
          class="folder-action-btn"
          title="Edit folder"
          type="button"
          @click="emit('edit-folder')"
        >
          <svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" width="22" height="22">
            <path d="M11 4H4a2 2 0 0 0-2 2v14a2 2 0 0 0 2 2h14a2 2 0 0 0 2-2v-7" />
            <path d="M18.5 2.5a2.121 2.121 0 0 1 3 3L12 15l-4 1 1-4 9.5-9.5z" />
          </svg>
        </button>

        <button class="folder-action-btn" title="Create album" type="button" @click="emit('create-album')">
          <svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" width="22" height="22">
            <rect x="3" y="3" width="7" height="7" rx="1" />
            <rect x="14" y="3" width="7" height="7" rx="1" />
            <rect x="3" y="14" width="7" height="7" rx="1" />
            <rect x="14" y="14" width="7" height="7" rx="1" />
          </svg>
        </button>

        <div class="selection-menu" :class="{ hidden: !gallery.hasSelection }">
          <span id="selection-count">{{ gallery.selectionCount }}</span>
          <!-- action buttons wired in stage 3b -->
        </div>
      </div>
    </div>
    <div class="folder-header-right">
      <div class="search-container">
        <input
          id="tag-search-input"
          type="text"
          placeholder="Search"
          :value="gallery.searchQuery"
          @input="gallery.searchQuery = ($event.target as HTMLInputElement).value"
        />
      </div>
    </div>
  </div>
</template>