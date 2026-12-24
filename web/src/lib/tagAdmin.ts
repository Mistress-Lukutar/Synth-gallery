/**
 * Pure tag-dictionary maintenance helpers — the remap/replace modal logic
 * extracted from TagsModals.vue so the confirm wording and candidate
 * filtering stay unit-testable (legacy tags-page.js behavior contract).
 */

export interface RemapCandidate {
  id: number
  name?: string
}

/** Search results minus the tag being remapped — a tag cannot target itself. */
export function filterRemapCandidates<T extends RemapCandidate>(
  tags: T[],
  excludeTagId: number | null | undefined,
): T[] {
  return tags.filter((t) => t.id !== excludeTagId)
}

/**
 * Confirm wording for the two remap-modal modes: `replace` swaps the tag on
 * all items, `remap` deletes it after moving the usages (synonym-safe merge).
 */
export function buildRemapConfirm(
  mode: 'remap' | 'replace',
  tagName: string,
  targetName: string,
): string {
  return mode === 'replace'
    ? `Replace "${tagName}" with "${targetName}" on all items?`
    : `Delete "${tagName}" and remap all its items to "${targetName}"?`
}