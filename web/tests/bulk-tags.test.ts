/**
 * Bulk tag-editing helper tests — collectSelectedItemIds (legacy openModal
 * selection collection) and findTagByName (case/space-insensitive lookup).
 */
import { describe, expect, test } from 'vitest'
import {
  collectSelectedItemIds,
  findTagByName,
  groupTagsByCategory,
} from '../src/lib/bulkTags'

describe('collectSelectedItemIds', () => {
  test('items only: ids returned in order, callback never called', () => {
    const albumItemIds = () => null
    const result = collectSelectedItemIds(['a', 'b', 'c'], [], albumItemIds)
    expect(result).toEqual(['a', 'b', 'c'])
  })

  test('albums only: members expanded through the callback', () => {
    const members: Record<string, string[]> = { x1: ['a', 'b'], x2: ['c'] }
    const result = collectSelectedItemIds([], ['x1', 'x2'], (id) => members[id])
    expect(result).toEqual(['a', 'b', 'c'])
  })

  test('mixed selection deduplicates an item selected directly and via an album', () => {
    const result = collectSelectedItemIds(
      ['a', 'b'],
      ['x1'],
      () => ['b', 'c'],
    )
    expect(result).toEqual(['a', 'b', 'c'])
  })

  test('an album whose members are unknown (null/undefined) contributes nothing', () => {
    const result = collectSelectedItemIds(
      ['a'],
      ['x1', 'x2', 'x3'],
      (id) => (id === 'x2' ? null : id === 'x3' ? undefined : ['b']),
    )
    expect(result).toEqual(['a', 'b'])
  })

  test('order is preserved: items first, then album members, first occurrence wins', () => {
    const result = collectSelectedItemIds(
      new Set(['b', 'a']),
      ['x1', 'x2'],
      (id) => (id === 'x1' ? ['b', 'c'] : ['d']),
    )
    expect(result).toEqual(['b', 'a', 'c', 'd'])
  })
})

describe('findTagByName', () => {
  const tags = [
    { id: 1, name: 'sunset' },
    { id: 2, name: 'portrait' },
  ]

  test('exact match', () => {
    expect(findTagByName(tags, 'portrait')).toEqual(tags[1])
  })

  test('case-insensitive match', () => {
    expect(findTagByName(tags, 'SunSet')).toEqual(tags[0])
  })

  test('surrounding spaces ignored', () => {
    expect(findTagByName(tags, '  portrait  ')).toEqual(tags[1])
  })

  test('no match returns undefined', () => {
    expect(findTagByName(tags, 'landscape')).toBeUndefined()
  })

  test('empty list returns undefined', () => {
    expect(findTagByName([], 'sunset')).toBeUndefined()
  })
})

describe('groupTagsByCategory', () => {
  test('groups by category, ordered by category_order, tags keep input order', () => {
    const groups = groupTagsByCategory([
      { id: 1, name: 'zeta', category_name: 'Scenery', category_color: '#111111', category_order: 5 },
      { id: 2, name: 'alpha', category_name: 'Scenery', category_color: '#111111', category_order: 5 },
      { id: 3, name: 'beta', category_name: 'People', category_color: '#222222', category_order: 1 },
    ])
    expect(groups.map((g) => g.name)).toEqual(['People', 'Scenery'])
    expect(groups[0].tags.map((t) => t.name)).toEqual(['beta'])
    expect(groups[1].tags.map((t) => t.name)).toEqual(['zeta', 'alpha'])
    expect(groups[1].color).toBe('#111111')
  })

  test('missing category falls back to "Other" with the grey color', () => {
    const groups = groupTagsByCategory([{ id: 1, name: 'lonely' }])
    expect(groups).toHaveLength(1)
    expect(groups[0].name).toBe('Other')
    expect(groups[0].color).toBe('#6b7280')
    expect(groups[0].order).toBe(0)
  })

  test('empty input gives no groups', () => {
    expect(groupTagsByCategory([])).toEqual([])
  })
})