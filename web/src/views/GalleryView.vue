<script setup lang="ts">
/**
 * Gallery shell: sidebar + folder header + subfolders + masonry grid.
 * URL contract: /?folder_id=N[&q=<search>]; deep links photo_id/album_id
 * arrive with the lightbox/album stages, ?view=tags with the tags stage.
 */
import { computed, onMounted, ref, watch } from 'vue'
import { useRoute, useRouter } from 'vue-router'
import { apiSend } from '../api/client'
import { getAlbum } from '../api/endpoints/albums'
import { getItemRecord } from '../api/endpoints/items'
import { getInitialFolder } from '../api/endpoints/folders'
import { searchItems, searchTags, type SearchResultCard } from '../api/endpoints/search'
import type { GalleryCard, ItemCardItem, Tag } from '../api/types'
import { sortCardsByDate } from '../composables/useMasonry'
import { applySuggestionToInput, parseSearchQuery } from '../lib/searchQuery'
import AlbumModal from '../components/gallery/AlbumModal.vue'
import DownloadModal from '../components/gallery/DownloadModal.vue'
import FolderModal from '../components/gallery/FolderModal.vue'
import FolderHeader from '../components/gallery/FolderHeader.vue'
import Lightbox from '../components/gallery/Lightbox.vue'
import MasonryGrid from '../components/gallery/MasonryGrid.vue'
import UploadModal from '../components/gallery/UploadModal.vue'
import TagsView from '../components/tags/TagsView.vue'
import AppSidebar from '../components/layout/AppSidebar.vue'
import { useAiChatStore } from '../stores/aiChat'
import { useFoldersStore } from '../stores/folders'
import { useGalleryStore } from '../stores/gallery'
import { useLightboxStore } from '../stores/lightbox'
import { useUiStore } from '../stores/ui'

const route = useRoute()
const router = useRouter()
const folders = useFoldersStore()
const gallery = useGalleryStore()
const lightbox = useLightboxStore()
const ui = useUiStore()
const aiChat = useAiChatStore()

const folder = computed(() => gallery.content?.folder ?? null)
const subfolders = computed(() => gallery.content?.subfolders ?? [])
const displayedCards = computed(() => gallery.searchResults ?? gallery.content?.items ?? [])
const tagsViewRequested = computed(() => route.query.view === 'tags')
const headerTitle = computed(() =>
  gallery.isSearchActive ? `Search: "${gallery.searchQuery.trim()}"` : 'Gallery',
)

const suggestions = ref<Tag[]>([])
const uploadOpen = ref(false)
const downloadOpen = ref(false)
const downloadSingleId = ref<string | null>(null)
const albumModalOpen = ref(false)
/** Folder create/edit modal state (legacy #folder-modal). */
const folderModal = ref<{
  mode: 'create' | 'edit'
  folder: { id: string; name: string } | null
} | null>(null)
let suggestTimer: ReturnType<typeof setTimeout> | undefined
let searchTimer: ReturnType<typeof setTimeout> | undefined

async function navigateTo(folderId: string, mode: 'push' | 'replace'): Promise<void> {
  gallery.clearSelection()
  gallery.clearSearch()
  gallery.searchQuery = ''
  suggestions.value = []
  await gallery.loadContent(folderId)
  folders.setActive(folderId)
  const query = { folder_id: String(folderId) }
  if (mode === 'push') await router.push({ path: '/', query })
  else await router.replace({ path: '/', query })
  void folders.load() // refresh counts/permissions
  ui.closeSidebar()
}

async function goDefault(): Promise<void> {
  if (route.query.view === 'tags') return
  try {
    const { folder_id } = await getInitialFolder()
    if (folder_id) await navigateTo(folder_id, 'replace')
  } catch {
    // No default folder resolvable — leave the empty gallery state.
  }
}

async function performSearch(query: string): Promise<void> {
  gallery.clearSelection()
  if (!gallery.folderId) return
  const data = await searchItems(query, gallery.folderId, gallery.sortMode)
  gallery.searchResults = data.items
}

async function loadSuggestions(query: string): Promise<void> {
  const { isNegative, searchWord } = parseSearchQuery(query)
  if (searchWord.length < 2) return
  const { tags } = await searchTags(searchWord, 50, gallery.folderId)
  suggestions.value = tags
  void isNegative // the negative marker is re-parsed at pick time
}

