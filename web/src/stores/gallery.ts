import { defineStore } from 'pinia'
import { computed, ref } from 'vue'
import {
  getFolderContent,
  getFolderSort,
  setFolderSort,
} from '../api/endpoints/folders'
import type { SearchResultCard } from '../api/endpoints/search'
import type { FolderContent, GalleryCard } from '../api/types'

export type SortMode = 'taken' | 'uploaded'

/**
 * Gallery view state: the current folder's content, sort mode, search and
 * the multi-selection (items + albums, albums weighted by member count —
 * legacy gallery-selection.js contract).
 */
export const useGalleryStore = defineStore('gallery', () => {
  const folderId = ref<number | null>(null)
  const content = ref<FolderContent | null>(null)
  const loading = ref(false)

  const sortMode = ref<SortMode>('uploaded')
  const searchQuery = ref('')
  const searchResults = ref<SearchResultCard[] | null>(null)

  const isSearchActive = computed(
    () => searchQuery.value.trim() !== '' && searchResults.value !== null,
  )

  const selectedItems = ref<Set<string>>(new Set())
  const selectedAlbums = ref<Map<number, number>>(new Map())

  const selectionCount = computed(
    () =>
      selectedItems.value.size +
      [...selectedAlbums.value.values()].reduce((sum, count) => sum + count, 0),
  )
  const hasSelection = computed(() => selectionCount.value > 0)

  /** Fetch a folder's content; the server's sort wins over the local mode. */
  async function loadContent(id: number): Promise<FolderContent> {
    loading.value = true
    try {
      const data = await getFolderContent(id)
      content.value = data
      folderId.value = id
      sortMode.value = data.sort === 'taken' ? 'taken' : 'uploaded'
      return data
    } finally {
      loading.value = false
    }
  }

  async function loadSortPreference(id: number): Promise<void> {
    const { sort_by } = await getFolderSort(id)
    sortMode.value = (sort_by === 'taken' ? 'taken' : 'uploaded') as SortMode
  }

  async function applySort(id: number, mode: SortMode): Promise<void> {
    sortMode.value = mode
    await setFolderSort(id, mode)
  }

  function toggleItemSelection(itemId: string): void {
    const next = new Set(selectedItems.value)
    if (next.has(itemId)) next.delete(itemId)
    else next.add(itemId)
    selectedItems.value = next
  }

  /**
   * Album selection weight (legacy albumSelectionWeight): matched item ids
   * in search mode, otherwise the member count.
   */
  function albumWeight(card: GalleryCard): number {
    if (card.type === 'album') {
      const matching = (card as SearchResultCard).matching_item_ids
      if (matching && matching.length) return matching.length
      return card.item_count || 1
    }
    return 1
  }

  function toggleCardSelection(card: GalleryCard): void {
    if (card.type === 'album') {
      const next = new Map(selectedAlbums.value)
      if (next.has(card.id)) next.delete(card.id)
      else next.set(card.id, albumWeight(card))
      selectedAlbums.value = next
    } else {
      toggleItemSelection(card.id)
    }
  }

  function selectAllCards(cards: GalleryCard[]): void {
    const items = new Set<string>()
    const albums = new Map<number, number>()
    for (const card of cards) {
      if (card.type === 'album') albums.set(card.id, albumWeight(card))
      else items.add(card.id)
    }
    selectedItems.value = items
    selectedAlbums.value = albums
  }

  function clearSearch(): void {
    searchResults.value = null
  }

  function setAlbumSelection(albumId: number, itemCount: number, selected: boolean): void {
    const next = new Map(selectedAlbums.value)
    if (selected) next.set(albumId, itemCount)
    else next.delete(albumId)
    selectedAlbums.value = next
  }

  function clearSelection(): void {
    selectedItems.value = new Set()
    selectedAlbums.value = new Map()
  }

  function selectAllItems(itemIds: string[], albums: [number, number][]): void {
    selectedItems.value = new Set(itemIds)
    selectedAlbums.value = new Map(albums)
  }

  return {
    folderId,
    content,
    loading,
    sortMode,
    searchQuery,
    selectedItems,
    selectedAlbums,
    selectionCount,
    hasSelection,
    isSearchActive,
    searchResults,
    loadContent,
    loadSortPreference,
    applySort,
    toggleItemSelection,
    toggleCardSelection,
    albumWeight,
    selectAllCards,
    clearSearch,
    setAlbumSelection,
    clearSelection,
    selectAllItems,
  }
})