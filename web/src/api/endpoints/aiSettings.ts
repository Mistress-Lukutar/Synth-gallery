/** Per-user AI provider/model/settings endpoints (DEK-gated). */
import { apiGet, apiSend } from '../client'

export interface AiProvider {
  id: number
  label: string
  protocol: string
  base_url: string
  api_key_masked: string | null
  model_count: number
  [key: string]: unknown
}

export interface AiModel {
  model_id: string
  display_name?: string | null
  supports_vision?: boolean | null
  supports_tools?: boolean | null
  reasoning_support?: string | null
  context_tokens?: number | null
  max_output_tokens?: number | null
  [key: string]: unknown
}

export interface AiSettings {
  active_provider_id: number | null
  active_model_id: string | null
  provider_label?: string | null
  protocol?: string | null
  model_display_name?: string | null
  supports_vision?: boolean | null
  supports_tools?: boolean | null
  context_tokens?: number | null
  max_output_tokens?: number | null
  reasoning_effort?: string | null
  memory_enabled?: boolean
  memory_folder_id?: string | null
  [key: string]: unknown
}

export function listProviders(): Promise<{ providers: AiProvider[] }> {
  return apiGet<{ providers: AiProvider[] }>('/api/user/ai/providers')
}

export function createProvider(body: {
  label: string
  protocol: string
  base_url: string
  api_key: string
}): Promise<{ provider?: AiProvider }> {
  return apiSend('/api/user/ai/providers', 'POST', body)
}

export function updateProvider(
  providerId: number,
  body: { label?: string; protocol?: string; base_url?: string; api_key?: string | null },
): Promise<{ provider?: AiProvider }> {
  return apiSend(`/api/user/ai/providers/${providerId}`, 'PUT', body)
}

export function deleteProvider(providerId: number): Promise<unknown> {
  return apiSend(`/api/user/ai/providers/${providerId}`, 'DELETE')
}

export function fetchModels(providerId: number): Promise<{ models: AiModel[]; provider?: AiProvider }> {
  return apiSend(`/api/user/ai/providers/${providerId}/fetch-models`, 'POST')
}

export function saveModelLimits(
  providerId: number,
  modelId: string,
  body: { context_tokens: number | null; max_output_tokens: number | null },
): Promise<unknown> {
  return apiSend(
    `/api/user/ai/providers/${providerId}/models/${encodeURIComponent(modelId)}/limits`,
    'PUT',
    body,
  )
}

export function saveModelReasoning(
  providerId: number,
  modelId: string,
  support: string | null,
): Promise<unknown> {
  return apiSend(
    `/api/user/ai/providers/${providerId}/models/${encodeURIComponent(modelId)}/reasoning`,
    'PUT',
    { support },
  )
}

export function getSettings(): Promise<{ settings: AiSettings }> {
  return apiGet<{ settings: AiSettings }>('/api/user/ai/settings')
}

export function updateSettings(body: {
  active_provider_id: number | null
  active_model_id: string | null
}): Promise<{ settings: AiSettings }> {
  return apiSend('/api/user/ai/settings', 'PUT', body)
}

export function updateReasoning(effort: string | null): Promise<{ settings: AiSettings }> {
  return apiSend('/api/user/ai/settings/reasoning', 'PUT', { effort })
}

export function updateMemory(body: {
  enabled: boolean
  folder_id?: string | null
}): Promise<{ settings: AiSettings }> {
  return apiSend('/api/user/ai/settings/memory', 'PUT', body)
}