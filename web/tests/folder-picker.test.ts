/**
 * Destination-picker row tests — the legacy FolderTreeUtils 'picker' mode:
 * owner-only filtering (subtree included), depth-first order with 16px
 * indent levels, collapsed branches hide their descendants.
 */
import { describe, expect, test } from 'vitest'
import {
  buildFolderPickerRows,
  type FolderPickerRow,
  type PickerFolderNode,
} from '../src/lib/folderPicker'

function node(
  id: string,
  permission: string | null | undefined = 'owner',
  children: PickerFolderNode[] = [],
): PickerFolderNode {
  return { id, name: id, permission, children }
}

const noCollapse = () => false

function ids(rows: FolderPickerRow[]): string[] {
  return rows.map((r) => r.folder.id)
}

describe('buildFolderPickerRows', () => {
  test('empty input gives no rows', () => {
    expect(buildFolderPickerRows([], noCollapse)).toEqual([])
  })

  test('drops viewer/editor nodes together with their whole subtree', () => {
    const tree = [
      node('a', 'owner', [node('a-shared', 'viewer', [node('a-deep', 'owner')])]),
      node('b', 'editor'),
      node('c', 'owner'),
    ]
    expect(ids(buildFolderPickerRows(tree, noCollapse))).toEqual(['a', 'c'])
  })

  test('a node without owner permission never gets its owner children listed', () => {
    const tree = [node('incoming', 'viewer', [node('inside', 'owner')])]
    expect(buildFolderPickerRows(tree, noCollapse)).toEqual([])
  })

  test('depth-first order with levels 0,1,1,2', () => {
    const tree = [
      node('root1', 'owner', [
        node('r1a', 'owner', [node('r1a1', 'owner')]),
        node('r1b', 'owner'),
      ]),
      node('root2', 'owner'),
    ]
    const rows = buildFolderPickerRows(tree, noCollapse)
    expect(rows.map((r) => [r.folder.id, r.level])).toEqual([
      ['root1', 0],
      ['r1a', 1],
      ['r1a1', 2],
      ['r1b', 1],
      ['root2', 0],
    ])
  })

  test('a collapsed branch keeps the parent (with hasChildren) but hides descendants', () => {
    const tree = [
      node('root', 'owner', [
        node('kid', 'owner', [node('grand', 'owner')]),
        node('kid2', 'owner'),
      ]),
    ]
    const rows = buildFolderPickerRows(tree, (id) => id === 'kid')
    expect(rows.map((r) => [r.folder.id, r.level, r.hasChildren])).toEqual([
      ['root', 0, true],
      ['kid', 1, true],
      ['kid2', 1, false],
    ])
  })

  test('hasChildren is false for leaves and ignores non-owner children', () => {
    const tree = [
      node('leaf', 'owner'),
      node('parent', 'owner', [node('shared-only', 'viewer', [node('deep', 'owner')])]),
      node('owner-parent', 'owner', [node('owner-kid', 'owner')]),
    ]
    const rows = buildFolderPickerRows(tree, noCollapse)
    expect(rows.map((r) => [r.folder.id, r.hasChildren])).toEqual([
      ['leaf', false],
      ['parent', false],
      ['owner-parent', true],
      ['owner-kid', false],
    ])
  })
})