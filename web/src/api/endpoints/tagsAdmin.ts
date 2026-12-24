/**
 * Tag dictionary endpoints (list/CRUD, implications, categories, admin
 * maintenance) — the surface behind the in-gallery tags view.
 */
import { apiGet, apiSend } from '../client'
import type { Tag } from '../types'

export interface TagCategory {
  id: number
  name: string
  color: string
}

export interface TagListItem extends Tag {
  usage_count?: number
}

export interface TagDetail extends Tag {
  description?: string | null
  category_name?: string | null
  category_color?: string | null
  usage_count?: number
}

export interface TagImplications {
  implies: TagListItem[]
  implied_by: TagListItem[]
}

export interface TagListPage {
  items: TagListItem[]
  total: number
}

export function listTags(
  q: string,
  categoryId: number | null,
  limit = 50,
  offset = 0,
): Promise<TagListPage> {
  const params = new URLSearchParams({ limit: String(limit), offset: String(offset) })
  if (q) params.set('q', q)
  if (categoryId != null) params.set('category_id', String(categoryId))
  return apiGet<TagListPage>(`/api/tags?${params.toString()}`)
}

export function getTag(tagId: number): Promise<TagDetail> {
  return apiGet<TagDetail>(`/api/tags/${tagId}`)
}

export function getImplications(tagId: number): Promise<TagImplications> {
  return apiGet<TagImplications>(`/api/tags/${tagId}/implications`)
}

export function getRelatedTags(tagId: number): Promise<{ tags: TagListItem[] }> {
  return apiGet<{ tags: TagListItem[] }>(`/api/tags/${tagId}/related`)
}

export function createTag(
  name: string,
  categoryId: number,
): Promise<{ tag?: TagDetail; status?: string }> {
  return apiSend('/api/tags', 'POST', { name, category_id: categoryId })
}

export function updateTag(
  tagId: number,
  body: { name?: string; category_id?: number; description?: string },
): Promise<unknown> {
  return apiSend(`/api/tags/${tagId}`, 'PUT', body)
}

export function deleteTag(tagId: number): Promise<unknown> {
  return apiSend(`/api/tags/${tagId}`, 'DELETE')
}

export function remapTag(tagId: number, targetTagId: number): Promise<unknown> {
  return apiSend(`/api/tags/${tagId}/remap`, 'POST', { target_tag_id: targetTagId })
}

export function replaceTag(tagId: number, targetTagId: number): Promise<unknown> {
  return apiSend(`/api/tags/${tagId}/replace`, 'POST', { target_tag_id: targetTagId })
}

export function addImplication(tagId: number, impliesTagId: number): Promise<unknown> {
  return apiSend(`/api/tags/${tagId}/implications`, 'POST', { implies_tag_id: impliesTagId })
}

export function removeImplication(tagId: number, impliesTagId: number): Promise<unknown> {
  return apiSend(`/api/tags/${tagId}/implications/${impliesTagId}`, 'DELETE')
}

export function listCategories(): Promise<{ categories: TagCategory[] }> {
  return apiGet<{ categories: TagCategory[] }>('/api/tag-categories')
}

export function createCategory(name: string, color: string): Promise<unknown> {
  return apiSend('/api/tag-categories', 'POST', { name, color })
}

export function updateCategory(
  categoryId: number,
  body: { name: string; color: string },
): Promise<unknown> {
  return apiSend(`/api/tag-categories/${categoryId}`, 'PUT', body)
}

export function deleteCategory(categoryId: number): Promise<unknown> {
  return apiSend(`/api/tag-categories/${categoryId}`, 'DELETE')
}

export interface SanitizeResult {
  items_processed: number
  tags_added: number
  tags_removed: number
}

export function sanitizeTags(): Promise<SanitizeResult> {
  return apiSend<SanitizeResult>('/api/admin/tags/sanitize', 'POST')
}

export function rebuildMutex(): Promise<unknown> {
  return apiSend('/api/admin/tags/rebuild-mutex', 'POST')
}