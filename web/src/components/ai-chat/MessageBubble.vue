<script setup lang="ts">
/**
 * One chat message — port of messageInnerHtml / renderPart /
 * userMessageExtrasHtml / userEditHtml in ai-chat.js: renders the parts
 * (text / reasoning / context / tool / error), and for stored user
 * messages the ‹k/n› version chips, Edit/Retry actions and the inline
 * edit box.
 */
import { nextTick, ref, watch } from 'vue'
import { apiUrl } from '../../api/client'
import {
  contextThumbIds,
  messageText,
  type ChatMessage,
  type ChatPart,
} from '../../lib/chatEvents'
import { useAiChatStore } from '../../stores/aiChat'
import MdText from './MdText.vue'
import ToolCard from './ToolCard.vue'

const props = defineProps<{
  message: ChatMessage
  msgIndex: number
  /** This stored user message is the one being edited inline. */
  editing: boolean
}>()

const emit = defineEmits<{
  edit: []
  retry: []
  'save-edit': [text: string]
  'cancel-edit': []
}>()

const store = useAiChatStore()

// Broken attachment thumbnails collapse into the placeholder tile
// (legacy capture-phase error delegation).
const brokenThumbs = ref<Set<string>>(new Set())
const reasoningOpen = ref<Record<number, boolean>>({})

function toggleReasoning(index: number): void {
  reasoningOpen.value = { ...reasoningOpen.value, [index]: !reasoningOpen.value[index] }
}

function thumbsOf(part: ChatPart) {
  return contextThumbIds(Array.isArray(part.item_ids) ? part.item_ids : [])
}

// --- inline edit box -------------------------------------------------------
const editInput = ref<HTMLTextAreaElement | null>(null)
const editText = ref('')

watch(
  () => props.editing,
  (editing) => {
    if (!editing) return
    editText.value = messageText(props.message)
    nextTick(() => {
      const ta = editInput.value
      if (!ta) return
      autoSize(ta)
      ta.focus()
      ta.setSelectionRange(ta.value.length, ta.value.length)
    })
  },
)

// The inline edit box grows with its content (capped, then scrolls).
const EDIT_INPUT_MAX_HEIGHT = 220

function autoSize(ta: HTMLTextAreaElement): void {
  ta.style.height = 'auto'
  ta.style.height = Math.min(ta.scrollHeight, EDIT_INPUT_MAX_HEIGHT) + 'px'
}

function onSaveEdit(): void {
  const text = editText.value.trim()
  if (!text) return
  emit('save-edit', text)
}

// --- version chips ----------------------------------------------------------
function versionTarget(step: number): number | null {
  const ids = props.message.siblingIds || []
  const current = ids.indexOf(props.message.id as number)
  const target = ids[current + step]
  return target == null || target === props.message.id ? null : target
}

function onVersionStep(step: number): void {
  if (store.streaming) return
  const target = versionTarget(step)
  if (target == null) return
  void store.branchTo(target)
}
</script>

