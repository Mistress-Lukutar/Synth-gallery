/**
 * AI chat turn logic — pure port of app/static/js/ai-chat.js.
 *
 * Holds the SSE event reducer (applyChatEvent), the chat state shapes
 * (messages/parts, pending vision/tool approvals), history hydration
 * (stateFromMessages) and the pure composer/list helpers (reasoning chip,
 * attachments, conversation grouping). No DOM, no Vue: the Pinia store in
 * stores/aiChat.ts owns the mutable state and the network wiring.
 */
import { streamSse, type SseFrame } from '../api/sse'

// ============================================================================
// Constants (pure helpers, Jest-proven in the legacy suite)
// ============================================================================

const DEFAULT_BASE_URLS: Record<string, string> = {
  openai_compatible: 'https://api.openai.com/v1',
  anthropic: 'https://api.anthropic.com/v1',
  google_gemini: 'https://generativelanguage.googleapis.com/v1beta',
}

/** Default provider base URL per protocol; unknown falls back to OpenAI. */
export function defaultBaseUrl(protocol: string | null | undefined): string {
  return DEFAULT_BASE_URLS[protocol ?? ''] || DEFAULT_BASE_URLS.openai_compatible!
}

// ============================================================================
// Chat state shapes
// ============================================================================

export type ToolStatus = 'running' | 'done' | 'error' | 'expired'

export interface VisionItem {
  id: string
  title?: string | null
}

/** Loose part: unknown server part types (image_ref, ...) survive as-is. */
export interface ChatPart {
  type: string
  text?: string
  item_ids?: string[]
  call_id?: string | null
  name?: string
  args?: unknown
  status?: ToolStatus
  summary?: string | null
  result?: string | null
  images?: string[]
  [key: string]: unknown
}

export interface ChatMessage {
  role: 'user' | 'assistant' | 'tool'
  parts: ChatPart[]
  /** Tree metadata (history-loaded messages; optimistic echoes are null). */
  id?: number | null
  parentId?: number | null
  siblingIds?: number[]
  version?: number | null
  versionCount?: number | null
}

export interface PendingVision {
  request_id: string
  /** Set when restored from the history payload (paused view_images call). */
  call_id?: string | null
  items: VisionItem[]
}

export interface PendingToolConfirm {
  request_id: string
  call_id: string | null
  name: string | null
  arguments: unknown
}

export interface ChatState {
  messages: ChatMessage[]
  streaming: boolean
  pendingVision: PendingVision | null
  pendingToolConfirm: PendingToolConfirm | null
  stopReason: string | null
}

/**
 * Normalized SSE event: the frame's JSON data merged with its event name.
 * One loose shape (like the legacy JS): `type` selects the reducer branch
 * and every documented field is optional.
 */
export interface ChatEvent {
  type: string
  text?: string
  call_id?: string | null
  name?: string
  arguments?: unknown
  request_id?: string
  items?: VisionItem[]
  summary?: string | null
  content?: unknown
  is_error?: boolean
  stop_reason?: string | null
  message?: unknown
  [key: string]: unknown
}

export function newChatState(): ChatState {
  return {
    messages: [],
    streaming: false,
    pendingVision: null,
    pendingToolConfirm: null,
    stopReason: null,
  }
}

function cloneState(state: ChatState | null | undefined): ChatState {
  const safe = state || newChatState()
  const messages: ChatMessage[] = safe.messages.map((m) => ({
    role: m.role,
    parts: (m.parts || []).map((p) => Object.assign({}, p)),
    // Tree metadata (history-loaded user messages only).
    id: m.id != null ? m.id : null,
    parentId: m.parentId != null ? m.parentId : null,
    siblingIds: Array.isArray(m.siblingIds) ? m.siblingIds.slice() : [],
    version: m.version != null ? m.version : null,
    versionCount: m.versionCount != null ? m.versionCount : null,
  }))
  return {
    messages,
    streaming: !!safe.streaming,
    pendingVision: safe.pendingVision
      ? {
          request_id: safe.pendingVision.request_id,
          items: (safe.pendingVision.items || []).slice(),
        }
      : null,
    pendingToolConfirm: safe.pendingToolConfirm
      ? {
          request_id: safe.pendingToolConfirm.request_id,
          call_id: safe.pendingToolConfirm.call_id,
          name: safe.pendingToolConfirm.name,
          arguments: safe.pendingToolConfirm.arguments,
        }
      : null,
    stopReason: safe.stopReason == null ? null : safe.stopReason,
  }
}

