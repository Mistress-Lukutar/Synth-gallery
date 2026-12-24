<script setup lang="ts">
/**
 * Upload modal — Vue port of upload.js: file picker + drag&drop, upload-as-
 * album, folder (webkitdirectory) mode, progress bar and cancel.
 */
import { computed, onBeforeUnmount, ref } from 'vue'
import { deleteItem } from '../../api/endpoints/items'
import { uploadAlbum, uploadBulk, uploadFiles } from '../../api/endpoints/uploads'
import { useBackStack } from '../../composables/useBackStack'

const props = defineProps<{ open: boolean; folderId: string | null }>()
const emit = defineEmits<{ close: []; uploaded: [] }>()

// JXL sliders only render when the server transcodes uploads (legacy flag).
const useJxl = window.__SYNTH_USE_JXL__ === true
const jxlQuality = ref(95)
const jxlEffort = ref(7)
const qualityLabel = computed(() => (jxlQuality.value === 100 ? 'Lossless' : String(jxlQuality.value)))

const files = ref<File[]>([])
const folderPaths = ref<string[]>([])
const asAlbum = ref(false)
const albumName = ref('')
const uploading = ref(false)
const progress = ref(0)
const progressText = ref('')
const error = ref('')
/** Item ids that already landed — deleted when the upload is cancelled. */
const uploadedIds = ref<string[]>([])
let abortController: AbortController | null = null
/** True while a close aborted an in-flight submit (suppresses stale errors). */
let closeRequested = false

const fileInput = ref<HTMLInputElement | null>(null)
const folderInput = ref<HTMLInputElement | null>(null)

const canSubmit = computed(
  () => props.folderId != null && files.value.length > 0 && !uploading.value,
)

function onPick(event: Event): void {
  const input = event.target as HTMLInputElement
  if (input.files) addFiles([...input.files])
  input.value = ''
}

function addFiles(picked: File[]): void {
  const existing = new Set(files.value.map((f) => `${f.name}:${f.size}`))
  for (const file of picked) {
    if (!existing.has(`${file.name}:${file.size}`)) files.value.push(file)
  }
}

function onDrop(event: DragEvent): void {
  event.preventDefault()
  if (event.dataTransfer?.files) addFiles([...event.dataTransfer.files])
}

function removeFile(index: number): void {
  const [removed] = files.value.splice(index, 1)
  if (removed) revokePreview(removed)
}

// --- Selected-file previews (legacy upload-preview thumbnails) ------------

const previewCache = new Map<File, string>()

function previewUrl(file: File): string {
  let url = previewCache.get(file)
  if (!url) {
    url = URL.createObjectURL(file)
    previewCache.set(file, url)
  }
  return url
}

function revokePreview(file: File): void {
  const url = previewCache.get(file)
  if (url) {
    URL.revokeObjectURL(url)
    previewCache.delete(file)
  }
}

function isTextFile(file: File): boolean {
  return (
    file.type.startsWith('text/') ||
    /\.(txt|md|markdown|json|csv|ya?ml)$/i.test(file.name)
  )
}

function isVideoFile(file: File): boolean {
  return file.type.startsWith('video/')
}

function extOf(file: File): string {
  const parts = file.name.split('.')
  return parts.length > 1 ? parts[parts.length - 1].toLowerCase().slice(0, 8) : 'txt'
}

onBeforeUnmount(() => {
  for (const file of files.value) revokePreview(file)
})

function trackItem(item: { id?: string }): void {
  if (item.id) uploadedIds.value.push(item.id)
}

/** Delete every item that already landed (legacy cancel-cleanup). */
async function cleanupUploads(): Promise<void> {
  const ids = uploadedIds.value
  uploadedIds.value = []
  if (!ids.length) return
  progressText.value = 'Cleaning up...'
  for (const id of ids) {
    try {
      await deleteItem(id)
    } catch {
      // Best-effort, same as legacy: log and move on to the next id.
      console.error(`Failed to delete uploaded item ${id}`)
    }
  }
}

function clearFiles(): void {
  for (const file of files.value) revokePreview(file)
  files.value = []
}

function resetForm(): void {
  closeRequested = false
  clearFiles()
  folderPaths.value = []
  asAlbum.value = false
  albumName.value = ''
  error.value = ''
  uploadedIds.value = []
}

