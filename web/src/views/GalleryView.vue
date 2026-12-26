<script setup lang="ts">
/**
 * Gallery shell: sidebar + folder header + subfolders + masonry grid.
 * URL contract: /?folder_id=N[&q=<search>]; deep links photo_id/album_id
 * arrive with the lightbox/album stages, ?view=tags with the tags stage.
 */
import { computed, onMounted, ref, watch } from 'vue'
import { useRoute, useRouter } from 'vue-router'
import { apiSend } from '../api/client'
import { copyAlbum, deleteAlbum, getAlbum, moveAlbum, type AlbumDetail } from '../api/endpoints/albums'
import { copyItem, getItemRecord, moveItem } from '../api/endpoints/items'
import { searchItems, searchTags, type SearchResultCard } from '../api/endpoints/search'
import type { AlbumCardItem, GalleryCard, Tag } from '../api/types'
import { sortCardsByDate } from '../composables/useMasonry'
import { useSwipe } from '../composables/useSwipe'
import { applySuggestionToInput, parseSearchQuery } from '../lib/searchQuery'
import { deleteSelection, deleteSelectionConfirmMessage } from '../lib/selectionDelete'
import { transferSelection, type SelectionTransferAction } from '../lib/selectionTransfer'
import { collectSelectedItemIds } from '../lib/bulkTags'
import { isNarrowViewport, outsideRightZone } from '../lib/swipe'
import { useGalleryNav } from '../composables/useGalleryNav'
import AlbumModal from '../components/gallery/AlbumModal.vue'
import BulkTagsModal from '../components/gallery/BulkTagsModal.vue'
import DownloadModal from '../components/gallery/DownloadModal.vue'
import FolderPickerModal from '../components/gallery/FolderPickerModal.vue'
import FolderModal from '../components/gallery/FolderModal.vue'
import FolderHeader from '../components/gallery/FolderHeader.vue'
import Lightbox from '../components/gallery/Lightbox.vue'
import MasonryGrid from '../components/gallery/MasonryGrid.vue'
import ShareModal from '../components/gallery/ShareModal.vue'
import UploadModal from '../components/gallery/UploadModal.vue'
import TagsView from '../components/tags/TagsView.vue'
import AppSidebar from '../components/layout/AppSidebar.vue'
import { useAiChatStore } from '../stores/aiChat'
import { useFoldersStore } from '../stores/folders'
import { useGalleryStore } from '../stores/gallery'
import { albumItemToCard, useLightboxStore } from '../stores/lightbox'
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
// Folder-unrelated screens (tags view) must not keep a folder highlighted
// in the tree (legacy syncTagsSidebarHighlight parity).
watch(
  tagsViewRequested,
  (isTags) => {
    if (isTags) folders.setActive(null)
  },
  { immediate: true },
)
// Legacy renderFolderContent put the folder name into the header <h2>. On a
// phone the tree with its active highlight is hidden, so the title is the
// only sign of which folder is open.
const headerTitle = computed(() => {
  if (gallery.isSearchActive) return `Search: "${gallery.searchQuery.trim()}"`
  if (tagsViewRequested.value) return 'Tags'
  return folder.value?.name ?? 'Gallery'
})

// --- Mobile drawer gestures (legacy setupGallerySwipe / setupOverlaySwipe) ---
const mainRef = ref<HTMLElement | null>(null)
const overlayRef = ref<HTMLElement | null>(null)
// Swipe right across the content area opens the drawer; horizontal scrollers
// in the header (selection menu, suggestions) keep their own swipes.
const NO_SWIPE_ZONES = '.selection-menu, .suggestions, .sort-menu'
useSwipe(mainRef, {
  start: (point, event) =>
    isNarrowViewport() &&
    outsideRightZone(point.x, window.innerWidth, 0.25) &&
    !(event.target as HTMLElement | null)?.closest?.(NO_SWIPE_ZONES),
  onSwipe: (direction) => {
    if (direction === 'right') ui.openSidebar()
  },
})
// Swipe left on the dimmed area beside the drawer closes it.
useSwipe(overlayRef, {
  start: () => isNarrowViewport(),
  onSwipe: (direction) => {
    if (direction === 'left') ui.closeSidebar()
  },
})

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
/** Share modal target folder (legacy #share-modal). */
const shareFolder = ref<{ id: string; name: string } | null>(null)
/** Selection move/copy destination picker state (legacy showFolderPicker). */
const folderPicker = ref<SelectionTransferAction | null>(null)
/** Selection bulk tag-editing modal state (legacy #bulk-tags-modal). */
const bulkTagsItemIds = ref<string[]>([])
const bulkTagsOpen = ref(false)
let suggestTimer: ReturnType<typeof setTimeout> | undefined
let searchTimer: ReturnType<typeof setTimeout> | undefined