function lastMessageOf(
  messages: ChatMessage[],
  role?: ChatMessage['role'],
): ChatMessage | null {
  const last = messages[messages.length - 1]
  if (!role) return last || null
  return last && last.role === role ? last : null
}

function ensureAssistantMessage(messages: ChatMessage[]): ChatMessage {
  let last = lastMessageOf(messages, 'assistant')
  if (!last) {
    last = { role: 'assistant', parts: [] }
    messages.push(last)
  }
  return last
}

/**
 * Append text to the trailing text part of the current assistant message
 * (creating message/part when missing).
 */
function appendToTypedPart(message: ChatMessage, partType: string, text: string): void {
  let lastPart = message.parts[message.parts.length - 1]
  if (!lastPart || lastPart.type !== partType) {
    lastPart = { type: partType, text: '' }
    message.parts.push(lastPart)
  }
  lastPart.text = (lastPart.text || '') + (text || '')
}

function parseToolArgs(args: unknown): unknown {
  if (args == null) return null
  if (typeof args === 'object') return args
  try {
    return JSON.parse(String(args))
  } catch {
    return args // keep raw string
  }
}

function findToolCard(messages: ChatMessage[], callId?: string | null): ChatPart | null {
  if (!callId) return null
  for (const message of messages) {
    for (const part of message.parts || []) {
      if (part.type === 'tool' && part.call_id === callId) return part
    }
  }
  return null
}

// ============================================================================
// Pure event reducer
// ============================================================================

/**
 * Pure event reducer. Returns a NEW state; never mutates the input.
 * Unknown event types are ignored (returns an equal state).
 */
export function applyChatEvent(state: ChatState, event: ChatEvent | null | undefined): ChatState {
  const ev = (event || {}) as ChatEvent
  let next: ChatState

  switch (ev.type) {
    case 'token': {
      next = cloneState(state)
      const msg = ensureAssistantMessage(next.messages)
      appendToTypedPart(msg, 'text', ev.text || '')
      next.streaming = true
      return next
    }

    case 'reasoning': {
      next = cloneState(state)
      const rmsg = ensureAssistantMessage(next.messages)
      appendToTypedPart(rmsg, 'reasoning', ev.text || '')
      next.streaming = true
      return next
    }

    case 'tool_start': {
      next = cloneState(state)
      // A resumed turn (after an approval) re-announces the confirmed call:
      // update the existing card in place so the pre-pause card does not
      // stay "Running..." as a duplicate.
      const started = ev.call_id ? findToolCard(next.messages, ev.call_id) : null
      if (started) {
        started.name = ev.name
        started.args = parseToolArgs(ev.arguments)
        started.status = 'running'
      } else {
        const tmsg = ensureAssistantMessage(next.messages)
        tmsg.parts.push({
          type: 'tool',
          call_id: ev.call_id,
          name: ev.name,
          args: parseToolArgs(ev.arguments),
          status: 'running',
          summary: null,
          result: null,
          images: [],
        })
      }
      next.streaming = true
      return next
    }

    case 'tool_result': {
      next = cloneState(state)
      const card = ev.call_id ? findToolCard(next.messages, ev.call_id) : null
      const status: ToolStatus = ev.is_error ? 'error' : 'done'
      if (card) {
        card.status = status
        if (ev.summary != null) card.summary = ev.summary
        if (ev.content != null) card.result = String(ev.content)
      } else {
        // Result without a visible start (e.g. reconnect): keep it.
        const umsg = ensureAssistantMessage(next.messages)
        umsg.parts.push({
          type: 'tool',
          call_id: ev.call_id,
          name: ev.name,
          args: null,
          status,
          summary: ev.summary != null ? ev.summary : null,
          result: ev.content != null ? String(ev.content) : null,
          images: [],
        })
      }
      return next
    }

    case 'vision_request': {
      next = cloneState(state)
      next.pendingVision = {
        request_id: ev.request_id as string,
        items: Array.isArray(ev.items) ? ev.items.slice() : [],
      }
      return next
    }

    // Internal pseudo-event fired after the user clicks Allow/Deny.
    case 'vision_decided': {
      next = cloneState(state)
      next.pendingVision = null
      return next
    }

    // A mutating tool pauses the turn for the user's approval.
    case 'tool_confirm': {
      next = cloneState(state)
      next.pendingToolConfirm = {
        request_id: ev.request_id as string,
        call_id: ev.call_id ?? null,
        name: ev.name ?? null,
        arguments: parseToolArgs(ev.arguments),
      }
      return next
    }

    // Internal pseudo-event fired after the user answers a tool
    // confirmation card.
    case 'confirm_decided': {
      next = cloneState(state)
      next.pendingToolConfirm = null
      return next
    }

    case 'turn_done': {
      next = cloneState(state)
      next.streaming = false
      next.stopReason = ev.stop_reason == null ? null : ev.stop_reason
      return next
    }

    case 'error': {
      next = cloneState(state)
      const emsg = lastMessageOf(next.messages, 'assistant')
      const part: ChatPart = {
        type: 'error',
        text: ev.message != null ? String(ev.message) : 'Unknown error',
      }
      if (emsg) {
        emsg.parts.push(part)
      } else {
        next.messages.push({ role: 'assistant', parts: [part] })
      }
      next.streaming = false
      return next
    }

    default:
      return cloneState(state)
  }
}