function close(): void {
  if (uploading.value) {
    // Legacy parity: closing aborts the in-flight upload and deletes
    // everything that already landed.
    closeRequested = true
    abortController?.abort()
    void cleanupUploads().finally(() => {
      resetForm()
      emit('close')
    })
    return
  }
  resetForm()
  emit('close')
}

useBackStack(computed(() => props.open), 'upload-modal', close)

async function submit(): Promise<void> {
  if (!props.folderId || !files.value.length || uploading.value) return
  uploading.value = true
  closeRequested = false
  error.value = ''
  progress.value = 0
  uploadedIds.value = []
  abortController = new AbortController()
  const totalBytes = files.value.reduce((sum, f) => sum + f.size, 0)
  let doneBytes = 0
  const onProgress = (loaded: number): void => {
    progress.value = Math.min(99, Math.round(((doneBytes + loaded) / totalBytes) * 100))
    progressText.value = `Uploading... ${progress.value}%`
  }
  try {
    const jxl = { quality: jxlQuality.value, effort: jxlEffort.value }
    if (asAlbum.value) {
      await uploadAlbum(
        props.folderId,
        albumName.value.trim() || files.value[0].name.replace(/\.[^.]+$/, ''),
        files.value,
        onProgress,
        abortController.signal,
        jxl,
        trackItem,
      )
    } else if (folderPaths.value.length) {
      await uploadBulk(
        props.folderId,
        files.value,
        folderPaths.value,
        onProgress,
        abortController.signal,
        jxl,
        trackItem,
      )
    } else {
      await uploadFiles(
        props.folderId,
        files.value,
        onProgress,
        abortController.signal,
        jxl,
        trackItem,
      )
    }
    // Success: the items stay — never clean them up on close.
    uploadedIds.value = []
    progress.value = 100
    emit('uploaded')
    close()
  } catch (e) {
    if (closeRequested) return // close() already cleaned up and is closing
    if ((e as DOMException)?.name === 'AbortError') {
      // Cancel: remove whatever already landed, then offer a retry.
      await cleanupUploads()
      error.value = 'Upload cancelled'
    } else {
      error.value = e instanceof Error ? e.message : 'Upload failed'
    }
  } finally {
    uploading.value = false
    abortController = null
    doneBytes = 0
  }
}

function cancel(): void {
  abortController?.abort()
}

function onFolderPick(event: Event): void {
  const input = event.target as HTMLInputElement
  if (input.files) {
    addFiles([...input.files])
    folderPaths.value = [...input.files].map((f) => f.webkitRelativePath || f.name)
  }
  input.value = ''
}
</script>

