/**
 * Tag-dictionary maintenance tests — the remap/replace helpers extracted
 * into lib/tagAdmin.ts plus the wire contract of the admin endpoints the
 * Delete&Remap modal and the Sanitize / Rebuild Mutex buttons call.
 */
import { afterEach, describe, expect, test, vi } from 'vitest'
import { rebuildMutex, remapTag, replaceTag, sanitizeTags } from '../src/api/endpoints/tagsAdmin'
import { buildRemapConfirm, filterRemapCandidates } from '../src/lib/tagAdmin'

afterEach(() => {
  vi.unstubAllGlobals()
  vi.restoreAllMocks()
})

/** Mock fetch; records API calls (the CSRF probe is filtered out). */
function mockFetch(): { calls: { url: string; init: RequestInit }[] } {
  const calls: { url: string; init: RequestInit }[] = []
  vi.stubGlobal(
    'fetch',
    vi.fn(async (url: string, init: RequestInit = {}) => {
      if (!String(url).includes('/api/auth/me')) calls.push({ url: String(url), init })
      return { ok: true, status: 200, json: async () => ({}) }
    }),
  )
  return { calls }
}

describe('filterRemapCandidates', () => {
  test('excludes the tag being remapped', () => {
    const tags = [
      { id: 1, name: 'cat' },
      { id: 2, name: 'kitten' },
      { id: 3, name: 'dog' },
    ]
    expect(filterRemapCandidates(tags, 2).map((t) => t.id)).toEqual([1, 3])
  })

  test('null exclude keeps every candidate', () => {
    const tags = [{ id: 1 }, { id: 2 }]
    expect(filterRemapCandidates(tags, null)).toHaveLength(2)
  })
})

describe('buildRemapConfirm', () => {
  test('replace mode rewords the confirmation', () => {
    expect(buildRemapConfirm('replace', 'cat', 'kitten')).toBe(
      'Replace "cat" with "kitten" on all items?',
    )
  })

  test('remap mode confirms deletion after the move', () => {
    expect(buildRemapConfirm('remap', 'cat', 'kitten')).toBe(
      'Delete "cat" and remap all its items to "kitten"?',
    )
  })
})

describe('admin endpoint wiring', () => {
  test('remapTag posts the target to /api/tags/{id}/remap', async () => {
    const { calls } = mockFetch()
    await remapTag(5, 9)
    expect(calls).toHaveLength(1)
    expect(calls[0].url).toContain('/api/tags/5/remap')
    expect(calls[0].init.method).toBe('POST')
    expect(JSON.parse(String(calls[0].init.body))).toEqual({ target_tag_id: 9 })
  })

  test('replaceTag posts the target to /api/tags/{id}/replace', async () => {
    const { calls } = mockFetch()
    await replaceTag(5, 9)
    expect(calls).toHaveLength(1)
    expect(calls[0].url).toContain('/api/tags/5/replace')
    expect(calls[0].init.method).toBe('POST')
    expect(JSON.parse(String(calls[0].init.body))).toEqual({ target_tag_id: 9 })
  })

  test('sanitizeTags posts to /api/admin/tags/sanitize', async () => {
    const { calls } = mockFetch()
    await sanitizeTags()
    expect(calls).toHaveLength(1)
    expect(calls[0].url).toContain('/api/admin/tags/sanitize')
    expect(calls[0].init.method).toBe('POST')
  })

  test('rebuildMutex posts to /api/admin/tags/rebuild-mutex', async () => {
    const { calls } = mockFetch()
    await rebuildMutex()
    expect(calls).toHaveLength(1)
    expect(calls[0].url).toContain('/api/admin/tags/rebuild-mutex')
    expect(calls[0].init.method).toBe('POST')
  })
})