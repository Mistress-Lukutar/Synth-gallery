<script setup lang="ts">
/**
 * Recursive sidebar folder tree (legacy folder-tree-utils.js rendering) with
 * pointer-based drag & drop: drag a folder onto another to re-parent it, or
 * onto a row edge to reorder among its siblings. A drag only activates after
 * DRAG_THRESHOLD px of movement — a click with jitter still opens the folder.
 */
import { ref } from 'vue'
import { moveFolder } from '../../api/endpoints/folders'
import { useFoldersStore, type FolderTreeNode } from '../../stores/folders'

const props = withDefaults(defineProps<{ nodes: FolderTreeNode[]; level?: number }>(), {
  level: 0,
})
const emit = defineEmits<{ navigate: [folderId: string] }>()

const folders = useFoldersStore()

const DRAG_THRESHOLD = 8

type DropZone = 'into' | 'before' | 'after'
interface DragState {
  id: string
  targetId: string | null
  zone: DropZone | 'root' | 'none'
}

const drag = ref<DragState | null>(null)
let pressInfo: { id: string; x: number; y: number } | null = null
let suppressClick = false

function siblingsOf(targetId: string | null) {
  const parentId =
    targetId == null
      ? null
      : (folders.folders.find((f) => f.id === targetId)?.parent_id ?? null)
  return folders.folders
    .filter((f) => f.parent_id === parentId && f.id !== drag.value?.id)
    .sort(
      (a, b) =>
        (a.sort_order ?? 0) - (b.sort_order ?? 0) ||
        a.name.localeCompare(b.name, undefined, { sensitivity: 'base' }),
    )
}

/** Fractional sort_order between the two neighbours of the drop slot. */
function slotSortOrder(targetId: string | null, zone: DropZone): number {
  const list = siblingsOf(targetId)
  if (zone === 'after') {
    if (!list.length) return 1
    return (list[list.length - 1].sort_order ?? 0) + 1
  }
  if (zone === 'before') {
    if (!list.length) return -1
    return (list[0].sort_order ?? 0) - 1
  }
  return 0
}

function zoneOf(rect: DOMRect, offsetY: number): DropZone {
  const ratio = offsetY / rect.height
  if (ratio < 0.25) return 'before'
  if (ratio > 0.75) return 'after'
  return 'into'
}

function onPointerDown(node: FolderTreeNode, event: PointerEvent): void {
  if (event.button !== 0) return
  // Stop the browser starting a text selection under the pointer; the row is
  // a drag handle, not selectable text.
  event.preventDefault()
  pressInfo = { id: node.id, x: event.clientX, y: event.clientY }
  window.addEventListener('pointermove', onPointerMove)
  window.addEventListener('pointerup', onPointerUp)
}

function onPointerMove(event: PointerEvent): void {
  if (!pressInfo || drag.value) return
  const dx = event.clientX - pressInfo.x
  const dy = event.clientY - pressInfo.y
  if (dx * dx + dy * dy < DRAG_THRESHOLD * DRAG_THRESHOLD) return
  // Threshold passed: this gesture is a drag, not a click.
  suppressClick = true
  drag.value = { id: pressInfo.id, targetId: null, zone: 'root' }
  window.addEventListener('pointermove', trackDropTarget)
  window.addEventListener('pointerup', finishDrag)
  window.removeEventListener('pointermove', onPointerMove)
  window.removeEventListener('pointerup', onPointerUp)
}

function trackDropTarget(event: PointerEvent): void {
  const el = document.elementFromPoint(event.clientX, event.clientY)
  const row = el?.closest?.('[data-folder-id]') as HTMLElement | null
  const sidebar = el?.closest?.('.sidebar') ?? null
  if (row && row.getAttribute('data-folder-id') !== drag.value?.id) {
    const rect = row.getBoundingClientRect()
    drag.value = {
      id: drag.value!.id,
      targetId: row.getAttribute('data-folder-id'),
      zone: zoneOf(rect, event.clientY - rect.top),
    }
    return
  }
  // Outside any row: the sidebar shell means root level; anything else
  // cancels the drop.
  if (sidebar) {
    drag.value = { id: drag.value!.id, targetId: null, zone: 'root' }
    return
  }
  drag.value = { id: drag.value!.id, targetId: null, zone: 'none' }
}

