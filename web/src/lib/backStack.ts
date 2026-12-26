/**
 * Back stack — a LIFO stack of open overlays (modals, panels, the lightbox,
 * drawers) over the browser history; successor of the legacy BackButtonManager
 * (back-button.js).
 *
 * - Escape (capture phase) closes the topmost overlay; elements inside
 *   `[data-escape-hold="true"]` consume Escape themselves first.
 * - Mobile back button (popstate) closes the topmost overlay instead of
 *   navigating; with an empty stack it is an ordinary back press and
 *   vue-router walks the folder history.
 * - register() pushes one history entry per overlay, unregister() of the
 *   topmost overlay pops it back — UI close and back button stay in sync and
 *   the history holds one entry per page, not one per opened modal.
 *
 * vue-router owns the session history too, so nothing here may replace the
 * router's `history.state` keys: the marker lives under the single
 * `__synthBack` key, merged over the existing state, and entries the router
 * pushes are tagged through afterEach. (An earlier 1:1 port of the legacy
 * manager replaced the state with `{ _backButtonTrap }`; a later router.push
 * then read `current: undefined` and landed on `/undefined` — a path with no
 * route, i.e. a blank page.)
 *
 * Entries in the session history:
 * - `base` — the app's first entry in this tab. `guard` sits right above it.
 *   Back from the guard lands on the base and bounces forward, with that
 *   excursion hidden from the router — the back button never leaves the app
 *   (legacy trap parity) and the history does not grow on every press.
 * - `overlay` — same-URL entry pushed by register() for the open overlay.
 * - `seq` — monotonic session sequence; a popstate to a higher seq is a
 *   forward step and is ignored (a stale overlay entry reached by Forward
 *   must not close a live overlay).
 *
 * Behavior contract lives in tests/back-stack.test.ts.
 */

import type { Router } from 'vue-router'

interface StackEntry {
  id: string
  close: () => void
  timestamp: number
}

/** Marker stored under one key of history.state. */
interface BackMarker {
  base?: true
  guard?: true
  overlay?: string
  seq?: number
}

type HistoryState = Record<string, unknown> & { __synthBack?: BackMarker }

const MARKER_KEY = '__synthBack'
/** Upper bound for the popstate that follows unregister()'s history.back(). */
const SETTLE_TIMEOUT_MS = 500
/** Upper bound for the forward step of a guard bounce. */
const BOUNCE_TIMEOUT_MS = 500
const ORPHANED_MAX = 32

const stack: StackEntry[] = []
/** Ids of overlays that closed while their history entry was not on top. */
const orphaned = new Set<string>()
let installed = false
let listening = false
/** Inside a popstate-triggered close: unregister() must not touch history. */
let handlingPop = false
/** unregister() issued history.back(); its popstate has not arrived yet. */
let pendingPop = false
let settleTimer: ReturnType<typeof setTimeout> | undefined
let resolveSettled: (() => void) | undefined
let bounceTimer: ReturnType<typeof setTimeout> | undefined
/** seq of the entry we are on. */
let currentSeq = 0
let nextSeq = 1
let removeRouterHooks: Array<() => void> = []

function readMarker(): BackMarker | undefined {
  return (history.state as HistoryState | null)?.[MARKER_KEY]
}

/** Write a marker entry: the router's state keys are always carried over. */
function writeEntry(marker: BackMarker, push: boolean): void {
  const state: HistoryState = { ...(history.state as HistoryState | null), [MARKER_KEY]: marker }
  try {
    history[push ? 'pushState' : 'replaceState'](state, '', location.href)
  } catch {
    // History unavailable (some embedded webviews) — Escape still works.
  }
}

function tagCurrentEntry(): void {
  const marker = readMarker()
  if (typeof marker?.seq === 'number') {
    currentSeq = marker.seq
    return
  }
  currentSeq = nextSeq++
  writeEntry({ ...marker, seq: currentSeq }, false)
}

/**
 * First app entry in this tab: mark it `base` and park a `guard` entry above
 * it. A reload on an already marked entry (router-pushed, guard, overlay)
 * needs no new guard — the entries below it belong to the app as well.
 */
function setupGuard(): void {
  const marker = readMarker()
  if (typeof marker?.seq === 'number') {
    // Keep numbering after whatever the reloaded entry already carries.
    currentSeq = marker.seq
    nextSeq = Math.max(nextSeq, marker.seq + 1)
  }
  if (marker?.guard) return
  if (marker?.base) {
    // Session restored straight onto the base: rebuild the guard in place.
    writeEntry({ seq: nextSeq++, guard: true }, true)
    return
  }
  if (marker) return
  writeEntry({ base: true, seq: nextSeq++ }, false)
  writeEntry({ seq: nextSeq++, guard: true }, true)
}

function finishSettle(): void {
  clearTimeout(settleTimer)
  settleTimer = undefined
  pendingPop = false
  const resolve = resolveSettled
  resolveSettled = undefined
  resolve?.()
}

/**
 * Resolves once the history.back() issued by unregister() has been processed.
 * Router navigation guards await it: a push committed before that pop would
 * land on the overlay's entry and be undone by the pop.
 */
export function whenSettled(): Promise<void> {
  if (!pendingPop) return Promise.resolve()
  return new Promise((resolve) => {
    resolveSettled = resolve
    settleTimer = setTimeout(finishSettle, SETTLE_TIMEOUT_MS)
  })
}

