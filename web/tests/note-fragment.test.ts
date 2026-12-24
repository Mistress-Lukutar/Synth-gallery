/**
 * Note fragment-scroll tests — the heading-anchor scroll helper used by the
 * note reader for `#fragment` links inside a rendered note.
 */
import { beforeEach, describe, expect, test, vi } from 'vitest'
import { scrollToFragment } from '../src/lib/noteHelpers'

let scrollSpy: ReturnType<typeof vi.fn>

beforeEach(() => {
  scrollSpy = vi.fn()
  Element.prototype.scrollIntoView = scrollSpy
})

function container(): HTMLElement {
  const root = document.createElement('div')
  const h1 = document.createElement('h1')
  h1.id = 'intro'
  h1.textContent = 'Intro'
  const h2 = document.createElement('h2')
  h2.id = 'sec.1'
  h2.textContent = 'Section one'
  root.append(h1, h2)
  document.body.appendChild(root)
  return root
}

describe('scrollToFragment', () => {
  test('scrolls the element with the matching heading id into view', () => {
    const root = container()
    expect(scrollToFragment(root, 'intro')).toBe(true)
    expect(scrollSpy).toHaveBeenCalledTimes(1)
    expect(scrollSpy).toHaveBeenCalledWith({ block: 'start', behavior: 'smooth' })
    root.remove()
  })

  test('escapes special characters in the id (CSS.escape)', () => {
    const root = container()
    expect(scrollToFragment(root, 'sec.1')).toBe(true)
    expect(scrollSpy).toHaveBeenCalledTimes(1)
    root.remove()
  })

  test('null / empty fragment does nothing', () => {
    const root = container()
    expect(scrollToFragment(root, null)).toBe(false)
    expect(scrollToFragment(root, '')).toBe(false)
    expect(scrollSpy).not.toHaveBeenCalled()
    root.remove()
  })

  test('missing target returns false without scrolling', () => {
    const root = container()
    expect(scrollToFragment(root, 'nope')).toBe(false)
    expect(scrollSpy).not.toHaveBeenCalled()
    root.remove()
  })

  test('null container returns false', () => {
    expect(scrollToFragment(null, 'intro')).toBe(false)
    expect(scrollSpy).not.toHaveBeenCalled()
  })
})