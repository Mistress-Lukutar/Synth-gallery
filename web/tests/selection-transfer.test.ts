/**
 * Selection move/copy helper tests — legacy gallery-selection.js move/copy
 * contract: parallel calls, allSettled, albums transferred as units.
 */
import { describe, expect, test, vi } from 'vitest'
import { transferSelection } from '../src/lib/selectionTransfer'

function deps() {
  return {
    moveItem: vi.fn().mockResolvedValue(undefined),
    moveAlbum: vi.fn().mockResolvedValue(undefined),
    copyItem: vi.fn().mockResolvedValue(undefined),
    copyAlbum: vi.fn().mockResolvedValue(undefined),
  }
}

describe('transferSelection', () => {
  test('move: only moveItem/moveAlbum called with each id and the folder', async () => {
    const d = deps()
    const result = await transferSelection('move', ['a', 'b'], ['x', 'y'], 'f1', d)
    expect(d.moveItem.mock.calls.map((c) => c[0])).toEqual(['a', 'b'])
    expect(d.moveItem.mock.calls.every((c) => c[1] === 'f1')).toBe(true)
    expect(d.moveAlbum.mock.calls.map((c) => c[0])).toEqual(['x', 'y'])
    expect(d.copyItem).not.toHaveBeenCalled()
    expect(d.copyAlbum).not.toHaveBeenCalled()
    expect(result).toEqual({ total: 4, failed: 0 })
  })

  test('copy: only copyItem/copyAlbum called with each id and the folder', async () => {
    const d = deps()
    const result = await transferSelection('copy', ['a'], ['x'], 'f2', d)
    expect(d.copyItem.mock.calls).toEqual([['a', 'f2']])
    expect(d.copyAlbum.mock.calls).toEqual([['x', 'f2']])
    expect(d.moveItem).not.toHaveBeenCalled()
    expect(d.moveAlbum).not.toHaveBeenCalled()
    expect(result).toEqual({ total: 2, failed: 0 })
  })

  test('mixed selection with Set/Map iterables: exact ids, total = items + albums', async () => {
    const d = deps()
    const itemIds = new Set(['i1', 'i2'])
    const albumIds = new Map([['a1', 3], ['a2', 5]])
    const result = await transferSelection('move', itemIds, albumIds.keys(), 'f3', d)
    expect(d.moveItem.mock.calls.map((c) => c[0]).sort()).toEqual(['i1', 'i2'])
    expect(d.moveAlbum.mock.calls.map((c) => c[0]).sort()).toEqual(['a1', 'a2'])
    expect(result).toEqual({ total: 4, failed: 0 })
  })

  test('every dep is invoked before any promise settles; failed counts rejections only', async () => {
    let resolveItem1: (v: unknown) => void = () => {}
    let resolveItem2: (v: unknown) => void = () => {}
    const d = deps()
    d.moveItem = vi.fn()
      .mockImplementationOnce(() => new Promise((r) => { resolveItem1 = r }))
      .mockImplementationOnce(() => new Promise((r) => { resolveItem2 = r }))
    d.moveAlbum = vi.fn().mockImplementationOnce(() => Promise.reject(new Error('boom')))
    const promise = transferSelection('move', ['i1', 'i2'], ['a1'], 'f4', d)
    // Every dep must be invoked synchronously before any promise settles.
    expect(d.moveItem).toHaveBeenCalledTimes(2)
    expect(d.moveAlbum).toHaveBeenCalledTimes(1)
    resolveItem1(undefined)
    resolveItem2(undefined)
    const result = await promise
    expect(result).toEqual({ total: 3, failed: 1 })
  })

  test('empty selection: no calls at all', async () => {
    const d = deps()
    const result = await transferSelection('copy', new Set(), new Map().keys(), 'f5', d)
    for (const fn of Object.values(d)) expect(fn).not.toHaveBeenCalled()
    expect(result).toEqual({ total: 0, failed: 0 })
  })
})