<script setup lang="ts">
/**
 * AI Agents settings section — Vue port of settings-ai-agents.js: agent
 * cards with inline editor (name/description/icon/color/prompt/tools) and
 * duplicate/delete actions.
 */
import { computed, onMounted, reactive, ref } from 'vue'
import {
  createAgent,
  deleteAgent,
  duplicateAgent,
  listAgents,
  updateAgent,
  type AgentTool,
  type AiAgent,
} from '../../api/endpoints/aiAgents'
import { AGENT_COLORS, AGENT_ICONS, agentColor, agentIconSvg } from '../../lib/agentIcons'
import { useUiStore } from '../../stores/ui'

const CATEGORY_ORDER = ['library', 'tags', 'items', 'notes', 'structure', 'vision', 'web']
const CATEGORY_LABELS: Record<string, string> = {
  library: 'Library (read-only)',
  tags: 'Tags',
  items: 'Item metadata',
  notes: 'Notes',
  structure: 'Folders & albums',
  vision: 'Vision',
  web: 'Web (external sites, confirmed)',
}

const ui = useUiStore()
const agents = ref<AiAgent[]>([])
const toolCatalogue = ref<AgentTool[]>([])
const editingAgentId = ref<'new' | number | null>(null)

const form = reactive({
  name: '',
  description: '',
  system_prompt: '',
  icon: 'sparkles',
  color_index: 0,
  tools: [] as string[],
})

const toolGroups = computed(() =>
  CATEGORY_ORDER.map((category) => ({
    category,
    label: CATEGORY_LABELS[category] ?? category,
    tools: toolCatalogue.value.filter((t) => t.category === category),
  })).filter((g) => g.tools.length),
)

onMounted(() => void load())

async function load(): Promise<void> {
  try {
    const data = await listAgents()
    agents.value = data.agents
    toolCatalogue.value = data.tools
  } catch (e) {
    ui.showToast(e instanceof Error ? e.message : 'Failed to load agents', true)
  }
}

function openNew(): void {
  editingAgentId.value = 'new'
  form.name = ''
  form.description = ''
  form.system_prompt = ''
  form.icon = 'sparkles'
  form.color_index = 0
  form.tools = []
}

function openEdit(agent: AiAgent): void {
  editingAgentId.value = agent.id
  form.name = agent.name
  form.description = agent.description || ''
  form.system_prompt = agent.system_prompt || ''
  form.icon = agent.icon || 'sparkles'
  form.color_index = agent.color_index || 0
  form.tools = [...(agent.tools || [])]
}

function toggleTool(name: string): void {
  const at = form.tools.indexOf(name)
  if (at >= 0) form.tools.splice(at, 1)
  else form.tools.push(name)
}

function toggleGroup(category: string, checked: boolean): void {
  const names = toolCatalogue.value.filter((t) => t.category === category).map((t) => t.name)
  for (const name of names) {
    const at = form.tools.indexOf(name)
    if (checked && at < 0) form.tools.push(name)
    if (!checked && at >= 0) form.tools.splice(at, 1)
  }
}

function groupChecked(category: string): boolean {
  const names = toolCatalogue.value.filter((t) => t.category === category).map((t) => t.name)
  return names.length > 0 && names.every((n) => form.tools.includes(n))
}

async function save(): Promise<void> {
  const name = form.name.trim()
  if (!name) {
    ui.showToast('Name is required', true)
    return
  }
  const payload = {
    name,
    description: form.description.trim(),
    system_prompt: form.system_prompt,
    icon: form.icon,
    color_index: form.color_index,
    tools: [...form.tools],
  }
  try {
    if (editingAgentId.value === 'new') await createAgent(payload)
    else if (typeof editingAgentId.value === 'number') await updateAgent(editingAgentId.value, payload)
    ui.showToast(editingAgentId.value === 'new' ? 'Agent created' : 'Agent saved')
    editingAgentId.value = null
    await load()
  } catch (e) {
    ui.showToast(e instanceof Error ? e.message : 'Failed to save agent', true)
  }
}

