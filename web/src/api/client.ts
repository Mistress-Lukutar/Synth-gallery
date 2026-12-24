/**
 * Single fetch wrapper for all backend calls.
 *
 * - URLs are built against `import.meta.env.BASE_URL` so the SPA works both
 *   in dev ('/') and under any SYNTH_BASE_URL subpath ('./' relative base).
 * - Cookies are always sent (`credentials: 'include'`); the session cookie is
 *   HttpOnly, the CSRF cookie is JS-readable.
 * - Mutations carry the `X-CSRF-Token` header (double-submit cookie pattern).
 * - Errors surface as typed `ApiError` with FastAPI `detail` formatting.
 */

// Runtime base path injected by the backend SPA shell ('/synth/' under a
// subpath, '/' otherwise); absolute so deep links resolve correctly.
export const API_BASE: string = window.__SYNTH_BASE_URL__ ?? '/'

const MUTATION_METHODS = new Set(['POST', 'PUT', 'PATCH', 'DELETE'])

/** Build a same-origin API URL that respects the runtime base path. */
export function apiUrl(path: string): string {
  const base = API_BASE.endsWith('/') ? API_BASE : `${API_BASE}/`
  return `${base}${path.replace(/^\/+/, '')}`
}

/** Read the CSRF token from the double-submit cookie (`__Host-synth_csrf`). */
export function getCsrfToken(): string {
  const match = document.cookie.match(/(?:^|;\s*)__Host-synth_csrf=([^;]+)/)
  return match ? decodeURIComponent(match[1]) : ''
}

/** Typed API failure carrying the HTTP status and the raw `detail` payload. */
export class ApiError extends Error {
  readonly status: number
  readonly detail: unknown

  constructor(status: number, message: string, detail: unknown = null) {
    super(message)
    this.name = 'ApiError'
    this.status = status
    this.detail = detail
  }
}

/** Format a FastAPI `detail` (string, 422 validation array, or object). */
export function formatApiDetail(detail: unknown): string {
  if (typeof detail === 'string') return detail
  if (Array.isArray(detail)) {
    const parts = detail.map((item) =>
      item !== null && typeof item === 'object' && 'msg' in item
        ? String((item as { msg: unknown }).msg)
        : JSON.stringify(item),
    )
    return parts.join('; ')
  }
  if (detail !== null && typeof detail === 'object' && 'msg' in detail) {
    return String((detail as { msg: unknown }).msg)
  }
  return detail === null ? '' : JSON.stringify(detail)
}

export interface RequestOptions {
  method?: string
  body?: unknown
  headers?: Record<string, string>
  signal?: AbortSignal
}

/**
 * Make sure the CSRF cookie exists before a mutation: the first anonymous
 * response (e.g. a 401 from /api/auth/me) sets it. Returns the token ('' if
 * the server never set one).
 */
async function ensureCsrfToken(): Promise<string> {
  let token = getCsrfToken()
  if (!token) {
    try {
      await fetch(apiUrl('/api/auth/me'), { credentials: 'include' })
    } catch {
      // Ignore — the real request below surfaces any genuine error.
    }
    token = getCsrfToken()
  }
  return token
}

/** Core request: JSON in/out, CSRF on mutations, typed errors. */
export async function request<T>(path: string, options: RequestOptions = {}): Promise<T> {
  const method = (options.method ?? 'GET').toUpperCase()
  const headers: Record<string, string> = { ...options.headers }
  if (options.body !== undefined) headers['Content-Type'] = 'application/json'
  if (MUTATION_METHODS.has(method)) {
    const csrf = await ensureCsrfToken()
    if (csrf) headers['X-CSRF-Token'] = csrf
  }

  const response = await fetch(apiUrl(path), {
    method,
    headers,
    credentials: 'include',
    body: options.body !== undefined ? JSON.stringify(options.body) : undefined,
    signal: options.signal,
  })

  if (!response.ok) {
    let detail: unknown = null
    try {
      const payload = (await response.json()) as { detail?: unknown }
      detail = payload.detail ?? null
    } catch {
      // Non-JSON error body — keep the status-based message.
    }
    const message = detail !== null ? formatApiDetail(detail) : `HTTP ${response.status}`
    throw new ApiError(response.status, message, detail)
  }

  if (response.status === 204) return undefined as T
  return (await response.json()) as T
}

export function apiGet<T>(path: string, signal?: AbortSignal): Promise<T> {
  return request<T>(path, { signal })
}

export function apiSend<T>(
  path: string,
  method: string,
  body?: unknown,
  signal?: AbortSignal,
): Promise<T> {
  return request<T>(path, { method, body, signal })
}

/**
 * Upload FormData with XHR progress reporting and abort support; resolves
 * with a fetch-like `Response` so callers keep one error-handling shape.
 */
export async function uploadWithProgress(
  path: string,
  formData: FormData,
  onProgress?: (loadedBytes: number, totalBytes: number) => void,
  signal?: AbortSignal,
): Promise<Response> {
  const csrf = await ensureCsrfToken()
  return new Promise((resolve, reject) => {
    const xhr = new XMLHttpRequest()
    xhr.open('POST', apiUrl(path))
    xhr.withCredentials = true
    if (csrf) xhr.setRequestHeader('X-CSRF-Token', csrf)

    xhr.upload.onprogress = (event) => {
      if (event.lengthComputable) onProgress?.(event.loaded, event.total)
    }
    xhr.onload = () => {
      resolve(
        new Response(xhr.response, {
          status: xhr.status,
          headers: { 'Content-Type': xhr.getResponseHeader('Content-Type') ?? 'application/json' },
        }),
      )
    }
    xhr.onerror = () => reject(new ApiError(0, 'Network error'))
    xhr.onabort = () => reject(new DOMException('Aborted', 'AbortError'))
    if (signal) {
      if (signal.aborted) xhr.abort()
      else signal.addEventListener('abort', () => xhr.abort(), { once: true })
    }
    xhr.send(formData)
  })
}