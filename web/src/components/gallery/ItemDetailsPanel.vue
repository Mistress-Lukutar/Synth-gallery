<script setup lang="ts">
/**
 * Unified item details panel — Vue port of the gallery-tags.js panel:
 * title/description (EasyMDE in edit mode), tag chips with add/remove and
 * PMI suggestions, metadata grid and detail rows.
 */
import { computed, nextTick, onBeforeUnmount, ref, watch } from 'vue'
import EasyMDE from 'easymde'
import 'easymde/dist/easymde.min.css'
import { apiGet, apiSend } from '../../api/client'
import {
  addItemTag,
  getItemTagSuggestions,
  getItemTags,
  normalizeItemTags,
  removeItemTag,
} from '../../api/endpoints/tags'
import type { Tag } from '../../api/types'
import { useBackStack } from '../../composables/useBackStack'
import {
  copyText,
  formatMetadataValue,
  removeMetadataChunk,
  upsertMetadataChunk,
  writeMetadataDragData,
} from '../../lib/metadataCards'
import { useLightboxStore } from '../../stores/lightbox'
import { useUiStore } from '../../stores/ui'
import { renderMarkdown } from '../../lib/markdown'
import TagChip from '../common/TagChip.vue'
import { updateItemMetadata } from '../../api/endpoints/items'
import MetadataEditModal from './MetadataEditModal.vue'

/** Rich item record from GET /api/items/{id}/metadata. */
interface MetadataRecord {
  id: string
  title: string | null
  description?: string | null
  original_name: string | null
  content_type: string | null
  width?: number | null
  height?: number | null
  duration?: number | null
  file_size?: number | null
  uploaded_at: string | null
  updated_at?: string | null
  taken_at?: string | null
  /** Item metadata blocks; the API field keeps its historical name. */
  png_text_chunks?: Record<string, string> | null
  /** Edit-mode toggle for the header and the metadata cards (legacy itemCanEdit). */
  can_edit?: boolean
  [key: string]: unknown
}

const lightbox = useLightboxStore()
const ui = useUiStore()

// Back stack: Escape / the mobile back button close the panel on top of the
// lightbox first (legacy BackButtonManager 'item-details' registration);
// without it a back press took the whole lightbox down.
useBackStack(
  computed(() => lightbox.detailsOpen),
  'item-details',
  () => {
    lightbox.detailsOpen = false
  },
)

const item = ref<MetadataRecord | null>(null)
const tags = ref<Tag[]>([])
const suggestions = ref<Tag[]>([])
const metadataChunks = ref<Record<string, string>>({})
const editMode = ref(false)
const draftTitle = ref('')
const draftDescription = ref('')
const tagQuery = ref('')
const tagMatches = ref<Tag[]>([])
const saving = ref(false)

const descriptionTextarea = ref<HTMLTextAreaElement | null>(null)
let editor: EasyMDE | null = null

const currentId = computed(() => lightbox.current?.id ?? null)

// Edit permission carried by the metadata record (legacy window.itemCanEdit).
const canEdit = computed(() => item.value?.can_edit !== false)

// The description preview renders markdown (renderMarkdown sanitises via
// DOMPurify), like the note reader — v-text showed the raw source.
const descriptionHtml = computed(() => renderMarkdown(draftDescription.value))

// Metadata cards: `value` is the whitespace-collapsed display text, `raw` is
// the stored value — copy and drag must carry the raw text, not the display.
const metadataEntries = computed(() =>
  Object.entries(metadataChunks.value).map(([key, value]) => ({
    key,
    value: formatMetadataValue(value),
    raw: value,
  })),
)
interface MetadataCardEntry {
  key: string
  value: string
  raw: string
}
const copiedKey = ref<string | null>(null)
let copiedTimer: ReturnType<typeof setTimeout> | undefined
let dragJustStarted = false

function onCardDragStart(entry: MetadataCardEntry, event: DragEvent): void {
  if (editMode.value) return
  dragJustStarted = true
  if (event.dataTransfer) writeMetadataDragData(event.dataTransfer, entry.key, entry.raw)
}

function onCardDragEnd(): void {
  setTimeout(() => {
    dragJustStarted = false
  }, 50)
}

