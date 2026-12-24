<script setup lang="ts">
/**
 * Conversation list body — port of renderConversations/onConversationListClick
 * in ai-chat.js: agent-grouped rows with collapsible headers (persisted by
 * the store), per-agent "new chat" buttons and delete-with-confirm items.
 */
import { agentColor, agentIconSvg } from '../../lib/agentIcons'
import type { AiAgent } from '../../api/endpoints/aiAgents'
import { useAiChatStore } from '../../stores/aiChat'

const emit = defineEmits<{ select: [] }>()

const store = useAiChatStore()

function groupIcon(group: { agent: AiAgent | null }): string {
  return agentIconSvg(group.agent ? group.agent.icon : 'sparkles', 13)
}

function groupColor(group: { agent: AiAgent | null }): string {
  return group.agent ? agentColor(group.agent.color_index) : ''
}

function isCollapsed(key: string): boolean {
  return !!store.collapsedGroups[key]
}

async function onDelete(id: string): Promise<void> {
  if (!window.confirm('Delete this chat?')) return
  await store.deleteConversationById(id)
}

async function onNewChat(group: { agent: AiAgent | null }): Promise<void> {
  await store.selectAgent(group.agent ? group.agent.id : null)
}
</script>

<template>
  <div class="ai-chat-conversations">
    <p v-if="!store.conversations.length" class="ai-chat-list-empty">No chats yet</p>
    <template v-for="group in store.groupedConversations" :key="group.key">
      <div
        class="ai-chat-group-header"
        :class="{ collapsed: isCollapsed(group.key) }"
        @click="store.toggleGroupCollapsed(group.key)"
      >
        <svg
          class="ai-chat-group-chevron"
          viewBox="0 0 24 24"
          fill="none"
          stroke="currentColor"
          stroke-width="2"
          width="12"
          height="12"
        >
          <polyline points="6 9 12 15 18 9" />
        </svg>
        <span
          class="ai-chat-group-icon"
          :style="groupColor(group) ? { color: groupColor(group) } : undefined"
          v-html="groupIcon(group)"
        ></span>
        <span class="ai-chat-group-name">{{ group.agent ? group.agent.name : 'Assistant' }}</span>
        <button
          type="button"
          class="ai-chat-group-new"
          :title="`New chat with ${group.agent ? group.agent.name : 'Assistant'}`"
          :aria-label="`New chat with ${group.agent ? group.agent.name : 'Assistant'}`"
          @click.stop="onNewChat(group)"
        >
          <svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" width="13" height="13">
            <line x1="12" y1="5" x2="12" y2="19" />
            <line x1="5" y1="12" x2="19" y2="12" />
          </svg>
        </button>
      </div>
      <template v-if="!isCollapsed(group.key)">
        <div
          v-for="c in group.items"
          :key="String(c.id)"
          class="ai-chat-conversation-item"
          :class="{ active: String(c.id) === String(store.activeConversationId) }"
          @click="
            emit('select')
            void store.openConversation(String(c.id))
          "
        >
          <span class="ai-chat-conversation-title" :title="c.title || 'Untitled chat'">
            {{ c.title || 'Untitled chat' }}
          </span>
          <button
            type="button"
            class="ai-chat-conversation-delete"
            title="Delete chat"
            aria-label="Delete chat"
            @click.stop="onDelete(String(c.id))"
          >
            <svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" width="13" height="13">
              <line x1="18" y1="6" x2="6" y2="18" />
              <line x1="6" y1="6" x2="18" y2="18" />
            </svg>
          </button>
        </div>
      </template>
    </template>
  </div>
</template>