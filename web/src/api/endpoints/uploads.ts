/** Upload endpoints (multipart, XHR progress) and batch download. */
import { apiUrl, uploadWithProgress, getCsrfToken, ApiError } from '../client'
import type { DownloadPlan } from '../../lib/downloadConversion'

export interface UploadResult {
  id: string
  title?: string
  content_type?: string
  [key: string]: unknown
}

type ProgressFn = (loadedBytes: number, totalBytes: number) => void
/** Called per uploaded item as responses land (cancel-cleanup tracking). */
type ItemFn = (item: UploadResult) => void

async function parseUpload(response: Response): Promise<UploadResult[]> {
  if (!response.ok) {
    let detail: unknown = null
    try {
      const payload = (await response.json()) as { detail?: unknown }
      detail = payload.detail ?? null
    } catch {
      // Non-JSON error body.
    }
    throw new ApiError(response.status, detail ? String(detail) : `HTTP ${response.status}`, detail)
  }
  const data = (await response.json()) as { items?: UploadResult[]; item?: UploadResult }
  if (data.items) return data.items
  if (data.item) return [data.item]
  return [data as UploadResult]
}

export interface JxlUploadOptions {
  lossless?: boolean
  quality?: number
  effort?: number
}

function jxlFields(form: FormData, options: JxlUploadOptions = {}): void {
  // Quality 100 means lossless (legacy upload-modal semantics).
  const lossless = options.lossless ?? (options.quality === 100)
  form.set('jxl_lossless', String(lossless))
  form.set('jxl_quality', String(options.quality ?? 95))
  form.set('jxl_effort', String(options.effort ?? 7))
}

export async function uploadFiles(
  folderId: string,
  files: File[],
  onProgress: ProgressFn,
  signal?: AbortSignal,
  jxl: JxlUploadOptions = {},
  onItem?: ItemFn,
): Promise<UploadResult[]> {
  const results: UploadResult[] = []
  for (const file of files) {
    const form = new FormData()
    form.set('file', file)
    form.set('folder_id', folderId)
    jxlFields(form, jxl)
    const response = await uploadWithProgress('/api/uploads', form, onProgress, signal)
    const items = await parseUpload(response)
    results.push(...items)
    for (const item of items) onItem?.(item)
  }
  return results
}

export async function uploadAlbum(
  folderId: string,
  albumName: string,
  files: File[],
  onProgress: ProgressFn,
  signal?: AbortSignal,
  jxl: JxlUploadOptions = {},
  onItem?: ItemFn,
): Promise<unknown> {
  const form = new FormData()
  for (const file of files) form.append('files', file)
  form.set('folder_id', folderId)
  form.set('album_name', albumName)
  jxlFields(form, jxl)
  const response = await uploadWithProgress('/upload-album', form, onProgress, signal)
  const items = await parseUpload(response)
  for (const item of items) onItem?.(item)
  return items
}

export async function uploadBulk(
  folderId: string,
  files: File[],
  paths: string[],
  onProgress: ProgressFn,
  signal?: AbortSignal,
  jxl: JxlUploadOptions = {},
  onItem?: ItemFn,
): Promise<UploadResult[]> {
  const form = new FormData()
  for (const file of files) form.append('files', file)
  form.set('paths', JSON.stringify(paths))
  form.set('folder_id', folderId)
  jxlFields(form, jxl)
  const response = await uploadWithProgress('/upload-bulk', form, onProgress, signal)
  const items = await parseUpload(response)
  for (const item of items) onItem?.(item)
  return items
}

export interface ImageDownloadOptions {
  format: 'original' | 'jxl' | 'jpeg' | 'png' | 'webp'
  jpeg_quality?: number
  webp_quality?: number
  webp_lossless?: boolean
  jxl_quality?: number
  jxl_effort?: number
  png_optimize?: boolean
}

export interface VideoDownloadOptions {
  format: 'original' | 'mp4' | 'webm'
  quality?: number
  scale?: string
}

export interface AudioDownloadOptions {
  format: 'original' | 'mp3' | 'aac' | 'opus' | 'wav' | 'flac'
  bitrate?: number
}

export interface DownloadOptions {
  image: ImageDownloadOptions
  video?: VideoDownloadOptions
  audio?: AudioDownloadOptions
  embed_metadata?: boolean
}

/** Batch download — resolves with the blob + suggested filename. */
export async function batchDownload(
  itemIds: string[],
  albumIds: string[],
  options: DownloadOptions,
): Promise<{ blob: Blob; filename: string }> {
  const response = await fetch(apiUrl('/api/items/batch-download'), {
    method: 'POST',
    credentials: 'include',
    headers: {
      'Content-Type': 'application/json',
      ...(getCsrfToken() ? { 'X-CSRF-Token': getCsrfToken() } : {}),
    },
    body: JSON.stringify({ item_ids: itemIds, album_ids: albumIds, options }),
  })
  if (!response.ok) {
    throw new ApiError(response.status, `HTTP ${response.status}`)
  }
  const disposition = response.headers.get('Content-Disposition') ?? ''
  const match = disposition.match(/filename="?([^";]+)"?/)
  return {
    blob: await response.blob(),
    filename: match ? match[1] : 'download.zip',
  }
}

export async function fetchDownloadKinds(
  itemIds: string[],
  albumIds: string[],
): Promise<DownloadPlan> {
  const response = await fetch(apiUrl('/api/items/download-kinds'), {
    method: 'POST',
    credentials: 'include',
    headers: {
      'Content-Type': 'application/json',
      ...(getCsrfToken() ? { 'X-CSRF-Token': getCsrfToken() } : {}),
    },
    body: JSON.stringify({ item_ids: itemIds, album_ids: albumIds }),
  })
  if (!response.ok) {
    throw new ApiError(response.status, `HTTP ${response.status}`)
  }
  return (await response.json()) as DownloadPlan
}