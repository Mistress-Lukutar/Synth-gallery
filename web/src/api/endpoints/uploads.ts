/** Upload endpoints (multipart, XHR progress) and batch download. */
import { apiUrl, uploadWithProgress, getCsrfToken, ApiError } from '../client'

export interface UploadResult {
  id: string
  title?: string
  content_type?: string
  [key: string]: unknown
}

type ProgressFn = (loadedBytes: number, totalBytes: number) => void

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

function jxlFields(form: FormData): void {
  // JXL options stay at server defaults until the config flag is exposed.
  form.set('jxl_lossless', 'false')
  form.set('jxl_quality', '95')
  form.set('jxl_effort', '7')
}

export async function uploadFiles(
  folderId: string,
  files: File[],
  onProgress: ProgressFn,
  signal?: AbortSignal,
): Promise<UploadResult[]> {
  const results: UploadResult[] = []
  for (const file of files) {
    const form = new FormData()
    form.set('file', file)
    form.set('folder_id', folderId)
    jxlFields(form)
    const response = await uploadWithProgress('/api/uploads', form, onProgress, signal)
    results.push(...(await parseUpload(response)))
  }
  return results
}

export async function uploadAlbum(
  folderId: string,
  albumName: string,
  files: File[],
  onProgress: ProgressFn,
  signal?: AbortSignal,
): Promise<unknown> {
  const form = new FormData()
  for (const file of files) form.append('files', file)
  form.set('folder_id', folderId)
  form.set('album_name', albumName)
  jxlFields(form)
  const response = await uploadWithProgress('/upload-album', form, onProgress, signal)
  return parseUpload(response)
}

export async function uploadBulk(
  folderId: string,
  files: File[],
  paths: string[],
  onProgress: ProgressFn,
  signal?: AbortSignal,
): Promise<UploadResult[]> {
  const form = new FormData()
  for (const file of files) form.append('files', file)
  form.set('paths', JSON.stringify(paths))
  form.set('folder_id', folderId)
  jxlFields(form)
  const response = await uploadWithProgress('/upload-bulk', form, onProgress, signal)
  return parseUpload(response)
}

export interface DownloadOptions {
  format: 'original' | 'jxl' | 'jpeg' | 'png' | 'webp'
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