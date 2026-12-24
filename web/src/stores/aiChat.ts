/**
 * AI chat store — port of the ai-chat.js module state + actions (no DOM).
 *
 * Owns the mutable chat turn state (pure transitions live in
 * lib/chatEvents.ts), the conversation list grouped by agent, the pending
 * vision/tool approvals, the composer (draft, attachments from the gallery
 * selection, reasoning-effort chip) and the abort handle for the SSE
 * stream. Mirrors the legacy semantics: optimistic user echoes, a
 * post-turn history refetch (skipped while an approval is pending), and a
 * "stopped" turn_done for aborted/interrupted streams.
 */
import { defineStore } from 'pinia'
import { computed, ref } from 'vue'
import { ApiError } from '../api/client'
import {
  branchConversation,
  createConversation,
  deleteConversation,
  getMessages,
  listConversations,
  messageStreamPath,
  toolDecision,
  visionDecision,
  type ChatConversation,
  type SendMessageBody,
} from '../api/endpoints/aiChat'
import { getSettings, updateReasoning, type AiSettings } from '../api/endpoints/aiSettings'
import { listAgents, setActiveAgent, type AiAgent } from '../api/endpoints/aiAgents'
import {
  appendUserMessage,
  applyChatEvent,
  attachmentRequestIds,
  groupConversationsByAgent,
  mergeAttachments,
  messageContextIds,
  messageText,
  newChatState,
  parseCollapsedGroups,
  stateFromMessages,
  streamChat,
  type AttachmentEntry,
  type ChatMessage,
  type ChatState,
  type ConversationGroup,
} from '../lib/chatEvents'
import { useGalleryStore } from './gallery'
import { useUiStore } from './ui'

const COLLAPSED_GROUPS_KEY = 'ai-chat-collapsed-groups'

export type DecisionAction = 'allow' | 'always' | 'deny'

function loadCollapsedGroups(): Record<string, unknown> {
  try {
    return parseCollapsedGroups(localStorage.getItem(COLLAPSED_GROUPS_KEY))
  } catch {
    return {}
  }
}