/** Register an open overlay (LIFO stack) and push its history entry. */
export function register(id: string, close: () => void): void {
  const existingIndex = stack.findIndex((entry) => entry.id === id)
  if (existingIndex !== -1) {
    // Already open (re-registered with a new callback): keep its entry.
    stack[existingIndex] = { id, close, timestamp: Date.now() }
    return
  }

  stack.push({ id, close, timestamp: Date.now() })
  orphaned.delete(id)

  // While a pop is in flight the history is about to move; an entry pushed
  // now would sit on the wrong page entry.
  if (handlingPop || pendingPop) return
  writeEntry({ seq: nextSeq++, overlay: id }, true)
}

/**
 * Remove an overlay that closed through its own UI. The topmost one pops the
 * history entry register() pushed (unless we are inside a popstate turn or
 * the caller already navigated); entries of overlays that closed together
 * with it (lightbox + its details panel) are popped in the same chain.
 */
export function unregister(id: string): void {
  const index = stack.findIndex((entry) => entry.id === id)
  if (index === -1) return
  stack.splice(index, 1)
  orphaned.add(id)
  if (orphaned.size > ORPHANED_MAX) orphaned.clear()

  if (handlingPop || pendingPop || index !== stack.length) return
  if (readMarker()?.overlay !== id) return
  popOrphanedEntry()
}

/** Start (or continue) popping overlay entries that lost their overlay. */
function popOrphanedEntry(): void {
  pendingPop = true
  try {
    history.back()
  } catch {
    pendingPop = false
  }
}

/**
 * Close the topmost overlay (Escape). Returns whether one closed. The close
 * callback unregisters itself (Vue's watcher flush), which pops the overlay's
 * history entry exactly like a close through its own UI button.
 */
export function closeTopmost(): boolean {
  if (!stack.length) return false
  const entry = stack[stack.length - 1]
  try {
    entry.close()
  } catch (e) {
    console.error('[BackStack] Error in close callback:', e)
  }
  return true
}

/** Close every registered overlay, top to bottom (page-unload cleanup). */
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

function handlePopstate(event: PopStateEvent): void {
  // Listening starts before the router is built (listenForPopstate); until
  // installBackStack() set the stack and the guard up, history is the router's.
  if (!installed) return

  clearTimeout(bounceTimer)
  bounceTimer = undefined

  const marker = ((event.state as HistoryState | null) ?? null)?.[MARKER_KEY]
  const seq = typeof marker?.seq === 'number' ? marker.seq : currentSeq
  const isForward = seq > currentSeq
  currentSeq = seq

  // Our own pop (unregister()): consume it silently, and keep popping while
  // the entry we land on belonged to an overlay closed in the same flush.
  if (pendingPop) {
    const landed = marker?.overlay
    if (landed && orphaned.delete(landed)) {
      popOrphanedEntry()
      return
    }
    orphaned.clear()
    finishSettle()
    return
  }

  if (isForward) return

  if (stack.length) {
    // The back press consumed the topmost overlay's own history entry.
    handlingPop = true
    const entry = stack[stack.length - 1]
    try {
      entry.close()
    } catch (e) {
      console.error('[BackStack] Error in close callback:', e)
    }
    // Normally the close callback unregisters itself (watcher flush); a
    // close that never did must not leave a stale entry behind.
    if (stack[stack.length - 1] === entry) stack.pop()
    setTimeout(() => {
      handlingPop = false
    }, 0)
    return
  }

  if (marker?.base) {
    // Nothing to go back to inside the app: stay on the guard entry above.
    // Hidden from the router, which would otherwise navigate to the base
    // URL (a bare "/" reloads the default folder behind the user's back).
    event.stopImmediatePropagation()
    try {
      history.forward()
    } catch {
      // Ignore — the fallback below repairs the guard.
    }
    bounceTimer = setTimeout(() => {
      bounceTimer = undefined
      // No forward entry arrived: rebuild the guard above the base.
      if (readMarker()?.base) writeEntry({ seq: nextSeq++, guard: true }, true)
    }, BOUNCE_TIMEOUT_MS)
  }
}

/**
 * Attach the popstate listener — ahead of vue-router's own, which
 * createRouter() registers: call it before the router is built. Engines
 * disagree on whether capture listeners on the event target run before
 * bubble ones, and the guard bounce relies on hiding the base excursion
 * from the router (stopImmediatePropagation only reaches listeners that
 * have not run yet). Idempotent.
 */
export function listenForPopstate(): void {
  if (listening) return
  listening = true
  window.addEventListener('popstate', handlePopstate, true)
}

/**
 * Attach the Escape listener, the router hooks and the back guard. Idempotent;
 * call once the router has finished its first navigation (the guard must be
 * pushed above the router's own state).
 */
export function installBackStack(router: Router): void {
  if (installed) return
  installed = true

  document.addEventListener('keydown', handleEscape, true)
  listenForPopstate()

  removeRouterHooks = [
    router.beforeEach(() => whenSettled()),
    // Entries the router pushes carry its state only; tag them so a reload
    // recognizes an in-app entry and adds no second guard.
    router.afterEach((_to, _from, failure) => {
      if (!failure) tagCurrentEntry()
    }),
  ]

  setupGuard()
}

/** Detach the listeners, drop the stack and undo the history marks (tests / HMR). */
export function resetBackStack(): void {
  stack.length = 0
  orphaned.clear()
  handlingPop = false
  clearTimeout(settleTimer)
  clearTimeout(bounceTimer)
  settleTimer = undefined
  bounceTimer = undefined
  resolveSettled = undefined
  pendingPop = false
  for (const remove of removeRouterHooks) remove()
  removeRouterHooks = []
  currentSeq = 0
  nextSeq = 1
  if (listening) {
    window.removeEventListener('popstate', handlePopstate, true)
    listening = false
  }
  if (installed) {
    document.removeEventListener('keydown', handleEscape, true)
    installed = false
  }
}
