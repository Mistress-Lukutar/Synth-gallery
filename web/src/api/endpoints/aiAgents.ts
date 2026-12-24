/** AI agent CRUD endpoints (Settings → AI Agents). */
import { apiGet, apiSend } from '../client'

export interface AgentTool {
  name: string
  description: string
  category: string
  confirmation: string
}

export interface AiAgent {
  id: number
  name: string
  description: string
  system_prompt: string
  icon: string
  color_index: number
  tools: string[]
  builtin_key?: string | null
  sort_order?: number
  [key: string]: unknown
}

export interface AgentBody {
  name?: string
  description?: string
  system_prompt?: string
  icon?: string
  color_index?: number
  tools?: string[]
}

export function listAgents(): Promise<{ agents: AiAgent[]; tools: AgentTool[] }> {
  return apiGet<{ agents: AiAgent[]; tools: AgentTool[] }>('/api/user/ai/agents')
}

export function createAgent(body: AgentBody): Promise<{ agent?: AiAgent }> {
  return apiSend('/api/user/ai/agents', 'POST', body)
}

export function updateAgent(agentId: number, body: AgentBody): Promise<{ agent?: AiAgent }> {
  return apiSend(`/api/user/ai/agents/${agentId}`, 'PUT', body)
}

export function deleteAgent(agentId: number): Promise<unknown> {
  return apiSend(`/api/user/ai/agents/${agentId}`, 'DELETE')
}

export function duplicateAgent(agentId: number): Promise<{ agent?: AiAgent }> {
  return apiSend(`/api/user/ai/agents/${agentId}/duplicate`, 'POST')
}

export function setActiveAgent(agentId: number | null): Promise<unknown> {
  return apiSend('/api/user/ai/agents/active', 'PUT', { active_agent_id: agentId })
}