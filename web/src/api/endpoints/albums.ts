/** Album endpoints: CRUD, membership, reorder, cover. */
import { apiGet, apiSend } from '../client'

export interface AlbumItem {
  id: string
  title: string
  media_type: string
  thumb_width: number | null
  thumb_height: number | null
  taken_at: string | null
  position: number
}

export interface AlbumDetail {
  id: string
  name: string
  created_at: string
  cover_item_id: string | null
  user_id: number
  item_count: number
  items: AlbumItem[]
  can_edit: boolean
}

export function getAlbum(albumId: string): Promise<AlbumDetail> {
  return apiGet<AlbumDetail>(`/api/albums/${albumId}`)
}

export function createAlbum(
  name: string,
  folderId: string,
  itemIds: string[] = [],
): Promise<{ status: string; album_id: string }> {
  return apiSend('/api/albums', 'POST', { name, folder_id: folderId, item_ids: itemIds })
}

export function renameAlbum(albumId: string, name: string): Promise<{ status: string }> {
  return apiSend(`/api/albums/${albumId}`, 'PUT', { name })
}

export function deleteAlbum(albumId: string): Promise<{ status: string }> {
  return apiSend(`/api/albums/${albumId}`, 'DELETE')
}

/** Move an album (with its items) to another folder. */
export function moveAlbum(albumId: string, folderId: string): Promise<{ status: string }> {
  return apiSend(`/api/albums/${albumId}/move`, 'PUT', { folder_id: folderId })
}

/** Copy an album and all its items into another folder. */
export function copyAlbum(albumId: string, folderId: string): Promise<{ status: string; album_id: string }> {
  return apiSend(`/api/albums/${albumId}/copy`, 'POST', { folder_id: folderId })
}

export function addAlbumItems(albumId: string, itemIds: string[]): Promise<{ added: number }> {
  return apiSend(`/api/albums/${albumId}/items`, 'POST', { item_ids: itemIds })
}

export function removeAlbumItems(
  albumId: string,
  itemIds: string[],
): Promise<{ removed: number }> {
  return apiSend(`/api/albums/${albumId}/items`, 'DELETE', { item_ids: itemIds })
}

export function reorderAlbumItems(albumId: string, itemIds: string[]): Promise<{ status: string }> {
  return apiSend(`/api/albums/${albumId}/reorder`, 'PUT', { item_ids: itemIds })
}

export function setAlbumCover(albumId: string, itemId: string): Promise<{ status: string }> {
  return apiSend(`/api/albums/${albumId}/cover`, 'PUT', { item_id: itemId })
}