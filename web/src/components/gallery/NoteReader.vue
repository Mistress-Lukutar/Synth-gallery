<script setup lang="ts">
/**
 * Note reader/editor — Vue port of gallery-notes.js NoteViewer: markdown
 * rendering (SynthMD pipeline) or highlighted code, EasyMDE/textarea editor
 * with save-on-exit, copy, and the cover-image picker modal.
 */
import EasyMDE from 'easymde'
import 'easymde/dist/easymde.min.css'
import { computed, nextTick, onBeforeUnmount, ref, watch } from 'vue'
import {
  fetchNoteText,
  getItemRecord,
  setNoteCover,
  updateNoteContent,
  type ItemRecord,
} from '../../api/endpoints/items'
import { getFolderContent } from '../../api/endpoints/folders'
import type { ItemCardItem } from '../../api/types'
import { useLightboxStore } from '../../stores/lightbox'
import {
  isMarkdownNote,
  noteExtension,
  noteLanguageFromName,
  parseNoteLinkHref,
  slugifyHeading,
} from '../../lib/noteHelpers'
import { enhanceMarkdown, renderMarkdown } from '../../lib/markdown'
import NoteCoverModal from './NoteCoverModal.vue'

const emit = defineEmits<{
  close: []
  navigate: [target: { folderId: string | null; photoId: string | null; fragment: string | null }]
  changed: []
}>()

const lightbox = useLightboxStore()

const record = ref<ItemRecord | null>(null)
const text = ref('')
const loading = ref(false)
const loadError = ref('')
const editMode = ref(false)
const editorDirty = ref(false)
const coverPickerOpen = ref(false)
const contentRef = ref<HTMLElement | null>(null)
const mdTextarea = ref<HTMLTextAreaElement | null>(null)
const plainText = ref('')
let easyMde: EasyMDE | null = null

const isMarkdown = computed(() => (record.value ? isMarkdownNote(record.value) : false))
const ext = computed(() => (record.value ? noteExtension(record.value) : ''))
const title = computed(() => record.value?.title || record.value?.original_name || 'Note')
const canEdit = computed(() => record.value?.can_edit !== false)
const language = computed(() =>
  noteLanguageFromName(record.value?.original_name || record.value?.title),
)

watch(
  () => lightbox.current,
  (card) => {
    if (!card || card.type !== 'item') return
    void loadNote(card.id)
  },
  { immediate: true },
)

async function loadNote(itemId: string): Promise<void> {
  loading.value = true
  loadError.value = ''
  editMode.value = false
  editorDirty.value = false
  destroyEditor()
  try {
    const [rec, body] = await Promise.all([getItemRecord(itemId), fetchNoteText(itemId)])
    if (lightbox.current?.id !== itemId) return // navigated away meanwhile
    record.value = rec
    text.value = body
    plainText.value = body
    loading.value = false // mount the content div before rendering into it
    await nextTick()
    renderReadingView()
  } catch (e) {
    loadError.value = e instanceof Error ? e.message : 'Failed to load note'
    loading.value = false
  }
}

// --- Reading view ----------------------------------------------------------

function assignHeadingIds(container: HTMLElement): void {
  const used = new Map<string, number>()
  container.querySelectorAll('h1, h2, h3, h4, h5, h6').forEach((h) => {
    let slug = slugifyHeading(h.textContent)
    if (!slug) slug = 'section'
    const seen = used.get(slug) || 0
    used.set(slug, seen + 1)
    h.id = seen > 0 ? `${slug}-${seen}` : slug
  })
}

function prepareNoteLinks(container: HTMLElement): void {
  const base = (window as unknown as { __SYNTH_BASE_URL__?: string }).__SYNTH_BASE_URL__ || ''
  const prefix = base ? `/${base}` : ''
  container.querySelectorAll('a[href]').forEach((a) => {
    const href = a.getAttribute('href') || ''
    if (href.startsWith('/?') || href.startsWith('/#') || href === '/') {
      a.setAttribute('href', prefix + href)
    }
  })
}

