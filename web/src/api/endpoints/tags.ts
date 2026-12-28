/** Tag endpoints: item tags, suggestions, dictionary search/resolve. */
import { apiGet, apiSend } from '../client'
import type { Tag } from '../types'

/** Tags payload of GET /api/items/{id}/tags and of the add/remove mutations. */
export interface ItemTagsPayload {
  explicit_tags?: Tag[]
  implied_tags?: Tag[]
  all_tags?: Tag[]
}

/**
 * SQLite serialises is_explicit as 0/1, not booleans — normalise so chip
 * consumers can branch on it (implied = dashed chip, never removable).
 */
export function normalizeItemTags(raw: Tag[] | undefined): Tag[] {
  return (raw ?? []).map((t) => ({
    ...t,
    is_explicit: Number(t.is_explicit ?? 1) !== 0,
  }))
}

export async function getItemTags(itemId: string): Promise<{ tags: Tag[] }> {
  const res = await apiGet<ItemTagsPayload>(`/api/items/${itemId}/tags`)
  return { tags: normalizeItemTags(res.all_tags) }
}

/** Result of POST/DELETE item-tag mutations — carries the refreshed tag set. */
export interface ItemTagMutationResult {
  status: string
  added?: number[]
  removed?: number[]
  tags: ItemTagsPayload
}

export function addItemTag(itemId: string, tagId: number): Promise<ItemTagMutationResult> {
  return apiSend(`/api/items/${itemId}/tags`, 'POST', { tag_id: tagId })
}

export function removeItemTag(itemId: string, tagId: number): Promise<ItemTagMutationResult> {
  return apiSend(`/api/items/${itemId}/tags/${tagId}`, 'DELETE')
}

export function getItemTagSuggestions(itemId: string): Promise<{ tags: Tag[] }> {
  return apiGet<{ tags: Tag[] }>(`/api/items/${itemId}/tags/suggestions`)
}

export interface ResolveResult {
  name: string
  valid: boolean
  exists: boolean
  tag?: Tag | null
}

export function resolveTags(
  names: string[],
  create_missing = false,
): Promise<{ results: ResolveResult[] }> {
  return apiSend('/api/tags/resolve', 'POST', { names, create_missing })
}

/** Tags present on every one of the items (GET /api/items/tags/common). */
export function getCommonTags(itemIds: string[]): Promise<{ tags: Tag[] }> {
  return apiGet(
    `/api/items/tags/common?item_ids=${encodeURIComponent(itemIds.join(','))}`,
  )
}

export interface BulkTagEditResult {
  status: string
  processed: number
  /** Items the user has no edit permission for. */
  skipped: number
  added_total: number
  removed_total: number
}

/** Add/remove tags on many items at once (POST /api/items/tags/bulk). */
export function bulkEditTags(
  itemIds: string[],
  addTagIds: number[],
  removeTagIds: number[],
): Promise<BulkTagEditResult> {
  return apiSend('/api/items/tags/bulk', 'POST', {
    item_ids: itemIds,
    add_tag_ids: addTagIds,
    remove_tag_ids: removeTagIds,
  })
}
