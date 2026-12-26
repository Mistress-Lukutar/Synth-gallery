/**
 * Destination-picker row helper — pure tree walk behind FolderPickerModal,
 * ported from the legacy FolderTreeUtils.buildTreeHTML in 'picker' mode:
 * owner-only filtering, collapsed branches hide their whole subtree, no
 * exclude-folder argument (items and albums always need a real target).
 */

/** Node shape the picker walks — the folders store tree satisfies it. */
export interface PickerFolderNode {
  id: string
  permission?: string | null
  children?: PickerFolderNode[]
  [key: string]: unknown
}

export interface FolderPickerRow {
  folder: PickerFolderNode
  /** Depth in the tree; drives the row indent (16px per level, legacy). */
  level: number
  /** Has at least one picker-eligible child — shows the expand button. */
  hasChildren: boolean
}

/**
 * Rows of the destination picker, depth-first in input order (legacy
 * FolderTreeUtils.buildTreeHTML in 'picker' mode): only folders the user
 * owns, and a collapsed branch hides its whole subtree.
 */
export function buildFolderPickerRows(
  nodes: readonly PickerFolderNode[],
  isCollapsed: (folderId: string) => boolean,
): FolderPickerRow[] {
  const rows: FolderPickerRow[] = []
  const walk = (list: readonly PickerFolderNode[], level: number): void => {
    for (const node of list) {
      if (node.permission !== 'owner') continue
      const eligibleChildren = (node.children ?? []).filter(
        (child) => child.permission === 'owner',
      )
      rows.push({ folder: node, level, hasChildren: eligibleChildren.length > 0 })
      if (!isCollapsed(node.id)) walk(eligibleChildren, level + 1)
    }
  }
  walk(nodes, 0)
  return rows
}