function onSuggestPick(tag: string): void {
  const { isNegative } = parseSearchQuery(gallery.searchQuery)
  gallery.searchQuery = applySuggestionToInput(gallery.searchQuery, tag.toLowerCase(), isNegative)
  suggestions.value = []
}

watch(
  () => gallery.searchQuery,
  (raw) => {
    const query = raw.trim()
    clearTimeout(suggestTimer)
    clearTimeout(searchTimer)

    // Mirror the query into the URL (legacy replaceState with q param).
    const nextQuery = { ...route.query }
    if (query) nextQuery.q = query
    else delete nextQuery.q
    void router.replace({ path: '/', query: nextQuery })

    if (!query) {
      suggestions.value = []
      gallery.clearSearch()
      if (gallery.folderId) void navigateTo(gallery.folderId, 'replace')
      return
    }
    if (query.length >= 2) {
      suggestTimer = setTimeout(() => void loadSuggestions(query), 150)
    } else {
      suggestions.value = []
    }
    searchTimer = setTimeout(() => void performSearch(query), 300)
  },
)

watch(
  () => route.query.folder_id,
  (raw) => {
    // The tags view owns the URL while requested — never redirect away.
    if (route.query.view === 'tags') return
    const id = typeof raw === 'string' ? raw : ''
    if (!id) {
      void goDefault()
      return
    }
    // Back/forward navigation lands here; direct clicks already navigated.
    if (id === gallery.folderId && gallery.content) return
    void navigateTo(id, 'replace')
  },
  { immediate: true },
)

onMounted(() => {
  void folders.load()
  // Deep-linked search: ?q= seeds the input (the watcher runs the search).
  const q = route.query.q
  if (typeof q === 'string' && q) gallery.searchQuery = q
})

/** Lightbox navigation order: media items (notes/albums arrive later). */
const mediaNavOrder = computed(() =>
  sortCardsByDate(
    displayedCards.value.filter(
      (c) => c.type === 'item' && (c as ItemCardItem).item_type !== 'note',
    ),
    gallery.sortMode,
  ),
)

function isMediaCard(card: GalleryCard): boolean {
  return card.type === 'item' && (card as ItemCardItem).item_type === 'media'
}

function isNoteCard(card: GalleryCard): boolean {
  return card.type === 'item' && (card as ItemCardItem).item_type === 'note'
}

/** Open an album in the lightbox (tag-search matches filter the contents). */
async function openAlbumFromCard(card: GalleryCard): Promise<void> {
  if (card.type !== 'album') return
  const matching = (card as SearchResultCard).matching_item_ids ?? null
  try {
    const album = await getAlbum(card.id)
    lightbox.openAlbum(album, matching)
    // Mirror the legacy pushState so the URL stays deep-linkable.
    const allowed = matching?.length ? new Set(matching) : null
    const first = album.items.find((it) => !allowed || allowed.has(it.id))
    const query = { ...route.query }
    delete query.photo_id
    if (first) query.item_id = first.id
    else delete query.item_id
    await router.replace({ path: '/', query })
  } catch {
    // Album load failure keeps the gallery as-is (legacy console.error).
  }
}

function onOpenItem(card: GalleryCard): void {
  // While anything is selected, clicks toggle selection instead of opening.
  if (gallery.hasSelection) {
    gallery.toggleCardSelection(card)
    return
  }
  if (isMediaCard(card)) {
    lightbox.openWith(card, mediaNavOrder.value)
  } else if (card.type === 'album') {
    void openAlbumFromCard(card)
  } else if (isNoteCard(card)) {
    // Notes are documents: single-card order, no arrow navigation.
    lightbox.openWith(card, [card])
  }
}

/** Note reader internal links: navigate folders/photos, keep fragments local. */
async function onNoteNavigate(target: {
  folderId: string | null
  photoId: string | null
  fragment: string | null
}): Promise<void> {
  if (target.folderId && target.folderId !== gallery.folderId) {
    await navigateTo(target.folderId, 'push')
  }
  if (target.photoId) {
    const query = { ...route.query }
    if (target.folderId) query.folder_id = target.folderId
    query.item_id = target.photoId
    await router.push({ path: '/', query })
  }
}

