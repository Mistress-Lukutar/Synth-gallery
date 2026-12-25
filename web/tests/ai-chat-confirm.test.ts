/**
 * Unit tests for the tool-confirmation events of the chat reducer
 * (ported from tests/js/ai-chat-confirm.test.js).
 *
 * A mutating tool pauses the turn with a `tool_confirm` SSE event; the
 * user answers through a card (Approve / Always allow / Deny) and the
 * `confirm_decided` pseudo-event clears the pending confirmation.
 */
import { describe, expect, test } from 'vitest'
import {
  applyChatEvent,
  newChatState,
  stateFromMessages,
} from '../src/lib/chatEvents'

describe('applyChatEvent: tool_confirm', () => {
  test('stores the pending confirmation with parsed arguments', () => {
    const next = applyChatEvent(newChatState(), {
      type: 'tool_confirm',
      request_id: 'req1',
      call_id: 'c1',
      name: 'add_item_tags',
      arguments: JSON.stringify({ item_id: 'i1', tag_names: ['sunset'] }),
    })
    expect(next.pendingToolConfirm).toEqual({
      request_id: 'req1',
      call_id: 'c1',
      name: 'add_item_tags',
      arguments: { item_id: 'i1', tag_names: ['sunset'] },
    })
  })

  test('keeps raw string arguments when JSON parsing fails', () => {
    const next = applyChatEvent(newChatState(), {
      type: 'tool_confirm',
      request_id: 'req1',
      call_id: 'c1',
      name: 'create_tags',
      arguments: '{not json',
    })
    expect(next.pendingToolConfirm?.arguments).toBe('{not json')
  })

  test('confirm_decided clears the pending confirmation', () => {
    let state = applyChatEvent(newChatState(), {
      type: 'tool_confirm',
      request_id: 'req1',
      call_id: 'c1',
      name: 'update_item',
      arguments: {},
    })
    state = applyChatEvent(state, { type: 'confirm_decided' })
    expect(state.pendingToolConfirm).toBeNull()
  })

  test('mutates the state in place for confirmation events', () => {
    const before = newChatState()
    const after = applyChatEvent(before, {
      type: 'tool_confirm',
      request_id: 'req1',
      call_id: 'c1',
      name: 'create_tags',
      arguments: {},
    })
    expect(after).toBe(before)
    expect(before.pendingToolConfirm?.request_id).toBe('req1')
  })

  test('token events leave the pending confirmation intact', () => {
    const state = applyChatEvent(newChatState(), {
      type: 'tool_confirm',
      request_id: 'req1',
      call_id: 'c1',
      name: 'add_item_tags',
      arguments: { tag_names: ['a'] },
    })
    const after = applyChatEvent(state, { type: 'token', text: 'x' })
    expect(after).toBe(state)
    expect(after.pendingToolConfirm).toBe(state.pendingToolConfirm)
    expect(after.pendingToolConfirm?.arguments).toEqual({ tag_names: ['a'] })
  })

  test('history loads never leave a pending confirmation behind', () => {
    const state = stateFromMessages([
      {
        role: 'assistant',
        parts: [{ type: 'tool_call', call_id: 'c1', name: 'create_tags' }],
      },
    ])
    expect(state.pendingToolConfirm).toBeNull()
    expect(state.messages[0].parts[0].status).toBe('expired')
  })
})