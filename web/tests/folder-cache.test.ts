/**
 * folderCache — localStorage stale-while-revalidate cache for the sidebar
 * folder tree: per-user keys, shape validation on read, logout cleanup.
 */
import { describe, expect, it } from 'vitest'
import {
  clearFolderCache,
  parseFolderCache,
  readFolderCache,
  writeFolderCache,
  type FolderTreeStorage,
} from '../src/lib/folderCache'
import type { Folder } from '../src/api/types'

function makeStorage(): FolderTreeStorage & { data: Map<string, string> } {
  const data = new Map<string, string>()
  return {
    data,
    getItem: (key) => data.get(key) ?? null,
    setItem: (key, value) => void data.set(key, value),
    removeItem: (key) => void data.delete(key),
  }
}

function folder(id: string, name = id): Folder {
  return { id, name, parent_id: null, user_id: 1 }
}

describe('parseFolderCache', () => {
  it('parses a well-formed payload', () => {
    const raw = JSON.stringify({ folders: [folder('a')], collapsed: ['b'] })
    expect(parseFolderCache(raw)).toEqual({ folders: [folder('a')], collapsed: ['b'] })
  })

  it('rejects null/empty input', () => {
    expect(parseFolderCache(null)).toBeNull()
    expect(parseFolderCache('')).toBeNull()
  })

  it('rejects malformed JSON', () => {
    expect(parseFolderCache('{oops')).toBeNull()
  })

  it('rejects wrong shapes', () => {
    expect(parseFolderCache(JSON.stringify({ folders: 'x', collapsed: [] }))).toBeNull()
    expect(parseFolderCache(JSON.stringify({ folders: [{ name: 'no id' }], collapsed: [] }))).toBeNull()
    expect(parseFolderCache(JSON.stringify({ folders: [], collapsed: [1, 2] }))).toBeNull()
    expect(parseFolderCache(JSON.stringify(42))).toBeNull()
  })
})

describe('readFolderCache / writeFolderCache', () => {
  it('round-trips per user', () => {
    const storage = makeStorage()
    writeFolderCache(storage, 7, [folder('a'), folder('b')], ['b'])
    expect(readFolderCache(storage, 7)).toEqual({
      folders: [folder('a'), folder('b')],
      collapsed: ['b'],
    })
  })

  it('never leaks one user\'s cache to another', () => {
    const storage = makeStorage()
    writeFolderCache(storage, 7, [folder('a')], [])
    expect(readFolderCache(storage, 8)).toBeNull()
  })

  it('returns null for a corrupted entry', () => {
    const storage = makeStorage()
    storage.data.set('folder-tree-cache:7', '{"folders":"corrupt"}')
    expect(readFolderCache(storage, 7)).toBeNull()
  })

  it('survives a storage that throws on write', () => {
    const storage = makeStorage()
    storage.setItem = () => {
      throw new Error('quota')
    }
    expect(() => writeFolderCache(storage, 7, [folder('a')], [])).not.toThrow()
  })
})

describe('clearFolderCache', () => {
  it('drops only the given user\'s entry', () => {
    const storage = makeStorage()
    writeFolderCache(storage, 7, [folder('a')], [])
    writeFolderCache(storage, 8, [folder('b')], [])
    clearFolderCache(storage, 7)
    expect(readFolderCache(storage, 7)).toBeNull()
    expect(readFolderCache(storage, 8)).not.toBeNull()
  })
})