/**
 * Deep-link folder context: load the photo's folder behind the lightbox and
 * keep the item id in the URL so the link stays copyable.
 */
async function applyDeepLinkFolder(folderId: string, itemId: string): Promise<void> {
  if (folderId === gallery.folderId && gallery.content) return
  await gallery.loadContent(folderId)
  folders.setActive(folderId)
  await router.replace({ path: '/', query: { folder_id: folderId, item_id: itemId } })
}

// Deep link: /?item_id=Y (or folder_id+item_id; legacy photo_id accepted)
// opens the lightbox. Album members are excluded from the folder listing, so
// resolve them through the item record (folder + album membership).
let deepLinkTried: string | null = null
watch(
  () => [route.query.item_id ?? route.query.photo_id, gallery.content] as const,
  async ([rawId, content]) => {
    const itemId = typeof rawId === 'string' ? rawId : null
    if (!itemId) {
      deepLinkTried = null
      return
    }
    // The sync watcher echoes the current lightbox id into the URL; acting on
    // it would re-open the album mid-navigation and out-of-order getAlbum
    // responses would snap the view back to the photo navigation started at.
    if (lightbox.open && lightbox.current?.id === itemId) {
      deepLinkTried = null
      return
    }
    if (content) {
      const card = content.items.find((c) => c.type === 'item' && c.id === itemId)
      if (card) {
        deepLinkTried = null
        if (isMediaCard(card)) lightbox.openWith(card, mediaNavOrder.value)
        else if (isNoteCard(card)) lightbox.openWith(card, [card])
        return
      }
    }
    if (deepLinkTried === itemId) return
    deepLinkTried = itemId
    try {
      const record = await getItemRecord(itemId)
      if (record.albums?.length) {
        // Album in full, at the linked member: bars keep the real count and
        // position; the photo's folder stays open behind the lightbox.
        await applyDeepLinkFolder(record.folder_id, itemId)
        const album = await getAlbum(record.albums[0].id)
        lightbox.openAlbum(album, null, itemId)
        return
      }
      if (record.folder_id) {
        // The content watcher re-fires once the resolved folder loads and
        // finds the card at top level.
        await applyDeepLinkFolder(record.folder_id, itemId)
      }
    } catch {
      // Unresolvable link — leave the folder view as-is.
    }
  },
)

// Keep ?item_id= in sync while the lightbox navigates (legacy pushState).
watch(
  () => [lightbox.open, lightbox.current?.id] as const,
  ([isOpen, currentId]) => {
    if (!isOpen || typeof currentId !== 'string') return
    if (route.query.item_id === currentId) return
    const query = { ...route.query }
    delete query.photo_id
    query.item_id = currentId
    void router.replace({ path: '/', query })
  },
)

async function onUploaded(): Promise<void> {
  uploadOpen.value = false
  if (gallery.folderId) {
    await gallery.loadContent(gallery.folderId)
    void folders.load()
  }
}

function closeDownloadModal(): void {
  downloadOpen.value = false
  downloadSingleId.value = null
}

/** Folder renamed/created: refresh the tree and the open folder header. */
async function onFolderSaved(): Promise<void> {
  void folders.load()
  if (gallery.folderId) await gallery.loadContent(gallery.folderId)
}

/** Folder deleted: fall back to the default folder when it was the open one. */
async function onFolderDeleted(): Promise<void> {
  const deletedId = folderModal.value?.folder?.id ?? null
  folderModal.value = null
  void folders.load()
  if (deletedId && deletedId === gallery.folderId) {
    await goDefault()
  } else if (gallery.folderId) {
    await gallery.loadContent(gallery.folderId)
  }
}

/** Album/note edits inside the lightbox: refresh the folder behind it. */
async function refreshFolder(): Promise<void> {
  if (gallery.folderId) {
    await gallery.loadContent(gallery.folderId)
    void folders.load()
  }
}

/** "Ask AI" on the selection: attach it and open the chat panel. */
function onAskAi(): void {
  aiChat.attachSelection()
  if (!ui.aiPanelOpen) ui.toggleAiPanel()
}

