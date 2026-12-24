<script setup lang="ts">
/**
 * AI chat panel — Vue port of the ai-chat.js panel shell (PANEL_TEMPLATE /
 * buildPanel). State + streaming live in stores/aiChat.ts; this component
 * only renders and forwards user intents.
 *
 * The conversation list is teleported to <body> (legacy buildPanel detaches
 * it from the panel: the panel is a stacking context and a descendant can
 * never paint below it — inside the panel the drawer would slide above the
 * chat). Open state is mirrored onto <body> classes so the CSS push rules
 * and the drawer visibility work (legacy syncBodyClasses).
 */
import { computed, nextTick, onBeforeUnmount, onMounted, ref, watch } from 'vue'
import { PROTOCOL_LABELS } from './protocolLabels'
import AgentMenu from './AgentMenu.vue'
import ApprovalCards from './ApprovalCards.vue'
import Composer from './Composer.vue'
import ConversationList from './ConversationList.vue'
import MessageList from './MessageList.vue'
import { agentColor, agentIconSvg } from '../../lib/agentIcons'
import { useAiChatStore } from '../../stores/aiChat'
import { useUiStore } from '../../stores/ui'

const store = useAiChatStore()
const ui = useUiStore()

const listVisible = ref(false)
const agentMenuOpen = ref(false)
const composer = ref<InstanceType<typeof Composer> | null>(null)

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
function isNarrowViewport(): boolean {
  return typeof window !== 'undefined' && !!window.matchMedia &&
    window.matchMedia('(max-width: 900px)').matches
}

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
  if (isNarrowViewport()) listVisible.value = false
}

function resetToDraft(): void {
  store.newDraft()
  if (isNarrowViewport()) listVisible.value = false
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
  // Opening the panel refreshes settings → agents and the conversation list
  // (legacy open()), then focuses the composer.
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
    <!-- Detached list drawer (paints below the panel on desktop, above on mobile) -->
    <Teleport to="body">
      <aside class="ai-chat-list">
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
    </Teleport>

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
            @click="ui.toggleAiPanel()"
          >
            <svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" width="18" height="18">
              <line x1="18" y1="6" x2="6" y2="18" />
              <line x1="6" y1="6" x2="18" y2="18" />
            </svg>
          </button>
        </header>

        <AgentMenu v-if="agentMenuOpen" @close="agentMenuOpen = false" />

        <MessageList />

        <ApprovalCards
          @decide-vision="(action) => void store.decideVision(action)"
          @decide-tool="(action) => void store.decideTool(action)"
        />

        <Composer ref="composer" />
      </div>
    </div>
  </div>
</template>