async function onCardClick(entry: MetadataCardEntry): Promise<void> {
  if (editMode.value || dragJustStarted) return
  const ok = await copyText(entry.raw)
  if (ok) {
    copiedKey.value = entry.key
    clearTimeout(copiedTimer)
    copiedTimer = setTimeout(() => {
      copiedKey.value = null
    }, 1200)
  } else {
    window.prompt('Copy value manually:', entry.value)
  }
}

// Edit-mode metadata block modal (legacy openPngTextModal / savePngTextChunk
// / deletePngTextChunk). The PUT re-sends the whole chunk map.
const chunkModal = ref<{ mode: 'create' | 'edit'; key: string; value: string } | null>(null)
const savingChunks = ref(false)

function openChunkModal(key: string | null): void {
  chunkModal.value =
    key === null
      ? { mode: 'create', key: '', value: '' }
      : { mode: 'edit', key, value: metadataChunks.value[key] ?? '' }
}

async function saveChunk(key: string, value: string): Promise<void> {
  if (!currentId.value || savingChunks.value) return
  const originalKey = chunkModal.value?.mode === 'edit' ? chunkModal.value.key : null
  savingChunks.value = true
  try {
    await updateItemMetadata(currentId.value, {
      png_text_chunks: upsertMetadataChunk(metadataChunks.value, originalKey, key, value),
    })
    chunkModal.value = null
    await load()
  } catch {
    ui.showToast('Failed to save metadata block', true)
  } finally {
    savingChunks.value = false
  }
}

async function deleteChunk(key: string): Promise<void> {
  if (!currentId.value) return
  if (!window.confirm(`Delete metadata block "${key}"?`)) return
  try {
    await updateItemMetadata(currentId.value, {
      png_text_chunks: removeMetadataChunk(metadataChunks.value, key),
    })
    await load()
  } catch {
    ui.showToast('Failed to delete metadata block', true)
  }
}

let loadGen = 0

async function load(): Promise<void> {
  const id = currentId.value
  if (!id) return
  const gen = ++loadGen
  // Switching items must never inherit stale card state.
  dragJustStarted = false
  clearTimeout(copiedTimer)
  copiedKey.value = null
  // Suggestions are edit-mode-only UI — they load lazily on enterEditMode
  // instead of adding a third request to every panel open.
  const [details, tagData] = await Promise.all([
    apiGet<MetadataRecord>(`/api/items/${id}/metadata`),
    getItemTags(id),
  ])
  // A newer navigation may have started while we were in flight; only the
  // latest generation may write into the panel.
  if (gen !== loadGen) return
  item.value = details
  // Read-only items must never sit in edit mode (legacy itemCanEdit gating).
  if (details.can_edit === false) exitEditMode(false)
  tags.value = tagData.tags
  metadataChunks.value = details.png_text_chunks ?? {}
  draftTitle.value = details.title ?? ''
  draftDescription.value = details.description ?? ''
}

/** PMI suggestions — only rendered while the panel is in edit mode. */
async function loadSuggestions(): Promise<void> {
  const id = currentId.value
  if (!id) return
  const gen = loadGen
  const sugg = await getItemTagSuggestions(id)
  if (gen !== loadGen) return
  suggestions.value = sugg.tags ?? []
}

// Load only while the panel is actually open: fast lightbox navigation must
// not fire metadata/tags/suggestions per step behind a closed panel.
watch(currentId, () => {
  if (lightbox.detailsOpen) void load()
})
watch(
  () => lightbox.detailsOpen,
  (open) => {
    if (open) {
      void load()
    } else {
      exitEditMode(false)
    }
  },
)

function enterEditMode(): void {
  editMode.value = true
  // Suggestions render only in edit mode — fetch them here, not on open.
  void loadSuggestions()
  // EasyMDE mounts on the description textarea once rendered.
  setTimeout(() => {
    if (descriptionTextarea.value && !editor) {
      editor = new EasyMDE({
        element: descriptionTextarea.value,
        initialValue: draftDescription.value,
        spellChecker: false,
        autoDownloadFontAwesome: false,
        toolbar: ['bold', 'italic', 'link', 'preview'],
      })
    }
  }, 0)
}

function exitEditMode(save: boolean): void {
  if (editor) {
    draftDescription.value = editor.value()
    editor.toTextArea()
    editor = null
  }
  if (save && currentId.value) void saveDetails()
  editMode.value = false
}

