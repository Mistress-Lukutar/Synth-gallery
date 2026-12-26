/**
 * Pure helpers for the metadata cards in the item details panel — 1:1 port
 * of the legacy gallery-tags.js behaviour (renderPngTextChunks /
 * handlePngTextDragStart / copyToClipboard in view mode, savePngTextChunk /
 * deletePngTextChunk in edit mode). Behavior contract lives in
 * tests/metadata-cards.test.ts.
 */

/** Card display text (legacy renderPngTextChunks): whitespace runs collapse to one space. */
export function formatMetadataValue(value: unknown): string {
  return String(value).replace(/\s+/g, ' ').trim()
}

/**
 * Escape exactly like the legacy escapeHtml (& first, so the entities the
 * other replacements introduce are never double-escaped).
 */
function escapeHtml(text: string): string {
  return String(text)
    .replace(/&/g, '&amp;')
    .replace(/</g, '&lt;')
    .replace(/>/g, '&gt;')
    .replace(/"/g, '&quot;')
    .replace(/'/g, '&#039;')
}

/** File name of the virtual file attached to a card drag (legacy handlePngTextDragStart). */
export function metadataDragFileName(key: string): string {
  const safe = String(key).replace(/[^a-zA-Z0-9_-]/g, '_').substring(0, 64)
  return `${safe || 'metadata'}.json`
}

/** Drag payload of one metadata card (legacy handlePngTextDragStart). Never throws. */
export function writeMetadataDragData(dataTransfer: DataTransfer, key: string, value: string): void {
  // Plain text for inputs / textareas (e.g. ComfyUI prompt field).
  dataTransfer.setData('text/plain', value)
  dataTransfer.setData('text/html', `<pre>${escapeHtml(value)}</pre>`)

  // Also expose the value as a virtual file so apps that expect a file
  // drop (messengers, ComfyUI canvas, etc.) can accept it.
  try {
    if (typeof dataTransfer.items?.add === 'function') {
      dataTransfer.items.add(
        new File([value], metadataDragFileName(key), { type: 'application/json' }),
      )
    }
  } catch (err) {
    // Fallback to text-only drag if the browser doesn't support adding files.
    console.warn('[metadata] Could not attach file to drag:', err)
  }

  dataTransfer.effectAllowed = 'copy'
}

/** Chunks after saving one block (legacy savePngTextChunk): a copy — the input is never mutated. */
export function upsertMetadataChunk(
  chunks: Record<string, string>,
  originalKey: string | null,
  key: string,
  value: string,
): Record<string, string> {
  const next = { ...chunks }
  // If renaming, remove old key (legacy: renaming onto an existing key overwrites it).
  if (originalKey !== null && originalKey !== key) {
    delete next[originalKey]
  }
  next[key] = value
  return next
}

/** Chunks after deleting one block: a copy without the key. */
export function removeMetadataChunk(chunks: Record<string, string>, key: string): Record<string, string> {
  const next = { ...chunks }
  delete next[key]
  return next
}

/**
 * Legacy copyToClipboard: Clipboard API first, hidden-textarea execCommand
 * fallback. Returns whether the text reached the clipboard.
 */
export async function copyText(text: string): Promise<boolean> {
  if (navigator.clipboard && window.isSecureContext) {
    try {
      await navigator.clipboard.writeText(text)
      return true
    } catch {
      // fall through to the textarea fallback
    }
  }
  const textArea = document.createElement('textarea')
  textArea.value = text
  textArea.style.position = 'fixed'
  textArea.style.left = '-9999px'
  textArea.style.top = '0'
  textArea.setAttribute('readonly', '')
  document.body.appendChild(textArea)
  try {
    textArea.focus()
    textArea.select()
    const ok = document.execCommand('copy')
    if (!ok) console.warn('[clipboard] execCommand returned false')
    return ok
  } catch (err) {
    console.warn('[clipboard] execCommand fallback failed:', err)
    return false
  } finally {
    document.body.removeChild(textArea)
  }
}