function renderReadingView(): void {
  const content = contentRef.value
  if (!content || !record.value) return
  if (isMarkdown.value) {
    content.classList.add('markdown-preview', 'note-markdown-wrap')
    content.innerHTML = renderMarkdown(text.value)
    enhanceMarkdown(content, { hljs: true, math: true, copyButtons: true })
    assignHeadingIds(content)
    prepareNoteLinks(content)
  } else {
    content.classList.remove('markdown-preview', 'note-markdown-wrap')
    content.innerHTML =
      `<pre class="note-code"><code class="language-${language.value}"></code></pre>`
    const codeEl = content.querySelector('code')
    if (codeEl) codeEl.textContent = text.value
  }
}

function onContentClick(event: MouseEvent): void {
  const anchor = (event.target as HTMLElement).closest('a[href]')
  if (!anchor) return
  const base = (window as unknown as { __SYNTH_BASE_URL__?: string }).__SYNTH_BASE_URL__ || ''
  const link = parseNoteLinkHref(
    anchor.getAttribute('href'),
    base,
    window.location.origin,
  )
  if (link.type === 'external') return
  event.preventDefault()
  if (link.type === 'fragment') {
    scrollToFragment(link.fragment)
    return
  }
  emit('navigate', { folderId: link.folderId, photoId: link.photoId, fragment: link.fragment })
}

function scrollToFragment(fragment: string | null): void {
  if (!fragment) return
  const content = contentRef.value
  if (!content) return
  let target: Element | null = null
  try {
    target = content.querySelector(`[id="${CSS.escape(fragment)}"]`)
  } catch {
    return
  }
  if (!target) return
  target.scrollIntoView({ block: 'start', behavior: 'smooth' })
}

// --- Editor ----------------------------------------------------------------

function enterEditor(): void {
  if (!canEdit.value || editMode.value) return
  editMode.value = true
  editorDirty.value = false
  plainText.value = text.value
  void nextTick(() => {
    if (isMarkdown.value && mdTextarea.value) {
      easyMde = new EasyMDE({
        element: mdTextarea.value,
        autofocus: true,
        spellChecker: false,
        autoDownloadFontAwesome: false,
        toolbar: [
          'bold', 'italic', 'heading', '|',
          'code', 'quote', 'unordered-list', 'ordered-list', '|',
          'link', 'image', '|',
          'preview', 'side-by-side', 'fullscreen',
        ],
        status: false,
        initialValue: text.value,
      })
      easyMde.codemirror.on('change', () => {
        editorDirty.value = true
      })
    }
  })
}

function getEditorValue(): string {
  if (easyMde) return easyMde.value()
  return plainText.value
}

function destroyEditor(): void {
  if (easyMde) {
    try {
      easyMde.toTextArea()
    } catch {
      // Instance already detached.
    }
    easyMde = null
  }
}

function cancelEdit(): void {
  if (editorDirty.value && !window.confirm('Discard unsaved changes?')) return
  editMode.value = false
  editorDirty.value = false
  destroyEditor()
  void nextTick(renderReadingView)
}

async function saveContent(value: string): Promise<boolean> {
  if (!record.value) return false
  try {
    await updateNoteContent(record.value.id, value)
    text.value = value
    emit('changed')
    return true
  } catch (e) {
    window.alert(`Save failed: ${e instanceof Error ? e.message : e}`)
    return false
  }
}

async function exitEditor(save = true): Promise<void> {
  if (!editMode.value) return
  const value = getEditorValue()
  const changed = save && value !== text.value
  editMode.value = false
  editorDirty.value = false
  destroyEditor()
  if (changed) await saveContent(value)
  await nextTick()
  renderReadingView()
}

/** Called by the lightbox before closing: leaving the editor saves. */
async function saveIfEditing(): Promise<void> {
  if (!editMode.value) return
  const value = getEditorValue()
  const changed = value !== text.value
  editMode.value = false
  editorDirty.value = false
  destroyEditor()
  if (changed && record.value) void saveContent(value)
}

async function copyText(): Promise<void> {
  try {
    await navigator.clipboard.writeText(text.value)
  } catch {
    // Clipboard denied — same silent fallback as legacy.
  }
}

// --- Cover picker ----------------------------------------------------------

const coverImages = ref<{ id: string; name: string }[]>([])
const currentCover = ref<string | null>(null)

