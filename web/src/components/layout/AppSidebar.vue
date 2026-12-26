<script setup lang="ts">
/**
 * Gallery sidebar: logo, AI Chat toggle, folder tree
 * (My Folders + Shared with me), More flyout (extra features, Tags for
 * now), user block. Mirrors base.html markup.
 *
 * Below 900px it is an overlay drawer: the back button and Escape close it
 * (back stack), a swipe to the left dismisses it, and any navigation folds
 * it away.
 */
import { computed, onBeforeUnmount, onMounted, ref, watch } from 'vue'
import { useRoute } from 'vue-router'
import { useBackStack } from '../../composables/useBackStack'
import { useSwipe } from '../../composables/useSwipe'
import { isNarrowViewport } from '../../lib/swipe'
import { useAuthStore } from '../../stores/auth'
import { useFoldersStore } from '../../stores/folders'
import { useUiStore } from '../../stores/ui'
import faviconUrl from '../../assets/favicon.svg'
import FolderTree from './FolderTree.vue'

const emit = defineEmits<{
  navigate: [folderId: string]
  'go-default': []
  'toggle-ai': []
  'add-folder': []
}>()

const auth = useAuthStore()
const folders = useFoldersStore()
const ui = useUiStore()
const route = useRoute()

// Mobile drawer on the back stack: Escape / the back button close it. The
// legacy drawer was not registered, so the back button navigated the folder
// history behind it instead.
useBackStack(computed(() => ui.sidebarOpen), 'sidebar', () => ui.closeSidebar())

const asideRef = ref<HTMLElement | null>(null)
// Swipe left on the drawer dismisses it (legacy setupOverlaySwipe covered
// the overlay only; the drawer itself joins here).
useSwipe(asideRef, {
  start: () => isNarrowViewport() && ui.sidebarOpen,
  onSwipe: (direction) => {
    if (direction === 'left') ui.closeSidebar()
  },
})

// More flyout state: opens on hover (CSS) for pointers and on tap for touch
// devices, which have no hover.
const moreOpen = ref(false)

// Any navigation (folder, tags, settings) folds the drawer and the More
// flyout away; a drawer left open in the store would reappear on return.
watch(
  () => route.fullPath,
  () => {
    ui.closeSidebar()
    moreOpen.value = false
  },
)

// The panel is fixed-positioned right of the button (the sidebar clips
// absolutely-positioned children), so its anchor is measured when the
// pointer enters the block or the button is tapped.
const moreBtn = ref<HTMLElement | null>(null)
const panelStyle = ref<Record<string, string>>({})

function placePanel(): void {
  const rect = moreBtn.value?.getBoundingClientRect()
  if (!rect) return
  panelStyle.value = {
    left: `${Math.round(rect.right)}px`,
    top: `${Math.round(rect.top)}px`,
  }
}

function toggleMore(): void {
  placePanel()
  moreOpen.value = !moreOpen.value
}

function onDocumentClick(event: MouseEvent): void {
  if (!moreOpen.value) return
  if ((event.target as HTMLElement | null)?.closest('.sidebar-more')) return
  moreOpen.value = false
}

onMounted(() => document.addEventListener('click', onDocumentClick))
onBeforeUnmount(() => document.removeEventListener('click', onDocumentClick))

const ownFolders = computed(() =>
  folders.tree.filter((f) => (f.permission ?? 'owner') === 'owner'),
)
const sharedFolders = computed(() =>
  folders.tree.filter((f) => (f.permission ?? 'owner') !== 'owner'),
)
</script>

