/**
 * POST-based SSE client.
 *
 * The chat turns stream over `fetch` + ReadableStream (not EventSource)
 * because they need a JSON body, CSRF headers and AbortController. The frame
 * parser is a 1:1 TypeScript port of the Jest-proven `parseSSEFrames` from
 * the legacy ai-chat.js.
 */
import { apiUrl, getCsrfToken, ApiError, formatApiDetail } from './client'

export interface SseFrame {
  event: string
  data: unknown
}

export interface ParsedFrames {
  frames: SseFrame[]
  rest: string
}

/** Parse one frame body (lines between blank-line separators). */
export function parseSSEFrameBody(raw: string): SseFrame | null {
  if (!raw) return null
  const lines = raw.split(/\r?\n/)
  let event = 'message'
  const dataLines: string[] = []
  for (const line of lines) {
    if (line === '' || line.charAt(0) === ':') continue // comment / keep-alive
    if (line.startsWith('event:')) {
      event = line.slice(6).trim()
    } else if (line.startsWith('data:')) {
      dataLines.push(line.slice(5).replace(/^ /, ''))
    }
    // Other SSE fields (id:, retry:) are ignored.
  }
  if (dataLines.length === 0) return null
  const dataStr = dataLines.join('\n')
  let data: unknown = dataStr
  try {
    data = JSON.parse(dataStr)
  } catch {
    // Non-JSON data stays a raw string.
  }
  return { event, data }
}

/**
 * Split a buffer into complete SSE frames plus the incomplete remainder.
 * Handles \n\n and \r\n\r\n separators, frames split across chunks,
 * multiple data lines, comments and keep-alives.
 */
export function parseSSEFrames(bufferText: string | null | undefined): ParsedFrames {
  const text = String(bufferText ?? '')
  const frames: SseFrame[] = []

  // Find the end of the LAST complete frame (blank line separator).
  const separator = /\r?\n\r?\n/g
  let lastEnd = -1
  let match: RegExpExecArray | null
  while ((match = separator.exec(text)) !== null) {
    lastEnd = match.index + match[0].length
  }
  if (lastEnd === -1) {
    return { frames, rest: text }
  }

  const processable = text.slice(0, lastEnd)
  const rest = text.slice(lastEnd)

  const rawFrames = processable.split(/\r?\n\r?\n/)
  for (const raw of rawFrames) {
    const frame = parseSSEFrameBody(raw)
    if (frame) frames.push(frame)
  }
  return { frames, rest }
}

export interface StreamSseOptions {
  signal?: AbortSignal
  onFrame: (frame: SseFrame) => void
}

/**
 * POST `body` as JSON to `path` and dispatch every SSE frame to `onFrame`
 * until the stream ends. Throws `ApiError` on a non-OK response; an aborted
 * stream throws DOMException('AbortError').
 */
export async function streamSse(
  path: string,
  body: unknown,
  options: StreamSseOptions,
): Promise<void> {
  const headers: Record<string, string> = {
    'Content-Type': 'application/json',
    Accept: 'text/event-stream',
  }
  const csrf = getCsrfToken()
  if (csrf) headers['X-CSRF-Token'] = csrf

  const response = await fetch(apiUrl(path), {
    method: 'POST',
    headers,
    credentials: 'include',
    body: JSON.stringify(body ?? {}),
    signal: options.signal,
  })

  if (!response.ok || !response.body) {
    let detail: unknown = null
    try {
      const payload = (await response.json()) as { detail?: unknown }
      detail = payload.detail ?? null
    } catch {
      // Non-JSON error body.
    }
    const message = detail !== null ? formatApiDetail(detail) : `HTTP ${response.status}`
    throw new ApiError(response.status, message, detail)
  }

  const reader = response.body.getReader()
  const decoder = new TextDecoder()
  let buffer = ''
  for (;;) {
    const { done, value } = await reader.read()
    if (done) break
    buffer += decoder.decode(value, { stream: true })
    const { frames, rest } = parseSSEFrames(buffer)
    buffer = rest
    for (const frame of frames) options.onFrame(frame)
  }
}