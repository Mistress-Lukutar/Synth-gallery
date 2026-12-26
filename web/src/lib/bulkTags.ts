/**
 * Bulk tag-editing helpers — pure ports of the gallery-bulk-tags.js
 * selection collection (legacy openModal) plus the tag-name lookup used by
 * the Vue bulk tags modal.
 */

/**
 * Item ids behind a selection (legacy openModal): the selected items plus
 * the members of the selected albums — in tag search only the matching
 * members count. Deduplicated, first occurrence wins, order preserved.
 */
export function collectSelectedItemIds(
  itemIds: Iterable<string>,
  albumIds: Iterable<string>,
  albumItemIds: (albumId: string) => Iterable<string> | null | undefined,
): string[] {
  const seen = new Set<string>()
  const result: string[] = []
  for (const id of itemIds) {
    if (!seen.has(id)) {
      seen.add(id)
      result.push(id)
    }
  }
  for (const albumId of albumIds) {
    const members = albumItemIds(albumId)
    if (!members) continue
    for (const id of members) {
      if (!seen.has(id)) {
        seen.add(id)
        result.push(id)
      }
    }
  }
  return result
}

/** Tag fields the category grouping needs (the API adds category + coverage). */
export interface CategorizableTag {
  category_name?: string | null
  category_color?: string | null
  category_order?: number | null
  [key: string]: unknown
}

export interface TagGroup<T> {
  name: string
  color: string
  order: number
  tags: T[]
}

/**
 * Group tags by category (legacy tagEditorRenderChips): groups ordered by
 * category_order, tags keep their input order, unknown category is "Other".
 */
export function groupTagsByCategory<T extends CategorizableTag>(tags: readonly T[]): TagGroup<T>[] {
  const groups = new Map<string, TagGroup<T>>()
  for (const tag of tags) {
    const name = tag.category_name || 'Other'
    const group = groups.get(name)
    if (group) {
      group.tags.push(tag)
    } else {
      groups.set(name, {
        name,
        color: tag.category_color || '#6b7280',
        order: tag.category_order ?? 0,
        tags: [tag],
      })
    }
  }
  return [...groups.values()].sort((a, b) => a.order - b.order)
}

/** Tag whose name equals `name` ignoring case and surrounding spaces. */
export function findTagByName<T extends { name: string }>(
  tags: readonly T[],
  name: string,
): T | undefined {
  const needle = name.trim().toLowerCase()
  for (const tag of tags) {
    if (tag.name.trim().toLowerCase() === needle) return tag
  }
  return undefined
}