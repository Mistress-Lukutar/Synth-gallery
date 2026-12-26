<script setup lang="ts">
/**
 * Recursive sidebar folder tree (legacy folder-tree-utils.js rendering) with
 * pointer-based drag & drop: drag a folder onto another to re-parent it, or
 * onto a row edge to reorder among its siblings.
 *
 * Mouse: the drag activates after DRAG_THRESHOLD px of movement. Touch: a
 * finger is also how the tree scrolls, so the drag arms only after a hold
 * (TOUCH_DRAG_HOLD_MS) — a scroll or a tap never moves a folder — and a
 * cancelled pointer stream (the browser took the gesture) drops the drag.
 * A drag only counts when the pointer left its own row.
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
const TOUCH_DRAG_HOLD_MS = 400

type DropZone = 'into' | 'before' | 'after'
interface DragState {
  id: string
  targetId: string | null
  zone: DropZone | 'root' | 'none'
}
interface PressInfo {
  id: string
  x: number
  y: number
  touch: boolean
}

const drag = ref<DragState | null>(null)
let pressInfo: PressInfo | null = null
let holdTimer: ReturnType<typeof setTimeout> | undefined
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

/** While a touch drag is armed, the page must not scroll under the finger. */
function preventScroll(event: TouchEvent): void {
  if (drag.value) event.preventDefault()
}

function onContextMenu(event: MouseEvent): void {
  // The long-press that arms a touch drag would open the selection menu.
  if (drag.value || pressInfo?.touch) event.preventDefault()
}

function onPointerDown(node: FolderTreeNode, event: PointerEvent): void {
  if (event.button !== 0) return
  // Stop the browser starting a text selection under the pointer; the row is
  // a drag handle, not selectable text.
  event.preventDefault()
  // A second pointer cancels whatever the first one was doing.
  stopTracking()
  drag.value = null
  const touch = event.pointerType === 'touch'
  pressInfo = { id: node.id, x: event.clientX, y: event.clientY, touch }
  if (touch) {
    holdTimer = setTimeout(() => {
      if (pressInfo?.touch) beginDrag(pressInfo)
    }, TOUCH_DRAG_HOLD_MS)
  }
  window.addEventListener('pointermove', onPointerMove)
  window.addEventListener('pointerup', onPointerUp)
  window.addEventListener('pointercancel', onPointerCancel)
}

function onPointerMove(event: PointerEvent): void {
  if (!pressInfo || drag.value) return
  const dx = event.clientX - pressInfo.x
  const dy = event.clientY - pressInfo.y
  if (dx * dx + dy * dy < DRAG_THRESHOLD * DRAG_THRESHOLD) return
  if (pressInfo.touch) {
    // Moved before the hold: a scroll or a tap, never a drag.
    stopTracking()
    return
  }
  beginDrag(pressInfo)
}

function beginDrag(press: PressInfo): void {
  clearTimeout(holdTimer)
  // This gesture is a drag, not a click: the row's click must not navigate.
  suppressClick = true
  drag.value = { id: press.id, targetId: null, zone: 'none' }
  window.addEventListener('pointermove', trackDropTarget)
  window.addEventListener('pointerup', finishDrag)
  window.addEventListener('pointercancel', onPointerCancel)
  window.removeEventListener('pointermove', onPointerMove)
  window.removeEventListener('pointerup', onPointerUp)
}

function trackDropTarget(event: PointerEvent): void {
  const el = document.elementFromPoint(event.clientX, event.clientY)
  const row = el?.closest?.('[data-folder-id]') as HTMLElement | null
  const sidebar = el?.closest?.('.sidebar') ?? null
  const source = row && row.getAttribute('data-folder-id') === drag.value?.id
  if (row && !source) {
    const rect = row.getBoundingClientRect()
    drag.value = {
      id: drag.value!.id,
      targetId: row.getAttribute('data-folder-id'),
      zone: zoneOf(rect, event.clientY - rect.top),
    }
    return
  }
  // Outside any row: the sidebar shell means root level; anything else
  // cancels the drop. Still on its own row: nothing to do yet.
  if (source) {
    drag.value = { id: drag.value!.id, targetId: null, zone: 'none' }
    return
  }
  if (sidebar) {
    drag.value = { id: drag.value!.id, targetId: null, zone: 'root' }
    return
  }
  drag.value = { id: drag.value!.id, targetId: null, zone: 'none' }
}

async function finishDrag(): Promise<void> {
  window.removeEventListener('pointermove', trackDropTarget)
  window.removeEventListener('pointerup', finishDrag)
  window.removeEventListener('pointercancel', onPointerCancel)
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
  clearTimeout(holdTimer)
  pressInfo = null
  window.removeEventListener('pointermove', onPointerMove)
  window.removeEventListener('pointerup', onPointerUp)
  window.removeEventListener('pointercancel', onPointerCancel)
  window.removeEventListener('pointermove', trackDropTarget)
  window.removeEventListener('pointerup', finishDrag)
}

/** The browser took the gesture (scroll, system interrupt): drop the drag. */
function onPointerCancel(): void {
  stopTracking()
  drag.value = null
  setTimeout(() => {
    suppressClick = false
  }, 0)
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
        @touchmove="preventScroll"
        @contextmenu="onContextMenu"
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
  /* No iOS selection callout on the long-press that arms a touch drag. */
  -webkit-touch-callout: none;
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