/**
 * Back stack tests — the legacy BackButtonManager contract (Escape closes
 * the topmost modal, popstate closes instead of navigating, data-escape-hold
 * widgets consume Escape first, unregister pops our history entry).
 */
import { afterEach, beforeEach, describe, expect, test, vi } from 'vitest'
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
} from '../src/lib/backStack'

beforeEach(() => {
  resetBackStack()
  history.replaceState(null, '', '/')
  vi.restoreAllMocks()
})

afterEach(() => {
  resetBackStack()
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

describe('escape key', () => {
  test('closes the topmost registered modal', () => {
    installBackStack()
    const closeA = vi.fn(() => unregister('a'))
    const closeB = vi.fn(() => unregister('b'))
    register('a', closeA)
    register('b', closeB)

    pressEscape()
    expect(closeB).toHaveBeenCalledTimes(1)
    expect(closeA).not.toHaveBeenCalled()
  })

  test('data-escape-hold widgets consume Escape first', () => {
    installBackStack()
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
    installBackStack()
    expect(() => pressEscape()).not.toThrow()
    expect(stackSize()).toBe(0)
  })
})

describe('popstate / mobile back', () => {
  test('popstate closes the topmost modal and re-pushes a trap', () => {
    installBackStack()
    const close = vi.fn(() => unregister('a'))
    register('a', close)

    window.dispatchEvent(new PopStateEvent('popstate', { state: {} }))
    expect(close).toHaveBeenCalledTimes(1)
    expect((history.state as { _backButtonTrap?: boolean })._backButtonTrap).toBe(true)
  })

  test('guard trap is re-pushed when the stack is empty', () => {
    installBackStack()
    // installBackStack leaves a guard entry on top; pop it as the browser back
    // would: state carries _backButtonTrap, stack is empty → re-push guard.
    window.dispatchEvent(new PopStateEvent('popstate', { state: { _backButtonTrap: true } }))
    expect((history.state as { _backButtonTrap?: boolean })._backButtonTrap).toBe(true)
  })
})

describe('history bookkeeping', () => {
  test('unregistering the topmost entry pops our history entry', () => {
    const back = vi.spyOn(history, 'back').mockImplementation(() => undefined)
    register('a', () => undefined)
    unregister('a')
    expect(back).toHaveBeenCalledTimes(1)
  })

  test('unregistering a non-topmost entry keeps history', () => {
    const back = vi.spyOn(history, 'back').mockImplementation(() => undefined)
    register('a', () => undefined)
    register('b', () => undefined)
    unregister('a')
    expect(back).not.toHaveBeenCalled()
  })
})