async function saveDetails(): Promise<void> {
  if (!currentId.value || saving.value) return
  saving.value = true
  try {
    await apiSend(`/api/items/${currentId.value}/metadata`, 'PUT', {
      title: draftTitle.value,
      description: draftDescription.value,
    })
    await load()
  } finally {
    saving.value = false
  }
}

// The mutation responses already carry the refreshed tag set (explicit +
// implied), so a tag click is one request, not mutation + full panel reload.
// Suggestions only need a refetch while edit mode shows them.
async function addTagById(tagId: number): Promise<void> {
  if (!currentId.value) return
  const res = await addItemTag(currentId.value, tagId)
  tags.value = normalizeItemTags(res.tags?.all_tags)
  if (editMode.value) void loadSuggestions()
}

async function removeTag(tagId: number): Promise<void> {
  if (!currentId.value) return
  const res = await removeItemTag(currentId.value, tagId)
  tags.value = normalizeItemTags(res.tags?.all_tags)
  if (editMode.value) void loadSuggestions()
}

// Tag autocomplete: search the dictionary while typing.
let searchTimer: ReturnType<typeof setTimeout> | undefined
const tagSuggestIndex = ref(-1)
const suggestList = ref<HTMLElement | null>(null)
watch(tagQuery, (query) => {
  clearTimeout(searchTimer)
  tagSuggestIndex.value = -1
  if (!query.trim()) {
    tagMatches.value = []
    return
  }
  searchTimer = setTimeout(async () => {
    const { searchTags } = await import('../../api/endpoints/search')
    const data = await searchTags(query.trim(), 10)
    tagMatches.value = data.tags
  }, 200)
})

/** Keep the keyboard-highlighted option inside the scrollable dropdown. */
function scrollSuggestIntoView(): void {
  nextTick(() => {
    const el = suggestList.value?.children[tagSuggestIndex.value] as HTMLElement | undefined
    el?.scrollIntoView({ block: 'nearest' })
  })
}

// Arrow keys walk the dropdown, Enter applies the highlighted tag — or the
// first match when the query was typed without any arrow press.
function onTagSearchKeydown(event: KeyboardEvent): void {
  if (!tagMatches.value.length) return
  if (event.key === 'ArrowDown') {
    event.preventDefault()
    tagSuggestIndex.value = Math.min(tagSuggestIndex.value + 1, tagMatches.value.length - 1)
    scrollSuggestIntoView()
  } else if (event.key === 'ArrowUp') {
    event.preventDefault()
    tagSuggestIndex.value = Math.max(tagSuggestIndex.value - 1, 0)
    scrollSuggestIntoView()
  } else if (event.key === 'Enter') {
    event.preventDefault()
    const idx = tagSuggestIndex.value >= 0 ? tagSuggestIndex.value : 0
    void pickTag(tagMatches.value[idx])
  }
}

async function pickTag(tag: Tag): Promise<void> {
  tagQuery.value = ''
  tagMatches.value = []
  tagSuggestIndex.value = -1
  await addTagById(tag.id)
}

function formatBytes(bytes: number | null | undefined): string {
  if (!bytes) return '-'
  const units = ['B', 'KB', 'MB', 'GB']
  let value = bytes
  let unit = 0
  while (value >= 1024 && unit < units.length - 1) {
    value /= 1024
    unit += 1
  }
  return `${value.toFixed(unit === 0 ? 0 : 1)} ${units[unit]}`
}

function formatDate(value: string | null | undefined): string {
  if (!value) return '-'
  const date = new Date(value.replace(' ', 'T'))
  return Number.isNaN(date.getTime()) ? '-' : date.toLocaleString()
}

function tagColor(tag: Tag): string {
  return (tag.category_color as string | undefined) || '#6b7280'
}

onBeforeUnmount(() => {
  if (editor) editor.toTextArea()
})
</script>