<template>
  <div
    :class="[
      message.role === 'user' ? 'ai-msg-user' : message.role === 'assistant' ? 'ai-msg-assistant' : 'ai-msg-tool',
      { editing: message.role === 'user' && editing },
    ]"
  >
    <!-- Inline edit box (edit + retry) for a stored user message -->
    <div v-if="message.role === 'user' && editing" class="ai-msg-edit">
      <textarea
        ref="editInput"
        v-model="editText"
        class="ai-msg-edit-input"
        rows="2"
        data-escape-hold="true"
        @input="autoSize($event.target as HTMLTextAreaElement)"
        @keydown.enter.exact.prevent="onSaveEdit"
        @keydown.esc.prevent="emit('cancel-edit')"
      ></textarea>
      <div class="ai-msg-edit-buttons">
        <button type="button" class="btn btn-small" @click="emit('cancel-edit')">Cancel</button>
        <button type="button" class="btn btn-small btn-primary" @click="onSaveEdit">Save</button>
      </div>
    </div>

    <template v-else>
      <template v-for="(part, i) in message.parts" :key="i">
        <!-- Text -->
        <template v-if="part.type === 'text'">
          <div v-if="message.role === 'user'" class="ai-msg-text">{{ part.text }}</div>
          <MdText v-else :text="part.text || ''" />
        </template>

        <!-- Reasoning ("thinking"), collapsible -->
        <div v-else-if="part.type === 'reasoning'" class="ai-reasoning" :class="{ open: reasoningOpen[i] }">
          <span class="ai-reasoning-label" @click="toggleReasoning(i)">Thinking</span>
          <div v-show="reasoningOpen[i]" class="ai-reasoning-body">{{ part.text }}</div>
        </div>

        <!-- Context: item-count chip + attachment thumbnails -->
        <template v-else-if="part.type === 'context'">
          <div v-if="(part.item_ids || []).length" class="ai-chat-chips">
            <span class="ai-chip" :title="(part.item_ids || []).join(', ')">
              <svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" width="13" height="13">
                <rect x="3" y="3" width="18" height="18" rx="2" />
                <circle cx="8.5" cy="8.5" r="1.5" />
                <path d="M21 15l-5-5L5 21" />
              </svg>
              {{ (part.item_ids || []).length }}
              {{ (part.item_ids || []).length === 1 ? 'item' : 'items' }}
            </span>
          </div>
          <div v-if="thumbsOf(part).shown.length" class="ai-msg-thumbs">
            <span
              v-for="id in thumbsOf(part).shown"
              :key="id"
              class="ai-msg-thumb"
              :class="{ 'ai-thumb-broken': brokenThumbs.has(id) }"
              :title="id"
            >
              <img
                v-if="!brokenThumbs.has(id)"
                :src="apiUrl(`/files/${id}/thumbnail`)"
                loading="lazy"
                alt=""
                @error="brokenThumbs.add(id); brokenThumbs = new Set(brokenThumbs)"
              />
            </span>
            <span v-if="thumbsOf(part).hidden > 0" class="ai-msg-thumb ai-msg-thumb-more">
              +{{ thumbsOf(part).hidden }}
            </span>
          </div>
        </template>

        <!-- Tool card -->
        <ToolCard v-else-if="part.type === 'tool'" :key="'tool:' + (part.call_id || i)" :part="part" />

        <!-- Error -->
        <div v-else-if="part.type === 'error'" class="ai-msg-error">{{ part.text }}</div>
      </template>

      <!-- Version chips + Edit/Retry under a stored user message -->
      <template v-if="message.role === 'user' && message.id != null && !store.streaming">
        <div v-if="(message.versionCount || 0) > 1 && (message.siblingIds || []).length" class="ai-msg-versions">
          <button
            type="button"
            class="ai-msg-version-btn"
            :disabled="(message.version || 1) <= 1"
            title="Previous version"
            @click="onVersionStep(-1)"
          >
            ‹
          </button>
          <span class="ai-msg-version-label">{{ message.version }}/{{ message.versionCount }}</span>
          <button
            type="button"
            class="ai-msg-version-btn"
            :disabled="(message.version || 0) >= (message.versionCount || 0)"
            title="Next version"
            @click="onVersionStep(1)"
          >
            ›
          </button>
        </div>
        <div class="ai-msg-actions">
          <button type="button" class="ai-msg-action-btn" title="Edit and resend" @click="emit('edit')">
            <svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" width="13" height="13">
              <path d="M17 3a2.828 2.828 0 1 1 4 4L7.5 20.5 2 22l1.5-5.5L17 3z" />
            </svg>
          </button>
          <button type="button" class="ai-msg-action-btn" title="Retry from this message" @click="emit('retry')">
            <svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" width="13" height="13">
              <polyline points="23 4 23 10 17 10" />
              <path d="M20.49 15a9 9 0 1 1-2.12-9.36L23 10" />
            </svg>
          </button>
        </div>
      </template>
    </template>
  </div>
</template>