<template>
  <aside ref="asideRef" class="sidebar" :class="{ open: ui.sidebarOpen }">
    <div class="sidebar-logo">
      <a href="#" class="logo" @click.prevent="emit('go-default')">
        <img :src="faviconUrl" alt="" class="logo-icon" />Synth
      </a>
    </div>

    <button
      class="sidebar-ai-btn"
      :class="{ active: ui.aiPanelOpen }"
      type="button"
      title="AI Chat"
      @click="emit('toggle-ai')"
    >
      <svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" width="18" height="18">
        <path d="M12 3l1.9 5.7a2 2 0 0 0 1.3 1.3L21 12l-5.8 1.9a2 2 0 0 0-1.3 1.3L12 21l-1.9-5.8a2 2 0 0 0-1.3-1.3L3 12l5.8-2a2 2 0 0 0 1.3-1.3z" />
        <path d="M19 3v4" />
        <path d="M17 5h4" />
      </svg>
      <span>AI Chat</span>
    </button>

    <div class="folder-tree">
      <div class="folder-section">
        <div class="folder-section-header">My Folders</div>
        <FolderTree :nodes="ownFolders" @navigate="emit('navigate', $event)" />
        <div class="folder-item-wrapper">
          <span class="folder-expand-placeholder"></span>
          <div class="folder-item add-folder-item" @click="emit('add-folder')">
            <svg class="folder-icon" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2">
              <path d="M22 19a2 2 0 0 1-2 2H4a2 2 0 0 1-2-2V5a2 2 0 0 1 2-2h5l2 3h9a2 2 0 0 1 2 2z" />
            </svg>
            <span class="folder-name">add folder</span>
          </div>
        </div>
      </div>

      <div v-if="sharedFolders.length" class="folder-section">
        <div class="folder-section-header">Shared with me</div>
        <FolderTree :nodes="sharedFolders" @navigate="emit('navigate', $event)" />
      </div>
    </div>

    <!-- More flyout: hover (pointer) or tap (touch) opens a panel with
         additional features; Tags lives here for now -->
    <div class="sidebar-more" :class="{ open: moreOpen }" @mouseenter="placePanel">
      <button
        ref="moreBtn"
        class="sidebar-ai-btn sidebar-more-btn"
        type="button"
        title="More"
        :aria-expanded="moreOpen"
        @click="toggleMore"
      >
        <svg viewBox="0 0 24 24" width="18" height="18">
          <circle cx="5" cy="12" r="1.6" fill="currentColor" />
          <circle cx="12" cy="12" r="1.6" fill="currentColor" />
          <circle cx="19" cy="12" r="1.6" fill="currentColor" />
        </svg>
        <span>More</span>
        <svg
          class="sidebar-more-arrow"
          viewBox="0 0 24 24"
          fill="none"
          stroke="currentColor"
          stroke-width="2"
          stroke-linecap="round"
          stroke-linejoin="round"
          width="14"
          height="14"
        >
          <polyline points="9 6 15 12 9 18" />
        </svg>
      </button>
      <div class="sidebar-more-panel" :style="panelStyle">
        <RouterLink
          class="sidebar-ai-btn"
          :class="{ active: route.query.view === 'tags' }"
          :to="{ path: '/', query: { view: 'tags' } }"
          title="Tags"
          @click="ui.closeSidebar()"
        >
          <svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round" width="18" height="18">
            <path d="M20.59 13.41l-7.17 7.17a2 2 0 0 1-2.83 0L2 12V2h10l8.59 8.59a2 2 0 0 1 0 2.83z" />
            <line x1="7" y1="7" x2="7.01" y2="7" />
          </svg>
          <span>Tags</span>
        </RouterLink>
      </div>
    </div>

    <div class="sidebar-user">
      <span class="user-name">{{ auth.user?.display_name }}</span>
      <RouterLink to="/settings" class="sidebar-settings-btn" title="Settings">
        <svg width="18" height="18" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2">
          <circle cx="12" cy="12" r="3" />
          <path d="M19.4 15a1.65 1.65 0 0 0 .33 1.82l.06.06a2 2 0 0 1 0 2.83 2 2 0 0 1-2.83 0l-.06-.06a1.65 1.65 0 0 0-1.82-.33 1 1 0 0 0-1 1.51V21a2 2 0 0 1-2 2 2 2 0 0 1-2-2v-.09A1.65 1.65 0 0 0 9 19.4a1.65 1.65 0 0 0-1.82.33l-.06.06a2 2 0 0 1-2.83 0 2 2 0 0 1 0-2.83l.06-.06a1.65 1.65 0 0 0 .33-1.82 1 1 0 0 0-1.51-1H3a2 2 0 0 1-2-2 2 2 0 0 1 2-2h.09A1.65 1.65 0 0 0 4.6 9a1.65 1.65 0 0 0-.33-1.82l-.06-.06a2 2 0 0 1 0-2.83 2 2 0 0 1 2.83 0l.06.06a1.65 1.65 0 0 0 1.82.33H9a1.65 1.65 0 0 0 1-1.51V3a2 2 0 0 1 2-2 2 2 0 0 1 2 2v.09a1.65 1.65 0 0 0 1 1.51 1 1 0 0 0 1.82-.33l.06-.06a2 2 0 0 1 2.83 0 2 2 0 0 1 0 2.83l-.06.06a1.65 1.65 0 0 0-.33 1.82V9a1 1 0 0 0 1.51 1H21a2 2 0 0 1 2 2 2 2 0 0 1-2 2h-.09a1.65 1.65 0 0 0-1.51 1z" />
        </svg>
      </RouterLink>
    </div>
  </aside>
</template>
