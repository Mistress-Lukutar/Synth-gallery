/**
 * useBackStack — declarative wrapper over lib/backStack for components with
 * an `open` prop: registers while open, unregisters on close/unmount, so
 * Escape and the mobile back button close the topmost modal (legacy
 * BackButtonManager parity).
 */
import { onScopeDispose, watch, type Ref } from 'vue'
import { register, unregister } from '../lib/backStack'

export function useBackStack(open: Ref<boolean>, id: string, close: () => void): void {
  watch(
    open,
    (isOpen) => {
      if (isOpen) register(id, close)
      else unregister(id)
    },
    { immediate: true },
  )

  onScopeDispose(() => {
    if (open.value) unregister(id)
  })
}