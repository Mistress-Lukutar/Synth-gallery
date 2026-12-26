/**
 * Shared DTO types mirroring the backend responses (snake_case preserved).
 * Grows with each ported feature area.
 */

export interface AuthUser {
  id: number
  username: string
  display_name: string
  is_admin: boolean
}

export interface Folder {
  id: string // TEXT UUID
  name: string
  parent_id: string | null
  user_id: number
  item_count?: number
  share_status?: string
  permission?: string
  /** Manual sidebar order (drag & drop); 0 = alphabetical among zeros. */
  sort_order?: number
  [key: string]: unknown
}

export interface Tag {
  id: number
  name: string
  category_id?: number | null
  usage_count?: number
  count?: number
  category_color?: string | null
  /** false for tags resolved through implications (never user-added). */
  is_explicit?: boolean
  [key: string]: unknown
}

// --- Folder content (GET /api/folders/{id}/content) ---

export interface FolderInfo {
  id: string // TEXT UUID
  name: string
  user_id: number
  permission: 'owner' | 'editor' | 'viewer'
  share_status?: string | null
  item_count?: number
  [key: string]: unknown
}

export interface SubfolderEntry {
  id: string // TEXT UUID
  name: string
  item_count: number
  [key: string]: unknown
}

export interface AlbumCardItem {
  type: 'album'
  id: string // TEXT UUID
  name: string
  item_count: number
  cover_item_id: string | null
  cover_thumb_width?: number | null
  cover_thumb_height?: number | null
  uploaded_at: string | null
  taken_at: string | null
}

export interface ItemCardItem {
  type: 'item'
  item_type: 'media' | 'note'
  id: string
  title: string | null
  original_name: string | null
  media_type?: 'image' | 'video' | 'note'
  content_type?: string | null
  thumb_width: number | null
  thumb_height: number | null
  uploaded_at: string | null
  taken_at: string | null
  has_thumbnail: boolean
  thumbnail_url: string | null
}

export type GalleryCard = AlbumCardItem | ItemCardItem

export interface FolderContent {
  folder: FolderInfo
  breadcrumbs: unknown[]
  subfolders: SubfolderEntry[]
  items: GalleryCard[]
  sort: 'uploaded' | 'taken'
}