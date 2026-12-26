/**
 * Selection deletion helper tests — legacy gallery-selection.js delete
 * contract: parallel calls, allSettled, albums deleted as units.
 */
import { describe, expect, test, vi } from 'vitest'
import { deleteSelection, deleteSelectionConfirmMessage } from '../src/lib/selectionDelete'

describe('deleteSelection', () => {
  test('items only: deleteItem once per id, deleteAlbum never', async () => {
    const deleteItem = vi.fn().mockResolvedValue(undefined)
    const deleteAlbum = vi.fn().mockResolvedValue(undefined)
    const result = await deleteSelection(['a', 'b', 'c'], [], { deleteItem, deleteAlbum })
    expect(deleteItem).toHaveBeenCalledTimes(3)
    expect(deleteItem.mock.calls.map((c) => c[0])).toEqual(['a', 'b', 'c'])
    expect(deleteAlbum).not.toHaveBeenCalled()
    expect(result).toEqual({ total: 3, failed: 0 })
  })

  test('albums only: deleteAlbum once per album id, deleteItem never', async () => {
    const deleteItem = vi.fn().mockResolvedValue(undefined)
    const deleteAlbum = vi.fn().mockResolvedValue(undefined)
    const result = await deleteSelection([], ['x', 'y'], { deleteItem, deleteAlbum })
    expect(deleteAlbum).toHaveBeenCalledTimes(2)
    expect(deleteAlbum.mock.calls.map((c) => c[0])).toEqual(['x', 'y'])
    expect(deleteItem).not.toHaveBeenCalled()
    expect(result).toEqual({ total: 2, failed: 0 })
  })

  test('mixed selection with Set/Map iterables: exact ids, total = items + albums', async () => {
    const deleteItem = vi.fn().mockResolvedValue(undefined)
    const deleteAlbum = vi.fn().mockResolvedValue(undefined)
    const itemIds = new Set(['i1', 'i2'])
    const albumIds = new Map([['a1', 3], ['a2', 5]])
    const result = await deleteSelection(itemIds, albumIds.keys(), { deleteItem, deleteAlbum })
    expect(deleteItem.mock.calls.map((c) => c[0]).sort()).toEqual(['i1', 'i2'])
    expect(deleteAlbum.mock.calls.map((c) => c[0]).sort()).toEqual(['a1', 'a2'])
    expect(result).toEqual({ total: 4, failed: 0 })
  })

  test('one rejection does not stop the others; failed counts rejections only', async () => {
    let resolveItem1: (v: unknown) => void = () => {}
    let resolveItem2: (v: unknown) => void = () => {}
    const deleteItem = vi.fn().mockImplementationOnce(() => new Promise((r) => { resolveItem1 = r }))
      .mockImplementationOnce(() => new Promise((r) => { resolveItem2 = r }))
    const deleteAlbum = vi.fn().mockImplementationOnce(() => Promise.reject(new Error('boom')))
    const promise = deleteSelection(['i1', 'i2'], ['a1'], { deleteItem, deleteAlbum })
    // Every dep must be invoked synchronously before any promise settles.
    expect(deleteItem).toHaveBeenCalledTimes(2)
    expect(deleteAlbum).toHaveBeenCalledTimes(1)
    resolveItem1(undefined)
    resolveItem2(undefined)
    const result = await promise
    expect(result).toEqual({ total: 3, failed: 1 })
  })

  test('empty selection: no calls at all', async () => {
    const deleteItem = vi.fn().mockResolvedValue(undefined)
    const deleteAlbum = vi.fn().mockResolvedValue(undefined)
    const result = await deleteSelection(new Set(), new Map().keys(), { deleteItem, deleteAlbum })
    expect(deleteItem).not.toHaveBeenCalled()
    expect(deleteAlbum).not.toHaveBeenCalled()
    expect(result).toEqual({ total: 0, failed: 0 })
  })
})

describe('deleteSelectionConfirmMessage', () => {
  test('items only: the legacy wording', () => {
    expect(deleteSelectionConfirmMessage(3, 0, 0)).toBe('Delete 3 items?')
    expect(deleteSelectionConfirmMessage(1, 0, 0)).toBe('Delete 1 items?')
  })

  test('one album: counts its items and warns that they go with it', () => {
    expect(deleteSelectionConfirmMessage(0, 1, 4)).toBe(
      'Delete 4 items? The selected album and everything inside it will be deleted too, including files.',
    )
  })

  test('mixed selection: item count plus the albums contents', () => {
    expect(deleteSelectionConfirmMessage(2, 2, 5)).toBe(
      'Delete 7 items? The selected albums and everything inside them will be deleted too, including files.',
    )
  })
})