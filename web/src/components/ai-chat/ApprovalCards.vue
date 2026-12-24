<script setup lang="ts">
/**
 * The vision-slot approval cards — port of renderVision/renderToolConfirm
 * in ai-chat.js. The slot is shared: a tool confirmation takes precedence
 * over a pending vision request (the legacy renderer overwrote the slot).
 */
import { computed } from 'vue'
import { apiUrl } from '../../api/client'
import { useAiChatStore, type DecisionAction } from '../../stores/aiChat'

const emit = defineEmits<{
  'decide-vision': [action: DecisionAction]
  'decide-tool': [action: DecisionAction]
}>()

const store = useAiChatStore()

const pendingVision = computed(() => store.pendingVision)
const pendingToolConfirm = computed(() => store.pendingToolConfirm)

const confirmArgsText = computed(() => {
  const args = pendingToolConfirm.value?.arguments
  if (args == null) return ''
  return typeof args === 'string' ? args : JSON.stringify(args, null, 2)
})
</script>

<template>
  <div
    class="ai-chat-vision-slot"
    :class="{ hidden: !pendingVision && !pendingToolConfirm }"
  >
    <!-- Tool confirmation (mutating tool approval) -->
    <div v-if="pendingToolConfirm" class="ai-vision-card ai-toolconfirm-card">
      <div class="ai-vision-title">
        Run <code>{{ pendingToolConfirm.name }}</code>?
      </div>
      <div class="ai-vision-subtitle">This changes your library and needs your approval.</div>
      <pre v-if="confirmArgsText" class="ai-confirm-args">{{ confirmArgsText }}</pre>
      <div class="ai-vision-actions">
        <button type="button" class="btn btn-small" @click="emit('decide-tool', 'allow')">Approve</button>
        <button
          type="button"
          class="btn btn-small btn-secondary"
          title="Run without asking for this tool in this chat"
          @click="emit('decide-tool', 'always')"
        >
          Always allow
        </button>
        <button type="button" class="btn btn-small btn-secondary" @click="emit('decide-tool', 'deny')">Deny</button>
      </div>
    </div>

    <!-- Vision approval -->
    <div v-else-if="pendingVision" class="ai-vision-card">
      <div class="ai-vision-title">
        Allow viewing the next {{ (pendingVision.items || []).length }}
        {{ (pendingVision.items || []).length === 1 ? 'image?' : 'images?' }}
      </div>
      <div class="ai-vision-grid">
        <img
          v-for="it in pendingVision.items || []"
          :key="it.id"
          :src="apiUrl(`/files/${it.id}/thumbnail`)"
          loading="lazy"
          alt=""
          :title="it.title || it.id"
        />
      </div>
      <div class="ai-vision-actions">
        <button type="button" class="btn btn-small" @click="emit('decide-vision', 'allow')">Allow</button>
        <button
          type="button"
          class="btn btn-small btn-secondary"
          title="Allow viewing without asking for the rest of this chat"
          @click="emit('decide-vision', 'always')"
        >
          Always allow
        </button>
        <button type="button" class="btn btn-small btn-secondary" @click="emit('decide-vision', 'deny')">Deny</button>
      </div>
    </div>
  </div>
</template>