/**
 * Back stack — 1:1 port of the legacy back-button.js BackButtonManager.
 *
 * Centralized handler for the Escape key and the mobile back button over a
 * LIFO stack of open modals/panels/lightboxes:
 * - Escape (capture phase): closes the topmost entry; elements inside
 *   `[data-escape-hold="true"]` consume Escape themselves first.
 * - popstate: with entries on the stack, closes the topmost one instead of
 *   navigating (a trap state is re-pushed so the user stays on the page);
 *   with an empty stack the trap/guard state is re-pushed to keep the app
 *   from being exited by the back button.
 * - register() pushes a history entry, unregister() of the topmost entry
 *   pops it back — so browser-back and the close button stay in sync.
 *
 * Behavior contract lives in tests/back-stack.test.ts.
 */

interface StackEntry {
  id: string
  close: () => void
  backState: Record<string, unknown>
  timestamp: number
}

export interface RegisterOptions {
  /** History state pushed on register (default `{ modalId: id }`). */
  backState?: Record<string, unknown>
  /** Skip the history push (caller already navigated). */
  skipHistoryPush?: boolean
}

const stack: StackEntry[] = []
let isHandlingPopstate = false
let installed = false

function pushState(state: Record<string, unknown>): void {
  try {
    history.pushState(state, '', location.href)
  } catch {
    // History unavailable (some embedded webviews) — Escape still works.
  }
}

/** Register a modal/panel/lightbox with the manager (LIFO stack). */
export function register(id: string, close: () => void, options: RegisterOptions = {}): void {
  const existingIndex = stack.findIndex((entry) => entry.id === id)
  if (existingIndex !== -1) stack.splice(existingIndex, 1)

  const entry: StackEntry = {
    id,
    close,
    backState: options.backState ?? { modalId: id },
    timestamp: Date.now(),
  }
  stack.push(entry)

  if (!options.skipHistoryPush) pushState({ ...entry.backState, _backButtonManaged: true })
}

/**
 * Remove an entry when it closes normally. Pops the history entry we pushed
 * when the closed entry was the top of the stack (unless we are inside a
 * popstate turn or the caller already navigated).
 */
export function unregister(id: string, skipHistoryBack = false): void {
  const index = stack.findIndex((entry) => entry.id === id)
  if (index === -1) return
  stack.splice(index, 1)

  if (!skipHistoryBack && !isHandlingPopstate && index === stack.length) {
    const state = history.state as { _backButtonManaged?: boolean; modalId?: string } | null
    if (state && state._backButtonManaged && state.modalId === id) {
      try {
        history.back()
      } catch {
        // Ignore — the next interaction repairs the stack.
      }
    }
  }
}

/** Close the topmost entry (Escape / back button). Returns whether one closed. */
export function closeTopmost(): boolean {
  if (!stack.length) return false
  const entry = stack[stack.length - 1]
  isHandlingPopstate = true
  try {
    entry.close()
  } finally {
    // The close callback unregisters itself; reset the flag on the next tick.
    setTimeout(() => {
      isHandlingPopstate = false
    }, 0)
  }
  return true
}

/** Close every registered entry, top to bottom (page-unload cleanup). */
export function forceCloseAll(): void {
  while (stack.length) {
    const entry = stack.pop()!
    try {
      entry.close()
    } catch {
      // A failing close must not block the rest.
    }
  }
}

export function hasOpenModals(): boolean {
  return stack.length > 0
}

export function stackSize(): number {
  return stack.length
}

export function isRegistered(id: string): boolean {
  return stack.some((entry) => entry.id === id)
}

function handleEscape(event: KeyboardEvent): void {
  if (event.key !== 'Escape') return

  // An inner widget may want to consume Escape itself (dismiss suggestions,
  // cancel an inline edit). While it holds staged state it marks itself with
  // data-escape-hold="true" — let the event reach its own handler.
  const target = event.target as HTMLElement | null
  const holder = target?.closest?.('[data-escape-hold="true"]')
  if (holder) return

  if (stack.length) {
    event.preventDefault()
    event.stopPropagation()
    closeTopmost()
  }
}

function handlePopstate(): void {
  if (stack.length) {
    const wasClosed = closeTopmost()
    if (wasClosed) {
      // Keep the user on the page: replace the popped entry with a trap.
      pushState({ _backButtonTrap: true, afterClose: true })
    }
    return
  }
  // Empty stack: a guard-state pop must not exit the app — re-push it.
  const state = history.state as { _backButtonTrap?: boolean } | null
  if (state && state._backButtonTrap) {
    pushState({ _backButtonTrap: true, guard: true })
  }
}

/**
 * Attach the global Escape + popstate listeners and the mobile back trap.
 * Idempotent; call once at app mount.
 */
export function installBackStack(): void {
  if (installed) return
  installed = true

  document.addEventListener('keydown', handleEscape, true)
  window.addEventListener('popstate', handlePopstate)

  // Mobile back trap: one managed entry so the back button closes modals
  // instead of leaving the app immediately.
  const state = history.state as { _backButtonTrap?: boolean } | null
  if (!state || !state._backButtonTrap) {
    try {
      history.replaceState({ _backButtonTrap: true, initial: true }, '', location.href)
      pushState({ _backButtonTrap: true, guard: true })
    } catch {
      // Ignore — popstate handling degrades gracefully.
    }
  }
}

/** Detach the listeners and clear the stack (tests / HMR). */
export function resetBackStack(): void {
  stack.length = 0
  isHandlingPopstate = false
  if (installed) {
    document.removeEventListener('keydown', handleEscape, true)
    window.removeEventListener('popstate', handlePopstate)
    installed = false
  }
}