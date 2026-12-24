<script setup lang="ts">
/**
 * In-gallery tags view — Vue port of the #tags-view block + tags-page.js:
 * per-category paginated list, search, admin maintenance buttons and the
 * three admin modals. Rendered inside GalleryView when ?view=tags.
 */
import { computed, onMounted, ref, watch } from 'vue'
import { useRoute, useRouter } from 'vue-router'
import {
  rebuildMutex,
  sanitizeTags,
} from '../../api/endpoints/tagsAdmin'
import { useAuthStore } from '../../stores/auth'
import { useTagsStore } from '../../stores/tags'
import { useUiStore } from '../../stores/ui'
import TagDetailPanel from './TagDetailPanel.vue'
import TagsModals from './TagsModals.vue'

const route = useRoute()
const router = useRouter()
const auth = useAuthStore()
const tags = useTagsStore()
const ui = useUiStore()

const isAdmin = computed(() => auth.user?.is_admin === true)

const searchInput = ref(tags.searchQuery)
const categoriesOpen = ref(false)
const newTagOpen = ref(false)
const remapOpen = ref<{ tagId: number; mode: 'remap' | 'replace'; name: string } | null>(null)
let searchTimer: ReturnType<typeof setTimeout> | undefined
const sanitizeBusy = ref(false)
const mutexBusy = ref(false)

const hasAnyTag = computed(() =>
  tags.categories.some((c) => tags.catState[c.id]?.tags.length),
)

onMounted(async () => {
  await tags.loadCategories()
  await tags.refreshAll()
  const tagParam = route.query.tag
  if (typeof tagParam === 'string' && tagParam) {
    await tags.navigateToTagByName(tagParam)
  }
})

// ?tag= deep link can change while the view is open (sidebar wiki-links).
watch(
  () => route.query.tag,
  async (tagParam) => {
    if (typeof tagParam === 'string' && tagParam) {
      await tags.navigateToTagByName(tagParam)
    }
  },
)

function onSearchInput(): void {
  clearTimeout(searchTimer)
  searchTimer = setTimeout(() => void tags.onSearchInput(searchInput.value), 200)
}

function onSelectTag(tagId: number): void {
  void tags.selectTag(tagId)
}

// Keep ?tag=<name> shareable (legacy syncTagUrl replaceState).
watch(
  () => tags.tagDetail?.tag.name,
  (name) => {
    if (!name) return
    void router.replace({ path: '/', query: { view: 'tags', tag: name } })
  },
)

async function onSanitize(): Promise<void> {
  if (!window.confirm('This will recalculate all implied tags across all items based on current tag implications. Continue?')) return
  sanitizeBusy.value = true
  try {
    const data = await sanitizeTags()
    window.alert(
      `Sanitize complete! Processed ${data.items_processed} items. Added ${data.tags_added}, removed ${data.tags_removed}.`,
    )
  } catch (e) {
    window.alert(e instanceof Error ? e.message : 'Sanitize failed.')
  } finally {
    sanitizeBusy.value = false
  }
}

async function onRebuildMutex(): Promise<void> {
  if (!window.confirm('This will rebuild mutex pair statistics from current tag usage. Continue?')) return
  mutexBusy.value = true
  try {
    await rebuildMutex()
    ui.showToast('Mutex statistics rebuilt successfully.')
  } catch (e) {
    window.alert(e instanceof Error ? e.message : 'Rebuild failed.')
  } finally {
    mutexBusy.value = false
  }
}

async function onTagCreated(tagId: number | undefined): Promise<void> {
  newTagOpen.value = false
  await tags.refreshAll()
  if (tagId) await tags.selectTag(tagId)
}
</script>

