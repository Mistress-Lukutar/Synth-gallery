import { defineStore } from 'pinia'
import { reactive, ref } from 'vue'
import {
  getImplications,
  getRelatedTags,
  getTag,
  listCategories,
  listTags,
  type TagCategory,
  type TagDetail,
  type TagImplications,
  type TagListItem,
} from '../api/endpoints/tagsAdmin'
import { searchTags } from '../api/endpoints/search'
import { useUiStore } from './ui'

export interface TagListState {
  tags: TagListItem[]
  offset: number
  hasMore: boolean
  isLoading: boolean
}

export interface TagDetailBundle {
  tag: TagDetail
  implications: TagImplications
  relatedTags: TagListItem[]
}

const PAGE_SIZE = 50

/**
 * Tags view state: categories, per-category paginated lists, the search
 * query and the selected tag detail. Mirrors tags-page.js module state.
 */
export const useTagsStore = defineStore('tags', () => {
  const ui = useUiStore()
  const categories = ref<TagCategory[]>([])
  const catState = reactive<Record<number, TagListState>>({})
  const searchQuery = ref('')
  const selectedTagId = ref<number | null>(null)
  const tagDetail = ref<TagDetailBundle | null>(null)

  function resetCategory(catId: number): void {
    catState[catId] = { tags: [], offset: 0, hasMore: true, isLoading: false }
  }

  async function loadCategories(): Promise<void> {
    try {
      const data = await listCategories()
      categories.value = (data.categories || []).map((c) => ({
        id: c.id,
        name: c.name,
        color: c.color,
      }))
    } catch (e) {
      ui.showToast(e instanceof Error ? e.message : 'Failed to load categories', true)
    }
  }

  async function loadCategoryTags(catId: number): Promise<void> {
    const state = catState[catId]
    if (!state || state.isLoading || !state.hasMore) return
    state.isLoading = true
    try {
      const data = await listTags(searchQuery.value, catId, PAGE_SIZE, state.offset)
      state.tags = state.offset === 0 ? data.items : state.tags.concat(data.items)
      state.offset += data.items.length
      state.hasMore = data.items.length === PAGE_SIZE && state.offset < data.total
    } catch (e) {
      ui.showToast(e instanceof Error ? e.message : 'Failed to load tags', true)
    } finally {
      state.isLoading = false
    }
  }

  function loadAllCategories(): Promise<void>[] {
    return categories.value.map((c) => {
      resetCategory(c.id)
      return loadCategoryTags(c.id)
    })
  }

  async function refreshAll(): Promise<void> {
    await Promise.all(loadAllCategories())
  }

  async function selectTag(tagId: number): Promise<void> {
    selectedTagId.value = tagId
    try {
      const [tag, implications, related] = await Promise.all([
        getTag(tagId),
        getImplications(tagId).catch(() => ({ implies: [], implied_by: [] }) as TagImplications),
        getRelatedTags(tagId).catch(() => ({ tags: [] }) as { tags: TagListItem[] }),
      ])
      tagDetail.value = { tag, implications, relatedTags: related.tags || [] }
    } catch (e) {
      ui.showToast(e instanceof Error ? e.message : 'Failed to load tag details', true)
      tagDetail.value = null
    }
  }

  function clearSelection(): void {
    selectedTagId.value = null
    tagDetail.value = null
  }

  /** Instant path over loaded lists, then the search API fallback. */
  async function navigateToTagByName(name: string): Promise<void> {
    for (const cat of categories.value) {
      const hit = catState[cat.id]?.tags.find((t) => t.name === name)
      if (hit) {
        await selectTag(hit.id)
        return
      }
    }
    try {
      const { tags } = await searchTags(name, 50)
      const match = tags.find((t) => t.name === name)
      if (match) {
        await selectTag(match.id)
        return
      }
    } catch {
      // fall through to the toast
    }
    ui.showToast(`Tag "${name}" not found`, true)
  }

  async function onSearchInput(query: string): Promise<void> {
    searchQuery.value = query.trim()
    await refreshAll()
  }

  return {
    categories,
    catState,
    searchQuery,
    selectedTagId,
    tagDetail,
    loadCategories,
    loadCategoryTags,
    refreshAll,
    selectTag,
    clearSelection,
    navigateToTagByName,
    onSearchInput,
  }
})