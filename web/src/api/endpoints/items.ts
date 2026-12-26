/** Item endpoints: metadata, content, move/copy/delete, batch download. */
import { apiUrl, apiGet, apiSend } from '../client'
import type { ItemCardItem } from '../types'

export interface ItemDetails {
  item: ItemCardItem & {
    description?: string | null
    file_size?: number | null
    duration?: number | null
    updated_at?: string | null
    metadata?: Record<string, string>
    tags?: { id: number; name: string; category_color?: string | null }[]
  }
}

export function getItem(itemId: string): Promise<ItemDetails> {
  return apiGet<ItemDetails>(`/api/items/${itemId}`)
}

export function updateItemMetadata(
  itemId: string,
  body: { title?: string; description?: string; png_text_chunks?: Record<string, string> },
): Promise<unknown> {
  return apiSend(`/api/items/${itemId}/metadata`, 'PUT', body)
}

export function deleteItem(itemId: string): Promise<unknown> {
  return apiSend(`/api/items/${itemId}`, 'DELETE')
}

export function moveItem(itemId: string, folderId: string): Promise<unknown> {
  return apiSend(`/api/items/${itemId}/move`, 'PUT', { folder_id: folderId })
}

export function copyItem(itemId: string, folderId: string): Promise<unknown> {
  return apiSend(`/api/items/${itemId}/copy`, 'POST', { folder_id: folderId })
}

// --- Note support (stage 6) ---

/** GET /api/items/{id} record as consumed by the note reader. */
export interface ItemRecord {
  id: string
  type: 'media' | 'note'
  title: string | null
  original_name: string | null
  content_type: string | null
  folder_id: string
  cover_item_id?: string | null
  /** Albums containing the item with reorder positions (deep links). */
  albums?: { id: string; position: number }[]
  can_edit: boolean
  [key: string]: unknown
}

export function getItemRecord(itemId: string): Promise<ItemRecord> {
  return apiGet<ItemRecord>(`/api/items/${itemId}`)
}

export function updateNoteContent(itemId: string, content: string): Promise<unknown> {
  return apiSend(`/api/items/${itemId}/content`, 'PUT', { content })
}

export function setNoteCover(itemId: string, coverItemId: string | null): Promise<unknown> {
  return apiSend(`/api/items/${itemId}/cover`, 'PUT', { cover_item_id: coverItemId })
}

/**
 * Fetch a note's decrypted body. `cache: 'reload'` bypasses the browser
 * cache: notes are rewritten in place under the same /files/{id} URL.
 */
export async function fetchNoteText(itemId: string): Promise<string> {
  const response = await fetch(apiUrl(`/files/${itemId}`), {
    credentials: 'include',
    cache: 'reload',
  })
  if (!response.ok) throw new Error(`HTTP ${response.status}`)
  return response.text()
}