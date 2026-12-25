/**
 * Pure note helpers — 1:1 port of the extracted helpers from the legacy
 * gallery-notes.js. Behavior contract lives in tests/note-helpers.test.ts.
 */

export interface NoteLike {
  content_type?: string | null
  original_name?: string | null
  title?: string | null
}

const LANG_MAP: Record<string, string> = {
  md: 'markdown',
  markdown: 'markdown',
  json: 'json',
  csv: 'csv',
  yaml: 'yaml',
  yml: 'yaml',
  txt: 'plaintext',
}

/** Map a filename / content type to a highlight.js language id. */
export function noteLanguageFromName(name: string | null | undefined): string {
  const n = name || ''
  const ext = n.includes('.') ? n.split('.').pop()!.toLowerCase() : 'txt'
  return LANG_MAP[ext] || 'plaintext'
}

/** Short extension badge for a note (last dot-segment, else content type). */
export function noteExtension(photo: NoteLike): string {
  const name = photo.original_name || photo.title || ''
  if (name.includes('.')) {
    return name.split('.').pop()!.toLowerCase().slice(0, 8)
  }
  const ct = photo.content_type || 'text/plain'
  return ct.split('/').pop()!
}

export function isMarkdownNote(photo: NoteLike): boolean {
  const lang = noteLanguageFromName(photo.original_name || photo.title || '')
  return photo.content_type === 'text/markdown' || lang === 'markdown'
}

/**
 * GFM-style heading slug: lowercase, whitespace -> '-', punctuation
 * stripped. Unicode letters (Cyrillic etc.) are kept.
 */
export function slugifyHeading(text: string | null | undefined): string {
  return (text || '')
    .trim()
    .toLowerCase()
    .replace(/\s+/g, '-')
    .replace(/[^\p{L}\p{N}_-]/gu, '')
}

export interface NoteLink {
  type: 'fragment' | 'internal' | 'external'
  folderId: string | null
  photoId: string | null
  fragment: string | null
}

function decodeSafe(value: string): string {
  try {
    return decodeURIComponent(value)
  } catch {
    return value
  }
}

/**
 * Classify a link inside a rendered note. `baseUrl` is the SYNTH_BASE_URL
 * subpath (e.g. 'synth'), `origin` the page origin — both optional so the
 * helper stays testable outside a browser.
 */
export function parseNoteLinkHref(
  href: string | null | undefined,
  baseUrl?: string,
  origin?: string,
): NoteLink {
  const empty: NoteLink = { type: 'external', folderId: null, photoId: null, fragment: null }
  if (!href) return empty
  if (href.startsWith('#')) {
    return { type: 'fragment', folderId: null, photoId: null, fragment: decodeSafe(href.slice(1)) }
  }

  const base = (baseUrl || '').replace(/^\/+|\/+$/g, '')
  const org = origin || (typeof window !== 'undefined' && window.location ? window.location.origin : '')
  let url: URL
  try {
    url = new URL(href, org ? org + (base ? `/${base}/` : '/') : undefined)
  } catch {
    return empty
  }
  if (org && url.origin !== org) return empty

  const prefix = base ? `/${base}` : ''
  const path = url.pathname
  if (path !== '/' && path !== prefix && path !== `${prefix}/`) return empty

  return {
    type: 'internal',
    folderId: url.searchParams.get('folder_id'),
    photoId: url.searchParams.get('item_id') ?? url.searchParams.get('photo_id'),
    fragment: url.hash ? decodeSafe(url.hash.slice(1)) : null,
  }
}

/** Escape a CSS identifier segment for use inside an attribute selector. */
function escapeIdent(value: string): string {
  return value.replace(/[^a-zA-Z0-9_-]/g, (c) => `\\${c}`)
}

/**
 * Scroll the element whose id matches the heading slug into view inside
 * `container` (fragment links of a rendered note). Returns false when there
 * is nothing to scroll to.
 */
export function scrollToFragment(container: Element | null, fragment: string | null): boolean {
  if (!container || !fragment) return false
  let target: Element | null
  try {
    target = container.querySelector(`[id="${escapeIdent(fragment)}"]`)
  } catch {
    return false
  }
  if (!target) return false
  target.scrollIntoView({ block: 'start', behavior: 'smooth' })
  return true
}