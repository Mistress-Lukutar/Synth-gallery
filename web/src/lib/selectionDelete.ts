/**
 * Selection deletion helper — pure port of the gallery-selection.js
 * delete-selected contract (items via the single-item endpoint, albums as
 * units via the album endpoint, every call issued immediately, one rejection
 * never stops the rest).
 */

export interface SelectionDeleteDeps {
  deleteItem: (itemId: string) => Promise<unknown>
  deleteAlbum: (albumId: string) => Promise<unknown>
}

export interface SelectionDeleteResult {
  /** Delete calls that were attempted (items + albums). */
  total: number
  /** Calls that rejected. */
  failed: number
}

/**
 * Delete a gallery selection — legacy gallery-selection.js contract: items
 * go through the single-item endpoint, albums as units through the album
 * endpoint, every call is issued immediately (in parallel), and one
 * rejection never stops the rest (Promise.allSettled).
 */
export async function deleteSelection(
  itemIds: Iterable<string>,
  albumIds: Iterable<string>,
  deps: SelectionDeleteDeps,
): Promise<SelectionDeleteResult> {
  const promises: Promise<unknown>[] = []
  for (const id of itemIds) {
    promises.push(deps.deleteItem(id))
  }
  for (const id of albumIds) {
    promises.push(deps.deleteAlbum(id))
  }
  if (promises.length === 0) return { total: 0, failed: 0 }
  const results = await Promise.allSettled(promises)
  const failed = results.filter((r) => r.status === 'rejected').length
  return { total: promises.length, failed }
}