// Navigation logic lives in useGalleryNav (shared query contract); the
// wrapper hook clears view-local search suggestions on every navigation.
const { navigateTo, goDefault, applyDeepLinkFolder, stripItemParam } = useGalleryNav({
  onBeforeNavigate: () => {
    suggestions.value = []
  },
})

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

/**
 * Flat lightbox navigation order: the whole folder in grid order with album
 * cards expanded in place of their members — arrows then walk photos and
 * albums freely, entering and leaving albums included (no skips, no traps).
 */
const albumMembers = ref<Record<string, AlbumDetail['items']>>({})

async function loadAlbumMembers(force = false): Promise<void> {
  const albums = displayedCards.value.filter((c) => c.type === 'album')
  await Promise.all(
    albums.map(async (card) => {
      if (!force && albumMembers.value[card.id]) return
      try {
        const album = await getAlbum(card.id)
        albumMembers.value = { ...albumMembers.value, [card.id]: album.items }
      } catch {
        // Album fetch failure: the album card simply stays unexpanded.
      }
    }),
  )
}

watch(displayedCards, () => void loadAlbumMembers(), { immediate: true })

// Same order function as the masonry grid (sortCardsByDate) applied to the
// same card list, then albums expanded in place — arrows walk exactly the
// grid timeline, no second date rule to drift.
const navOrder = computed<GalleryCard[]>(() =>
  sortCardsByDate(displayedCards.value, gallery.sortMode).flatMap((card) =>
    card.type === 'album'
      ? (albumMembers.value[card.id] ?? []).map(albumItemToCard)
      : [card],
  ),
)


/** Open an album in the lightbox (tag-search matches filter the contents). */
async function openAlbumFromCard(card: GalleryCard): Promise<void> {
  if (card.type !== 'album') return
  const matching = (card as SearchResultCard).matching_item_ids ?? null
  try {
    const album = await getAlbum(card.id)
    await loadAlbumMembers()
    // Mirror the legacy pushState so the URL stays deep-linkable.
    const allowed = matching?.length ? new Set(matching) : null
    const first = album.items.find((it) => !allowed || allowed.has(it.id))
    lightbox.openAlbum(album, matching, first?.id ?? null, navOrder.value)
    const query = { ...route.query }
    delete query.photo_id
    if (first) query.item_id = first.id
    else delete query.item_id
    await router.replace({ path: '/', query })
  } catch {
    // Album load failure keeps the gallery as-is (legacy console.error).
  }
}

async function onOpenItem(card: GalleryCard): Promise<void> {
  // While anything is selected, clicks toggle selection instead of opening.
  if (gallery.hasSelection) {
    gallery.toggleCardSelection(card)
    return
  }
  // The flat nav order expands album cards; make sure members are cached
  // before snapshotting the order into the lightbox.
  await loadAlbumMembers()
  if (card.type === 'album') {
    await openAlbumFromCard(card)
  } else {
    lightbox.openWith(card, navOrder.value)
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

// Lightbox closed (Esc / cross / overlay): drop the stale item_id so a later
// folder navigation cannot resurrect the closed item through the deep-link
// watcher (content reload fires before the route query is cleaned).
watch(
  () => lightbox.open,
  (open) => {
    if (!open) void stripItemParam()
  },
)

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
        await loadAlbumMembers()
        lightbox.openWith(card, navOrder.value)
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
        await loadAlbumMembers()
        lightbox.openAlbum(album, null, itemId, navOrder.value)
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
    // Album edits change members: refresh the nav-order expansion cache.
    void loadAlbumMembers(true)
  }
}

/** "Ask AI" on the selection: attach it and open the chat panel. */
function onAskAi(): void {
  aiChat.attachSelection()
  if (!ui.aiPanelOpen) ui.toggleAiPanel()
}