async function openCoverPicker(): Promise<void> {
  if (!record.value) return
  coverPickerOpen.value = true
  coverImages.value = []
  try {
    const rec = await getItemRecord(record.value.id)
    currentCover.value = rec.cover_item_id || null
    const data = await getFolderContent(rec.folder_id, true)
    coverImages.value = data.items
      .filter(
        (it): it is ItemCardItem =>
          it.type === 'item' && it.item_type === 'media' && it.media_type === 'image',
      )
      .map((it) => ({ id: it.id, name: it.title || it.original_name || '' }))
  } catch {
    coverImages.value = []
  }
}

function closeCoverPicker(): void {
  coverPickerOpen.value = false
}

async function applyCover(coverItemId: string | null): Promise<void> {
  if (!record.value) return
  try {
    await setNoteCover(record.value.id, coverItemId)
    currentCover.value = coverItemId
    emit('changed')
    closeCoverPicker()
  } catch (e) {
    window.alert(`Failed to update cover: ${e instanceof Error ? e.message : e}`)
  }
}

onBeforeUnmount(destroyEditor)

defineExpose({ saveIfEditing })
</script>

<template>
  <div class="note-reader" id="note-reader">
    <div class="note-reader-toolbar">
      <div class="note-reader-title">
        <span class="note-reader-name" :title="title">{{ title }}</span>
        <span class="note-format-badge">{{ ext }}</span>
      </div>
      <div class="note-reader-actions">
        <button
          v-if="!editMode"
          class="note-tool-btn"
          title="Set cover image"
          aria-label="Set cover image"
          type="button"
          @click="openCoverPicker"
        >
          <svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2"><rect x="3" y="3" width="18" height="18" rx="2"/><circle cx="8.5" cy="8.5" r="1.5"/><path d="M21 15l-5-5L5 21"/></svg>
        </button>
        <button
          v-if="!editMode"
          class="note-tool-btn"
          title="Copy text"
          aria-label="Copy text"
          type="button"
          @click="copyText"
        >
          <svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2"><rect x="9" y="9" width="13" height="13" rx="2"/><path d="M5 15H4a2 2 0 0 1-2-2V4a2 2 0 0 1 2-2h9a2 2 0 0 1 2 2v1"/></svg>
        </button>
        <button
          v-if="canEdit && !editMode"
          class="note-tool-btn"
          title="Edit"
          aria-label="Edit"
          type="button"
          @click="enterEditor"
        >
          <svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2"><path d="M11 4H4a2 2 0 0 0-2 2v14a2 2 0 0 0 2 2h14a2 2 0 0 0 2-2v-7"/><path d="M18.5 2.5a2.121 2.121 0 0 1 3 3L12 15l-4 1 1-4 9.5-9.5z"/></svg>
        </button>
        <button
          class="note-tool-btn note-tool-close"
          title="Close (Esc)"
          aria-label="Close"
          type="button"
          @click="emit('close')"
        >
          <svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2"><path d="M18 6 6 18"/><path d="M6 6l12 12"/></svg>
        </button>
      </div>
    </div>

    <div class="note-reader-body" id="note-reader-body">
      <p v-if="loading">Loading…</p>
      <p v-else-if="loadError" class="note-load-error">{{ loadError }}</p>

      <div v-else-if="editMode" class="note-editor">
        <div class="note-editor-header">
          <span class="note-editor-hint">Changes are saved when you leave the editor</span>
          <div class="note-editor-buttons">
            <button type="button" class="btn btn-secondary" @click="cancelEdit">Cancel</button>
            <button type="button" class="btn" @click="exitEditor(true)">Done</button>
          </div>
        </div>
        <div class="note-editor-body">
          <textarea v-if="isMarkdown" ref="mdTextarea" id="note-md-editor"></textarea>
          <textarea
            v-else
            class="note-code-editor"
            v-model="plainText"
            spellcheck="false"
            @input="editorDirty = true"
          ></textarea>
        </div>
      </div>

      <div
        v-else
        ref="contentRef"
        class="note-reader-content"
        id="note-reader-content"
        @click="onContentClick"
      ></div>
    </div>
  </div>

  <NoteCoverModal
    :open="coverPickerOpen"
    :images="coverImages"
    :current-cover="currentCover"
    @close="closeCoverPicker"
    @select="(id) => applyCover(id)"
    @remove="applyCover(null)"
  />
</template>

<style scoped>
.note-load-error {
  color: #ef4444;
  padding: 1rem;
}
</style>