/**
 * Append a locally-echoed user message (pure). The echo has no server
 * id yet, so no edit/retry actions are rendered for it. With `atIndex`
 * (edit/retry) the message at that index and everything after it are
 * replaced: the new sibling version becomes the visible tail, so the edit
 * never shows up as a second user turn.
 */
export function appendUserMessage(
  state: ChatState,
  text: string,
  itemIds: string[] | null | undefined,
  atIndex?: number,
): ChatState {
  const next = cloneState(state)
  const parts: ChatPart[] = [{ type: 'text', text: text || '' }]
  if (Array.isArray(itemIds) && itemIds.length > 0) {
    parts.push({ type: 'context', item_ids: itemIds.slice() })
  }
  if (typeof atIndex === 'number' && atIndex >= 0) {
    next.messages = next.messages.slice(0, atIndex)
  }
  next.messages.push({
    role: 'user',
    parts,
    id: null,
    parentId: null,
    siblingIds: [],
    version: null,
    versionCount: null,
  })
  return next
}

/**
 * The context part of a stored/optimistic user message, if any.
 */
export function messageContextIds(message: ChatMessage): string[] {
  const parts = message.parts || []
  for (const part of parts) {
    if (part.type === 'context' && Array.isArray(part.item_ids)) {
      return part.item_ids.slice()
    }
  }
  return []
}

/**
 * First text part of a message ('' when missing).
 */
export function messageText(message: ChatMessage): string {
  const parts = message.parts || []
  for (const part of parts) {
    if (part.type === 'text') return part.text || ''
  }
  return ''
}

// ============================================================================
// History hydration (GET .../messages)
// ============================================================================

export interface HistoryMessage {
  role: string
  parts?: Array<{ type: string; [key: string]: unknown }>
  id?: number | null
  parent_id?: number | null
  sibling_ids?: number[]
  version?: number | null
  version_count?: number | null
}

export interface HistoryPayload {
  messages: HistoryMessage[]
  pending_vision?: {
    request_id: string
    call_id?: string | null
    items?: VisionItem[]
  } | null
  pending_tool_confirm?: {
    request_id: string
    call_id?: string | null
    name?: string | null
    arguments?: unknown
  } | null
}

function normalizeHistoryPart(part: { type: string; [key: string]: unknown } | null | undefined): ChatPart {
  const p = Object.assign({}, (part || {}) as Record<string, unknown>) as ChatPart
  if (p.type === 'tool_call') {
    p.type = 'tool'
    p.args = parseToolArgs(p.arguments != null ? p.arguments : p.args)
    delete p.arguments
    if (!p.status) p.status = 'running'
    if (p.images == null) p.images = []
  }
  if (p.type === 'tool') {
    if (p.args === undefined) p.args = parseToolArgs(p.arguments)
    if (p.result === undefined) p.result = p.content != null ? (p.content as string) : null
    if (p.images == null || !Array.isArray(p.images)) p.images = []
  }
  return p
}

