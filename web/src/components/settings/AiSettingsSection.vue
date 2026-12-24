<script setup lang="ts">
/**
 * AI Assistant settings section — Vue port of settings-ai.js: provider
 * cards with inline create/edit forms, fetch-models, and the default-model
 * chooser modal (grouped models, manual limits/reasoning, manual entry).
 */
import { computed, onMounted, reactive, ref } from 'vue'
import {
  createProvider,
  deleteProvider,
  fetchModels,
  getSettings,
  listProviders,
  saveModelLimits,
  saveModelReasoning,
  updateProvider,
  updateSettings,
  type AiModel,
  type AiProvider,
  type AiSettings,
} from '../../api/endpoints/aiSettings'
import { useUiStore } from '../../stores/ui'

const emit = defineEmits<{ 'settings-changed': [] }>()
const ui = useUiStore()

const PROTOCOLS = [
  { value: 'openai_compatible', label: 'OpenAI-compatible' },
  { value: 'anthropic', label: 'Anthropic' },
  { value: 'google_gemini', label: 'Google Gemini' },
]
const DEFAULT_BASE_URLS: Record<string, string> = {
  openai_compatible: 'https://api.openai.com/v1',
  anthropic: 'https://api.anthropic.com/v1',
  google_gemini: 'https://generativelanguage.googleapis.com/v1beta',
}
const REASONING_SUPPORT_OPTIONS = [
  { value: '', label: 'Auto (detect)' },
  { value: 'levels', label: 'Levels (reasoning_effort)' },
  { value: 'toggle', label: 'On/Off (thinking)' },
  { value: 'enable_toggle', label: 'On/Off (enable_thinking)' },
  { value: 'none', label: 'No control' },
]

function protocolLabel(protocol: string): string {
  return PROTOCOLS.find((p) => p.value === protocol)?.label ?? protocol ?? 'Unknown'
}

function formatTokens(n: number | null | undefined): string {
  if (!n) return ''
  const trim = (x: number): string => String(Math.round(x * 10) / 10)
  if (n >= 1_000_000) return `${trim(n / 1_000_000)}M`
  if (n >= 1_000) return `${trim(n / 1_000)}K`
  return String(n)
}

const providers = ref<AiProvider[]>([])
const settings = ref<AiSettings | null>(null)
const modelsCache = reactive<Record<number, AiModel[]>>({})
const editingProviderId = ref<'new' | number | null>(null)
const modelModalOpen = ref(false)
const editingLimits = ref<{ providerId: number; modelId: string } | null>(null)

// Provider form state (single form reused for new/edit).
const form = reactive({ label: '', protocol: 'openai_compatible', base_url: '', api_key: '' })
let baseUrlManual = false

const activeModelLabel = computed(() => {
  const s = settings.value
  if (!s?.active_provider_id || !s.active_model_id) return null
  return s.model_display_name || s.active_model_id
})

onMounted(() => {
  void load()
})

async function load(): Promise<void> {
  try {
    const [prov, set] = await Promise.all([listProviders(), getSettings()])
    providers.value = prov.providers
    settings.value = set.settings
  } catch (e) {
    ui.showToast(e instanceof Error ? e.message : 'Failed to load AI settings', true)
  }
}

function openNewForm(): void {
  editingProviderId.value = 'new'
  baseUrlManual = false
  form.label = ''
  form.protocol = 'openai_compatible'
  form.base_url = DEFAULT_BASE_URLS.openai_compatible!
  form.api_key = ''
}

function openEditForm(p: AiProvider): void {
  editingProviderId.value = p.id
  baseUrlManual = true
  form.label = p.label
  form.protocol = p.protocol
  form.base_url = p.base_url
  form.api_key = ''
}

function cancelForm(): void {
  editingProviderId.value = null
}

async function saveForm(): Promise<void> {
  const label = form.label.trim()
  if (!label) return ui.showToast('Label is required', true)
  if (!form.base_url.trim()) return ui.showToast('Base URL is required', true)
  const isEdit = editingProviderId.value !== 'new'
  if (!isEdit && !form.api_key) return ui.showToast('API key is required', true)
  try {
    if (isEdit && typeof editingProviderId.value === 'number') {
      const payload: { label: string; protocol: string; base_url: string; api_key?: string } = {
        label,
        protocol: form.protocol,
        base_url: form.base_url.trim(),
      }
      if (form.api_key) payload.api_key = form.api_key
      await updateProvider(editingProviderId.value, payload)
      delete modelsCache[editingProviderId.value]
      ui.showToast('Provider updated')
    } else {
      await createProvider({
        label,
        protocol: form.protocol,
        base_url: form.base_url.trim(),
        api_key: form.api_key,
      })
      ui.showToast('Provider added')
    }
    editingProviderId.value = null
    await load()
    emit('settings-changed')
  } catch (e) {
    ui.showToast(e instanceof Error ? e.message : 'Failed to save provider', true)
  }
}