<template>
  <!-- Always mounted inside the lightbox; the legacy `.open` class slides it
       in from the right (right: -420px -> 0), so v-if alone never revealed it. -->
  <div
    v-if="item"
    id="item-details-panel"
    class="item-details-panel"
    :class="{ open: lightbox.detailsOpen }"
  >
    <div class="item-details-header">
      <h3>Details</h3>
      <button
        v-if="canEdit"
        type="button"
        class="edit-mode-toggle"
        :title="editMode ? 'Save' : 'Edit'"
        @click="editMode ? exitEditMode(true) : enterEditMode()"
      >
        <svg
          v-if="!editMode"
          viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" width="16" height="16"
        >
          <path d="M17 3a2.828 2.828 0 1 1 4 4L7.5 20.5 2 22l1.5-5.5L17 3z" />
        </svg>
        <svg
          v-else
          viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" width="16" height="16"
        >
          <polyline points="20 6 9 17 4 12" />
        </svg>
      </button>
      <button class="btn-close item-details-close" type="button" @click="lightbox.detailsOpen = false">
        &times;
      </button>
    </div>

    <div class="item-details-body">
      <div class="metadata-section">
        <div class="metadata-editable">
          <div class="field-group">
            <label for="item-title">Title</label>
            <input
              id="item-title"
              v-model="draftTitle"
              type="text"
              placeholder="Add a title..."
              :disabled="!editMode"
              @change="editMode && saveDetails()"
            />
          </div>

          <div class="field-group">
            <label>Description</label>
            <div class="description-editor-wrapper">
              <textarea
                v-show="editMode"
                ref="descriptionTextarea"
                placeholder="Add a description..."
              ></textarea>
              <div
                v-if="!editMode && draftDescription"
                class="markdown-preview"
                v-html="descriptionHtml"
              ></div>
              <div v-else-if="!editMode" class="markdown-preview hidden"></div>
            </div>
          </div>
        </div>
      </div>

      <div class="tags-section-panel">
        <div class="field-group">
          <label>Tags</label>
          <div class="current-tags-section">
            <div id="current-tags-container" class="selected-tags-container">
              <span v-if="!tags.length" class="no-tags-hint">
                {{ editMode ? 'No tags selected. Search to add tags.' : 'No tags selected' }}
              </span>
              <TagChip
                v-for="tag in tags"
                :key="tag.id"
                :design="tag.is_explicit === false ? 'implied' : 'chip'"
                :name="tag.name"
                :color="tagColor(tag)"
                :count="tag.is_explicit === false ? null : tag.usage_count || 0"
                :title="tag.is_explicit === false ? 'Automatically added via implication' : undefined"
                :removable="editMode && tag.is_explicit !== false"
                @remove="removeTag(tag.id)"
              />
            </div>
          </div>
        </div>

        <div v-if="editMode" class="tag-search-container">
          <input
            v-model="tagQuery"
            type="text"
            class="tag-add-input"
            placeholder="Add tags..."
            @keydown="onTagSearchKeydown"
          />
          <div v-if="tagMatches.length" ref="suggestList" class="suggestions">
            <TagChip
              v-for="(tag, i) in tagMatches"
              :key="tag.id"
              :class="{ 'tag-suggest-active': i === tagSuggestIndex }"
              design="option"
              :name="tag.name"
              :color="tagColor(tag)"
              :count="tag.count || tag.usage_count || 0"
              clickable
              @click="pickTag(tag)"
            />
          </div>
        </div>

        <div v-if="editMode && suggestions.length" id="related-tags-container" class="related-tags-container">
          <TagChip
            v-for="tag in suggestions.slice(0, 8)"
            :key="tag.id"
            design="implied"
            :name="tag.name"
            :color="tagColor(tag)"
            title="Suggested tag"
            clickable
            @click="addTagById(tag.id)"
          />
        </div>
      </div>

      <div class="metadata-cards-section">
        <div class="field-group">
          <label>Metadata</label>
          <div class="metadata-grid" :class="{ hidden: !editMode && !metadataEntries.length }">
            <div
              v-for="entry in metadataEntries"
              :key="entry.key"
              class="metadata-card"
              :class="{ copied: copiedKey === entry.key }"
              :draggable="!editMode"
              :data-key="entry.key"
              :data-value="entry.raw"
              :title="`${entry.key}: ${entry.value}`"
              @dragstart="onCardDragStart(entry, $event)"
              @dragend="onCardDragEnd"
              @click="onCardClick(entry)"
            >
              <div class="metadata-card-header">
                <span class="metadata-card-key">{{ entry.key }}</span>
                <div v-if="editMode" class="metadata-card-actions">
                  <button
                    class="metadata-card-action"
                    type="button"
                    title="Edit"
                    tabindex="-1"
                    @click.stop="openChunkModal(entry.key)"
                  >
                    <svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" width="12" height="12">
                      <path d="M17 3a2.828 2.828 0 1 1 4 4L7.5 20.5 2 22l1.5-5.5L17 3z" />
                    </svg>
                  </button>
                  <button
                    class="metadata-card-action delete"
                    type="button"
                    title="Delete"
                    tabindex="-1"
                    @click.stop="deleteChunk(entry.key)"
                  >
                    <svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" width="12" height="12">
                      <polyline points="3 6 5 6 21 6" />
                      <path d="M19 6v14a2 2 0 0 1-2 2H7a2 2 0 0 1-2-2V6m3 0V4a2 2 0 0 1 2-2h4a2 2 0 0 1 2 2v2" />
                    </svg>
                  </button>
                </div>
                <button v-else class="metadata-card-copy" type="button" title="Copy value" tabindex="-1">
                  <svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" width="12" height="12">
                    <rect x="9" y="9" width="13" height="13" rx="2" ry="2"></rect>
                    <path d="M5 15H4a2 2 0 0 1-2-2V4a2 2 0 0 1 2-2h9a2 2 0 0 1 2 2v1"></path>
                  </svg>
                </button>
              </div>
              <div class="metadata-card-value">{{ entry.value }}</div>
            </div>
            <div
              v-if="editMode"
              class="metadata-card metadata-add-card"
              title="Add metadata block"
              @click="openChunkModal(null)"
            >
              <div class="metadata-add-card-content">
                <span class="metadata-add-icon">+</span>
                <span class="metadata-add-label">Add metadata</span>
              </div>
            </div>
          </div>
        </div>

        <div class="detail-row">
          <span class="detail-label">Filename</span>
          <span class="detail-value">{{ item.original_name || '-' }}</span>
        </div>
        <div class="detail-row">
          <span class="detail-label">Type</span>
          <span class="detail-value">{{ item.content_type || '-' }}</span>
        </div>
        <div class="detail-row">
          <span class="detail-label">Size</span>
          <span class="detail-value">{{ formatBytes(item.file_size) }}</span>
        </div>
        <div v-if="item.width && item.height" class="detail-row">
          <span class="detail-label">Dimensions</span>
          <span class="detail-value">{{ item.width }} × {{ item.height }}</span>
        </div>
        <!-- (dimensions/size rows read the rich metadata record above) -->
        <div v-if="item.duration" class="detail-row">
          <span class="detail-label">Duration</span>
          <span class="detail-value">{{ Math.round(item.duration) }}s</span>
        </div>
        <div class="detail-row">
          <span class="detail-label">Uploaded</span>
          <span class="detail-value">{{ formatDate(item.uploaded_at) }}</span>
        </div>
        <div class="detail-row">
          <span class="detail-label">Modified</span>
          <span class="detail-value">{{ formatDate(item.updated_at) }}</span>
        </div>
        <div class="detail-row">
          <span class="detail-label">Date Taken</span>
          <span class="detail-value">{{ formatDate(item.taken_at) }}</span>
        </div>
      </div>
    </div>
  </div>

  <MetadataEditModal
    :open="chunkModal !== null"
    :mode="chunkModal?.mode ?? 'create'"
    :initial-key="chunkModal?.key ?? ''"
    :initial-value="chunkModal?.value ?? ''"
    :saving="savingChunks"
    @close="chunkModal = null"
    @save="saveChunk"
  />
</template>

<style scoped>
.tag-add-input {
  width: 100%;
  padding: 0.5rem 0.75rem;
  background: var(--bg);
  border: 1px solid var(--border);
  border-radius: 8px;
  color: var(--text);
  font-size: 0.9rem;
}

.tag-add-input:focus {
  outline: none;
  border-color: var(--accent);
}

/* Current tags render as compact inline chips that wrap with a gap, like the
   suggested chips — the global .selected-tags-container stacks them. */
#current-tags-container {
  flex-direction: row;
  flex-wrap: wrap;
  gap: 6px;
}

/* Suggested chips wrap in a row with the same gap as the current-tag group —
   the global .related-tags-container only carries the top margin. */
#related-tags-container {
  display: flex;
  flex-direction: row;
  flex-wrap: wrap;
  gap: 6px;
}

/* Keyboard-highlighted search option mirrors the hover state. */
.suggestions :deep(.tag-suggest-active) {
  background: var(--bg);
  border-left-color: var(--tag-color);
}
</style>