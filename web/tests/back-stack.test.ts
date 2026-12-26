/**
 * Back stack tests — Escape closes the topmost overlay, the mobile back
 * button (popstate) closes it instead of navigating, data-escape-hold widgets
 * consume Escape first, and the history stays in step with vue-router: the
 * router's own history.state keys are never replaced, no junk entries are
 * pushed, and the back guard bounces off the app's first entry.
 */
import { afterEach, beforeEach, describe, expect, test, vi, type Mock } from 'vitest'
import type { Router } from 'vue-router'
import {
  closeTopmost,
  forceCloseAll,
  hasOpenModals,
  installBackStack,
  isRegistered,
  register,
  resetBackStack,
  stackSize,
  unregister,
  whenSettled,
} from '../src/lib/backStack'

/** Router keys vue-router keeps in every history.state entry. */
const ROUTER_STATE = { back: '/a', current: '/b', forward: null, position: 4, replaced: false }

interface Marker {
  base?: true
  guard?: true
  overlay?: string
  seq?: number
}

function marker(): Marker | undefined {
  return (history.state as { __synthBack?: Marker } | null)?.__synthBack
}

function popTo(state: unknown): void {
  window.dispatchEvent(new PopStateEvent('popstate', { state }))
}

type RegisterHook = (hook: () => void) => () => undefined

/** installBackStack() with a router stub recording the hooks it registers. */
function install(): { beforeEach: Mock<RegisterHook>; afterEach: Mock<RegisterHook> } {
  const hooks = {
    beforeEach: vi.fn<RegisterHook>(() => () => undefined),
    afterEach: vi.fn<RegisterHook>(() => () => undefined),
  }
  installBackStack(hooks as unknown as Router)
  return hooks
}

let back: ReturnType<typeof vi.spyOn>
let forward: ReturnType<typeof vi.spyOn>
let pushState: ReturnType<typeof vi.spyOn>

beforeEach(() => {
  resetBackStack()
  history.replaceState({ ...ROUTER_STATE }, '', '/')
  vi.restoreAllMocks()
  // Traversal is driven by the tests through explicit popstate events.
  back = vi.spyOn(history, 'back').mockImplementation(() => undefined)
  forward = vi.spyOn(history, 'forward').mockImplementation(() => undefined)
  pushState = vi.spyOn(history, 'pushState')
})

afterEach(() => {
  resetBackStack()
  vi.useRealTimers()
})

function pressEscape(target: EventTarget = document.body): void {
  target.dispatchEvent(
    new KeyboardEvent('keydown', { key: 'Escape', bubbles: true, cancelable: true }),
  )
}

describe('stack basics', () => {
  test('register/unregister maintain a LIFO stack', () => {
    register('a', () => undefined)
    register('b', () => undefined)
    expect(stackSize()).toBe(2)
    expect(isRegistered('a')).toBe(true)

    unregister('b')
    expect(stackSize()).toBe(1)
    expect(isRegistered('b')).toBe(false)
  })

  test('closeTopmost closes the last registered entry', () => {
    const order: string[] = []
    register('a', () => order.push('a'))
    register('b', () => order.push('b'))
    expect(closeTopmost()).toBe(true)
    expect(order).toEqual(['b'])
  })

  test('closeTopmost on an empty stack returns false', () => {
    expect(closeTopmost()).toBe(false)
    expect(hasOpenModals()).toBe(false)
  })

  test('forceCloseAll closes everything top to bottom', () => {
    const order: string[] = []
    register('a', () => order.push('a'))
    register('b', () => order.push('b'))
    forceCloseAll()
    expect(order).toEqual(['b', 'a'])
    expect(stackSize()).toBe(0)
  })
})

describe('history bookkeeping', () => {
  test('register pushes an overlay entry and keeps the router state', () => {
    register('upload-modal', () => undefined)
    const state = history.state as Record<string, unknown>
    expect(pushState).toHaveBeenCalledTimes(1)
    expect(marker()).toMatchObject({ overlay: 'upload-modal' })
    expect(typeof marker()?.seq).toBe('number')
    // vue-router reads these back on its next push/replace.
    expect(state).toMatchObject(ROUTER_STATE)
  })

  test('re-registering the same id does not push a second entry', () => {
    register('a', () => undefined)
    register('a', () => undefined)
    expect(pushState).toHaveBeenCalledTimes(1)
    expect(stackSize()).toBe(1)
  })

  test('unregistering the topmost entry pops our history entry', () => {
    register('a', () => undefined)
    unregister('a')
    expect(back).toHaveBeenCalledTimes(1)
    expect(stackSize()).toBe(0)
  })

  test('unregistering a non-topmost entry keeps history', () => {
    register('a', () => undefined)
    register('b', () => undefined)
    unregister('a')
    expect(back).not.toHaveBeenCalled()
  })

  test('unregister keeps history when the router already navigated past the entry', () => {
    register('a', () => undefined)
    // router.push landed on a page entry of its own.
    history.replaceState({ ...ROUTER_STATE, position: 5 }, '', '/c')
    unregister('a')
    expect(back).not.toHaveBeenCalled()
  })

  test('entries closed together (lightbox + details) are popped in one chain', () => {
    install()
    register('lightbox', () => undefined)
    register('item-details', () => undefined)
    unregister('lightbox')
    unregister('item-details')
    expect(back).toHaveBeenCalledTimes(1)

    // Land on the lightbox's entry: orphaned too, keep popping.
    popTo({ ...ROUTER_STATE, __synthBack: { overlay: 'lightbox', seq: 1 } })
    expect(back).toHaveBeenCalledTimes(2)

    // Land on the page entry: the chain ends.
    popTo({ ...ROUTER_STATE, __synthBack: { seq: 0 } })
    expect(back).toHaveBeenCalledTimes(2)
  })

  test('closing a nested overlay leaves the one below open', () => {
    install()
    const closeA = vi.fn(() => unregister('a'))
    register('a', closeA)
    register('b', () => undefined)
    unregister('b')
    // The pop issued by unregister('b') lands on a's own entry.
    popTo({ ...ROUTER_STATE, __synthBack: { overlay: 'a', seq: 1 } })
    expect(closeA).not.toHaveBeenCalled()
    expect(isRegistered('a')).toBe(true)
  })
})