async function onDelete(p: AiProvider): Promise<void> {
  if (!window.confirm(`Delete provider "${p.label}"? Its cached models are removed too.`)) return
  try {
    await deleteProvider(p.id)
    delete modelsCache[p.id]
    ui.showToast('Provider deleted')
    await load()
    emit('settings-changed')
  } catch (e) {
    ui.showToast(e instanceof Error ? e.message : 'Failed to delete provider', true)
  }
}

async function onFetchModels(p: AiProvider): Promise<void> {
  try {
    const data = await fetchModels(p.id)
    modelsCache[p.id] = data.models
    ui.showToast(`Fetched ${data.models.length} models`)
  } catch (e) {
    ui.showToast(e instanceof Error ? e.message : 'Failed to fetch models', true)
  }
}

function openModelModal(): void {
  if (!providers.value.length) {
    ui.showToast('Add a provider first, then fetch its models', true)
    return
  }
  editingLimits.value = null
  modelModalOpen.value = true
}

async function chooseModel(providerId: number, modelId: string): Promise<void> {
  try {
    const data = await updateSettings({ active_provider_id: providerId, active_model_id: modelId })
    settings.value = data.settings
    ui.showToast('Default model updated')
    modelModalOpen.value = false
    emit('settings-changed')
  } catch (e) {
    ui.showToast(e instanceof Error ? e.message : 'Failed to set default model', true)
  }
}

const limitsForm = reactive({ context: '', output: '', reasoning: '' })

function openLimits(m: AiModel, providerId: number): void {
  limitsForm.context = m.context_tokens ? String(m.context_tokens) : ''
  limitsForm.output = m.max_output_tokens ? String(m.max_output_tokens) : ''
  limitsForm.reasoning = m.reasoning_support || ''
  editingLimits.value = { providerId, modelId: m.model_id }
}

async function saveLimits(): Promise<void> {
  const ed = editingLimits.value
  if (!ed) return
  try {
    await saveModelLimits(ed.providerId, ed.modelId, {
      context_tokens: limitsForm.context ? Number(limitsForm.context) : null,
      max_output_tokens: limitsForm.output ? Number(limitsForm.output) : null,
    })
    await saveModelReasoning(ed.providerId, ed.modelId, limitsForm.reasoning || null)
    const models = modelsCache[ed.providerId] || []
    const m = models.find((x) => x.model_id === ed.modelId)
    if (m) {
      m.context_tokens = limitsForm.context ? Number(limitsForm.context) : null
      m.max_output_tokens = limitsForm.output ? Number(limitsForm.output) : null
      m.reasoning_support = limitsForm.reasoning || null
    }
    editingLimits.value = null
    ui.showToast('Model limits saved')
  } catch (e) {
    ui.showToast(e instanceof Error ? e.message : 'Failed to save model limits', true)
  }
}

// Manual model entry.
const manual = reactive({ providerId: '', modelId: '', displayName: '' })

async function saveManual(): Promise<void> {
  const modelId = manual.modelId.trim()
  if (!modelId || !manual.providerId) return
  await chooseModel(Number(manual.providerId), modelId)
}
</script>