/**
 * Build chat state from GET .../messages history. Accepts either the bare
 * message list or the full endpoint payload — the latter carries the
 * conversation's paused vision/confirmation requests, which are restored
 * so the approval cards survive a reload or chat switch. Tool_call parts
 * without any matching tool_result become 'expired', unless they ARE the
 * pending call (still waiting: 'running').
 */
export function stateFromMessages(
  list: HistoryMessage[] | HistoryPayload | null | undefined,
): ChatState {
  const payload =
    list && !Array.isArray(list) && Array.isArray(list.messages) ? list : null
  const items: HistoryMessage[] = payload
    ? payload.messages
    : Array.isArray(list)
      ? list
      : []
  const messages: ChatMessage[] = []
  const resultCallIds: Record<string, boolean> = {}

  let pendingVision: PendingVision | null = null
  let pendingToolConfirm: PendingToolConfirm | null = null
  const pendingCallIds: Record<string, boolean> = {}
  if (payload && payload.pending_vision) {
    const pv = payload.pending_vision
    pendingVision = {
      request_id: pv.request_id,
      call_id: pv.call_id || null,
      items: Array.isArray(pv.items) ? pv.items.slice() : [],
    }
    if (pendingVision.call_id) pendingCallIds[pendingVision.call_id] = true
  }
  if (payload && payload.pending_tool_confirm) {
    const pc = payload.pending_tool_confirm
    pendingToolConfirm = {
      request_id: pc.request_id,
      call_id: pc.call_id || null,
      name: pc.name || null,
      arguments: parseToolArgs(pc.arguments),
    }
    if (pendingToolConfirm.call_id) pendingCallIds[pendingToolConfirm.call_id] = true
  }

  for (const m of items) {
    const parts = (m.parts || []).map((p) => normalizeHistoryPart(p))
    for (const part of parts) {
      if (part.type === 'tool_result' && part.call_id) {
        resultCallIds[part.call_id] = true
      }
    }
    messages.push({
      role: m.role as ChatMessage['role'],
      parts,
      // Tree metadata from the server (user messages carry the version
      // group for the k/n switcher).
      id: m.id != null ? m.id : null,
      parentId: m.parent_id != null ? m.parent_id : null,
      siblingIds: Array.isArray(m.sibling_ids) ? m.sibling_ids.slice() : [],
      version: m.version != null ? m.version : null,
      versionCount: m.version_count != null ? m.version_count : null,
    })
  }

  // Merge tool_result parts (role 'tool' messages) into their tool cards.
  const merged: ChatMessage[] = []
  for (const m of messages) {
    if (m.role === 'tool') {
      for (const part of m.parts) {
        if (part.type === 'tool_result') {
          const card = part.call_id ? findToolCard(merged, part.call_id) : null
          if (card) {
            card.status = part.is_error ? 'error' : 'done'
            if (part.summary != null) card.summary = part.summary as string
            if (part.content != null) card.result = part.content as string
            if (Array.isArray(part.images) && part.images.length) {
              card.images = (part.images as string[]).slice()
            }
          } else {
            merged.push({
              role: 'assistant',
              parts: [
                {
                  type: 'tool',
                  call_id: part.call_id,
                  name: part.name,
                  args: null,
                  status: part.is_error ? 'error' : 'done',
                  summary: part.summary != null ? (part.summary as string) : null,
                  result: part.content != null ? (part.content as string) : null,
                  images: Array.isArray(part.images) ? (part.images as string[]).slice() : [],
                },
              ],
            })
          }
        } else {
          merged.push({ role: 'tool', parts: [part] })
        }
      }
    } else {
      for (const part of m.parts) {
        if (part.type === 'tool' && !(part.call_id && resultCallIds[part.call_id])) {
          part.status = part.call_id && pendingCallIds[part.call_id] ? 'running' : 'expired'
        }
      }
      merged.push(m)
    }
  }

  return {
    messages: merged,
    streaming: false,
    pendingVision,
    pendingToolConfirm,
    stopReason: null,
  }
}

