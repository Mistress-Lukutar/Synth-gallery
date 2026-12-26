/**
 * Swipe math tests — the legacy thresholds: 50px minimum travel, the
 * dominant axis wins, taps and short drags are not swipes.
 */
import { describe, expect, test } from 'vitest'
import {
  classifySwipe,
  inLeftZone,
  outsideRightZone,
  SWIPE_THRESHOLD,
} from '../src/lib/swipe'

describe('classifySwipe', () => {
  test('horizontal travel picks left/right by sign', () => {
    expect(classifySwipe(-80, 10)).toBe('left')
    expect(classifySwipe(80, 10)).toBe('right')
  })

  test('vertical travel picks up/down by sign', () => {
    expect(classifySwipe(10, -80)).toBe('up')
    expect(classifySwipe(10, 80)).toBe('down')
  })

  test('the dominant axis wins regardless of the other axis', () => {
    expect(classifySwipe(-120, 60)).toBe('left')
    expect(classifySwipe(60, 120)).toBe('down')
    // Equal travel on both axes is a vertical gesture (legacy comparison).
    expect(classifySwipe(-60, -60)).toBe('up')
  })

  test('travel under the threshold is not a swipe', () => {
    expect(classifySwipe(0, 0)).toBeNull()
    expect(classifySwipe(49, 0)).toBeNull()
    expect(classifySwipe(0, -49)).toBeNull()
    expect(SWIPE_THRESHOLD).toBe(50)
  })

  test('the threshold is configurable', () => {
    expect(classifySwipe(30, 0, 25)).toBe('right')
    expect(classifySwipe(30, 0, 50)).toBeNull()
  })
})

describe('start zones', () => {
  test('left zone covers the first fraction of the viewport', () => {
    expect(inLeftZone(10, 400, 0.3)).toBe(true)
    expect(inLeftZone(120, 400, 0.3)).toBe(true)
    expect(inLeftZone(121, 400, 0.3)).toBe(false)
  })

  test('right zone exclusion leaves the left fraction of the viewport', () => {
    expect(outsideRightZone(300, 400, 0.25)).toBe(true)
    expect(outsideRightZone(301, 400, 0.25)).toBe(false)
  })
})
