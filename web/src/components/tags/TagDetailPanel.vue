<script setup lang="ts">
/**
 * Tag detail panel — Vue port of the #detail-panel rendering in
 * tags-page.js: properties (admin), markdown description with EasyMDE edit
 * mode, implications (add/remove), implied-by, related chips and the admin
 * delete/remap actions.
 */
import EasyMDE from 'easymde'
import 'easymde/dist/easymde.min.css'
import { computed, nextTick, onBeforeUnmount, ref, watch } from 'vue'
import {
  addImplication,
  deleteTag,
  removeImplication,
  updateTag,
  type TagCategory,
  type TagListItem,
} from '../../api/endpoints/tagsAdmin'
import { searchTags } from '../../api/endpoints/search'
import { enhanceMarkdown, renderMarkdown } from '../../lib/markdown'
import { parseTagLinkHref, parseTagPageHref, preprocessTagLinks } from '../../lib/tagLinks'
import { useUiStore } from '../../stores/ui'
import type { TagDetailBundle } from '../../stores/tags'

const props = defineProps<{
  detail: TagDetailBundle | null
  categories: TagCategory[]
  isAdmin: boolean
}>()
const emit = defineEmits<{
  select: [tagId: number]
  'navigate-tag': [name: string]
  'open-remap': [tagId: number, mode: 'remap' | 'replace']
  refresh: []
}>()

const ui = useUiStore()

const tag = computed(() => props.detail?.tag ?? null)
const implies = computed(() => props.detail?.implications.implies ?? [])
const impliedBy = computed(() => props.detail?.implications.implied_by ?? [])
const related = computed(() => props.detail?.relatedTags ?? [])

// --- Properties form (admin) ---
const editName = ref('')
const editCategoryId = ref<number | ''>('')
watch(
  tag,
  (t) => {
    if (!t) return
    editName.value = t.name
    editCategoryId.value = t.category_id ?? ''
  },
  { immediate: true },
)

async function saveEdit(): Promise<void> {
  if (!tag.value) return
  const name = editName.value.trim()
  const categoryId = Number(editCategoryId.value)
  try {
    await updateTag(tag.value.id, { name, category_id: categoryId })
    ui.showToast('Tag updated')
    emit('refresh')
    emit('select', tag.value.id)
  } catch (e) {
    ui.showToast(e instanceof Error ? e.message : 'Failed to update tag', true)
  }
}

// --- Description (admin: preview + EasyMDE edit toggle) ---
const descMode = ref<'preview' | 'edit'>('preview')
const descEditorText = ref('')
const descTextarea = ref<HTMLTextAreaElement | null>(null)
const descPreviewRef = ref<HTMLElement | null>(null)
let descEditor: EasyMDE | null = null

const descPreviewHtml = computed(() => {
  const source = descMode.value === 'edit' ? descEditorText.value : tag.value?.description || ''
  if (!source || !source.trim()) return ''
  return renderMarkdown(source, { preprocess: (t) => (preprocessTagLinks(t) as string) })
})

watch(
  tag,
  (t) => {
    descMode.value = 'preview'
    descEditorText.value = t?.description || ''
    destroyDescEditor()
  },
  { immediate: true },
)

function destroyDescEditor(): void {
  if (descEditor) {
    try {
      descEditor.toTextArea()
    } catch {
      // Already detached.
    }
    descEditor = null
  }
}

function toggleDescMode(): void {
  if (descMode.value === 'preview') {
    descMode.value = 'edit'
    void nextTick(() => {
      if (!descTextarea.value) return
      descEditor = new EasyMDE({
        element: descTextarea.value,
        autofocus: false,
        spellChecker: false,
        autoDownloadFontAwesome: false,
        toolbar: [
          'bold', 'italic', 'heading', '|',
          'code', 'quote', 'unordered-list', 'ordered-list', '|',
          'link', 'image',
        ],
        status: false,
        minHeight: '80px',
        maxHeight: '200px',
        placeholder: 'Enter tag description...',
        initialValue: descEditorText.value,
      })
      descEditor.codemirror.on('change', () => {
        descEditorText.value = descEditor!.value()
      })
    })
  } else {
    descEditorText.value = descEditor ? descEditor.value() : descEditorText.value
    destroyDescEditor()
    descMode.value = 'preview'
  }
}