// ============================================================================
// Reasoning-effort chip helpers
// ============================================================================

/** Composer choices per effective UI style (server: settings.reasoning_ui). */
const REASONING_UI_CHOICES: Record<string, string[]> = {
  levels: ['default', 'minimal', 'low', 'medium', 'high'],
  toggle: ['default', 'on', 'off'],
  enable_toggle: ['default', 'on', 'off'],
  budget: ['default', 'off', 'low', 'medium', 'high'],
}

const REASONING_CHOICE_LABELS: Record<string, string> = {
  default: 'Default',
  minimal: 'Minimal',
  low: 'Low',
  medium: 'Medium',
  high: 'High',
  on: 'On',
  off: 'Off',
}

export function reasoningChoices(ui: string | null | undefined): string[] {
  return REASONING_UI_CHOICES[ui ?? ''] || []
}

export function reasoningLabel(value: string | null | undefined): string {
  return REASONING_CHOICE_LABELS[value ?? ''] || 'Default'
}

// ============================================================================
// Attachment helpers
// ============================================================================

export interface AttachmentEntry {
  kind: 'item' | 'album'
  id: string
}

/** Stable key for an attachment entry, used for dedup and removal. */
export function attachmentKey(entry: AttachmentEntry): string {
  return entry.kind + ':' + entry.id
}

/**
 * Merge current selection into the existing attachment list.
 * Returns a NEW array — never mutates `existing`. Tolerates null /
 * non-array arguments.
 */
export function mergeAttachments(
  existing: AttachmentEntry[] | null | undefined,
  itemIds: string[] | null | undefined,
  albumIds: string[] | null | undefined,
): AttachmentEntry[] {
  const result: AttachmentEntry[] = Array.isArray(existing) ? existing.slice() : []
  const keys: Record<string, boolean> = {}
  for (const entry of result) {
    keys[attachmentKey(entry)] = true
  }
  const items = Array.isArray(itemIds) ? itemIds : []
  for (const id of items) {
    const k = 'item:' + id
    if (!keys[k]) {
      keys[k] = true
      result.push({ kind: 'item', id })
    }
  }
  const albums = Array.isArray(albumIds) ? albumIds : []
  for (const id of albums) {
    const ak = 'album:' + id
    if (!keys[ak]) {
      keys[ak] = true
      result.push({ kind: 'album', id })
    }
  }
  return result
}

/** Split attachment entries back into itemIds / albumIds arrays. */
export function attachmentRequestIds(
  attachments: ReadonlyArray<{ kind?: string; id?: string } | null | undefined> | null | undefined,
): { itemIds: string[]; albumIds: string[] } {
  const ids = { itemIds: [] as string[], albumIds: [] as string[] }
  if (!Array.isArray(attachments)) return ids
  for (const a of attachments) {
    if (!a || !a.id) continue
    if (a.kind === 'item') ids.itemIds.push(a.id)
    else if (a.kind === 'album') ids.albumIds.push(a.id)
  }
  return ids
}

// ============================================================================
// Composer / message-list display helpers
// ============================================================================

const CONTEXT_THUMB_CAP = 8

export function contextThumbIds(
  itemIds: string[] | null | undefined,
  cap?: number,
): { shown: string[]; hidden: number } {
  const ids = Array.isArray(itemIds) ? itemIds : []
  const limit = typeof cap === 'number' && cap > 0 ? cap : CONTEXT_THUMB_CAP
  return { shown: ids.slice(0, limit), hidden: Math.max(0, ids.length - limit) }
}

export function attachChipLabel(photoCount: number, albumCount: number): string {
  if (photoCount === 0 && albumCount === 0) return 'Attach'
  const parts: string[] = []
  if (photoCount > 0) parts.push(photoCount + (photoCount === 1 ? ' item' : ' items'))
  if (albumCount > 0) parts.push(albumCount + (albumCount === 1 ? ' album' : ' albums'))
  return 'Attach selection (' + parts.join(', ') + ')'
}

// ============================================================================
// Conversation list grouping
// ============================================================================

export interface ConversableAgent {
  id: number | string
}

