<script setup lang="ts">
/**
 * Message list — port of renderMessages in ai-chat.js: welcome empty state,
 * scroll-to-bottom stickiness, the typing indicator and the inline
 * edit/retry/version action wiring (which lives here, not in the bubbles).
 */
import { computed, nextTick, ref, watch } from 'vue'
import { useAiChatStore } from '../../stores/aiChat'
import MessageBubble from './MessageBubble.vue'

const store = useAiChatStore()

const container = ref<HTMLElement | null>(null)
const stickToBottom = ref(true)
// Server id of the user message currently being edited inline.
const editingMessageId = ref<number | null>(null)

function isNearBottom(): boolean {
  const el = container.value
  if (!el) return true
  return el.scrollHeight - el.scrollTop - el.clientHeight < 80
}

function scrollToBottom(): void {
  const el = container.value
  if (el) el.scrollTop = el.scrollHeight
}

function onScroll(): void {
  stickToBottom.value = isNearBottom()
}

// Streaming appends: follow the tail while the user is near the bottom.
// The turn state mutates in place (the messages array reference never
// changes), so watch a cheap tail signature — message count + length of
// the last text part — instead of deep-watching the whole tree.
const tailSignal = computed(() => {
  const msgs = store.messages
  const last = msgs[msgs.length - 1]
  const lastPart = last?.parts?.[last.parts.length - 1] as { text?: unknown } | undefined
  const textLen = lastPart && typeof lastPart.text === 'string' ? lastPart.text.length : 0
  return `${msgs.length}:${textLen}`
})

// A growing list (sent message) always snaps down, like the legacy
// stickToBottom = true on send.
watch(
  () => store.messages.length,
  (len, prev) => {
    if (prev === undefined || len > prev) stickToBottom.value = true
  },
)

watch(tailSignal, () => {
  if (stickToBottom.value) void nextTick(scrollToBottom)
})

watch(
  () => store.activeConversationId,
  () => {
    editingMessageId.value = null
  },
)

function startEdit(messageId: number): void {
  if (store.streaming || store.hasPendingApproval) return
  editingMessageId.value = messageId
}

function messageAt(index: number) {
  return store.messages[index] ?? null
}

function onSaveEdit(messageIndex: number, text: string): void {
  editingMessageId.value = null
  const message = messageAt(messageIndex)
  if (message) void store.editOrRetry(message, text)
}

function onRetry(messageIndex: number): void {
  if (store.streaming || store.hasPendingApproval) return
  const message = messageAt(messageIndex)
  if (message) void store.editOrRetry(message)
}
</script>

<template>
  <div ref="container" class="ai-chat-messages" @scroll="onScroll">
    <div v-if="!store.messages.length" class="ai-chat-welcome">
      <div class="ai-chat-welcome-icon">
        <svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" width="28" height="28">
          <path
            d="M12 3l1.9 5.7a2 2 0 0 0 1.3 1.3L21 12l-5.8 1.9a2 2 0 0 0-1.3 1.3L12 21l-1.9-5.8a2 2 0 0 0-1.3-1.3L3 12l5.8-2a2 2 0 0 0 1.3-1.3z"
          />
          <path d="M19 3v4" />
          <path d="M17 5h4" />
        </svg>
      </div>
      <p class="ai-chat-welcome-title">
        {{ store.activeAgent ? store.activeAgent.name : 'Ask about your library' }}
      </p>
      <p class="ai-chat-welcome-hint">
        {{
          store.activeAgent && store.activeAgent.description
            ? store.activeAgent.description
            : 'Tagging, albums, search — or anything about your media.'
        }}
      </p>
    </div>

    <template v-else>
      <MessageBubble
        v-for="(message, i) in store.messages"
        :key="i"
        :message="message"
        :msg-index="i"
        :editing="message.role === 'user' && message.id != null && message.id === editingMessageId"
        @edit="message.id != null && startEdit(message.id)"
        @retry="onRetry(i)"
        @save-edit="(text) => onSaveEdit(i, text)"
        @cancel-edit="editingMessageId = null"
      />

      <div v-if="store.streaming" class="ai-chat-typing">
        <span></span><span></span><span></span>
      </div>
    </template>
  </div>
</template>