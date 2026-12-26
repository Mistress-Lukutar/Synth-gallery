/**
 * Swipe gesture math — pure helpers behind the touch listeners in
 * composables/useSwipe. The legacy frontend (sidebar.js, gallery-lightbox.js,
 * ai-chat.js) carried a private copy of these comparisons per module; the
 * Vue port keeps one.
 */

export type SwipeDirection = 'left' | 'right' | 'up' | 'down'

/** Finger travel from touchstart to touchend. */
export interface SwipeVector {
  dx: number
  dy: number
}

export interface SwipePoint {
  x: number
  y: number
}

/** Minimum finger travel before a swipe counts (legacy 50px). */
export const SWIPE_THRESHOLD = 50

/** Below this viewport width the sidebar and the chat panel are overlays. */
export const MOBILE_LAYOUT_MAX_WIDTH = 900

/**
 * Direction of a finished one-finger touch: the dominant axis wins, and the
 * travel on it must pass the threshold. Taps, holds and short drags give null.
 */
export function classifySwipe(
  dx: number,
  dy: number,
  threshold: number = SWIPE_THRESHOLD,
): SwipeDirection | null {
  if (Math.abs(dx) > Math.abs(dy)) {
    if (Math.abs(dx) < threshold) return null
    return dx < 0 ? 'left' : 'right'
  }
  if (Math.abs(dy) < threshold) return null
  return dy < 0 ? 'up' : 'down'
}

/** True when the touch started inside the left `fraction` of the viewport. */
export function inLeftZone(x: number, viewportWidth: number, fraction: number): boolean {
  return x <= viewportWidth * fraction
}

/** True when the touch started outside the right `fraction` of the viewport. */
export function outsideRightZone(x: number, viewportWidth: number, fraction: number): boolean {
  return x <= viewportWidth * (1 - fraction)
}

/**
 * True below MOBILE_LAYOUT_MAX_WIDTH, where the sidebar and the chat list
 * are overlay drawers (same query as the stylesheet's mobile blocks).
 */
export function isNarrowViewport(): boolean {
  return (
    typeof window !== 'undefined' &&
    !!window.matchMedia &&
    window.matchMedia(`(max-width: ${MOBILE_LAYOUT_MAX_WIDTH}px)`).matches
  )
}
