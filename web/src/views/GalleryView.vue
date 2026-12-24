<script setup lang="ts">
/**
 * Gallery shell: sidebar + folder header + subfolders + masonry grid.
 * URL contract: /?folder_id=N (deep links photo_id/album_id arrive with the
 * lightbox/album stages; ?view=tags with the tags stage).
 */
import { computed, onMounted, watch } from 'vue'
import { useRoute, useRouter } from 'vue-router'
import { getInitialFolder } from '../api/endpoints/folders'
import type { GalleryCard } from '../api/types'
import FolderHeader from '../components/gallery/FolderHeader.vue'
import MasonryGrid from '../components/gallery/MasonryGrid.vue'
import AppSidebar from '../components/layout/AppSidebar.vue'
import { useFoldersStore } from '../stores/folders'
import { useGalleryStore } from '../stores/gallery'
import { useUiStore } from '../stores/ui'

const route = useRoute()
const router = useRouter()
const folders = useFoldersStore()
const gallery = useGalleryStore()
const ui = useUiStore()

const folder = computed(() => gallery.content?.folder ?? null)
const subfolders = computed(() => gallery.content?.subfolders ?? [])
const cards = computed(() => gallery.content?.items ?? [])
const tagsViewRequested = computed(() => route.query.view === 'tags')

async function navigateTo(folderId: number, mode: 'push' | 'replace'): Promise<void> {
  gallery.clearSelection()
  await gallery.loadContent(folderId)
  folders.setActive(folderId)
  const query = { folder_id: String(folderId) }
  if (mode === 'push') await router.push({ path: '/', query })
  else await router.replace({ path: '/', query })
  void folders.load() // refresh counts/permissions
  ui.closeSidebar()
}

async function goDefault(): Promise<void> {
  try {
    const { folder_id } = await getInitialFolder()
    if (folder_id) await navigateTo(folder_id, 'replace')
  } catch {
    // No default folder resolvable — leave the empty gallery state.
  }
}

onMounted(() => {
  void folders.load()
})

watch(
  () => route.query.folder_id,
  (raw) => {
    const id = Number(raw)
    if (!Number.isInteger(id) || id <= 0) {
      void goDefault()
      return
    }
    // Back/forward navigation lands here; direct clicks already navigated.
    if (id === gallery.folderId && gallery.content) return
    void navigateTo(id, 'replace')
  },
  { immediate: true },
)

function onOpenItem(card: GalleryCard): void {
  // Lightbox arrives in stage 4.
  void card
}

function onToggleSelect(card: GalleryCard): void {
  if (card.type === 'item') gallery.toggleItemSelection(card.id)
}
</script>

<template>
  <div class="app-layout">
    <AppSidebar
      @navigate="(id) => navigateTo(id, 'push')"
      @go-default="goDefault"
      @toggle-ai="ui.toggleAiPanel()"
      @add-folder="() => undefined"
    />

    <div class="main-content">
      <main>
        <FolderHeader
          :folder="folder"
          :sort-mode="gallery.sortMode"
          @toggle-sidebar="ui.toggleSidebar()"
          @sort-change="(mode) => gallery.folderId != null && gallery.applySort(gallery.folderId, mode)"
          @upload="() => undefined"
          @share="() => undefined"
          @edit-folder="() => undefined"
          @create-album="() => undefined"
        />

        <div v-if="tagsViewRequested" class="view-stub">Tags view — stage 7</div>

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
            v-if="cards.length"
            :cards="cards"
            :sort-mode="gallery.sortMode"
            @open="onOpenItem"
            @toggle-select="onToggleSelect"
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
</template>

<style scoped>
.view-stub {
  padding: 2rem;
  color: var(--text-secondary);
}
</style>