<script setup lang="ts">
/**
 * Download modal — Vue port of gallery-download.js: format/quality selection
 * and batch-download dispatch (streaming ZIP or single file from the server).
 */
import { computed, ref } from 'vue'
import { batchDownload, type DownloadOptions } from '../../api/endpoints/uploads'
import { useBackStack } from '../../composables/useBackStack'
import { useGalleryStore } from '../../stores/gallery'

const props = defineProps<{ open: boolean; singleItemId?: string | null }>()
const emit = defineEmits<{ close: []; downloaded: [] }>()

const gallery = useGalleryStore()

const format = ref<DownloadOptions['format']>('original')
const embedMetadata = ref(true)
const downloading = ref(false)
const error = ref('')

// Single-item mode (lightbox Shift+D) downloads just that item.
const canDownload = computed(
  () => (props.singleItemId ? true : gallery.hasSelection) && !downloading.value,
)
const downloadCount = computed(() => (props.singleItemId ? 1 : gallery.selectionCount))

function close(): void {
  if (downloading.value) return
  error.value = ''
  emit('close')
}

useBackStack(computed(() => props.open), 'download-modal', close)

async function download(): Promise<void> {
  if (!canDownload.value) return
  downloading.value = true
  error.value = ''
  try {
    const options: DownloadOptions = { format: format.value, embed_metadata: embedMetadata.value }
    const { blob, filename } = await batchDownload(
      props.singleItemId ? [props.singleItemId] : [...gallery.selectedItems],
      props.singleItemId ? [] : [...gallery.selectedAlbums.keys()],
      options,
    )
    const url = URL.createObjectURL(blob)
    const anchor = document.createElement('a')
    anchor.href = url
    anchor.download = filename
    anchor.click()
    URL.revokeObjectURL(url)
    if (!props.singleItemId) gallery.clearSelection()
    emit('downloaded')
    close()
  } catch (e) {
    error.value = e instanceof Error ? e.message : 'Download failed'
  } finally {
    downloading.value = false
  }
}
</script>

<template>
  <div v-if="open" class="modal">
    <div class="modal-content">
      <span class="close" @click="close">&times;</span>
      <h2>Download {{ downloadCount }} item(s)</h2>

      <div v-if="error" class="error-message">{{ error }}</div>

      <div id="download-summary" class="download-summary">
        {{ downloadCount }} item(s) selected
      </div>

      <div class="form-group">
        <label>Format</label>
        <div class="download-formats">
          <label><input v-model="format" type="radio" value="original" /> Original</label>
          <label><input v-model="format" type="radio" value="jxl" /> JXL</label>
          <label><input v-model="format" type="radio" value="jpeg" /> JPEG</label>
          <label><input v-model="format" type="radio" value="png" /> PNG</label>
          <label><input v-model="format" type="radio" value="webp" /> WebP</label>
        </div>
      </div>

      <div class="form-group">
        <label class="checkbox-label">
          <input id="download-embed-metadata" v-model="embedMetadata" type="checkbox" />
          <span class="checkmark"></span>
          Embed metadata
        </label>
      </div>

      <div class="modal-actions">
        <button type="button" class="btn btn-secondary" @click="close">Cancel</button>
        <button
          id="download-confirm-btn"
          type="button"
          class="btn"
          :disabled="!canDownload"
          @click="download"
        >
          {{ downloading ? 'Downloading...' : 'Download' }}
        </button>
      </div>
    </div>
  </div>
</template>

<style scoped>
.download-summary {
  color: var(--text-secondary);
  font-size: 0.9rem;
  margin-bottom: 1rem;
}

.download-formats {
  display: flex;
  flex-wrap: wrap;
  gap: 0.75rem;
}

.download-formats label {
  display: flex;
  align-items: center;
  gap: 0.35rem;
  font-size: 0.9rem;
  cursor: pointer;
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