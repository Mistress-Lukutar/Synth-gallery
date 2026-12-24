<script setup lang="ts">
/**
 * Agent picker dropdown — port of renderAgentMenu/agentMenuItem in
 * ai-chat.js: the default Assistant entry, one row per agent, separator
 * and the "Manage agents…" link to Settings.
 */
import { agentColor, agentIconSvg } from '../../lib/agentIcons'
import type { AiAgent } from '../../api/endpoints/aiAgents'
import { useAiChatStore } from '../../stores/aiChat'

const emit = defineEmits<{ close: [] }>()

const store = useAiChatStore()

function iconOf(agent: AiAgent | null): string {
  return agentIconSvg(agent ? agent.icon : 'sparkles', 15)
}

function colorOf(agent: AiAgent | null): string {
  return agent ? agentColor(agent.color_index) : ''
}

function isActive(agent: AiAgent | null): boolean {
  return (agent ? agent.id : null) === store.currentAgentId
}

function pick(agent: AiAgent | null): void {
  emit('close')
  void store.selectAgent(agent ? agent.id : null)
}
</script>

<template>
  <div class="ai-agent-menu">
    <button
      type="button"
      class="ai-agent-menu-item"
      :class="{ active: isActive(null) }"
      @click="pick(null)"
    >
      <span class="ai-agent-menu-icon" :style="colorOf(null) ? { color: colorOf(null) } : undefined" v-html="iconOf(null)"></span>
      <span class="ai-agent-menu-text">
        <span class="ai-agent-menu-name">Assistant</span>
        <span class="ai-agent-menu-desc">No persona, all tools</span>
      </span>
      <span v-if="isActive(null)" class="ai-agent-menu-check">✓</span>
    </button>
    <button
      v-for="agent in store.agents"
      :key="agent.id"
      type="button"
      class="ai-agent-menu-item"
      :class="{ active: isActive(agent) }"
      @click="pick(agent)"
    >
      <span class="ai-agent-menu-icon" :style="{ color: colorOf(agent) }" v-html="iconOf(agent)"></span>
      <span class="ai-agent-menu-text">
        <span class="ai-agent-menu-name">{{ agent.name }}</span>
        <span class="ai-agent-menu-desc">
          {{ agent.description || 'No persona, all tools' }}
        </span>
      </span>
      <span v-if="isActive(agent)" class="ai-agent-menu-check">✓</span>
    </button>
    <div class="ai-agent-menu-separator"></div>
    <RouterLink class="ai-agent-menu-manage" to="/settings" @click="emit('close')">
      Manage agents…
    </RouterLink>
  </div>
</template>