describe('escape key', () => {
  test('closes the topmost registered modal and pops its entry', () => {
    install()
    const closeA = vi.fn(() => unregister('a'))
    const closeB = vi.fn(() => unregister('b'))
    register('a', closeA)
    register('b', closeB)

    pressEscape()
    expect(closeB).toHaveBeenCalledTimes(1)
    expect(closeA).not.toHaveBeenCalled()
    expect(back).toHaveBeenCalledTimes(1)
  })

  test('data-escape-hold widgets consume Escape first', () => {
    install()
    const holder = document.createElement('div')
    holder.setAttribute('data-escape-hold', 'true')
    const inner = document.createElement('input')
    holder.appendChild(inner)
    document.body.appendChild(holder)

    const close = vi.fn(() => unregister('a'))
    register('a', close)
    pressEscape(inner)
    expect(close).not.toHaveBeenCalled()

    holder.remove()
  })

  test('escape without registrations does nothing', () => {
    install()
    expect(() => pressEscape()).not.toThrow()
    expect(stackSize()).toBe(0)
  })
})

describe('popstate / mobile back', () => {
  test('popstate closes the topmost modal without touching the history', () => {
    install()
    const close = vi.fn()
    register('a', close)
    pushState.mockClear()

    popTo({ ...ROUTER_STATE, __synthBack: { seq: 0 } })
    expect(close).toHaveBeenCalledTimes(1)
    expect(stackSize()).toBe(0)
    // The back press itself consumed the overlay entry — no trap re-push.
    expect(pushState).not.toHaveBeenCalled()
    expect(forward).not.toHaveBeenCalled()
  })

  test('a forward step onto a stale overlay entry closes nothing', () => {
    install()
    const close = vi.fn()
    register('a', close)
    const seq = marker()?.seq ?? 0

    popTo({ ...ROUTER_STATE, __synthBack: { overlay: 'a', seq: seq + 5 } })
    expect(close).not.toHaveBeenCalled()
    expect(isRegistered('a')).toBe(true)
  })

  test('install parks a guard entry above the base and keeps the router state', () => {
    install()
    expect(history.state).toMatchObject({ ...ROUTER_STATE, __synthBack: { guard: true } })
  })

  test('back off the guard bounces forward instead of navigating', () => {
    install()
    const event = new PopStateEvent('popstate', {
      state: { ...ROUTER_STATE, __synthBack: { base: true, seq: 0 } },
      cancelable: true,
    })
    let routerSawIt = false
    window.addEventListener('popstate', () => {
      routerSawIt = true
    })
    window.dispatchEvent(event)
    window.removeEventListener('popstate', () => {
      routerSawIt = true
    })
    expect(forward).toHaveBeenCalledTimes(1)
    // vue-router must not navigate to the base URL.
    expect(routerSawIt).toBe(false)
  })

  test('the base does not bounce while an overlay is open', () => {
    install()
    const close = vi.fn()
    register('a', close)
    popTo({ ...ROUTER_STATE, __synthBack: { base: true, seq: 0 } })
    expect(close).toHaveBeenCalledTimes(1)
    expect(forward).not.toHaveBeenCalled()
  })

  test('reload on the guard entry adds no second guard', () => {
    install()
    resetBackStack()
    pushState.mockClear()
    install()
    expect(marker()).toMatchObject({ guard: true })
    expect(pushState).not.toHaveBeenCalled()
  })

  test('reload on an in-app (router-pushed) entry adds no guard', () => {
    install()
    resetBackStack()
    history.pushState(
      { ...ROUTER_STATE, position: 5, __synthBack: { seq: 9 } },
      '',
      '/?folder_id=b',
    )
    pushState.mockClear()
    install()
    expect(marker()).toEqual({ seq: 9 })
    expect(pushState).not.toHaveBeenCalled()
  })

  test('router hooks tag pushed entries and wait for a pending pop', async () => {
    const hooks = install()
    expect(hooks.beforeEach).toHaveBeenCalledTimes(1)
    expect(hooks.afterEach).toHaveBeenCalledTimes(1)

    // vue-router pushed a page entry: only its own state is on it.
    history.pushState({ ...ROUTER_STATE, position: 6 }, '', '/d')
    const afterEach = hooks.afterEach.mock.calls[0][0] as () => void
    afterEach()
    expect(marker()).toEqual({ seq: expect.any(Number) })

    // A navigation started while unregister()'s pop is in flight waits.
    register('a', () => undefined)
    unregister('a')
    const guard = hooks.beforeEach.mock.calls[0][0] as () => Promise<void>
    let released = false
    const settled = guard().then(() => {
      released = true
    })
    await Promise.resolve()
    expect(released).toBe(false)

    popTo({ ...ROUTER_STATE, __synthBack: { seq: 0 } })
    await settled
    expect(released).toBe(true)
  })

  test('whenSettled gives up when the pop never arrives', async () => {
    vi.useFakeTimers()
    register('a', () => undefined)
    unregister('a')
    const settled = whenSettled()
    vi.advanceTimersByTime(600)
    await expect(settled).resolves.toBeUndefined()
  })
})
