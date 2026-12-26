/**
 * useNarrowViewport — reactive counterpart of lib/swipe.isNarrowViewport():
 * true while the viewport is below MOBILE_LAYOUT_MAX_WIDTH, where the
 * sidebar and the chat list are overlay drawers.
 */
import { onBeforeUnmount, ref, type Ref } from 'vue'
import { isNarrowViewport, MOBILE_LAYOUT_MAX_WIDTH } from '../lib/swipe'

export function useNarrowViewport(): Ref<boolean> {
  const narrow = ref(isNarrowViewport())
  const query =
    typeof window !== 'undefined' && window.matchMedia
      ? window.matchMedia(`(max-width: ${MOBILE_LAYOUT_MAX_WIDTH}px)`)
      : null

  function onChange(event: MediaQueryListEvent): void {
    narrow.value = event.matches
  }

  query?.addEventListener('change', onChange)
  onBeforeUnmount(() => query?.removeEventListener('change', onChange))
  return narrow
}