async function onDelete(agent: AiAgent): Promise<void> {
  if (!window.confirm(`Delete agent "${agent.name}"? Existing chats keep their history.`)) return
  try {
    await deleteAgent(agent.id)
    ui.showToast('Agent deleted')
    await load()
  } catch (e) {
    ui.showToast(e instanceof Error ? e.message : 'Failed to delete agent', true)
  }
}

async function onDuplicate(agent: AiAgent): Promise<void> {
  try {
    const data = await duplicateAgent(agent.id)
    ui.showToast('Agent duplicated')
    editingAgentId.value = data.agent ? data.agent.id : null
    await load()
    if (data.agent) openEdit(data.agent)
  } catch (e) {
    ui.showToast(e instanceof Error ? e.message : 'Failed to duplicate agent', true)
  }
}
</script>

<template>
  <div class="settings-section">
    <h2>
      <svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2">
        <path d="M20.6 13.4 12 22 2 12V2h10l8.6 8.6a2 2 0 0 1 0 2.8z" />
        <circle cx="7.5" cy="7.5" r="1" />
      </svg>
      AI Agents
    </h2>
    <p>
      Agents give the chat a system prompt and a limited set of tools. Pick one in the chat header;
      built-in agents can be duplicated and customized.
    </p>

    <div id="ai-agents-list" class="ai-agents-list">
      <div v-if="editingAgentId === 'new'" class="ai-agent-card">
        <div class="form-stack ai-agent-form">
          <input v-model="form.name" type="text" placeholder="Agent name" maxlength="64" />
          <input v-model="form.description" type="text" placeholder="Short description (shown in the picker)" maxlength="200" />
          <div class="ai-agent-form-label">Icon</div>
          <div class="ai-icon-grid">
            <button
              v-for="name in AGENT_ICONS"
              :key="name"
              type="button"
              class="ai-icon-option"
              :class="{ selected: name === form.icon }"
              :title="name"
              @click="form.icon = name"
            >
              <span v-html="agentIconSvg(name, 16)"></span>
            </button>
          </div>
          <div class="ai-agent-form-label">Color</div>
          <div class="ai-color-grid">
            <button
              v-for="(color, index) in AGENT_COLORS"
              :key="color"
              type="button"
              class="ai-color-option"
              :class="{ selected: index === form.color_index }"
              :style="{ background: color }"
              :aria-label="`Color ${index + 1}`"
              @click="form.color_index = index"
            ></button>
          </div>
          <div class="ai-agent-form-label">System prompt</div>
          <textarea v-model="form.system_prompt" rows="7" spellcheck="false" placeholder="You are a meticulous tagging assistant..."></textarea>
          <div class="ai-agent-form-label">Tools the agent may use</div>
          <div class="ai-tool-groups">
            <div v-for="group in toolGroups" :key="group.category" class="ai-tool-group" :data-category="group.category">
              <label class="ai-tool-group-header">
                <input
                  type="checkbox"
                  :checked="groupChecked(group.category)"
                  @change="toggleGroup(group.category, ($event.target as HTMLInputElement).checked)"
                />
                <span>{{ group.label }}</span>
              </label>
              <label v-for="tool in group.tools" :key="tool.name" class="ai-tool-row" :title="tool.description">
                <input type="checkbox" :checked="form.tools.includes(tool.name)" @change="toggleTool(tool.name)" />
                <span class="ai-tool-name">{{ tool.name }}</span>
                <span v-if="tool.confirmation === 'always'" class="ai-tool-confirm-badge" title="Asks for your approval before running">
                  confirm
                </span>
              </label>
            </div>
            <p v-if="!toolGroups.length" class="ai-agents-empty">No tools available</p>
          </div>
          <div class="ai-agent-form-actions">
            <button type="button" class="btn btn-small" @click="save">Save</button>
            <button type="button" class="btn btn-small btn-secondary" @click="editingAgentId = null">Cancel</button>
          </div>
        </div>
      </div>

      <div v-for="agent in agents" :key="agent.id" class="ai-agent-card" :data-agent-id="agent.id">
        <div v-if="editingAgentId === agent.id" class="form-stack ai-agent-form">
          <input v-model="form.name" type="text" placeholder="Agent name" maxlength="64" />
          <input v-model="form.description" type="text" placeholder="Short description (shown in the picker)" maxlength="200" />
          <div class="ai-agent-form-label">Icon</div>
          <div class="ai-icon-grid">
            <button
              v-for="name in AGENT_ICONS"
              :key="name"
              type="button"
              class="ai-icon-option"
              :class="{ selected: name === form.icon }"
              :title="name"
              @click="form.icon = name"
            >
              <span v-html="agentIconSvg(name, 16)"></span>
            </button>
          </div>
          <div class="ai-agent-form-label">Color</div>
          <div class="ai-color-grid">
            <button
              v-for="(color, index) in AGENT_COLORS"
              :key="color"
              type="button"
              class="ai-color-option"
              :class="{ selected: index === form.color_index }"
              :style="{ background: color }"
              :aria-label="`Color ${index + 1}`"
              @click="form.color_index = index"
            ></button>
          </div>
          <div class="ai-agent-form-label">System prompt</div>
          <textarea v-model="form.system_prompt" rows="7" spellcheck="false"></textarea>
          <div class="ai-agent-form-label">Tools the agent may use</div>
          <div class="ai-tool-groups">
            <div v-for="group in toolGroups" :key="group.category" class="ai-tool-group" :data-category="group.category">
              <label class="ai-tool-group-header">
                <input
                  type="checkbox"
                  :checked="groupChecked(group.category)"
                  @change="toggleGroup(group.category, ($event.target as HTMLInputElement).checked)"
                />
                <span>{{ group.label }}</span>
              </label>
              <label v-for="tool in group.tools" :key="tool.name" class="ai-tool-row" :title="tool.description">
                <input type="checkbox" :checked="form.tools.includes(tool.name)" @change="toggleTool(tool.name)" />
                <span class="ai-tool-name">{{ tool.name }}</span>
                <span v-if="tool.confirmation === 'always'" class="ai-tool-confirm-badge" title="Asks for your approval before running">
                  confirm
                </span>
              </label>
            </div>
          </div>
          <div class="ai-agent-form-actions">
            <button type="button" class="btn btn-small" @click="save">Save</button>
            <button type="button" class="btn btn-small btn-secondary" @click="editingAgentId = null">Cancel</button>
          </div>
        </div>

        <div v-else class="ai-agent-row">
          <span
            class="ai-agent-avatar"
            :style="{
              width: '34px',
              height: '34px',
              color: agentColor(agent.color_index),
              borderColor: agentColor(agent.color_index) + '55',
              background: agentColor(agent.color_index) + '1a',
            }"
            v-html="agentIconSvg(agent.icon || 'sparkles', 19)"
          ></span>
          <div class="ai-agent-info">
            <div class="ai-agent-name">
              {{ agent.name }}
              <span v-if="agent.is_builtin" class="ai-agent-badge">Built-in</span>
            </div>
            <div v-if="agent.description" class="ai-agent-desc">{{ agent.description }}</div>
            <div class="ai-agent-meta">{{ (agent.tools || []).length }} tool{{ (agent.tools || []).length === 1 ? '' : 's' }}</div>
          </div>
          <div class="credential-actions">
            <button v-if="!agent.is_builtin" type="button" class="btn btn-small btn-secondary" @click="openEdit(agent)">
              Edit
            </button>
            <button type="button" class="btn btn-small btn-secondary" @click="onDuplicate(agent)">Duplicate</button>
            <button v-if="!agent.is_builtin" type="button" class="btn btn-small btn-danger" @click="onDelete(agent)">
              Delete
            </button>
          </div>
        </div>
      </div>

      <p v-if="!agents.length" class="ai-agents-empty">No agents yet</p>
    </div>

    <button type="button" id="ai-add-agent-btn" class="btn btn-secondary btn-small" @click="openNew">
      Add agent
    </button>
  </div>
</template>