<template>
  <div class="settings-section">
    <h2>
      <svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2">
        <path d="M12 3l1.9 5.7a2 2 0 0 0 1.3 1.3L21 12l-5.8 1.9a2 2 0 0 0-1.3 1.3L12 21l-1.9-5.8a2 2 0 0 0-1.3-1.3L3 12l5.8-2a2 2 0 0 0 1.3-1.3z" />
        <path d="M19 3v4" />
        <path d="M17 5h4" />
      </svg>
      AI Assistant
    </h2>
    <p>
      Connect an AI provider to use the AI chat in the sidebar. API keys are stored encrypted with
      your library key.
    </p>

    <div id="ai-providers-list" class="ai-providers-list">
      <p v-if="!providers.length && editingProviderId !== 'new'" class="ai-no-providers">
        No providers configured yet
      </p>

      <div v-if="editingProviderId === 'new'" class="ai-provider-card">
        <div class="form-stack">
          <input v-model="form.label" type="text" placeholder="Label (e.g., OpenAI)" maxlength="100" aria-label="Provider label" />
          <select v-model="form.protocol" aria-label="Protocol" @change="form.base_url = DEFAULT_BASE_URLS[form.protocol] ?? form.base_url">
            <option v-for="p in PROTOCOLS" :key="p.value" :value="p.value">{{ p.label }}</option>
          </select>
          <input v-model="form.base_url" type="text" placeholder="Base URL" aria-label="Base URL" @input="baseUrlManual = true" />
          <input v-model="form.api_key" type="password" placeholder="API key" aria-label="API key" autocomplete="new-password" />
          <div class="ai-provider-form-actions">
            <button type="button" class="btn btn-small" @click="saveForm">Add provider</button>
            <button type="button" class="btn btn-small btn-secondary" @click="cancelForm">Cancel</button>
          </div>
        </div>
      </div>

      <div v-for="p in providers" :key="p.id" class="ai-provider-card" :data-provider-id="p.id">
        <div class="ai-provider-row">
          <div class="ai-provider-info">
            <span class="ai-provider-label">{{ p.label || 'Provider' }}</span>
            <span class="ai-protocol-badge">{{ protocolLabel(p.protocol) }}</span>
          </div>
          <div class="ai-provider-meta">
            <span :title="p.base_url">{{ p.base_url }}</span>
            <span>
              {{ p.api_key_masked ? `Key ${p.api_key_masked}` : 'No API key' }} ·
              {{ p.model_count ?? 0 }} models
            </span>
          </div>
          <div class="credential-actions">
            <button type="button" @click="onFetchModels(p)">Fetch models</button>
            <button type="button" @click="openEditForm(p)">Edit</button>
            <button type="button" class="btn-delete" @click="onDelete(p)">Delete</button>
          </div>
        </div>
        <div v-if="editingProviderId === p.id" class="ai-provider-form">
          <div class="form-stack">
            <input v-model="form.label" type="text" placeholder="Label (e.g., OpenAI)" maxlength="100" aria-label="Provider label" />
            <select v-model="form.protocol" aria-label="Protocol">
              <option v-for="pr in PROTOCOLS" :key="pr.value" :value="pr.value">{{ pr.label }}</option>
            </select>
            <input v-model="form.base_url" type="text" placeholder="Base URL" aria-label="Base URL" />
            <input v-model="form.api_key" type="password" placeholder="leave blank to keep current" aria-label="API key" autocomplete="new-password" />
            <div class="ai-provider-form-actions">
              <button type="button" class="btn btn-small" @click="saveForm">Save</button>
              <button type="button" class="btn btn-small btn-secondary" @click="cancelForm">Cancel</button>
            </div>
          </div>
        </div>
      </div>
    </div>

    <button type="button" id="ai-add-provider-btn" class="btn btn-secondary btn-small" @click="openNewForm">
      Add provider
    </button>

    <div class="ai-default-model-row">
      <span class="ai-default-model-label">Default model:</span>
      <span id="ai-active-model" class="ai-active-model">
        <span v-if="activeModelLabel">{{ activeModelLabel }}</span>
        <span v-else class="ai-model-none">Not configured</span>
      </span>
      <button type="button" id="ai-choose-model-btn" class="btn btn-secondary btn-small" @click="openModelModal">
        Choose model
      </button>
    </div>

    <!-- Model chooser modal -->
    <div v-if="modelModalOpen" id="ai-model-modal" class="modal" @click.self="modelModalOpen = false">
      <div class="modal-content ai-model-modal-content">
        <span class="close" @click="modelModalOpen = false">&times;</span>
        <h2>Choose default model</h2>
        <div id="ai-model-modal-body">
          <div v-for="p in providers" :key="p.id" class="ai-model-group">
            <div class="ai-model-group-header">
              <span>{{ p.label || 'Provider' }}</span>
              <span v-if="modelsCache[p.id]">{{ modelsCache[p.id].length }} models</span>
              <button
                v-else
                type="button"
                class="btn btn-small btn-secondary"
                @click="onFetchModels(p)"
              >
                Fetch models
              </button>
            </div>

            <template v-if="modelsCache[p.id]?.length">
              <div
                v-for="m in modelsCache[p.id]"
                :key="m.model_id"
                class="ai-model-row"
                role="button"
                tabindex="0"
                @click="chooseModel(p.id, m.model_id)"
              >
                <span class="ai-model-name">{{ m.display_name || m.model_id || 'Model' }}</span>
                <span class="ai-model-id">{{ m.model_id }}</span>
                <span v-if="m.supports_vision" class="ai-model-badge vision">vision</span>
                <span v-if="m.supports_tools" class="ai-model-badge tools">tools</span>
                <span v-if="m.reasoning_support" class="ai-model-badge tools" title="manual reasoning override">
                  {{ m.reasoning_support }}
                </span>
                <span v-if="m.context_tokens" :title="m.limits_source === 'manual' ? 'manually set' : undefined">
                  {{ formatTokens(m.context_tokens) }} ctx
                </span>
                <span v-if="m.max_output_tokens" :title="m.limits_source === 'manual' ? 'manually set' : undefined">
                  {{ formatTokens(m.max_output_tokens) }} out
                </span>
                <svg
                  v-if="!m.supports_vision"
                  class="ai-model-warn"
                  viewBox="0 0 24 24"
                  fill="none"
                  stroke="currentColor"
                  stroke-width="2"
                  width="15"
                  height="15"
                  title="may not support images"
                >
                  <path d="M10.29 3.86L1.82 18a2 2 0 0 0 1.71 3h16.94a2 2 0 0 0 1.71-3L13.71 3.86a2 2 0 0 0-3.42 0z" />
                  <line x1="12" y1="9" x2="12" y2="13" />
                  <line x1="12" y1="17" x2="12.01" y2="17" />
                </svg>
                <button
                  type="button"
                  class="ai-model-edit"
                  title="Edit context / output limits"
                  aria-label="Edit limits"
                  @click.stop="openLimits(m, p.id)"
                >
                  <svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" width="14" height="14">
                    <path d="M17 3a2.85 2.83 0 1 1 4 4L7.5 20.5 2 22l1.5-5.5Z" />
                    <path d="m15 5 4 4" />
                  </svg>
                </button>
              </div>
            </template>
            <p v-else class="ai-model-empty">
              No models cached for this provider yet{{ modelsCache[p.id] ? '' : ' — use "Fetch models" above' }}
            </p>

            <div
              v-if="editingLimits && editingLimits.providerId === p.id && (modelsCache[p.id] || []).some((m) => m.model_id === editingLimits?.modelId)"
              class="ai-limits-form"
            >
              <div class="ai-limits-title">
                {{ modelsCache[p.id].find((m) => m.model_id === editingLimits?.modelId)?.display_name || editingLimits?.modelId }}
              </div>
              <div class="ai-limits-fields">
                <label>
                  Context tokens
                  <input v-model="limitsForm.context" type="number" min="1" step="1" placeholder="auto" aria-label="Context tokens" />
                </label>
                <label>
                  Max output tokens
                  <input v-model="limitsForm.output" type="number" min="1" step="1" placeholder="auto" aria-label="Max output tokens" />
                </label>
                <label>
                  Reasoning
                  <select v-model="limitsForm.reasoning" aria-label="Reasoning control">
                    <option v-for="opt in REASONING_SUPPORT_OPTIONS" :key="opt.value" :value="opt.value">
                      {{ opt.label }}
                    </option>
                  </select>
                </label>
              </div>
              <div class="ai-limits-actions">
                <button type="button" class="btn btn-small" @click="saveLimits">Save</button>
                <button type="button" class="btn btn-small btn-secondary" @click="editingLimits = null">Cancel</button>
              </div>
            </div>
          </div>

          <div class="ai-manual-form">
            <h3>Add manually</h3>
            <div class="form-stack">
              <select v-model="manual.providerId" aria-label="Provider">
                <option v-for="p in providers" :key="p.id" :value="String(p.id)">{{ p.label || p.id }}</option>
              </select>
              <input v-model="manual.modelId" type="text" placeholder="Model ID (e.g., gpt-4o)" aria-label="Model ID" />
              <input v-model="manual.displayName" type="text" placeholder="Display name (optional)" aria-label="Display name" />
              <button type="button" class="btn btn-small" @click="saveManual">Use model</button>
            </div>
          </div>
        </div>
      </div>
    </div>
  </div>
</template>