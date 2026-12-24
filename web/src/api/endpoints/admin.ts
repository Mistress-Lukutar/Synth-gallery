/**
 * Admin API endpoints: user management, full backups (database + media) and
 * maintenance (thumbnail stats, cleanup, regeneration) — the surface behind
 * the three legacy admin pages.
 */
import { apiGet, apiSend } from '../client'

// === User management ===

export interface AdminUser {
  id: number
  username: string
  display_name: string
  created_at: string | null
  is_admin: boolean
}

export interface AdminUserList {
  users: AdminUser[]
}

export function listUsers(): Promise<AdminUserList> {
  return apiGet<AdminUserList>('/api/admin/users')
}

export function createUser(body: {
  username: string
  display_name: string
  password: string
  is_admin: boolean
}): Promise<{ status: string; user_id: number }> {
  return apiSend('/api/admin/users', 'POST', body)
}

export function deleteUser(userId: number): Promise<{ status: string }> {
  return apiSend(`/api/admin/users/${userId}`, 'DELETE')
}

export function setAdmin(
  userId: number,
  isAdmin: boolean,
): Promise<{ status: string; is_admin: boolean }> {
  return apiSend(`/api/admin/users/${userId}/admin`, 'POST', { is_admin: isAdmin })
}

// === Full backups ===

export interface FullBackupStats {
  total_files?: number
  [key: string]: unknown
}

export interface FullBackup {
  filename: string
  path: string
  size: number
  size_human: string
  created_at: string | null
  version?: string | null
  stats?: FullBackupStats
  valid: boolean
  error?: string | null
}

export interface BackupSchedulerStatus {
  enabled: boolean
  schedule: string
  running: boolean
  last_backup: string | null
  next_backup_approx: string | null
}

export interface FullBackupList {
  backups: FullBackup[]
  scheduler: BackupSchedulerStatus
  backup_path: string
}

export interface CreateFullBackupResult {
  status: string
  filename: string
  size: string
  stats: FullBackupStats
}

export interface VerifyFullBackupResult {
  valid: boolean
  verified_files?: number
  total_files?: number
  errors?: string[] | null
  error?: string
}

export interface RestoreFullBackupResult {
  status: string
  restored_files: number
  message: string
}

export function listFullBackups(): Promise<FullBackupList> {
  return apiGet<FullBackupList>('/api/admin/full-backups')
}

export function createFullBackup(): Promise<CreateFullBackupResult> {
  return apiSend<CreateFullBackupResult>('/api/admin/full-backup', 'POST')
}

export function verifyFullBackup(filename: string): Promise<VerifyFullBackupResult> {
  return apiGet<VerifyFullBackupResult>(
    `/api/admin/full-backup/${encodeURIComponent(filename)}/verify`,
  )
}

export function restoreFullBackup(filename: string): Promise<RestoreFullBackupResult> {
  return apiSend<RestoreFullBackupResult>(
    `/api/admin/full-backup/${encodeURIComponent(filename)}/restore`,
    'POST',
  )
}

export function deleteFullBackup(filename: string): Promise<{ status: string }> {
  return apiSend(`/api/admin/full-backup/${encodeURIComponent(filename)}`, 'DELETE')
}

// === Maintenance (thumbnails + uploads) ===

export interface ThumbnailStats {
  total_photos: number
  healthy: number
  missing_thumbnails: number
  missing_dimensions: number
  missing_originals: number
  orphaned_thumbnails: number
  orphaned_size: number
  total_thumbnail_size: number
  encrypted_no_dek: number
  orphaned_uploads: number
  orphaned_uploads_size: number
  uploads_total_size: number
}

export interface RegenerateThumbnailsResult {
  status: string
  regenerated: number
  dimensions_updated: number
  failed: number
  skipped_no_original: number
  skipped_encrypted: number
  already_exists: number
  total: number
}

export interface CleanupThumbnailsResult {
  status: string
  deleted: number
  failed: number
  kept: number
  freed_bytes: number
}

export interface CleanupUploadsResult {
  status: string
  files_deleted: number
  files_failed: number
  db_deleted: number
  db_failed: number
  thumbs_deleted: number
  freed_bytes: number
  total_deleted: number
}

export function getThumbnailStats(): Promise<ThumbnailStats> {
  return apiGet<ThumbnailStats>('/api/admin/thumbnails/stats')
}

export function cleanupThumbnails(): Promise<CleanupThumbnailsResult> {
  return apiSend<CleanupThumbnailsResult>('/api/admin/thumbnails/cleanup', 'POST')
}

export function cleanupUploads(): Promise<CleanupUploadsResult> {
  return apiSend<CleanupUploadsResult>('/api/admin/uploads/cleanup', 'POST')
}

export function regenerateThumbnails(): Promise<RegenerateThumbnailsResult> {
  return apiSend<RegenerateThumbnailsResult>('/api/admin/thumbnails/regenerate', 'POST')
}