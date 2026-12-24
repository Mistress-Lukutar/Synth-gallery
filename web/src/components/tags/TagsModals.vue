<script setup lang="ts">
/**
 * Tags view admin modals — Vue port of #categories-modal / #new-tag-modal /
 * #remap-tag-modal from gallery.html + tags-page.js handlers.
 */
import { ref, watch } from 'vue'
import {
  createCategory,
  createTag,
  deleteCategory,
  remapTag,
  replaceTag,
  updateCategory,
  type TagCategory,
  type TagListItem,
} from '../../api/endpoints/tagsAdmin'
import { searchTags } from '../../api/endpoints/search'
import { useTagsStore } from '../../stores/tags'
import { useUiStore } from '../../stores/ui'

const props = defineProps<{
  categoriesOpen: boolean
  newTagOpen: boolean
  remap: { tagId: number; mode: 'remap' | 'replace'; name: string } | null
  categories: TagCategory[]
}>()
const emit = defineEmits<{
  'close-categories': []
  'close-new-tag': []
  'close-remap': []
  created: [tagId?: number]
  remapped: []
  'categories-changed': []
}>()

const ui = useUiStore()
const tagsStore = useTagsStore()

// --- Categories modal ---
const catName = ref('')
const catColor = ref('#888888')
// Editable mirror of the category prop; resyncs whenever the prop changes.
const catRows = ref<{ id: number; name: string; color: string }[]>([])

watch(
  () => props.categories,
  (cats) => {
    catRows.value = cats.map((c) => ({ id: c.id, name: c.name, color: c.color }))
  },
  { immediate: true, deep: true },
)

async function onAddCategory(): Promise<void> {
  const name = catName.value.trim()
  if (!name) {
    ui.showToast('Category name is required', true)
    return
  }
  try {
    await createCategory(name, catColor.value)
    ui.showToast('Category created')
    catName.value = ''
    await tagsStore.loadCategories()
    emit('categories-changed')
  } catch (e) {
    ui.showToast(e instanceof Error ? e.message : 'Failed to create category', true)
  }
}

async function onUpdateCategory(row: { id: number; name: string; color: string }): Promise<void> {
  const name = row.name.trim()
  try {
    await updateCategory(row.id, { name, color: row.color })
    ui.showToast('Category updated')
    await tagsStore.loadCategories()
    emit('categories-changed')
  } catch (e) {
    ui.showToast(e instanceof Error ? e.message : 'Failed to update category', true)
  }
}

async function onDeleteCategory(row: { id: number; name: string }): Promise<void> {
  if (!window.confirm(`Delete "${row.name}"?\n\nYou can only delete empty categories.`)) return
  try {
    await deleteCategory(row.id)
    ui.showToast('Category deleted')
    await tagsStore.loadCategories()
    emit('categories-changed')
  } catch (e) {
    ui.showToast(e instanceof Error ? e.message : 'Failed to delete category', true)
  }
}

// --- New tag modal ---
const newTagName = ref('')
const newTagCategory = ref<number | ''>('')

watch(
  () => props.newTagOpen,
  (open) => {
    if (open) {
      newTagName.value = ''
      newTagCategory.value = props.categories[0]?.id ?? ''
    }
  },
)

async function onCreateTag(): Promise<void> {
  const name = newTagName.value.trim()
  if (!name) {
    ui.showToast('Name is required', true)
    return
  }
  if (newTagCategory.value === '') return
  try {
    const data = await createTag(name, Number(newTagCategory.value))
    ui.showToast('Tag created')
    emit('created', data.tag?.id)
  } catch (e) {
    ui.showToast(e instanceof Error ? e.message : 'Failed to create tag', true)
  }
}

// --- Remap modal ---
const remapQuery = ref('')
const remapResults = ref<TagListItem[]>([])
const remapTarget = ref<TagListItem | null>(null)
let remapTimer: ReturnType<typeof setTimeout> | undefined

watch(
  () => props.remap,
  (remap) => {
    if (remap) {
      remapQuery.value = ''
      remapResults.value = []
      remapTarget.value = null
    }
  },
)

watch(remapQuery, (query) => {
  clearTimeout(remapTimer)
  if (!query || query.length < 2 || remapTarget.value) {
    remapResults.value = []
    return
  }
  remapTimer = setTimeout(async () => {
    try {
      const data = await searchTags(query, 50)
      remapResults.value = data.tags.filter((t) => t.id !== props.remap?.tagId)
    } catch {
      remapResults.value = []
    }
  }, 200)
})

