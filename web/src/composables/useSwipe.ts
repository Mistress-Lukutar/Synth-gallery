/**
 * useSwipe — one-finger swipe detection over passive touch listeners, the
 * Vue counterpart of the touchstart/touchend pairs in the legacy sidebar.js,
 * gallery-lightbox.js and ai-chat.js. The gesture is classified when the
 * finger lifts (no rubber-banding, scrolling is never intercepted); the math
 * lives in lib/swipe.ts.
 *
 *   const el = ref<HTMLElement | null>(null)
 *   useSwipe(el, { start: (p) => p.x < window.innerWidth * 0.3, onSwipe: (dir) => ... })
 */
import { onScopeDispose, watch, type Ref } from 'vue'
import {
  classifySwipe,
  type SwipeDirection,
  type SwipePoint,
  type SwipeVector,
} from '../lib/swipe'

export interface SwipeOptions {
  /** Minimum travel in px (default SWIPE_THRESHOLD). */
  threshold?: number
  /** Gate evaluated on touchstart; returning false ignores the whole gesture. */
  start?: (point: SwipePoint, event: TouchEvent) => boolean
  /** Called with the swipe direction when the gesture passes the threshold. */
  onSwipe: (direction: SwipeDirection, vector: SwipeVector, event: TouchEvent) => void
}

export function useSwipe(
  target: Ref<HTMLElement | null | undefined>,
  options: SwipeOptions,
): void {
  let origin: SwipePoint | null = null

  function onTouchStart(event: TouchEvent): void {
    // A second finger (pinch) restarts the gesture and cancels tracking.
    origin = null
    if (event.touches.length !== 1) return
    const { clientX: x, clientY: y } = event.touches[0]
    if (options.start && !options.start({ x, y }, event)) return
    origin = { x, y }
  }

  function onTouchEnd(event: TouchEvent): void {
    const start = origin
    origin = null
    // Still fingers on the screen, or a gesture that never started here.
    if (!start || event.touches.length > 0 || event.changedTouches.length !== 1) return
    const { clientX: x, clientY: y } = event.changedTouches[0]
    const vector = { dx: x - start.x, dy: y - start.y }
    const direction = classifySwipe(vector.dx, vector.dy, options.threshold)
    if (direction) options.onSwipe(direction, vector, event)
  }

  function onTouchCancel(): void {
    origin = null
  }

  function attach(el: HTMLElement): void {
    el.addEventListener('touchstart', onTouchStart, { passive: true })
    el.addEventListener('touchend', onTouchEnd, { passive: true })
    el.addEventListener('touchcancel', onTouchCancel, { passive: true })
  }

  function detach(el: HTMLElement): void {
    el.removeEventListener('touchstart', onTouchStart)
    el.removeEventListener('touchend', onTouchEnd)
    el.removeEventListener('touchcancel', onTouchCancel)
  }

  watch(
    target,
    (el, previous) => {
      if (previous) detach(previous)
      if (el) attach(el)
    },
    { immediate: true },
  )

  onScopeDispose(() => {
    if (target.value) detach(target.value)
  })
}