async function finishDrag(): Promise<void> {
  window.removeEventListener('pointermove', trackDropTarget)
  window.removeEventListener('pointerup', finishDrag)
  const state = drag.value
  drag.value = null
  stopTracking()
  setTimeout(() => {
    suppressClick = false
  }, 0)
  if (!state) return
  try {
    if (state.zone === 'into' && state.targetId) {
      await moveFolder(state.id, state.targetId)
    } else if (state.zone === 'root') {
      await moveFolder(state.id, null)
    } else if (
      state.targetId &&
      (state.zone === 'before' || state.zone === 'after')
    ) {
      const target = folders.folders.find((f) => f.id === state.targetId)
      await moveFolder(
        state.id,
        target?.parent_id ?? null,
        slotSortOrder(state.targetId, state.zone),
      )
    }
    await folders.load()
  } catch {
    // Failure leaves the tree as-is; next load restores it.
  }
}

function stopTracking(): void {
  pressInfo = null
  window.removeEventListener('pointermove', onPointerMove)
  window.removeEventListener('pointerup', onPointerUp)
  window.removeEventListener('pointermove', trackDropTarget)
  window.removeEventListener('pointerup', finishDrag)
}

function onPointerUp(): void {
  stopTracking()
}

function onRowClick(node: FolderTreeNode): void {
  if (suppressClick) return
  emit('navigate', node.id)
}

function rowClasses(node: FolderTreeNode) {
  return [
    folders.folderClass(node),
    {
      active: node.id === folders.activeFolderId,
      dragging: drag.value?.id === node.id,
      'drop-into': drag.value?.targetId === node.id && drag.value.zone === 'into',
      'drop-before': drag.value?.targetId === node.id && drag.value.zone === 'before',
      'drop-after': drag.value?.targetId === node.id && drag.value.zone === 'after',
    },
  ]
}
</script>

<template>
  <template v-for="node in nodes" :key="node.id">
    <div class="folder-item-wrapper" :style="{ paddingLeft: `${props.level * 16}px` }">
      <button
        v-if="node.children.length"
        class="folder-expand-btn"
        :class="{ collapsed: folders.isCollapsed(node.id) }"
        type="button"
        @click.stop="folders.toggleCollapse(node.id)"
      >
        <svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2">
          <polyline points="6 9 12 15 18 9" />
        </svg>
      </button>
      <span v-else class="folder-expand-placeholder"></span>
      <div
        class="folder-item"
        :class="rowClasses(node)"
        :data-folder-id="node.id"
        @pointerdown="onPointerDown(node, $event)"
        @click="onRowClick(node)"
      >
        <svg class="folder-icon" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2">
          <path d="M22 19a2 2 0 0 1-2 2H4a2 2 0 0 1-2-2V5a2 2 0 0 1 2-2h5l2 3h9a2 2 0 0 1 2 2z" />
        </svg>
        <span class="folder-name">{{ node.name }}</span>
        <span class="folder-count">{{ node.item_count || 0 }}</span>
      </div>
    </div>
    <FolderTree
      v-if="node.children.length && !folders.isCollapsed(node.id)"
      :nodes="node.children"
      :level="props.level + 1"
      @navigate="emit('navigate', $event)"
    />
  </template>
</template>

<style scoped>
.folder-item {
  user-select: none;
  -webkit-user-select: none;
}

.folder-item.dragging {
  opacity: 0.45;
}

.folder-item.drop-into {
  outline: 1px dashed var(--accent);
  outline-offset: -1px;
  background: color-mix(in srgb, var(--accent) 12%, transparent);
}

.folder-item.drop-before {
  box-shadow: inset 0 2px 0 0 var(--accent);
}

.folder-item.drop-after {
  box-shadow: inset 0 -2px 0 0 var(--accent);
}
</style>