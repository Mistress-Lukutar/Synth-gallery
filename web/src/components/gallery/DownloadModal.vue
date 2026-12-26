<script setup lang="ts">
/**
 * Download modal — per-content-kind conversion columns. The selection's
 * kind counts + format catalog come from /api/items/download-kinds; each
 * present kind (image / video / audio / note) draws one column with a
 * format dropdown and the settings that format provides. One column for
 * a single-kind selection, N columns for a mixed one.
 */
import { computed, ref, watch } from 'vue'
import { batchDownload, fetchDownloadKinds } from '../../api/endpoints/uploads'
import { useBackStack } from '../../composables/useBackStack'
import {
  KIND_LABELS,
  activeKinds,
  buildDownloadPayload,
  columnForFormat,
  formatsFor,
  initialColumn,
  type ColumnState,
  type ContentKind,
  type DownloadPlan,
  type FormatOption,
  type ParamSpec,
} from '../../lib/downloadConversion'
import { useGalleryStore } from '../../stores/gallery'

const props = defineProps<{ open: boolean; singleItemId?: string | null }>()
const emit = defineEmits<{ close: []; downloaded: [] }>()

const gallery = useGalleryStore()

const plan = ref<DownloadPlan | null>(null)
const columns = ref<Record<string, ColumnState>>({})
const embedMetadata = ref(true)
const loading = ref(false)
const downloading = ref(false)
const error = ref('')

// Single-item mode (lightbox Shift+D) downloads just that item.
const canDownload = computed(
  () =>
    (props.singleItemId ? true : gallery.hasSelection) &&
    !downloading.value &&
    !loading.value &&
    plan.value !== null,
)
const downloadCount = computed(() => (props.singleItemId ? 1 : gallery.selectionCount))
const kinds = computed<ContentKind[]>(() => (plan.value ? activeKinds(plan.value) : []))

function close(): void {
  if (downloading.value) return
  error.value = ''
  emit('close')
}

useBackStack(computed(() => props.open), 'download-modal', close)

watch(
  () => props.open,
  async (open) => {
    if (!open) return
    error.value = ''
    plan.value = null
    columns.value = {}
    loading.value = true
    try {
      const loaded = await fetchDownloadKinds(
        props.singleItemId ? [props.singleItemId] : [...gallery.selectedItems],
        props.singleItemId ? [] : [...gallery.selectedAlbums.keys()],
      )
      plan.value = loaded
      const next: Record<string, ColumnState> = {}
      for (const kind of activeKinds(loaded)) next[kind] = initialColumn()
      columns.value = next
    } catch (e) {
      error.value = e instanceof Error ? e.message : 'Failed to load conversion options'
    } finally {
      loading.value = false
    }
  },
  { immediate: true },
)

function optionFor(kind: ContentKind, format: string): FormatOption | undefined {
  return formatsFor(plan.value!, kind).find((f) => f.format === format)
}

function onFormatChange(kind: ContentKind, format: string): void {
  columns.value[kind] = columnForFormat(plan.value!, kind, format)
}

/** Range label: JXL quality 100 reads "Lossless" (upload-modal semantics). */
function paramDisplay(param: ParamSpec, value: unknown): string {
  if (param.name === 'jxl_quality' && Number(value) >= 100) return 'Lossless'
  return String(value)
}

async function download(): Promise<void> {
  if (!canDownload.value || !plan.value) return
  downloading.value = true
  error.value = ''
  try {
    const options = buildDownloadPayload(plan.value, columns.value, embedMetadata.value)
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
    <div class="modal-content" :class="{ 'download-modal-wide': kinds.length > 1 }">
      <span class="close" @click="close">&times;</span>
      <h2>Download {{ downloadCount }} item(s)</h2>

      <div v-if="error" class="error-message">{{ error }}</div>

      <div id="download-summary" class="download-summary">
        {{ downloadCount }} item(s) selected
      </div>

      <div v-if="loading" class="download-summary">Loading conversion options…</div>

      <div v-else-if="plan" class="download-columns">
        <section v-for="kind in kinds" :key="kind" class="download-column">
          <h3 class="download-column-title">
            {{ KIND_LABELS[kind] }}
            <span class="download-column-count">{{ plan.kinds[kind] }}</span>
          </h3>

          <template v-if="kind === 'note'">
            <p class="download-note">No conversion — notes download as stored.</p>
          </template>
          <template v-else>
            <div class="form-group">
              <label>Format</label>
              <select
                :value="columns[kind]?.format ?? 'original'"
                @change="onFormatChange(kind, ($event.target as HTMLSelectElement).value)"
              >
                <option
                  v-for="option in formatsFor(plan, kind)"
                  :key="option.format"
                  :value="option.format"
                >
                  {{ option.label }}
                </option>
              </select>
            </div>

            <div
              v-for="param in optionFor(kind, columns[kind]?.format ?? 'original')?.params ?? []"
              :key="param.name"
              class="form-group download-param"
            >
              <template v-if="param.type === 'range'">
                <label>
                  {{ param.label }}
                  <span class="download-param-value">
                    {{ paramDisplay(param, columns[kind]?.params[param.name]) }}
                  </span>
                </label>
                <input
                  v-model.number="columns[kind].params[param.name]"
                  class="range-input"
                  type="range"
                  :min="param.min ?? undefined"
                  :max="param.max ?? undefined"
                />
              </template>
              <label v-else-if="param.type === 'bool'" class="checkbox-label">
                <input v-model="columns[kind].params[param.name]" type="checkbox" />
                <span class="checkmark"></span>
                {{ param.label }}
              </label>
              <template v-else>
                <label>{{ param.label }}</label>
                <select v-model="columns[kind].params[param.name]">
                  <option
                    v-for="[value, label] in param.choices ?? []"
                    :key="value"
                    :value="value"
                  >
                    {{ label }}
                  </option>
                </select>
              </template>
            </div>
          </template>
        </section>
      </div>

      <div v-if="kinds.includes('image')" id="download-embed-wrap" class="form-group">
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

/* Mixed selections lay the kind columns out side by side. */
.download-columns {
  display: grid;
  grid-template-columns: repeat(auto-fit, minmax(220px, 1fr));
  gap: 1.25rem;
  margin-bottom: 1rem;
}

.download-column-title {
  display: flex;
  align-items: center;
  gap: 0.5rem;
  font-size: 0.95rem;
  margin: 0 0 0.75rem;
}

.download-column-count {
  color: var(--text-secondary);
  font-size: 0.8rem;
  font-weight: 400;
}

.download-param label {
  display: flex;
  justify-content: space-between;
  gap: 0.5rem;
}

.download-param-value {
  color: var(--text-secondary);
}

.download-note {
  color: var(--text-secondary);
  font-size: 0.85rem;
  margin: 0;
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

<style>
/* Unscoped: the wide variant overrides the global .modal-content width. */
.modal-content.download-modal-wide {
  max-width: 760px;
}
</style>