<script setup lang="ts">
/**
 * AI chat panel — Vue port of the ai-chat.js panel shell (PANEL_TEMPLATE /
 * buildPanel). State + streaming live in stores/aiChat.ts; this component
 * only renders and forwards user intents.
 *
 * Desktop: the conversation list is an in-panel column — opening it takes
 * space inside the fixed-width panel (the chat content shifts aside),
 * never covering the folder tree and never resizing the panel. Mobile
 * (<901px): it stays a fixed overlay drawer sliding in from the left edge.
 * Open state is mirrored onto <body> classes (legacy syncBodyClasses).
 *
 * The panel width is user-resizable via a drag handle on its right edge
 * (--ai-chat-w, persisted in localStorage).
 */
import { computed, nextTick, onBeforeUnmount, onMounted, ref, watch } from 'vue'
import { PROTOCOL_LABELS } from './protocolLabels'
import AgentMenu from './AgentMenu.vue'
import ApprovalCards from './ApprovalCards.vue'
import Composer from './Composer.vue'
import ConversationList from './ConversationList.vue'
import MessageList from './MessageList.vue'
import { useBackStack } from '../../composables/useBackStack'
import { useNarrowViewport } from '../../composables/useNarrowViewport'
import { useSwipe } from '../../composables/useSwipe'
import { agentColor, agentIconSvg } from '../../lib/agentIcons'
import { register, unregister } from '../../lib/backStack'
import { inLeftZone } from '../../lib/swipe'
import { useAiChatStore } from '../../stores/aiChat'
import { useUiStore } from '../../stores/ui'

const store = useAiChatStore()
const ui = useUiStore()
const narrow = useNarrowViewport()

const listVisible = ref(false)
const agentMenuOpen = ref(false)
const composer = ref<InstanceType<typeof Composer> | null>(null)
const resizing = ref(false)

// --- width resize -------------------------------------------------------------
const WIDTH_KEY = 'ai-chat-width'
const WIDTH_MIN = 300
const WIDTH_MAX = 900

function widthBounds(): { min: number; max: number } {
  // Always leave room for the sidebar plus a usable gallery column.
  const max = Math.min(WIDTH_MAX, Math.max(WIDTH_MIN, window.innerWidth - 260 - 280))
  return { min: WIDTH_MIN, max }
}

function applyWidth(px: number): void {
  const { min, max } = widthBounds()
  const clamped = Math.min(max, Math.max(min, px))
  document.documentElement.style.setProperty('--ai-chat-w', `${Math.round(clamped)}px`)
}

function onResizeStart(event: PointerEvent): void {
  if (event.button !== 0) return
  event.preventDefault()
  const startX = event.clientX
  const rootStyle = getComputedStyle(document.documentElement)
  const startW = parseFloat(rootStyle.getPropertyValue('--ai-chat-w')) || 480
  resizing.value = true
  document.body.classList.add('ai-chat-resizing')

  const onMove = (ev: PointerEvent): void => {
    // The handle sits on the panel's right edge: dragging left shrinks
    // the panel, dragging right widens it.
    applyWidth(startW + (ev.clientX - startX))
  }
  const onUp = (): void => {
    resizing.value = false
    document.body.classList.remove('ai-chat-resizing')
    window.removeEventListener('pointermove', onMove)
    window.removeEventListener('pointerup', onUp)
    const current = parseFloat(
      getComputedStyle(document.documentElement).getPropertyValue('--ai-chat-w'),
    )
    if (current) localStorage.setItem(WIDTH_KEY, String(Math.round(current)))
  }
  window.addEventListener('pointermove', onMove)
  window.addEventListener('pointerup', onUp)
}

// --- body class sync (desktop push rules + drawer visibility) --------------
function syncBodyClasses(): void {
  document.body.classList.toggle('ai-chat-open', ui.aiPanelOpen)
  document.body.classList.toggle('ai-chat-list-open', ui.aiPanelOpen && listVisible.value)
}

watch([() => ui.aiPanelOpen, listVisible], syncBodyClasses, { immediate: true })

onBeforeUnmount(() => {
  document.body.classList.remove('ai-chat-open', 'ai-chat-list-open')
})

// --- list drawer ------------------------------------------------------------
const listRef = ref<HTMLElement | null>(null)
const messageList = ref<InstanceType<typeof MessageList> | null>(null)
const messagesEl = computed<HTMLElement | null>(() => messageList.value?.$el ?? null)

// Back stack (legacy 'ai-chat-panel' registration): Escape / the mobile back
// button close the panel. On phones the list drawer is an overlay on top of
// it and closes first.
onMounted(() => register('ai-chat-panel', () => ui.closeAiPanel()))
onBeforeUnmount(() => unregister('ai-chat-panel'))
useBackStack(
  computed(() => listVisible.value && narrow.value),
  'ai-chat-list',
  () => {
    listVisible.value = false
  },
)

// Mobile gestures, mirroring the gallery sidebar (legacy setupListSwipe /
// setupMainSwipe): swipe left on the open list closes it, swipe right from
// the left edge of the message area opens it. The edge zone only — the rest
// of the messages host horizontally scrollable tool-card bodies.
useSwipe(listRef, {
  onSwipe: (direction) => {
    if (direction === 'left') listVisible.value = false
  },
})
useSwipe(messagesEl, {
  start: (point) => inLeftZone(point.x, window.innerWidth, 0.3),
  onSwipe: (direction) => {
    if (direction === 'right' && !listVisible.value) toggleList()
  },
})

function toggleList(): void {
  if (listVisible.value) listVisible.value = false
  else {
    listVisible.value = true
    void store.loadConversations()
  }
}

function onSelectConversation(): void {
  agentMenuOpen.value = false
  // On phones the list overlays the conversation — close it, like the
  // folder sidebar does after picking a folder.
  if (narrow.value) listVisible.value = false
}

