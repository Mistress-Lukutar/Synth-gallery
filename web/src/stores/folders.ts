import { defineStore } from 'pinia'
import { computed, ref } from 'vue'
import {
  getCollapsedFolders,
  listFolders,
  toggleFolderCollapse,
} from '../api/endpoints/folders'
import { readFolderCache, writeFolderCache } from '../lib/folderCache'
import type { Folder } from '../api/types'
import { useAuthStore } from './auth'

export interface FolderTreeNode extends Folder {
  children: FolderTreeNode[]
}

/** Build the sidebar tree from the flat folder list (parent_id links). */
function buildTree(flat: Folder[]): FolderTreeNode[] {
  const byId = new Map<string, FolderTreeNode>()
  for (const folder of flat) byId.set(folder.id, { ...folder, children: [] })
  const roots: FolderTreeNode[] = []
  for (const node of byId.values()) {
    const parent = node.parent_id != null ? byId.get(node.parent_id) : undefined
    if (parent) parent.children.push(node)
    else roots.push(node)
  }
  const sortByName = (a: FolderTreeNode, b: FolderTreeNode) =>
    (a.sort_order ?? 0) - (b.sort_order ?? 0) ||
    a.name.localeCompare(b.name, undefined, { sensitivity: 'base' })
  const sortRec = (nodes: FolderTreeNode[]) => {
    nodes.sort(sortByName)
    for (const node of nodes) sortRec(node.children)
  }
  sortRec(roots)
  return roots
}

/**
 * Sidebar folder tree state: the tree, collapsed set and the active folder.
 * Mirrors the legacy sidebar.js (server-side collapse prefs, no local cache).
 */
export const useFoldersStore = defineStore('folders', () => {
  // Stale-while-revalidate: the last successful fetch renders the tree
  // immediately on a hard reload; load() below refreshes it from the server.
  // The store is first instantiated inside GalleryView (post-auth-restore),
  // so the signed-in user is already known here.
  const auth = useAuthStore()
  const cached = auth.user ? readFolderCache(localStorage, auth.user.id) : null

  const folders = ref<Folder[]>(cached?.folders ?? [])
  const collapsed = ref<Set<string>>(new Set(cached?.collapsed ?? []))
  const activeFolderId = ref<string | null>(null)
  const loaded = ref(cached !== null)

  const tree = computed<FolderTreeNode[]>(() => buildTree(folders.value))

  async function load(): Promise<void> {
    const [list, collapsedState] = await Promise.all([listFolders(), getCollapsedFolders()])
    folders.value = list
    collapsed.value = new Set(collapsedState.collapsed_folders ?? [])
    loaded.value = true
    if (auth.user) {
      writeFolderCache(localStorage, auth.user.id, list, collapsedState.collapsed_folders ?? [])
    }
  }

  // Optimistic: the tree updates on click, the server round-trip runs in
  // the background and a failure rolls the node back (server stays truth).
  async function toggleCollapse(folderId: string): Promise<void> {
    const wasCollapsed = collapsed.value.has(folderId)
    const next = new Set(collapsed.value)
    if (wasCollapsed) next.delete(folderId)
    else next.add(folderId)
    collapsed.value = next
    try {
      await toggleFolderCollapse(folderId)
    } catch {
      const revert = new Set(collapsed.value)
      if (wasCollapsed) revert.add(folderId)
      else revert.delete(folderId)
      collapsed.value = revert
    }
  }

  function setActive(folderId: string | null): void {
    activeFolderId.value = folderId
  }

  function isCollapsed(folderId: string): boolean {
    return collapsed.value.has(folderId)
  }

  /**
   * Legacy share-status classes drive the folder item colors
   * (folder-tree-utils.js getFolderClass): share_status is
   * has_editors/has_viewers/private for owned folders, NULL for shared ones.
   */
  function folderClass(folder: Folder): string {
    const permission = folder.permission ?? 'owner'
    if (permission !== 'owner') {
      return permission === 'editor' ? 'incoming-editor' : 'incoming-viewer'
    }
    const share = folder.share_status
    if (share === 'has_editors') return 'shared-editors'
    if (share === 'has_viewers') return 'shared-viewers'
    return 'private'
  }

  return {
    folders,
    collapsed,
    activeFolderId,
    loaded,
    tree,
    load,
    toggleCollapse,
    setActive,
    isCollapsed,
    folderClass,
  }
})