<template>
  <div id="tags-view">
    <div class="main-layout">
      <div class="left-col">
        <div class="toolbar">
          <input
            v-model="searchInput"
            type="search"
            placeholder="Search tags..."
            autocomplete="off"
            @input="onSearchInput"
          />
          <template v-if="isAdmin">
            <button id="new-tag-btn" class="btn" type="button" @click="newTagOpen = true">
              <svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" width="14" height="14">
                <line x1="12" y1="5" x2="12" y2="19" />
                <line x1="5" y1="12" x2="19" y2="12" />
              </svg>
              New Tag
            </button>
            <button id="manage-cats-btn" class="btn" type="button" @click="categoriesOpen = true">
              <svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" width="14" height="14">
                <path d="M12 20h9" />
                <path d="M16.5 3.5a2.121 2.121 0 0 1 3 3L7 19l-4 1 1-4L16.5 3.5z" />
              </svg>
              Categories
            </button>
            <button
              id="sanitize-tags-btn"
              class="btn btn-secondary"
              type="button"
              title="Recalculate implied tags for all items"
              :disabled="sanitizeBusy"
              @click="onSanitize"
            >
              <svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" width="14" height="14">
                <path d="M4 4h16c1.1 0 2 .9 2 2v12c0 1.1-.9 2-2 2H4c-1.1 0-2-.9-2-2V6c0-1.1.9-2 2-2z" />
                <polyline points="22,6 12,13 2,6" />
              </svg>
              {{ sanitizeBusy ? 'Sanitizing...' : 'Sanitize' }}
            </button>
            <button
              id="rebuild-mutex-btn"
              class="btn btn-secondary"
              type="button"
              title="Rebuild mutex statistics"
              :disabled="mutexBusy"
              @click="onRebuildMutex"
            >
              <svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" width="14" height="14">
                <path d="M12 20V10" />
                <path d="M18 20V4" />
                <path d="M6 20v-4" />
              </svg>
              {{ mutexBusy ? 'Rebuilding...' : 'Rebuild Mutex' }}
            </button>
          </template>
        </div>

        <div class="tag-list-wrapper">
          <div id="tag-list" class="tag-list">
            <div v-if="!tags.categories.length" class="empty-state">
              No categories yet. Create one via the Categories button.
            </div>
            <div v-else-if="!hasAnyTag" class="empty-state">No tags found</div>
            <template v-else>
              <div
                v-for="cat in tags.categories"
                :key="cat.id"
                class="tag-category-block"
                v-show="tags.catState[cat.id]?.tags.length || tags.catState[cat.id]?.hasMore"
              >
                <div class="tag-category-header" :style="{ color: cat.color || '#888' }">
                  {{ cat.name }}
                </div>
                <div class="tag-category-items">
                  <div
                    v-for="tag in tags.catState[cat.id]?.tags ?? []"
                    :key="tag.id"
                    class="tag-list-item"
                    :class="{ active: tag.id === tags.selectedTagId }"
                    :style="{ '--tag-color': cat.color || '#888' }"
                    @click="onSelectTag(tag.id)"
                  >
                    <span class="tag-name">{{ tag.name }}</span>
                    <span class="tag-meta">{{ tag.usage_count || 0 }}</span>
                  </div>
                  <span
                    v-if="!(tags.catState[cat.id]?.tags.length)"
                    style="font-size: 0.75rem; color: var(--text-muted)"
                    >No tags</span
                  >
                </div>
                <div v-if="tags.catState[cat.id]?.hasMore" class="load-more">
                  <button
                    class="btn btn-small btn-secondary"
                    type="button"
                    @click="tags.loadCategoryTags(cat.id)"
                  >
                    Load more
                  </button>
                </div>
              </div>
            </template>
          </div>
          <div id="pagination-info" class="pagination-info"></div>
        </div>
      </div>

      <div class="right-col">
        <TagDetailPanel
          :detail="tags.tagDetail"
          :categories="tags.categories"
          :is-admin="isAdmin"
          @select="(id) => onSelectTag(id)"
          @navigate-tag="(name) => tags.navigateToTagByName(name)"
          @open-remap="
            (tagId, mode) => (remapOpen = { tagId, mode, name: tags.tagDetail?.tag.name ?? '' })
          "
          @refresh="tags.refreshAll()"
        />
      </div>
    </div>

    <TagsModals
      :categories-open="categoriesOpen"
      :new-tag-open="newTagOpen"
      :remap="remapOpen"
      :categories="tags.categories"
      @close-categories="categoriesOpen = false"
      @close-new-tag="newTagOpen = false"
      @close-remap="remapOpen = null"
      @created="onTagCreated"
      @remapped="tags.refreshAll()"
      @categories-changed="tags.refreshAll()"
    />
  </div>
</template>