/** Item endpoints: metadata, content, move/copy/delete, batch download. */
import { apiGet, apiSend } from '../client'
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
  body: { title?: string; description?: string },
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