/**
 * Selection move/copy helper — pure port of the gallery-selection.js
 * move-selected / copy-selected contract (items and albums through their
 * single-object endpoints, every call issued immediately, one rejection
 * never stops the rest).
 */

export type SelectionTransferAction = 'move' | 'copy'

export interface SelectionTransferDeps {
  moveItem: (itemId: string, folderId: string) => Promise<unknown>
  moveAlbum: (albumId: string, folderId: string) => Promise<unknown>
  copyItem: (itemId: string, folderId: string) => Promise<unknown>
  copyAlbum: (albumId: string, folderId: string) => Promise<unknown>
}

export interface SelectionTransferResult {
  /** Transfer calls that were attempted (items + albums). */
  total: number
  /** Calls that rejected. */
  failed: number
}

/**
 * Move or copy a selection into a folder — legacy gallery-selection.js
 * contract: items and albums in parallel, every call issued immediately,
 * one rejection never stops the rest (Promise.allSettled). Only the deps
 * of the chosen action are used.
 */
export async function transferSelection(
  action: SelectionTransferAction,
  itemIds: Iterable<string>,
  albumIds: Iterable<string>,
  folderId: string,
  deps: SelectionTransferDeps,
): Promise<SelectionTransferResult> {
  const promises: Promise<unknown>[] = []
  if (action === 'move') {
    for (const id of itemIds) {
      promises.push(deps.moveItem(id, folderId))
    }
    for (const id of albumIds) {
      promises.push(deps.moveAlbum(id, folderId))
    }
  } else {
    for (const id of itemIds) {
      promises.push(deps.copyItem(id, folderId))
    }
    for (const id of albumIds) {
      promises.push(deps.copyAlbum(id, folderId))
    }
  }
  if (promises.length === 0) return { total: 0, failed: 0 }
  const results = await Promise.allSettled(promises)
  const failed = results.filter((r) => r.status === 'rejected').length
  return { total: promises.length, failed }
}