export const useAiChatStore = defineStore('aiChat', () => {
  const ui = useUiStore()
  const gallery = useGalleryStore()

  // --- conversation list + agents ---------------------------------------
  const conversations = ref<ChatConversation[]>([])
  const agents = ref<AiAgent[]>([])
  const settings = ref<AiSettings | null>(null)
  const activeConversationId = ref<string | null>(null)
  // Agent of the open conversation, or the draft selection for new chats.
  const currentAgentId = ref<number | null>(null)
  const collapsedGroups = ref<Record<string, unknown>>(loadCollapsedGroups())

  // --- chat turn state + stream ------------------------------------------
  const chatState = ref<ChatState>(newChatState())
  // Bridges the gap before the first token (echo shown → stream started).
  const turnActive = ref(false)
  let abortController: AbortController | null = null

  // --- composer ------------------------------------------------------------
  const draft = ref('')
  const attachments = ref<AttachmentEntry[]>([])
  // Mirrors the server-clamped settings.reasoning_effort (null = default).
  const reasoningEffort = ref<string | null>(null)

  const messages = computed(() => chatState.value.messages)
  const streaming = computed(() => chatState.value.streaming || turnActive.value)
  const pendingVision = computed(() => chatState.value.pendingVision)
  const pendingToolConfirm = computed(() => chatState.value.pendingToolConfirm)
  const hasPendingApproval = computed(
    () => chatState.value.pendingVision !== null || chatState.value.pendingToolConfirm !== null,
  )
  const groupedConversations = computed<ConversationGroup<AiAgent>[]>(() =>
    groupConversationsByAgent(conversations.value, agents.value),
  )
  const activeAgent = computed(
    () => agents.value.find((a) => a.id === currentAgentId.value) ?? null,
  )
  const reasoningUi = computed<string | null>(
    () => (settings.value?.reasoning_ui as string | null | undefined) ?? null,
  )

  // ==========================================================================
  // Loading
  // ==========================================================================

  async function loadSettings(): Promise<void> {
    try {
      const data = await getSettings()
      settings.value = data.settings ?? null
    } catch {
      settings.value = null
    }
    // The server clamps the stored effort to the active model's style.
    reasoningEffort.value = settings.value?.reasoning_effort || null
  }

  async function loadAgents(): Promise<void> {
    try {
      const data = await listAgents()
      agents.value = data.agents || []
    } catch {
      agents.value = []
    }
    // A draft chat preselects the agent chosen last (stored server-side per
    // user); an open conversation keeps its own agent.
    if (!activeConversationId.value && currentAgentId.value == null) {
      const active = settings.value?.active_agent_id
      if (typeof active === 'number') currentAgentId.value = active
    }
  }

  async function loadConversations(): Promise<void> {
    try {
      const data = await listConversations()
      conversations.value = data.conversations || []
    } catch {
      // Best effort, like the legacy loadConversations.
    }
  }

  /** Panel open: settings → agents, and the conversation list in parallel. */
  async function load(): Promise<void> {
    await Promise.all([
      loadSettings().then(loadAgents),
      loadConversations(),
    ])
  }

  async function refetchHistory(): Promise<void> {
    if (!activeConversationId.value) return
    try {
      const data = await getMessages(activeConversationId.value)
      chatState.value = stateFromMessages(data)
    } catch {
      // Best effort, like the legacy refetchHistory.
    }
  }

  // ==========================================================================
  // Conversation lifecycle
  // ==========================================================================

  function abortStream(): void {
    if (abortController) abortController.abort()
  }

  async function openConversation(id: string): Promise<void> {
    if (!id) return
    abortStream()
    activeConversationId.value = id
    try {
      const data = await getMessages(id)
      chatState.value = stateFromMessages(data)
      // The conversation keeps the agent it was created with.
      const conv = conversations.value.find((c) => c.id === id)
      currentAgentId.value = conv?.agent_id ?? null
    } catch (e) {
      ui.showToast(
        e instanceof ApiError ? `Failed to load chat (${e.status})` : 'Failed to load chat',
        true,
      )
    }
  }

  /** Abort + clear the turn state for a fresh draft (keeps agents/settings). */
  function newDraft(): void {
    abortStream()
    activeConversationId.value = null
    chatState.value = newChatState()
  }

  async function deleteConversationById(id: string): Promise<void> {
    if (!id) return
    try {
      await deleteConversation(id)
    } catch (e) {
      ui.showToast(e instanceof ApiError ? e.message : 'Failed to delete chat', true)
      return
    }
    if (id === activeConversationId.value) newDraft()
    await loadConversations()
  }

  function toggleGroupCollapsed(key: string): void {
    const groups = collapsedGroups.value
    groups[key] = !groups[key]
    try {
      localStorage.setItem(COLLAPSED_GROUPS_KEY, JSON.stringify(groups))
    } catch {
      // Best effort.
    }
  }

  // ==========================================================================
  // Agents
  // ==========================================================================

  async function selectAgent(agentId: number | null): Promise<void> {
    if (agentId === currentAgentId.value) return
    // A persona switch never rewrites an open conversation: it starts a new
    // draft (aborting a running stream like "New chat" does).
    if (activeConversationId.value || chatState.value.messages.length > 0) {
      newDraft()
    }
    currentAgentId.value = agentId
    try {
      await setActiveAgent(agentId)
    } catch {
      // Best effort, like the legacy persistActiveAgent.
    }
    await loadConversations()
  }

  // ==========================================================================
  // Composer
  // ==========================================================================

  /** Consume the gallery selection into the persistent attachment list. */
  function attachSelection(): void {
    const itemIds = [...gallery.selectedItems]
    const albumIds = [...gallery.selectedAlbums.keys()]
    if (itemIds.length === 0 && albumIds.length === 0) return
    attachments.value = mergeAttachments(attachments.value, itemIds, albumIds)
    gallery.clearSelection()
  }

  function removeAttachment(entry: AttachmentEntry): void {
    attachments.value = attachments.value.filter(
      (a) => a.kind !== entry.kind || a.id !== entry.id,
    )
  }

  function setReasoningEffort(value: string): void {
    const next = value === 'default' ? null : value
    if (next === reasoningEffort.value) return
    // Optimistic update; the PUT persists it (server re-validates against
    // the active model and clamps on the next load).
    reasoningEffort.value = next
    updateReasoning(next).catch(() => {
      // Best effort, like the legacy persistReasoningEffort.
    })
  }

  // ==========================================================================
  // Streaming turns
  // ==========================================================================

  function handleStreamError(err: unknown): void {
    if (err instanceof DOMException && err.name === 'AbortError') return
    if (err instanceof ApiError) {
      ui.showToast(err.message, true)
      if (err.status === 403 && /encryption key/i.test(err.message)) {
        ui.showToast(
          'Your encryption key is not available. Reload the page and log in again; if it persists, check Settings.',
          true,
        )
      }
      return
    }
    ui.showToast('Chat request failed', true)
  }

  /**
   * POST a chat endpoint and fold its SSE stream into the turn state
   * (legacy streamChat): on finish the conversation list refreshes and the
   * history is refetched — unless a turn is paused on an approval (the
   * pending call has no stored result yet; a refetch would drop the card).
   */
  async function runStream(path: string, body: unknown): Promise<void> {
    const controller = new AbortController()
    abortController = controller
    turnActive.value = true
    try {
      chatState.value = await streamChat(path, body, {
        state: chatState.value,
        signal: controller.signal,
        onTurnDone: () => {
          void loadConversations()
        },
      })
    } catch (err) {
      handleStreamError(err)
    } finally {
      turnActive.value = false
      abortController = null
      void loadConversations()
      if (
        activeConversationId.value &&
        !chatState.value.pendingVision &&
        !chatState.value.pendingToolConfirm
      ) {
        void refetchHistory()
      }
    }
  }

  function stop(): void {
    abortStream()
  }

  // ==========================================================================
  // Sending (optimistic echo + stream + refetch via runStream)
  // ==========================================================================

  async function ensureConversation(): Promise<string> {
    if (activeConversationId.value) return activeConversationId.value
    const payload = await createConversation(currentAgentId.value)
    const id = payload.conversation?.id
    if (!id) throw new Error('conversation id missing')
    activeConversationId.value = id
    void loadConversations()
    return id
  }

  async function send(): Promise<void> {
    if (hasPendingApproval.value) return
    if (chatState.value.streaming || turnActive.value) return

    const text = draft.value.trim()
    if (!text) return

    const ids = attachmentRequestIds(attachments.value)
    const itemIds = ids.itemIds
    // Album ids are expanded server-side; the optimistic echo stays items-only.
    const albumIds = ids.albumIds
    const body: SendMessageBody = { text }
    if (itemIds.length > 0) body.item_ids = itemIds
    if (albumIds.length > 0) body.album_ids = albumIds

    try {
      const convId = await ensureConversation()
      chatState.value = appendUserMessage(chatState.value, text, itemIds)
      draft.value = ''
      attachments.value = []
      await runStream(messageStreamPath(convId), body)
    } catch (e) {
      handleStreamError(e)
    }
  }

  /**
   * Edit/retry: send the new text as a sibling version of an earlier user
   * message and stream the replacement turn. The optimistic echo replaces
   * the original message and the old branch's tail (that is what the new
   * sibling version hides on the server).
   */
  async function editOrRetry(message: ChatMessage, text?: string): Promise<void> {
    if (!activeConversationId.value) return
    if (chatState.value.streaming || turnActive.value) return
    if (message.id == null) return
    const body: SendMessageBody = { text: (text ?? messageText(message)).trim(), edit_of_message_id: message.id }
    const itemIds = messageContextIds(message)
    if (itemIds.length > 0) body.item_ids = itemIds
    if (!body.text) return

    const echoIndex = chatState.value.messages.indexOf(message)
    chatState.value = appendUserMessage(
      chatState.value,
      body.text,
      itemIds,
      echoIndex >= 0 ? echoIndex : undefined,
    )
    await runStream(messageStreamPath(activeConversationId.value), body)
  }

  /** Switch the conversation to another version of a user message. */
  async function branchTo(messageId: number): Promise<void> {
    if (!activeConversationId.value) return
    try {
      await branchConversation(activeConversationId.value, messageId)
      await refetchHistory()
    } catch (e) {
      ui.showToast(
        e instanceof ApiError ? `Failed to switch version (${e.status})` : 'Failed to switch version',
        true,
      )
    }
  }

  // ==========================================================================
  // Approval decisions (each streams a continuation turn)
  // ==========================================================================

  async function decideVision(action: DecisionAction): Promise<void> {
    const pending = chatState.value.pendingVision
    if (!pending || !activeConversationId.value) return
    // The decision's continuation stream replaces the paused one.
    abortStream()
    chatState.value = applyChatEvent(chatState.value, { type: 'vision_decided' })
    const { path, body } = visionDecision(activeConversationId.value, pending.request_id, {
      approved: action !== 'deny',
      always_allow: action === 'always',
    })
    await runStream(path, body)
  }

  async function decideTool(action: DecisionAction): Promise<void> {
    const pending = chatState.value.pendingToolConfirm
    if (!pending || !activeConversationId.value) return
    abortStream()
    chatState.value = applyChatEvent(chatState.value, { type: 'confirm_decided' })
    const { path, body } = toolDecision(activeConversationId.value, pending.request_id, {
      approved: action !== 'deny',
      always_allow: action === 'always',
    })
    await runStream(path, body)
  }

  return {
    // state
    conversations,
    agents,
    settings,
    activeConversationId,
    currentAgentId,
    collapsedGroups,
    chatState,
    draft,
    attachments,
    reasoningEffort,
    // computed
    messages,
    streaming,
    pendingVision,
    pendingToolConfirm,
    hasPendingApproval,
    groupedConversations,
    activeAgent,
    reasoningUi,
    // actions
    load,
    loadConversations,
    loadAgents,
    openConversation,
    newDraft,
    deleteConversationById,
    toggleGroupCollapsed,
    selectAgent,
    attachSelection,
    removeAttachment,
    setReasoningEffort,
    stop,
    send,
    editOrRetry,
    branchTo,
    decideVision,
    decideTool,
  }
})