export interface ChatConversation {
  id: string | number
  title?: string | null
  agent_id?: number | string | null
  [key: string]: unknown
}

export interface ConversationGroup<A extends ConversableAgent = ConversableAgent> {
  key: string
  agent: A | null
  items: ChatConversation[]
}

/**
 * Group conversations by agent for the chat list.
 *
 * Returns an ordered array of { key, agent, items }: the default-assistant
 * group (agent = null, key = 'default') first, then one group per agent in
 * `agents` order that has at least one conversation. Conversations whose
 * agent_id is falsy or unknown (deleted agent; the server falls back to
 * the default assistant) land in the default group. Input order is
 * preserved within each group; inputs are never mutated.
 */
export function groupConversationsByAgent<A extends ConversableAgent>(
  conversations: ChatConversation[],
  agents: A[],
): ConversationGroup<A>[] {
  const result: ConversationGroup<A>[] = []
  // Default-assistant group always comes first.
  const defaultGroup: ConversationGroup<A> = { key: 'default', agent: null, items: [] }
  for (const c of conversations) {
    // Known agent_ids are picked up by the per-agent loop below; only the
    // default assistant owns everything else.
    let known = false
    if (c.agent_id) {
      for (const ag of agents) {
        if (ag.id === c.agent_id) {
          known = true
          break
        }
      }
    }
    if (!known) {
      defaultGroup.items.push(c)
    }
  }
  if (defaultGroup.items.length > 0) {
    result.push(defaultGroup)
  }

  // One group per agent in `agents` order.
  for (const ag of agents) {
    const items = conversations.filter((c) => c.agent_id === ag.id)
    if (items.length > 0) {
      result.push({ key: 'agent-' + ag.id, agent: ag, items })
    }
  }
  return result
}

/**
 * Parse the persisted collapsed-group map from JSON. Anything that is not
 * a plain object (null, arrays, broken JSON) becomes {}.
 */
export function parseCollapsedGroups(raw: unknown): Record<string, unknown> {
  if (typeof raw !== 'string' || !raw) return {}
  try {
    const parsed = JSON.parse(raw)
    if (parsed && typeof parsed === 'object' && !Array.isArray(parsed)) return parsed
    return {}
  } catch {
    return {}
  }
}

// ============================================================================
// SSE turn streaming
// ============================================================================

/**
 * Normalize one SSE frame into a chat event: the JSON data object merged
 * with the frame's event name. Non-object payloads (keep-alives, non-JSON
 * pings) are ignored, exactly like the legacy handleFrame.
 */
export function normalizeFrameEvent(frame: SseFrame | null | undefined): ChatEvent | null {
  if (!frame || typeof frame.data !== 'object' || frame.data === null) return null
  return Object.assign({}, frame.data as Record<string, unknown>, { type: frame.event }) as ChatEvent
}

export interface StreamChatOptions {
  signal?: AbortSignal
  /** Starting state (defaults to a fresh one); the final state is returned. */
  state?: ChatState
  /** Called after every normalized event was folded into the state. */
  onEvent?: (event: ChatEvent, frame: SseFrame) => void
  /** Called on the `turn_done` frame (legacy refreshes the list there). */
  onTurnDone?: () => void
}

/**
 * POST `path` with `body` and fold its SSE stream into a mutable chat turn
 * state (port of the legacy streamChat read loop). Aborted streams throw
 * DOMException('AbortError'); an error end state is always applied when the
 * state is still streaming (legacy "stopped" turn_done), then the final
 * state is returned. Toasts / list refresh / history refetch are the
 * caller's job (the store).
 */
export async function streamChat(
  path: string,
  body: unknown,
  options: StreamChatOptions = {},
): Promise<ChatState> {
  let state = options.state ?? newChatState()
  try {
    await streamSse(path, body, {
      signal: options.signal,
      onFrame: (frame) => {
        const event = normalizeFrameEvent(frame)
        if (!event) return
        state = applyChatEvent(state, event)
        options.onEvent?.(event, frame)
        if (frame.event === 'turn_done') options.onTurnDone?.()
      },
    })
  } finally {
    if (state.streaming) {
      state = applyChatEvent(state, { type: 'turn_done', stop_reason: 'stopped' })
    }
  }
  return state
}