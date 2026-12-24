<script setup lang="ts">
/** Recursive sidebar folder tree (legacy folder-tree-utils.js rendering). */
import { useFoldersStore } from '../../stores/folders'
import type { FolderTreeNode } from '../../stores/folders'

defineProps<{ nodes: FolderTreeNode[]; level?: number }>()
const emit = defineEmits<{ navigate: [folderId: number] }>()

const folders = useFoldersStore()
</script>

<template>
  <template v-for="node in nodes" :key="node.id">
    <div class="folder-item-wrapper" :style="{ paddingLeft: `${(level ?? 0) * 16}px` }">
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
        :class="[folders.folderClass(node), { active: node.id === folders.activeFolderId }]"
        :data-folder-id="node.id"
        @click="emit('navigate', node.id)"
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
      :level="(level ?? 0) + 1"
      @navigate="emit('navigate', $event)"
    />
  </template>
</template>