function resetToDraft(): void {
  store.newDraft()
  if (narrow.value) listVisible.value = false
}

// --- header ------------------------------------------------------------------
const title = computed(() => {
  if (!store.activeConversationId) return 'New chat'
  const conv = store.conversations.find((c) => String(c.id) === String(store.activeConversationId))
  return conv?.title || 'New chat'
})

const agentIcon = computed(() =>
  agentIconSvg(store.activeAgent ? store.activeAgent.icon : 'sparkles', 15),
)

const agentIconColor = computed(() =>
  store.activeAgent ? agentColor(store.activeAgent.color_index) : '',
)

const agentBtnTitle = computed(() =>
  store.activeAgent && store.activeAgent.description
    ? `${store.activeAgent.name} — ${store.activeAgent.description}`
    : 'Choose agent',
)

const modelBadge = computed(() => {
  const s = store.settings
  if (s && (s.model_display_name || s.active_model_id)) return null
  return 'No model configured'
})

const modelBadgeText = computed(() => {
  const s = store.settings
  if (!s || !(s.model_display_name || s.active_model_id)) return 'No model configured'
  return (
    (s.model_display_name || s.active_model_id) +
    ' · ' +
    (s.provider_label || PROTOCOL_LABELS[s.protocol ?? ''] || 'unknown')
  )
})

const modelBadgeTitle = computed(() => {
  const s = store.settings
  if (s && (s.model_display_name || s.active_model_id)) {
    return s.supports_vision === false
      ? 'This model may not support images'
      : 'Active model'
  }
  return 'Set up a provider in Settings → AI Assistant'
})

function onDocClick(e: MouseEvent): void {
  if (!agentMenuOpen.value) return
  const target = e.target as HTMLElement | null
  if (target?.closest('.ai-agent-menu') || target?.closest('.ai-chat-agent-btn')) return
  agentMenuOpen.value = false
}

onMounted(() => {
  // Restore the user's panel width, then refresh settings → agents and the
  // conversation list (legacy open()) and focus the composer.
  const saved = Number(localStorage.getItem(WIDTH_KEY))
  if (saved > 0) applyWidth(saved)
  void store.load()
  document.addEventListener('click', onDocClick)
  void nextTick(() => composer.value?.focus())
})

onBeforeUnmount(() => {
  document.removeEventListener('click', onDocClick)
})
</script>

<template>
  <div class="ai-chat-panel">
    <!-- Desktop: width drag handle on the panel's right edge -->
    <div
      class="ai-chat-resize"
      :class="{ dragging: resizing }"
      title="Drag to resize"
      aria-label="Resize chat panel"
      @pointerdown="onResizeStart"
    ></div>

    <!-- Conversation list: in-panel column on desktop (widens the panel and
         pushes the content), fixed overlay drawer on mobile -->
    <aside ref="listRef" class="ai-chat-list">
      <div class="ai-chat-list-header">
        <span class="ai-chat-list-title">Chats</span>
        <button
          type="button"
          class="ai-chat-icon-btn ai-chat-list-close"
          title="Close chat list"
          aria-label="Close chat list"
          @click="listVisible = false"
        >
          <svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" width="16" height="16">
            <line x1="18" y1="6" x2="6" y2="18" />
            <line x1="6" y1="6" x2="18" y2="18" />
          </svg>
        </button>
        <button type="button" class="btn btn-small" @click="resetToDraft">New chat</button>
      </div>
      <ConversationList @select="onSelectConversation" />
    </aside>

    <div class="ai-chat-inner">
      <div class="ai-chat-main">
        <header class="ai-chat-header">
          <button
            type="button"
            class="ai-chat-icon-btn"
            title="Toggle chat list"
            aria-label="Toggle chat list"
            @click="toggleList"
          >
            <svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" width="18" height="18">
              <line x1="3" y1="6" x2="21" y2="6" />
              <line x1="3" y1="12" x2="21" y2="12" />
              <line x1="3" y1="18" x2="21" y2="18" />
            </svg>
          </button>
          <button
            type="button"
            class="ai-chat-agent-btn"
            :class="{ 'ai-agent-custom': !!store.activeAgent }"
            :title="agentBtnTitle"
            aria-label="Choose agent"
            @click.stop="agentMenuOpen = !agentMenuOpen"
          >
            <span class="ai-agent-chip-icon" :style="agentIconColor ? { color: agentIconColor } : undefined" v-html="agentIcon"></span>
            <span class="ai-agent-chip-name">{{ store.activeAgent ? store.activeAgent.name : 'Assistant' }}</span>
            <svg class="ai-agent-chip-chevron" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" width="14" height="14">
              <polyline points="6 9 12 15 18 9" />
            </svg>
          </button>
          <span class="ai-chat-title">{{ title }}</span>
          <span
            class="ai-chat-model-badge"
            :class="{ 'ai-chat-badge-empty': modelBadge }"
            :title="modelBadgeTitle"
          >
            {{ modelBadgeText }}
          </span>
          <button
            type="button"
            class="ai-chat-icon-btn"
            title="Close"
            aria-label="Close AI chat"
            @click="ui.closeAiPanel()"
          >
            <svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" width="18" height="18">
              <line x1="18" y1="6" x2="6" y2="18" />
              <line x1="6" y1="6" x2="18" y2="18" />
            </svg>
          </button>
        </header>

        <AgentMenu v-if="agentMenuOpen" @close="agentMenuOpen = false" />

        <MessageList ref="messageList" />

        <ApprovalCards
          @decide-vision="(action) => void store.decideVision(action)"
          @decide-tool="(action) => void store.decideTool(action)"
        />

        <Composer ref="composer" />
      </div>
    </div>
  </div>
</template>