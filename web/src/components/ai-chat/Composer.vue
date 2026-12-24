<script setup lang="ts">
/**
 * Composer — port of renderComposer/renderAttachments/renderReasoningControl
 * in ai-chat.js: reasoning-effort chip with upward menu, attach chip +
 * attachment tiles (gallery selection), textarea (Enter = send) and the
 * Send/Stop button.
 */
import { nextTick, onBeforeUnmount, ref, watch } from 'vue'
import { apiUrl } from '../../api/client'
import {
  attachmentKey,
  attachChipLabel,
  reasoningChoices,
  reasoningLabel,
} from '../../lib/chatEvents'
import { useAiChatStore } from '../../stores/aiChat'
import { useGalleryStore } from '../../stores/gallery'

const store = useAiChatStore()
const gallery = useGalleryStore()

const input = ref<HTMLTextAreaElement | null>(null)
const reasoningMenuOpen = ref(false)

// Broken attachment thumbnails collapse into the dashed placeholder tile.
const brokenThumbs = ref<Set<string>>(new Set())

const hasSelection = () => gallery.selectedItems.size + gallery.selectedAlbums.size > 0

const attachLabel = () =>
  attachChipLabel(gallery.selectedItems.size, gallery.selectedAlbums.size)

const reasoningChoicesList = () => reasoningChoices(store.reasoningUi)

function autoResize(): void {
  const el = input.value
  if (!el) return
  el.style.height = 'auto'
  el.style.height = Math.min(el.scrollHeight, 120) + 'px'
}

watch(
  () => store.draft,
  () => void nextTick(autoResize),
)

function onEnter(e: KeyboardEvent): void {
  if (e.key === 'Enter' && !e.shiftKey) {
    e.preventDefault()
    void store.send()
  }
}

function onSendButton(): void {
  if (store.streaming) store.stop()
  else void store.send()
}

function pickReasoning(value: string): void {
  reasoningMenuOpen.value = false
  store.setReasoningEffort(value)
}

function onReasoningValue(value: string): boolean {
  return (store.reasoningEffort || 'default') === value
}

function onThumbError(key: string): void {
  brokenThumbs.value.add(key)
  brokenThumbs.value = new Set(brokenThumbs.value)
}

function focus(): void {
  input.value?.focus()
}

defineExpose({ focus })

// Close the reasoning menu on any click outside (legacy document handler).
function onDocClick(e: MouseEvent): void {
  if (!reasoningMenuOpen.value) return
  const target = e.target as HTMLElement | null
  if (target?.closest('.ai-chat-reasoning-menu') || target?.closest('.ai-chat-reasoning-btn')) return
  reasoningMenuOpen.value = false
}

if (typeof document !== 'undefined') {
  document.addEventListener('click', onDocClick)
}
onBeforeUnmount(() => {
  if (typeof document !== 'undefined') document.removeEventListener('click', onDocClick)
})
</script>

<template>
  <footer class="ai-chat-composer">
    <!-- Reasoning-effort chip ("Thinking · Medium") -->
    <template v-if="reasoningChoicesList().length">
      <button
        type="button"
        class="ai-chat-reasoning-btn"
        title="Reasoning effort"
        aria-label="Reasoning effort"
        @click.stop="reasoningMenuOpen = !reasoningMenuOpen"
      >
        <svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" width="14" height="14" aria-hidden="true">
          <path d="M15 14c.2-1 .7-1.7 1.5-2.5 1-.9 1.5-2.2 1.5-3.5A6 6 0 0 0 6 8c0 1 .2 2.2 1.5 3.5.7.7 1.3 1.5 1.5 2.5" />
          <path d="M9 18h6" />
          <path d="M10 22h4" />
        </svg>
        <span>Thinking · {{ reasoningLabel(store.reasoningEffort) }}</span>
        <svg class="ai-agent-chip-chevron" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" width="14" height="14" aria-hidden="true">
          <polyline points="6 9 12 15 18 9" />
        </svg>
      </button>
      <div v-if="reasoningMenuOpen" class="ai-agent-menu ai-chat-reasoning-menu">
        <button
          v-for="value in reasoningChoicesList()"
          :key="value"
          type="button"
          class="ai-agent-menu-item"
          :class="{ active: onReasoningValue(value) }"
          @click="pickReasoning(value)"
        >
          <span class="ai-agent-menu-text">
            <span class="ai-agent-menu-name">{{ reasoningLabel(value) }}</span>
          </span>
          <span v-if="onReasoningValue(value)" class="ai-agent-menu-check">✓</span>
        </button>
      </div>
    </template>

    <!-- Attach chip: consumes the gallery selection -->
    <button
      type="button"
      class="ai-chat-attach-chip"
      title="Attach the current gallery selection to the next message"
      :disabled="!hasSelection()"
      @click="store.attachSelection()"
    >
      <svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" width="13" height="13">
        <rect x="3" y="3" width="18" height="18" rx="2" />
        <circle cx="8.5" cy="8.5" r="1.5" />
        <path d="M21 15l-5-5L5 21" />
      </svg>
      {{ attachLabel() }}
    </button>

    <!-- Attachment tiles -->
    <div v-if="store.attachments.length" class="ai-chat-attachments">
      <template v-for="entry in store.attachments" :key="attachmentKey(entry)">
        <span
          v-if="entry.kind === 'item'"
          class="ai-chat-attachment"
          :class="{ 'ai-chat-attachment-broken': brokenThumbs.has(attachmentKey(entry)) }"
        >
          <img
            v-if="!brokenThumbs.has(attachmentKey(entry))"
            :src="apiUrl(`/files/${entry.id}/thumbnail`)"
            loading="lazy"
            alt=""
            :title="entry.id"
            @error="onThumbError(attachmentKey(entry))"
          />
          <button
            type="button"
            class="ai-chat-attachment-remove"
            title="Remove attachment"
            aria-label="Remove attachment"
            @click="store.removeAttachment(entry)"
          >
            &times;
          </button>
        </span>
        <span v-else class="ai-chat-attachment ai-chat-attachment-album">
          <span class="ai-chat-attachment-album-label">Album</span>
          <button
            type="button"
            class="ai-chat-attachment-remove"
            title="Remove attachment"
            aria-label="Remove attachment"
            @click="store.removeAttachment(entry)"
          >
            &times;
          </button>
        </span>
      </template>
    </div>

    <div class="ai-chat-input-row">
      <textarea
        ref="input"
        v-model="store.draft"
        class="ai-chat-input"
        rows="1"
        :placeholder="
          store.hasPendingApproval
            ? store.pendingToolConfirm
              ? 'Approve or deny the action first...'
              : 'Decide on the image request first...'
            : 'Ask about your library...'
        "
        :disabled="store.hasPendingApproval"
        @keydown="onEnter"
        @input="autoResize"
      ></textarea>
      <button
        v-if="store.streaming"
        type="button"
        class="btn btn-small ai-chat-send-btn ai-chat-stop"
        title="Stop generating"
        @click="onSendButton"
      >
        Stop
      </button>
      <button
        v-else
        type="button"
        class="btn btn-small ai-chat-send-btn"
        title="Send message"
        :disabled="store.hasPendingApproval || !store.draft.trim()"
        @click="onSendButton"
      >
        Send
      </button>
    </div>
  </footer>
</template>