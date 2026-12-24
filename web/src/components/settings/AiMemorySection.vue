<script setup lang="ts">
/**
 * AI Memory settings section — Vue port of the settings.html memory card:
 * enable toggle + private-folder picker + save (PUT /settings/memory).
 */
import { onMounted, ref } from 'vue'
import { getSettings, updateMemory, type AiSettings } from '../../api/endpoints/aiSettings'
import { listFolders } from '../../api/endpoints/folders'
import { useUiStore } from '../../stores/ui'

const ui = useUiStore()
const settings = ref<AiSettings | null>(null)
const enabled = ref(false)
const folderId = ref('')
const folders = ref<{ id: string; name: string }[]>([])
const saving = ref(false)

onMounted(async () => {
  try {
    const [set, list] = await Promise.all([getSettings(), listFolders()])
    settings.value = set.settings
    enabled.value = !!set.settings.memory_enabled
    folderId.value = set.settings.memory_folder_id || ''
    folders.value = list
      .filter((f) => (f.permission ?? 'owner') === 'owner' && f.share_status === 'private')
      .map((f) => ({ id: f.id, name: f.name }))
    // A stored folder that stopped being private stays selectable but the
    // server rejects saving it (legacy behaviour).
    if (settings.value.memory_folder_id && !folders.value.some((f) => f.id === settings.value!.memory_folder_id)) {
      const stored = list.find((f) => f.id === settings.value!.memory_folder_id)
      if (stored) folders.value.unshift({ id: stored.id, name: stored.name })
    }
  } catch (e) {
    ui.showToast(e instanceof Error ? e.message : 'Failed to load memory settings', true)
  }
})

async function save(): Promise<void> {
  if (saving.value) return
  saving.value = true
  try {
    const data = await updateMemory({ enabled: enabled.value, folder_id: folderId.value || null })
    settings.value = data.settings
    ui.showToast(enabled.value ? 'Memory enabled' : 'Memory disabled')
  } catch (e) {
    ui.showToast(e instanceof Error ? e.message : 'Failed to save memory settings', true)
  } finally {
    saving.value = false
  }
}
</script>

<template>
  <div class="settings-section">
    <h2>
      <svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2">
        <path d="M6 3h12a1 1 0 0 1 1 1v17l-7-4-7 4V4a1 1 0 0 1 1-1z" />
      </svg>
      AI Memory
    </h2>
    <p>
      Let the AI assistant remember durable facts about you between chats. Memory lives in one of
      your folders as regular notes you can view and edit.
    </p>

    <div class="ai-memory-row">
      <label class="ai-memory-toggle">
        <input v-model="enabled" type="checkbox" id="ai-memory-enabled" />
        Enable memory
      </label>
      <select id="ai-memory-folder" v-model="folderId" aria-label="Memory folder">
        <option v-for="f in folders" :key="f.id" :value="f.id">{{ f.name }}</option>
      </select>
      <button id="ai-memory-save-btn" type="button" class="btn btn-small" :disabled="saving" @click="save">
        Save
      </button>
    </div>
    <p class="ai-memory-hint text-muted" style="font-size: 0.85rem; margin-top: 0.5rem">
      The folder must be private (not shared with other users); a <code>MEMORY.md</code> index note
      is created in it automatically.
    </p>
  </div>
</template>