async function onConfirmRemap(): Promise<void> {
  const remap = props.remap
  if (!remap || !remapTarget.value) return
  const isReplace = remap.mode === 'replace'
  const name = remap.name
  const targetName = remapTarget.value.name
  const msg = isReplace
    ? `Replace "${name}" with "${targetName}" on all items?`
    : `Delete "${name}" and remap all its items to "${targetName}"?`
  if (!window.confirm(msg)) return
  try {
    if (isReplace) await replaceTag(remap.tagId, remapTarget.value.id)
    else await remapTag(remap.tagId, remapTarget.value.id)
    ui.showToast(isReplace ? 'Tag replaced' : 'Tag remapped')
    emit('close-remap')
    emit('remapped')
  } catch (e) {
    ui.showToast(e instanceof Error ? e.message : 'Failed to remap tag', true)
  }
}
</script>

<template>
  <!-- Categories -->
  <div v-if="categoriesOpen" class="modal-overlay open" @click.self="emit('close-categories')">
    <div class="modal-box" style="max-width: 480px">
      <h2>Categories</h2>
      <div id="categories-list" style="margin-bottom: 1rem">
        <p v-if="!catRows.length" style="color: var(--text-muted); font-size: 0.875rem">No categories</p>
        <div v-for="row in catRows" :key="row.id" class="cat-row" :data-cat-id="row.id">
          <input v-model="row.color" type="color" @change="onUpdateCategory(row)" />
          <input v-model="row.name" type="text" class="cat-name-input" @change="onUpdateCategory(row)" />
          <button class="btn btn-small btn-danger" type="button" @click="onDeleteCategory(row)">Delete</button>
        </div>
      </div>
      <div style="display: flex; gap: 0.5rem; align-items: center; margin-bottom: 1rem">
        <input v-model="catName" type="text" placeholder="Name" style="flex: 1" />
        <input
          v-model="catColor"
          type="color"
          value="#888888"
          style="width: 48px; height: 32px; padding: 0; border: none; background: none; cursor: pointer"
        />
        <button class="btn btn-small" type="button" @click="onAddCategory">Add</button>
      </div>
      <div class="form-actions">
        <button class="btn btn-secondary" type="button" @click="emit('close-categories')">Close</button>
      </div>
    </div>
  </div>

  <!-- New tag -->
  <div v-if="newTagOpen" class="modal-overlay open" @click.self="emit('close-new-tag')">
    <div class="modal-box">
      <h2>Create Tag</h2>
      <div class="form-group">
        <label>Name</label>
        <input v-model="newTagName" type="text" placeholder="e.g. silver_fox" />
      </div>
      <div class="form-group">
        <label>Category</label>
        <select v-model="newTagCategory">
          <option v-for="c in categories" :key="c.id" :value="c.id">{{ c.name }}</option>
        </select>
      </div>
      <div class="form-actions">
        <button class="btn btn-secondary" type="button" @click="emit('close-new-tag')">Cancel</button>
        <button class="btn" type="button" @click="onCreateTag">Create</button>
      </div>
    </div>
  </div>

  <!-- Remap / replace -->
  <div v-if="remap" class="modal-overlay open" @click.self="emit('close-remap')">
    <div class="modal-box">
      <h2>{{ remap.mode === 'replace' ? 'Remap Tag' : 'Delete & Remap Tag' }}</h2>
      <p style="font-size: 0.8125rem; color: var(--text-muted); margin: 0 0 0.75rem 0">
        {{
          remap.mode === 'replace'
            ? 'The selected tag will be replaced with the target tag on all items. The original tag will remain.'
            : 'The selected tag will be deleted and replaced with the target tag on all items.'
        }}
      </p>
      <div class="form-group">
        <label>Target Tag</label>
        <input v-model="remapQuery" type="text" placeholder="Search for a tag..." autocomplete="off" />
      </div>
      <div v-if="remapTarget" style="font-size: 0.8125rem; margin-bottom: 0.75rem">
        Selected: <strong>{{ remapTarget.name }}</strong>
      </div>
      <div
        v-else
        style="display: flex; flex-wrap: wrap; gap: 0.25rem; margin-bottom: 0.75rem; max-height: 200px; overflow-y: auto"
      >
        <span v-if="remapQuery.length >= 2 && !remapResults.length" style="font-size: 0.75rem; color: var(--text-muted)">
          No matches
        </span>
        <button
          v-for="t in remapResults"
          :key="t.id"
          class="btn btn-small btn-secondary"
          style="margin: 0.125rem"
          type="button"
          @click="remapTarget = t"
        >
          <span :style="{ color: t.category_color || '#888' }">●</span>
          {{ t.name }}
        </button>
      </div>
      <div class="form-actions">
        <button class="btn btn-secondary" type="button" @click="emit('close-remap')">Cancel</button>
        <button
          id="remap-tag-confirm"
          class="btn btn-danger"
          type="button"
          :disabled="!remapTarget"
          @click="onConfirmRemap"
        >
          {{ remap.mode === 'replace' ? 'Remap' : 'Delete & Remap' }}
        </button>
      </div>
    </div>
  </div>
</template>