async function deleteSelected(): Promise<void> {
  const itemIds = [...gallery.selectedItems]
  const albumIds = [...gallery.selectedAlbums.keys()]
  if (!itemIds.length && !albumIds.length) return
  // An album is deleted with its whole content, not only the members a tag
  // search matched: count by the card, falling back to the selection weight.
  const albumItemCount = albumIds.reduce((sum, id) => {
    const card = displayedCards.value.find((c) => c.type === 'album' && c.id === id)
    return sum + ((card as AlbumCardItem | undefined)?.item_count ?? gallery.selectedAlbums.get(id) ?? 0)
  }, 0)
  if (!window.confirm(deleteSelectionConfirmMessage(itemIds.length, albumIds.length, albumItemCount))) return
  const { failed } = await deleteSelection(itemIds, albumIds, {
    deleteItem: (id) => apiSend(`/api/items/${id}`, 'DELETE'),
    deleteAlbum,
  })
  gallery.clearSelection()
  if (failed > 0) ui.showToast(`Delete completed with ${failed} failures`, true)
  if (gallery.folderId) await navigateTo(gallery.folderId, 'replace')
}

/** Selection menu Move/Copy: pick a destination first (legacy showFolderPicker). */
function openTransferPicker(action: SelectionTransferAction): void {
  // Nothing selected: legacy returned before opening the picker.
  if (!gallery.selectedItems.size && !gallery.selectedAlbums.size) return
  folderPicker.value = action
}

async function onPickerSelect(folderId: string): Promise<void> {
  const action = folderPicker.value
  folderPicker.value = null
  if (!action) return
  const itemIds = [...gallery.selectedItems]
  const albumIds = [...gallery.selectedAlbums.keys()]
  if (!itemIds.length && !albumIds.length) return
  const { failed } = await transferSelection(action, itemIds, albumIds, folderId, {
    moveItem,
    moveAlbum,
    copyItem,
    copyAlbum,
  })
  gallery.clearSelection()
  if (failed > 0) {
    ui.showToast(`${action === 'copy' ? 'Copy' : 'Move'} completed with ${failed} failures`, true)
  }
  if (gallery.folderId) await navigateTo(gallery.folderId, 'replace')
}

/** Selection menu "Edit tags": bulk edit the selection's items (legacy openModal). */
async function openBulkTags(): Promise<void> {
  if (!gallery.selectedItems.size && !gallery.selectedAlbums.size) return
  await loadAlbumMembers()
  const ids = collectSelectedItemIds(
    gallery.selectedItems,
    gallery.selectedAlbums.keys(),
    (albumId) => {
      const card = displayedCards.value.find((c) => c.type === 'album' && c.id === albumId)
      const matching = (card as SearchResultCard | undefined)?.matching_item_ids
      return matching?.length ? matching : albumMembers.value[albumId]?.map((it) => it.id)
    },
  )
  if (!ids.length) {
    ui.showToast('No items to edit tags for', true)
    return
  }
  bulkTagsItemIds.value = ids
  bulkTagsOpen.value = true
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

    <div ref="mainRef" class="main-content">
      <main>
        <FolderHeader
          :folder="folder"
          :sort-mode="gallery.sortMode"
          :title="headerTitle"
          :suggestions="suggestions"
          @toggle-sidebar="ui.toggleSidebar()"
          @sort-change="(mode) => gallery.folderId != null && gallery.applySort(gallery.folderId, mode)"
          @upload="uploadOpen = true"
          @share="folder && (shareFolder = folder)"
          @edit-folder="folder && (folderModal = { mode: 'edit', folder })"
          @create-album="albumModalOpen = true"
          @select-all="gallery.selectAllCards(displayedCards)"
          @deselect-all="gallery.clearSelection()"
          @download-selected="downloadOpen = true"
          @move-selected="openTransferPicker('move')"
          @copy-selected="openTransferPicker('copy')"
          @bulk-tags="openBulkTags"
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
    ref="overlayRef"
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

  <FolderPickerModal
    :open="folderPicker !== null"
    :title="folderPicker === 'copy' ? 'Copy to' : 'Move to'"
    @select="onPickerSelect"
    @close="folderPicker = null"
  />

  <BulkTagsModal
    :open="bulkTagsOpen"
    :item-ids="bulkTagsItemIds"
    @close="bulkTagsOpen = false"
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

  <ShareModal :folder="shareFolder" @close="shareFolder = null" />
</template>