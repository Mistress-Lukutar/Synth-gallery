/** Folder endpoints: CRUD, tree, preferences, sharing. */
import { apiGet, apiSend } from '../client'
import type { Folder, FolderContent } from '../types'

export interface FolderCreateResult {
  status: string
  folder: Folder
}

export interface SortPreference {
  sort_by: string
}

export function listFolders(): Promise<Folder[]> {
  return apiGet<Folder[]>('/api/folders')
}

export function createFolder(name: string, parent_id: string | null = null): Promise<FolderCreateResult> {
  return apiSend<FolderCreateResult>('/api/folders', 'POST', { name, parent_id })
}

export function renameFolder(folderId: string, name: string): Promise<FolderCreateResult> {
  return apiSend<FolderCreateResult>(`/api/folders/${folderId}`, 'PUT', { name })
}

export function deleteFolder(folderId: string): Promise<{ status: string }> {
  return apiSend<{ status: string }>(`/api/folders/${folderId}`, 'DELETE')
}

export function moveFolder(
  folderId: string,
  parent_id: string | null,
  sort_order?: number,
): Promise<{ status: string }> {
  return apiSend<{ status: string }>(`/api/folders/${folderId}/move`, 'PUT', {
    parent_id,
    sort_order: sort_order ?? null,
  })
}

export function getDefaultFolder(): Promise<{ default_folder_id: string | null }> {
  return apiGet<{ default_folder_id: string | null }>('/api/folders/user/default')
}

export function getCollapsedFolders(): Promise<{ collapsed_folders: string[] }> {
  return apiGet<{ collapsed_folders: string[] }>('/api/folders/user/collapsed')
}

export function toggleFolderCollapse(folderId: string): Promise<{ collapsed: boolean }> {
  return apiSend<{ collapsed: boolean }>(`/api/folders/${folderId}/toggle-collapse`, 'POST')
}

export function setFolderSort(folderId: string, sort_by: string): Promise<SortPreference> {
  return apiSend<SortPreference>(`/api/folders/${folderId}/sort`, 'PUT', { sort_by })
}

export function getFolderSort(folderId: string): Promise<SortPreference> {
  return apiGet<SortPreference>(`/api/folders/${folderId}/sort`)
}

export function setDefaultFolder(folderId: string): Promise<{ status: string }> {
  return apiSend<{ status: string }>(`/api/folders/${folderId}/set-default`, 'PUT')
}

/** Folder content (subfolders + albums + items). */
export function getFolderContent(
  folderId: string,
  include_covers = false,
): Promise<FolderContent> {
  return apiGet<FolderContent>(
    `/api/folders/${folderId}/content?include_covers=${include_covers}`,
  )
}

/** Default folder for the initial view (server creates one if missing). */
export function getInitialFolder(): Promise<{ folder_id: string | null }> {
  return apiGet<{ folder_id: string | null }>('/api/user/default-folder')
}