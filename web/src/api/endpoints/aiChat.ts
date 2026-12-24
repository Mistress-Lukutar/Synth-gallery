/**
 * AI chat conversation endpoints — mirrors app/routes/ai_chat.py.
 *
 * The streamed turns (POST .../messages, the vision/tool decision
 * continuations) are NOT fetched here: streaming lives in lib/chatEvents.ts
 * (streamChat over api/sse.ts). This module carries the plain REST calls
 * plus the path/body builders for the streamed ones.
 */
import { apiGet, apiSend } from '../client'
import type { HistoryPayload } from '../../lib/chatEvents'

export interface ChatConversation {
  id: string
  title: string | null
  agent_id: number | null
  created_at?: string | null
  updated_at?: string | null
  [key: string]: unknown
}

export interface SendMessageBody {
  text: string
  item_ids?: string[]
  album_ids?: string[]
  /** Sibling-version replace of an earlier user message (edit/retry). */
  edit_of_message_id?: number
}

export interface DecisionBody {
  approved: boolean
  always_allow: boolean
}

export function listConversations(): Promise<{ conversations: ChatConversation[] }> {
  return apiGet<{ conversations: ChatConversation[] }>('/api/ai/chat/conversations')
}

export function createConversation(agentId?: number | null): Promise<{ conversation?: ChatConversation }> {
  const body: { agent_id?: number } = {}
  if (agentId != null) body.agent_id = agentId
  return apiSend('/api/ai/chat/conversations', 'POST', body)
}

export function deleteConversation(conversationId: string): Promise<{ status: string }> {
  return apiSend(
    `/api/ai/chat/conversations/${encodeURIComponent(conversationId)}`,
    'DELETE',
  )
}

/**
 * The active branch's messages + the paused vision/tool approval payloads.
 * (GET has no `edit_of_message_id` — that field belongs to the streamed
 * POST body; see SendMessageBody.)
 */
export function getMessages(conversationId: string): Promise<HistoryPayload> {
  return apiGet<HistoryPayload>(
    `/api/ai/chat/conversations/${encodeURIComponent(conversationId)}/messages`,
  )
}

/** Path of the streamed message turn (used by lib/chatEvents.streamChat). */
export function messageStreamPath(conversationId: string): string {
  return `/api/ai/chat/conversations/${encodeURIComponent(conversationId)}/messages`
}

export function branchConversation(
  conversationId: string,
  messageId: number,
): Promise<unknown> {
  return apiSend(
    `/api/ai/chat/conversations/${encodeURIComponent(conversationId)}/branch`,
    'POST',
    { message_id: messageId },
  )
}

/**
 * Vision decision: path + body for the streamed continuation (the decision
 * endpoint answers with an SSE stream, so the store hands these to
 * lib/chatEvents.streamChat instead of awaiting JSON here).
 */
export function visionDecision(
  conversationId: string,
  requestId: string,
  decision: DecisionBody,
): { path: string; body: DecisionBody } {
  return {
    path:
      `/api/ai/chat/conversations/${encodeURIComponent(conversationId)}` +
      `/vision/${encodeURIComponent(requestId)}/decision`,
    body: decision,
  }
}

/** Tool-confirmation decision (same streamed-continuation shape). */
export function toolDecision(
  conversationId: string,
  requestId: string,
  decision: DecisionBody,
): { path: string; body: DecisionBody } {
  return {
    path:
      `/api/ai/chat/conversations/${encodeURIComponent(conversationId)}` +
      `/tools/${encodeURIComponent(requestId)}/decision`,
    body: decision,
  }
}