/**
 * Gallery navigation helpers — the single place that builds folder URLs and
 * moves between folders. Shared by the grid tiles/sidebar, deep-link
 * resolution and the lightbox-close URL cleanup, so the query contract
 * lives in one module instead of being rewritten per call site.
 */
import { useRoute, useRouter } from 'vue-router'
import { getInitialFolder } from '../api/endpoints/folders'
import { useFoldersStore } from '../stores/folders'
import { useGalleryStore } from '../stores/gallery'
import { useUiStore } from '../stores/ui'

export interface GalleryNavDeps {
  /** Clears view-local state (search suggestions) before navigating. */
  onBeforeNavigate?: () => void
}

export function useGalleryNav(deps: GalleryNavDeps = {}) {
  const route = useRoute()
  const router = useRouter()
  const gallery = useGalleryStore()
  const folders = useFoldersStore()
  const ui = useUiStore()

  async function navigateTo(folderId: string, mode: 'push' | 'replace'): Promise<void> {
    deps.onBeforeNavigate?.()
    gallery.clearSelection()
    gallery.clearSearch()
    gallery.searchQuery = ''
    // Fold the mobile drawer before anything awaits: the drawer's history
    // entry is popped before the navigation below commits (backStack
    // unregister → whenSettled), and the target folder loads into view
    // instead of behind a drawer waiting for the fetch.
    ui.closeSidebar()
    // Highlight the target folder before the fetch resolves: the click
    // gets immediate feedback in the tree while the grid keeps the old
    // folder until the content lands.
    folders.setActive(folderId)
    await gallery.loadContent(folderId)
    const query = { folder_id: String(folderId) }
    if (mode === 'push') await router.push({ path: '/', query })
    else await router.replace({ path: '/', query })
    void folders.load() // refresh counts/permissions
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

  /**
   * Deep-link folder context: load the photo's folder behind the lightbox
   * and keep the item id in the URL so the link stays copyable.
   */
  async function applyDeepLinkFolder(folderId: string, itemId: string): Promise<void> {
    if (folderId === gallery.folderId && gallery.content) return
    await gallery.loadContent(folderId)
    folders.setActive(folderId)
    await router.replace({ path: '/', query: { folder_id: folderId, item_id: itemId } })
  }

  /** Drop item_id/photo_id once the lightbox closed, keeping other params. */
  async function stripItemParam(): Promise<void> {
    if (route.query.item_id === undefined && route.query.photo_id === undefined) return
    const query = { ...route.query }
    delete query.item_id
    delete query.photo_id
    await router.replace({ path: '/', query })
  }

  return { navigateTo, goDefault, applyDeepLinkFolder, stripItemParam }
}