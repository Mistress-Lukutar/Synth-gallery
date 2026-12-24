<script setup lang="ts">
/**
 * Collapsible tool-call card — port of renderToolCard in ai-chat.js.
 * The open state is local: streaming updates only mutate the part props,
 * the component instance survives (keyed by call id), so user-toggled
 * blocks stay open while tokens stream in.
 */
import { computed, ref } from 'vue'
import type { ChatPart } from '../../lib/chatEvents'

const props = defineProps<{ part: ChatPart }>()
const open = ref(false)

const argsText = computed(() => {
  const a = props.part.args
  if (a == null) return ''
  return typeof a === 'string' ? a : JSON.stringify(a, null, 2)
})
const resultText = computed(() => (props.part.result == null ? '' : String(props.part.result)))
const images = computed(() => (Array.isArray(props.part.images) ? props.part.images : []))

const statusText = computed(() => {
  switch (props.part.status) {
    case 'done':
      return props.part.summary || 'Done'
    case 'error':
      return props.part.summary || 'Failed'
    case 'expired':
      return 'Expired'
    default:
      return 'Running...'
  }
})
</script>

<template>
  <div
    class="ai-tool-card"
    :class="['ai-tool-' + (part.status || 'running'), { open }]"
  >
    <button type="button" class="ai-tool-card-head" @click="open = !open">
      <span class="ai-tool-dot" aria-hidden="true"></span>
      <span class="ai-tool-name">{{ part.name || 'tool' }}</span>
      <span class="ai-tool-summary">{{ statusText }}</span>
      <svg
        class="ai-tool-chevron"
        viewBox="0 0 24 24"
        fill="none"
        stroke="currentColor"
        stroke-width="2"
        width="14"
        height="14"
      >
        <polyline points="6 9 12 15 18 9" />
      </svg>
    </button>
    <div v-show="open" class="ai-tool-card-body">
      <div v-if="argsText" class="ai-tool-section">
        <span class="ai-tool-section-label">Arguments</span>
        <pre>{{ argsText }}</pre>
      </div>
      <div v-if="resultText" class="ai-tool-section">
        <span class="ai-tool-section-label">Result</span>
        <pre>{{ resultText }}</pre>
      </div>
      <div v-if="images.length" class="ai-tool-section">
        <span class="ai-tool-section-label">Images</span>
        <div class="ai-vision-grid">
          <img
            v-for="imgId in images"
            :key="imgId"
            :src="`/files/${imgId}/thumbnail`"
            loading="lazy"
            alt="tool result image"
            :title="imgId"
          />
        </div>
      </div>
    </div>
  </div>
</template>