async function saveDescription(): Promise<void> {
  if (!tag.value) return
  const desc = descEditor ? descEditor.value() : descEditorText.value
  try {
    await updateTag(tag.value.id, { description: desc })
    ui.showToast('Description saved')
    emit('select', tag.value.id)
  } catch (e) {
    ui.showToast(e instanceof Error ? e.message : 'Failed to save description', true)
  }
}

// --- Wiki links inside rendered descriptions ---
const panelRef = ref<HTMLElement | null>(null)

watch(descPreviewHtml, () => {
  void nextTick(() => {
    const el = descPreviewRef.value
    if (!el) return
    enhanceMarkdown(el, { math: true, copyButtons: true })
    el.querySelectorAll('a[href]').forEach((a) => {
      const href = a.getAttribute('href') || ''
      let name = parseTagLinkHref(href)
      if (!name && !/^https?:\/\//i.test(href)) name = parseTagPageHref(href)
      if (name) {
        a.classList.add('tag-link')
        ;(a as HTMLAnchorElement).dataset.tagName = name
      }
    })
  })
})

function onPanelClick(event: MouseEvent): void {
  const link = (event.target as HTMLElement).closest('a.tag-link')
  if (!link) return
  event.preventDefault()
  const name = (link as HTMLElement).dataset.tagName
  if (name) emit('navigate-tag', name)
}

// --- Implication search (admin) ---
const impliesSearch = ref('')
const impliesResults = ref<TagListItem[]>([])
let impliesTimer: ReturnType<typeof setTimeout> | undefined

watch(impliesSearch, (query) => {
  clearTimeout(impliesTimer)
  if (!query || query.length < 2) {
    impliesResults.value = []
    return
  }
  impliesTimer = setTimeout(async () => {
    try {
      const data = await searchTags(query, 50)
      impliesResults.value = data.tags
    } catch {
      impliesResults.value = []
    }
  }, 200)
})

async function pickImplication(targetId: number): Promise<void> {
  impliesSearch.value = ''
  impliesResults.value = []
  await addImplicationFrom(targetId)
}

async function addImplicationFrom(impliesTagId: number): Promise<void> {
  if (!tag.value) return
  try {
    await addImplication(tag.value.id, impliesTagId)
    ui.showToast('Implication added')
    emit('select', tag.value.id)
    emit('refresh')
  } catch (e) {
    ui.showToast(e instanceof Error ? e.message : 'Failed to add implication', true)
  }
}

async function removeImp(fromId: number, toId: number): Promise<void> {
  try {
    await removeImplication(fromId, toId)
    ui.showToast('Implication removed')
    if (tag.value) emit('select', tag.value.id)
    emit('refresh')
  } catch (e) {
    ui.showToast(e instanceof Error ? e.message : 'Failed to remove implication', true)
  }
}

async function onDeleteTag(): Promise<void> {
  if (!tag.value) return
  if (!window.confirm(`Delete "${tag.value.name}"?\n\nThis will remove the tag from all items.`)) return
  try {
    await deleteTag(tag.value.id)
    ui.showToast('Tag deleted')
    emit('refresh')
  } catch (e) {
    ui.showToast(e instanceof Error ? e.message : 'Failed to delete tag', true)
  }
}

onBeforeUnmount(destroyDescEditor)
</script>

<template>
  <aside
    id="detail-panel"
    ref="panelRef"
    class="detail-panel"
    :class="{ empty: !detail }"
    @click="onPanelClick"
  >
    <p v-if="!detail">Select a tag to view details</p>
    <template v-else>
      <div class="detail-header">
        <h2>{{ tag?.name }}</h2>
        <span class="tag-chip" :style="{ '--tag-color': tag?.category_color || '#888' }">
          {{ tag?.category_name || 'General' }}
        </span>
      </div>

      <div v-if="isAdmin" class="detail-section">
        <h3>Properties</h3>
        <div class="inline-form">
          <input v-model="editName" type="text" placeholder="Name" />
          <select v-model="editCategoryId">
            <option v-for="c in categories" :key="c.id" :value="c.id">{{ c.name }}</option>
          </select>
          <div class="form-actions">
            <button class="btn btn-small btn-secondary" type="button" @click="editName = tag?.name ?? ''; editCategoryId = tag?.category_id ?? ''">Cancel</button>
            <button class="btn btn-small" type="button" @click="saveEdit">Save</button>
          </div>
        </div>
      </div>

      <div class="detail-section">
        <h3>Description</h3>
        <template v-if="isAdmin">
          <div
            id="tag-desc-wrapper"
            class="description-editor-wrapper"
            :class="descMode === 'edit' ? 'edit-mode' : 'preview-mode'"
          >
            <textarea v-show="descMode === 'edit'" ref="descTextarea" style="display: none"></textarea>
            <div
              v-show="descMode === 'preview'"
              ref="descPreviewRef"
              class="markdown-preview"
              v-html="descPreviewHtml || '<em class=&quot;no-description&quot;>No description</em>'"
            ></div>
          </div>
          <div class="desc-toolbar" style="display: flex; gap: 0.5rem; justify-content: flex-end; margin-top: 0.5rem">
            <button id="tag-desc-toggle-btn" class="btn btn-small btn-secondary" type="button" @click="toggleDescMode">
              {{ descMode === 'edit' ? 'Preview' : 'Edit' }}
            </button>
            <button class="btn btn-small" type="button" @click="saveDescription">Save</button>
          </div>
        </template>
        <div
          v-else
          class="markdown-preview"
          v-html="descPreviewHtml || '<em class=&quot;no-description&quot; style=&quot;color:var(--text-muted)&quot;>No description</em>'"
        ></div>
      </div>

      <div class="detail-section">
        <h3>Implies ({{ implies.length }})</h3>
        <div class="impl-list">
          <div
            v-for="t in implies"
            :key="t.id"
            class="tag-list-item"
            :style="{ '--tag-color': t.category_color || '#888' }"
            @click="emit('select', t.id)"
          >
            <span class="tag-name">{{ t.name }}</span>
            <span v-if="isAdmin" class="tag-actions" @click.stop>
              <button title="Remove implication" type="button" @click="removeImp(tag!.id, t.id)">
                <svg width="12" height="12" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2"><line x1="18" y1="6" x2="6" y2="18"/><line x1="6" y1="6" x2="18" y2="18"/></svg>
              </button>
            </span>
          </div>
          <p v-if="!implies.length" style="font-size: 0.8125rem; color: var(--text-muted); margin: 0">
            No outgoing implications
          </p>
        </div>
        <template v-if="isAdmin">
          <div class="add-impl">
            <input
              id="implies-search"
              v-model="impliesSearch"
              type="text"
              placeholder="Add implication..."
              autocomplete="off"
            />
          </div>
          <div style="margin-top: 0.25rem">
            <button
              v-for="t in impliesResults"
              :key="t.id"
              class="btn btn-small btn-secondary"
              style="margin: 0.125rem"
              type="button"
              @click="pickImplication(t.id)"
            >
              <span :style="{ color: t.category_color || '#888' }">●</span>
              {{ t.name }}
            </button>
          </div>
        </template>
      </div>

      <div class="detail-section">
        <h3>Implied By ({{ impliedBy.length }})</h3>
        <div class="impl-list">
          <div
            v-for="t in impliedBy"
            :key="t.id"
            class="tag-list-item"
            :style="{ '--tag-color': t.category_color || '#888' }"
            @click="emit('select', t.id)"
          >
            <span class="tag-name">{{ t.name }}</span>
          </div>
          <p v-if="!impliedBy.length" style="font-size: 0.8125rem; color: var(--text-muted); margin: 0">
            No incoming implications
          </p>
        </div>
      </div>

      <div class="detail-section">
        <h3>Related Tags</h3>
        <div class="related-list">
          <span
            v-for="t in related"
            :key="t.id"
            class="related-chip"
            style="cursor: pointer"
            @click="emit('select', t.id)"
            >{{ t.name }}</span
          >
          <span v-if="!related.length" style="font-size: 0.8125rem; color: var(--text-muted)">No data yet</span>
        </div>
      </div>

      <div
        v-if="isAdmin"
        class="detail-section"
        style="margin-top: 1.5rem; padding-top: 1rem; border-top: 1px solid var(--border); display: flex; gap: 0.5rem; flex-wrap: wrap"
      >
        <button class="btn btn-small btn-danger" type="button" @click="onDeleteTag">Delete tag</button>
        <button class="btn btn-small btn-danger" type="button" @click="emit('open-remap', tag!.id, 'remap')">
          Delete &amp; Remap
        </button>
        <button class="btn btn-small btn-warning" type="button" @click="emit('open-remap', tag!.id, 'replace')">
          Remap
        </button>
      </div>
    </template>
  </aside>
</template>