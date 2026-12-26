<script setup lang="ts">
/**
 * Bulk tag-editing modal — Vue port of #bulk-tags-modal: chips with the
 * tags common to every selected item (bulk remove), a debounced tag
 * dictionary search and bulk add.
 *
 * Deliberate difference from legacy: the legacy modal used the tag-token
 * chips widget (tag-token-input.js), which was never ported to Vue — so
 * picking a suggestion applies immediately and Enter adds the typed name.
 */
import { computed, ref, watch } from 'vue'
import { ApiError } from '../../api/client'
import { bulkEditTags, getCommonTags, resolveTags } from '../../api/endpoints/tags'
import { searchTags } from '../../api/endpoints/search'
import type { Tag } from '../../api/types'
import { useBackStack } from '../../composables/useBackStack'
import { findTagByName, groupTagsByCategory } from '../../lib/bulkTags'
import { useUiStore } from '../../stores/ui'

const props = defineProps<{
  open: boolean
  itemIds: string[]
}>()
const emit = defineEmits<{ close: [] }>()

const ui = useUiStore()

const commonTags = ref<Tag[]>([])
const query = ref('')
const matches = ref<Tag[]>([])
const busy = ref(false)
const tagInputEl = ref<HTMLInputElement | null>(null)

useBackStack(computed(() => props.open), 'bulk-tags', () => emit('close'))

watch(
  () => props.open,
  async (open) => {
    if (!open) return
    query.value = ''
    matches.value = []
    if (props.itemIds.length === 0) {
      commonTags.value = []
      return
    }
    await loadCommonTags()
  },
)

async function loadCommonTags(): Promise<void> {
  try {
    const data = await getCommonTags(props.itemIds)
    commonTags.value = data.tags
  } catch {
    ui.showToast('Failed to load common tags', true)
  }
}

// Tag autocomplete: same debounced dictionary search as the details panel.
let searchTimer: ReturnType<typeof setTimeout> | undefined
watch(query, (q) => {
  clearTimeout(searchTimer)
  if (!q.trim()) {
    matches.value = []
    return
  }
  searchTimer = setTimeout(async () => {
    const data = await searchTags(q.trim(), 10)
    matches.value = data.tags
  }, 200)
})

function tagColor(tag: Tag): string {
  return tag.category_color || '#6b7280'
}

// Legacy grouped the common-tag chips by category and marked tags present on
// only some items (is_partial) with the implied style.
const commonGroups = computed(() => groupTagsByCategory(commonTags.value))

async function apply(add: number[], remove: number[]): Promise<void> {
  if (busy.value) return
  busy.value = true
  try {
    const result = await bulkEditTags(props.itemIds, add, remove)
    if (result.skipped > 0) {
      ui.showToast(`${result.skipped} item(s) skipped (no permission)`, true)
    }
    await loadCommonTags()
  } catch {
    ui.showToast(add.length > 0 ? 'Failed to apply tags' : 'Failed to remove tag', true)
  } finally {
    busy.value = false
  }
}

async function addTag(tag: Tag): Promise<void> {
  await apply([tag.id], [])
  query.value = ''
  matches.value = []
  tagInputEl.value?.focus()
}

function removeTag(tagId: number): void {
  void apply([], [tagId])
}

// Enter in the input: apply the typed tag (legacy confirmTagInput).
async function confirmInput(): Promise<void> {
  const name = query.value.trim()
  if (!name || busy.value) return

  const known = findTagByName(matches.value, name)
  if (known) {
    await addTag(known)
    return
  }
  try {
    const data = await searchTags(name, 10)
    const found = findTagByName(data.tags, name)
    if (found) {
      await addTag(found)
      return
    }
  } catch {
    // Search failed — fall through to the resolve flow, which re-resolves
    // the name server-side (existing tags resolve without create).
  }

  try {
    const data = await resolveTags([name], true)
    const result = data.results[0]
    if (!result) {
      ui.showToast('Failed to create tags', true)
      return
    }
    if (!result.valid) {
      ui.showToast(`Invalid tag name: "${name}"`, true)
      return
    }
    if (result.tag) {
      await addTag(result.tag)
      return
    }
    ui.showToast('Failed to create tags', true)
  } catch (e) {
    if (e instanceof ApiError && e.status === 403) {
      ui.showToast('Only admins can create new tags', true)
    } else {
      ui.showToast('Failed to create tags', true)
    }
  }
}
</script>

<template>
  <div v-if="open" id="bulk-tags-modal" class="modal" @click.self="emit('close')">
    <div class="modal-content" style="max-width: 480px;">
      <button class="btn-close" type="button" @click="emit('close')">&times;</button>
      <h2>Edit Tags (<span id="bulk-tag-count">{{ itemIds.length }}</span>)</h2>
      <div class="detail-section">
        <div id="bulk-common-tags" class="selected-tags-container">
          <span v-if="!commonTags.length" class="no-tags-hint">No common tags</span>
          <div v-for="group in commonGroups" :key="group.name" class="tag-group">
            <div class="tag-group-header" :style="{ '--tag-color': group.color }">{{ group.name }}</div>
            <div class="tags-list">
              <span
                v-for="tag in group.tags"
                :key="tag.id"
                class="tag-chip"
                :class="tag.is_partial ? 'tag-chip-implied' : 'tag-chip-editable'"
                :style="{ '--tag-color': group.color }"
                :title="tag.is_partial ? 'Present on some selected items' : undefined"
              >
                {{ tag.name }}
                <button class="tag-remove" type="button" title="Remove" @click="removeTag(tag.id)">&times;</button>
              </span>
            </div>
          </div>
        </div>
      </div>
      <div class="tag-search-container">
        <input
          id="bulk-tag-input"
          ref="tagInputEl"
          v-model="query"
          type="text"
          placeholder="Add tags..."
          autocomplete="off"
          :disabled="busy"
          @keydown.enter.prevent="confirmInput"
        />
      </div>
      <div id="bulk-tag-results" class="tag-tree-container">
        <template v-if="matches.length">
          <div class="search-results-header">{{ matches.length }} result{{ matches.length === 1 ? '' : 's' }}</div>
          <div
            v-for="(tag, index) in matches"
            :key="tag.id"
            class="search-result"
            :data-index="index"
            @click="addTag(tag)"
          >
            <div class="search-result-main">
              <span class="search-result-name" :style="{ '--tag-color': tagColor(tag) }">{{ tag.name }}</span>
              <span class="search-result-count">{{ tag.count || 0 }}</span>
            </div>
          </div>
        </template>
      </div>
      <div class="modal-actions">
        <button class="btn btn-secondary" type="button" @click="emit('close')">Close</button>
      </div>
    </div>
  </div>
</template>