<script setup lang="ts">
/**
 * Folder header: sidebar toggle, title, action buttons (upload/sort/share/
 * edit/create album), selection menu with all eight actions, and the search
 * container with tag autocomplete. Visibility rules follow the legacy
 * navigateToFolder/renderFolderContent conditionals.
 */
import { computed, onBeforeUnmount, ref } from 'vue'
import type { FolderInfo, Tag } from '../../api/types'
import { useAuthStore } from '../../stores/auth'
import { useGalleryStore, type SortMode } from '../../stores/gallery'

const props = defineProps<{
  folder: FolderInfo | null
  sortMode: SortMode
  title?: string
  suggestions?: Tag[]
}>()
const emit = defineEmits<{
  'toggle-sidebar': []
  'sort-change': [mode: SortMode]
  upload: []
  share: []
  'edit-folder': []
  'create-album': []
  'select-all': []
  'deselect-all': []
  'download-selected': []
  'move-selected': []
  'copy-selected': []
  'bulk-tags': []
  'ask-ai': []
  'delete-selected': []
  'pick-suggestion': [tag: string]
  'clear-suggestions': []
}>()

const auth = useAuthStore()
const gallery = useGalleryStore()

const sortMenuOpen = ref(false)
const sortBtnRef = ref<HTMLElement | null>(null)
const searchContainerRef = ref<HTMLElement | null>(null)

// Reactive: folder info arrives after the initial render (content fetch).
const canUpload = computed(
  () =>
    props.folder != null &&
    (props.folder.permission === 'owner' || props.folder.permission === 'editor'),
)
const isOwner = computed(
  () => props.folder != null && auth.user != null && props.folder.user_id === auth.user.id,
)
const sortLabel = computed(
  () => `Sort: ${props.sortMode === 'taken' ? 'Date Taken' : 'Date Uploaded'}`,
)

function onSortOption(mode: SortMode): void {
  sortMenuOpen.value = false
  if (mode !== props.sortMode) emit('sort-change', mode)
}

function onDocumentClick(event: MouseEvent): void {
  const target = event.target as Node
  if (sortMenuOpen.value && sortBtnRef.value && !sortBtnRef.value.contains(target)) {
    sortMenuOpen.value = false
  }
  if (
    props.suggestions?.length &&
    searchContainerRef.value &&
    !searchContainerRef.value.contains(target)
  ) {
    emit('clear-suggestions')
  }
}

if (typeof document !== 'undefined') {
  document.addEventListener('click', onDocumentClick)
}
onBeforeUnmount(() => {
  document.removeEventListener('click', onDocumentClick)
})

function tagColor(tag: Tag): string {
  return tag.category_color || '#6b7280'
}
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
        <h2>{{ title ?? 'Gallery' }}</h2>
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
          <button class="selection-action-btn" title="Select All" type="button" @click="emit('select-all')">
            <svg viewBox="0 0 24 24" fill="none" stroke="currentColor" width="18" height="18">
              <rect x="5" y="5" width="14" height="14" rx="2" stroke-width="2.5" />
              <rect x="2" y="2" width="14" height="14" rx="2" stroke-dasharray="3 2" stroke-width="1.5" />
            </svg>
          </button>
          <button class="selection-action-btn" title="Deselect All" type="button" @click="emit('deselect-all')">
            <svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2.5" width="18" height="18">
              <line x1="6" y1="6" x2="18" y2="18" />
              <line x1="18" y1="6" x2="6" y2="18" />
            </svg>
          </button>
          <button class="selection-action-btn" title="Download" type="button" @click="emit('download-selected')">
            <svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" width="18" height="18">
              <path d="M21 15v4a2 2 0 0 1-2 2H5a2 2 0 0 1-2-2v-4" />
              <polyline points="7 10 12 15 17 10" />
              <line x1="12" y1="15" x2="12" y2="3" />
            </svg>
          </button>
          <button class="selection-action-btn" title="Move to folder" type="button" @click="emit('move-selected')">
            <svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" width="18" height="18">
              <path d="M22 19a2 2 0 0 1-2 2H4a2 2 0 0 1-2-2V5a2 2 0 0 1 2-2h5l2 3h9a2 2 0 0 1 2 2z" />
              <polyline points="12 11 12 17" />
              <polyline points="9 14 12 11 15 14" />
            </svg>
          </button>
          <button class="selection-action-btn" title="Copy to folder" type="button" @click="emit('copy-selected')">
            <svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" width="18" height="18">
              <rect x="9" y="9" width="13" height="13" rx="2" ry="2" />
              <path d="M5 15H4a2 2 0 0 1-2-2V4a2 2 0 0 1 2-2h9a2 2 0 0 1 2 2v1" />
            </svg>
          </button>
          <button class="selection-action-btn" title="Edit tags" type="button" @click="emit('bulk-tags')">
            <svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" width="18" height="18">
              <path d="M20.59 13.41l-7.17 7.17a2 2 0 0 1-2.83 0L2 12V2h10l8.59 8.59a2 2 0 0 1 0 2.82z" />
              <line x1="7" y1="7" x2="7.01" y2="7" />
            </svg>
          </button>
          <button class="selection-action-btn" title="Ask AI" type="button" @click="emit('ask-ai')">
            <svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" width="18" height="18">
              <path d="M12 3l1.9 5.7a2 2 0 0 0 1.3 1.3L21 12l-5.8 1.9a2 2 0 0 0-1.3 1.3L12 21l-1.9-5.8a2 2 0 0 0-1.3-1.3L3 12l5.8-2a2 2 0 0 0 1.3-1.3z" />
              <path d="M19 3v4" />
              <path d="M17 5h4" />
            </svg>
          </button>
          <button
            class="selection-action-btn selection-action-btn--danger"
            title="Delete"
            type="button"
            @click="emit('delete-selected')"
          >
            <svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" width="18" height="18">
              <polyline points="3 6 5 6 21 6" />
              <path d="M19 6v14a2 2 0 0 1-2 2H7a2 2 0 0 1-2-2V6m3 0V4a2 2 0 0 1 2-2h4a2 2 0 0 1 2 2v2" />
            </svg>
          </button>
        </div>
      </div>
    </div>
    <div class="folder-header-right">
      <div class="search-container" ref="searchContainerRef">
        <input
          id="tag-search-input"
          type="text"
          placeholder="Search"
          :value="gallery.searchQuery"
          @input="gallery.searchQuery = ($event.target as HTMLInputElement).value"
        />
        <div v-if="suggestions?.length" id="tag-suggestions" class="suggestions">
          <div
            v-for="tag in suggestions"
            :key="tag.id"
            class="suggestion-item"
            :data-tag="tag.name"
            :style="{ '--tag-color': tagColor(tag) }"
            @click="emit('pick-suggestion', tag.name)"
          >
            <span class="tag-dot" :style="{ backgroundColor: tagColor(tag) }"></span>
            <span>{{ tag.name }}</span>
            <span class="tag-count">{{ tag.count || 0 }}</span>
          </div>
        </div>
      </div>
    </div>
  </div>
</template>