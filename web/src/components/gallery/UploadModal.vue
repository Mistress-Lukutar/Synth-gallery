<script setup lang="ts">
/**
 * Upload modal — Vue port of upload.js: file picker + drag&drop, upload-as-
 * album, folder (webkitdirectory) mode, progress bar and cancel.
 */
import { computed, ref } from 'vue'
import { uploadAlbum, uploadBulk, uploadFiles } from '../../api/endpoints/uploads'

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
let abortController: AbortController | null = null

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
  files.value.splice(index, 1)
}

function close(): void {
  if (uploading.value) return
  files.value = []
  folderPaths.value = []
  asAlbum.value = false
  albumName.value = ''
  error.value = ''
  emit('close')
}

async function submit(): Promise<void> {
  if (!props.folderId || !files.value.length || uploading.value) return
  uploading.value = true
  error.value = ''
  progress.value = 0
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
      )
    } else if (folderPaths.value.length) {
      await uploadBulk(
        props.folderId,
        files.value,
        folderPaths.value,
        onProgress,
        abortController.signal,
        jxl,
      )
    } else {
      await uploadFiles(props.folderId, files.value, onProgress, abortController.signal, jxl)
    }
    progress.value = 100
    emit('uploaded')
    close()
  } catch (e) {
    if ((e as DOMException)?.name === 'AbortError') {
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
          <button type="button" class="btn btn-secondary btn-small" @click="files = []">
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