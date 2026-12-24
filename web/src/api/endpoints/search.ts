/** Tag search and library search endpoints. */
import { apiGet } from '../client'
import type { Tag } from '../types'

export interface SearchResult {
  items: Record<string, unknown>[]
  include: string[]
  exclude: string[]
  total: number
  albums?: Record<string, unknown>[]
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