async function deleteSelected(): Promise<void> {
  const ids = [...gallery.selectedItems]
  if (!ids.length) return
  if (!window.confirm(`Delete ${ids.length} selected item(s)?`)) return
  for (const id of ids) {
    await apiSend(`/api/items/${id}`, 'DELETE')
  }
  if (gallery.folderId) await navigateTo(gallery.folderId, 'replace')
}
</script>

<template>
  <div class="app-layout">
    <AppSidebar
      @navigate="(id) => navigateTo(id, 'push')"
      @go-default="goDefault"
      @toggle-ai="ui.toggleAiPanel()"
      @add-folder="folderModal = { mode: 'create', folder: null }"
    />

    <div class="main-content">
      <main>
        <FolderHeader
          :folder="folder"
          :sort-mode="gallery.sortMode"
          :title="headerTitle"
          :suggestions="suggestions"
          @toggle-sidebar="ui.toggleSidebar()"
          @sort-change="(mode) => gallery.folderId != null && gallery.applySort(gallery.folderId, mode)"
          @upload="uploadOpen = true"
          @share="() => undefined"
          @edit-folder="folder && (folderModal = { mode: 'edit', folder })"
          @create-album="albumModalOpen = true"
          @select-all="gallery.selectAllCards(displayedCards)"
          @deselect-all="gallery.clearSelection()"
          @download-selected="downloadOpen = true"
          @move-selected="() => undefined"
          @copy-selected="() => undefined"
          @bulk-tags="() => undefined"
          @ask-ai="onAskAi"
          @delete-selected="deleteSelected"
          @pick-suggestion="onSuggestPick"
          @clear-suggestions="suggestions = []"
        />

        <TagsView v-if="tagsViewRequested" />

        <template v-else>
          <div v-if="subfolders.length" class="subfolders-section">
            <div class="subfolders-grid">
              <a
                v-for="sf in subfolders"
                :key="sf.id"
                href="#"
                class="subfolder-tile"
                :data-folder-id="sf.id"
                @click.prevent="navigateTo(sf.id, 'push')"
              >
                <svg class="subfolder-icon" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2">
                  <path d="M22 19a2 2 0 0 1-2 2H4a2 2 0 0 1-2-2V5a2 2 0 0 1 2-2h5l2 3h9a2 2 0 0 1 2 2z" />
                </svg>
                <span class="subfolder-name">{{ sf.name }}</span>
                <span class="subfolder-count">{{ sf.item_count || 0 }}</span>
              </a>
            </div>
          </div>

          <MasonryGrid
            v-if="displayedCards.length"
            :cards="displayedCards"
            :sort-mode="gallery.sortMode"
            @open="onOpenItem"
            @toggle-select="gallery.toggleCardSelection"
          />
          <div v-else-if="!subfolders.length" class="empty-state">
            <p>No photos yet</p>
            <p>Click "Upload" to add your first photos</p>
          </div>
        </template>
      </main>
    </div>
  </div>

  <div
    class="sidebar-overlay"
    :class="ui.sidebarOpen ? 'visible' : 'hidden'"
    @click="ui.closeSidebar()"
  ></div>

  <Lightbox
    :folder-id="gallery.folderId"
    @open-details="lightbox.detailsOpen = true"
    @album-changed="refreshFolder"
    @album-deleted="refreshFolder"
    @note-changed="refreshFolder"
    @download-item="
      (id) => {
        downloadSingleId = id
        downloadOpen = true
      }
    "
    @navigate="onNoteNavigate"
  />

  <UploadModal
    :open="uploadOpen"
    :folder-id="gallery.folderId"
    @close="uploadOpen = false"
    @uploaded="onUploaded"
  />

  <DownloadModal
    :open="downloadOpen"
    :single-item-id="downloadSingleId"
    @close="closeDownloadModal"
  />

  <AlbumModal
    :open="albumModalOpen"
    mode="create"
    :folder-id="gallery.folderId"
    @close="albumModalOpen = false"
    @saved="refreshFolder"
  />

  <FolderModal
    :open="folderModal !== null"
    :mode="folderModal?.mode ?? 'create'"
    :folder="folderModal?.folder ?? null"
    :parent-folder-id="gallery.folderId"
    @close="folderModal = null"
    @saved="onFolderSaved"
    @deleted="onFolderDeleted"
  />
</template>