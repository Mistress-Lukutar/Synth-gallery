/** Tag search and library search endpoints. */
import { apiGet } from '../client'
import type { GalleryCard, Tag } from '../types'

/** Search-mode album entries carry the ids that matched the query. */
export type SearchResultCard = GalleryCard & { matching_item_ids?: string[] }

export interface SearchResult {
  items: SearchResultCard[]
  include: string[]
  exclude: string[]
  total: number
  albums?: SearchResultCard[]
}

export function searchTags(
  query: string,
  limit = 50,
  folderId?: number | null,
): Promise<{ tags: Tag[] }> {
  const params = new URLSearchParams({ q: query, limit: String(limit) })
  if (folderId != null) params.set('folder_id', String(folderId))
  return apiGet<{ tags: Tag[] }>(`/api/tags/search?${params.toString()}`)
}

export function searchItems(
  tags: string,
  folderId?: number | null,
  sort: 'uploaded' | 'taken' = 'uploaded',
): Promise<SearchResult> {
  const params = new URLSearchParams({ tags, sort })
  if (folderId != null) params.set('folder_id', String(folderId))
  return apiGet<SearchResult>(`/api/search?${params.toString()}`)
}