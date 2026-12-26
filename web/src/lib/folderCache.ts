/**
 * localStorage cache of the sidebar folder tree (stale-while-revalidate).
 *
 * A hard reload renders the tree immediately from the last successful
 * fetch instead of waiting for the auth round-trip + /api/folders chain;
 * the store refreshes from the server right after. The cache is keyed per
 * user so a different account never sees the previous tree, and every
 * read validates the shape — a corrupted entry degrades to "no cache".
 */
import type { Folder } from '../api/types'

const CACHE_KEY_PREFIX = 'folder-tree-cache:'

export interface FolderTreeCache {
  folders: Folder[]
  collapsed: string[]
}

/** Minimal storage seam (localStorage in the app, a stub in tests). */
export interface FolderTreeStorage {
  getItem(key: string): string | null
  setItem(key: string, value: string): void
  removeItem(key: string): void
}

function isValidFolder(value: unknown): value is Folder {
  if (typeof value !== 'object' || value === null) return false
  const folder = value as Record<string, unknown>
  return typeof folder.id === 'string' && typeof folder.name === 'string'
}

/** Parse and validate a raw cache payload; null when unusable. */
export function parseFolderCache(raw: string | null): FolderTreeCache | null {
  if (!raw) return null
  try {
    const parsed = JSON.parse(raw) as unknown
    if (typeof parsed !== 'object' || parsed === null) return null
    const { folders, collapsed } = parsed as Record<string, unknown>
    if (!Array.isArray(folders) || !folders.every(isValidFolder)) return null
    if (!Array.isArray(collapsed) || !collapsed.every((id) => typeof id === 'string')) {
      return null
    }
    return { folders: folders as Folder[], collapsed: collapsed as string[] }
  } catch {
    return null
  }
}

export function readFolderCache(
  storage: FolderTreeStorage,
  userId: number,
): FolderTreeCache | null {
  return parseFolderCache(storage.getItem(CACHE_KEY_PREFIX + userId))
}

export function writeFolderCache(
  storage: FolderTreeStorage,
  userId: number,
  folders: Folder[],
  collapsed: string[],
): void {
  try {
    storage.setItem(
      CACHE_KEY_PREFIX + userId,
      JSON.stringify({ folders, collapsed }),
    )
  } catch {
    // Quota/privacy-mode failures simply skip caching.
  }
}

/** Drop one user's cache entry (logout). */
export function clearFolderCache(storage: FolderTreeStorage, userId: number): void {
  storage.removeItem(CACHE_KEY_PREFIX + userId)
}