<template>
  <div v-if="open" class="modal">
    <div class="modal-content">
      <span class="close" @click="close">&times;</span>
      <h2>Upload</h2>

      <div v-if="error" class="error-message">{{ error }}</div>

      <div
        id="drop-zone"
        class="drop-zone"
        @dragover.prevent
        @drop="onDrop"
        @click="fileInput?.click()"
      >
        <p id="files-drop-text">Drop files here or click to browse</p>
      </div>

      <div class="upload-actions-row">
        <button type="button" class="btn btn-secondary btn-small" @click="fileInput?.click()">
          Add files
        </button>
        <button type="button" class="btn btn-secondary btn-small" @click="folderInput?.click()">
          Add folder
        </button>
      </div>
      <input
        ref="fileInput"
        type="file"
        multiple
        hidden
        accept="image/*,video/*,text/*"
        @change="onPick"
      />
      <input
        ref="folderInput"
        type="file"
        hidden
        webkitdirectory
        @change="onFolderPick"
      />

      <div v-if="files.length" class="upload-preview">
        <p class="upload-preview-count">
          {{ files.length }} file(s) selected
          <button type="button" class="btn btn-secondary btn-small" @click="clearFiles">
            Clear
          </button>
        </p>
        <ul class="upload-file-list">
          <li v-for="(file, index) in files" :key="`${file.name}-${index}`">
            {{ file.name }}
            <button type="button" @click="removeFile(index)">×</button>
          </li>
        </ul>
      </div>

      <div v-if="files.length" id="upload-preview-container" class="upload-preview-container">
        <div id="upload-preview" class="upload-preview">
          <div
            v-for="(file, index) in files"
            :key="`preview-${file.name}-${index}`"
            class="preview-item"
          >
            <img
              v-if="!isVideoFile(file) && !isTextFile(file)"
              class="preview-thumb"
              :src="previewUrl(file)"
              :title="file.name"
            />
            <video
              v-else-if="isVideoFile(file)"
              class="preview-thumb"
              :src="previewUrl(file)"
              muted
              preload="metadata"
            ></video>
            <div v-else class="preview-thumb note-preview-tile" :title="file.name">
              <svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.5" width="32" height="32">
                <path d="M14 2H6a2 2 0 0 0-2 2v16a2 2 0 0 0 2 2h12a2 2 0 0 0 2-2V8z" />
                <polyline points="14 2 14 8 20 8" />
                <line x1="16" y1="13" x2="8" y2="13" />
                <line x1="16" y1="17" x2="8" y2="17" />
              </svg>
              <span class="note-ext">{{ extOf(file) }}</span>
            </div>
          </div>
        </div>
      </div>

      <div class="upload-options">
        <div class="upload-option">
          <label class="checkbox-label">
            <input v-model="asAlbum" type="checkbox" />
            <span class="checkmark"></span>
            Upload as album
          </label>
        </div>

        <div v-if="useJxl" class="upload-option upload-jxl-option" id="upload-jxl-option">
          <div class="upload-jxl-field">
            <label for="upload-jxl-quality">
              Quality <span id="upload-jxl-quality-value">{{ qualityLabel }}</span>
            </label>
            <input
              id="upload-jxl-quality"
              v-model.number="jxlQuality"
              class="range-input"
              type="range"
              min="1"
              max="100"
            />
            <div class="upload-jxl-scale" aria-hidden="true">
              <span>min size</span><span>balanced</span><span>lossless</span>
            </div>
          </div>
          <div class="upload-jxl-field">
            <label for="upload-jxl-effort">
              Effort <span id="upload-jxl-effort-value">{{ jxlEffort }}</span>
            </label>
            <input
              id="upload-jxl-effort"
              v-model.number="jxlEffort"
              class="range-input"
              type="range"
              min="1"
              max="9"
            />
          </div>
        </div>
        <div v-if="asAlbum" class="form-group">
          <label for="album-name-input">Album name:</label>
          <input
            id="album-name-input"
            v-model="albumName"
            type="text"
            placeholder="My Album"
            autocomplete="off"
          />
        </div>
      </div>

      <div v-if="uploading" id="upload-progress" class="upload-progress">
        <div class="progress-bar"><div class="progress-fill" :style="{ width: `${progress}%` }"></div></div>
        <span class="progress-text">{{ progressText }}</span>
      </div>

      <div class="upload-actions">
        <button v-if="uploading" type="button" class="btn btn-secondary" @click="cancel">
          Cancel
        </button>
        <button
          v-else
          id="submit-upload-btn"
          type="button"
          class="btn"
          :disabled="!canSubmit"
          @click="submit"
        >
          Upload
        </button>
      </div>
    </div>
  </div>
</template>

<style scoped>
.upload-actions-row {
  display: flex;
  gap: 0.5rem;
  margin: 0.75rem 0;
}

.upload-file-list {
  list-style: none;
  max-height: 140px;
  overflow-y: auto;
  font-size: 0.85rem;
  color: var(--text-secondary);
}

.upload-file-list li {
  display: flex;
  justify-content: space-between;
  gap: 0.5rem;
  padding: 0.15rem 0;
}

.upload-file-list button {
  background: none;
  border: none;
  color: var(--text-muted);
  cursor: pointer;
}

.upload-preview-count {
  display: flex;
  align-items: center;
  gap: 0.75rem;
  font-size: 0.9rem;
  margin-bottom: 0.5rem;
}

.btn-small {
  padding: 0.3rem 0.7rem;
  font-size: 0.8rem;
}

.error-message {
  background: rgba(239, 68, 68, 0.1);
  border: 1px solid rgba(239, 68, 68, 0.3);
  color: #ef4444;
  padding: 0.75rem 1rem;
  border-radius: 8px;
  margin-bottom: 1rem;
  font-size: 0.9rem;
}
</style>