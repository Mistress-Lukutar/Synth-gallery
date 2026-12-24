<script setup lang="ts">
/**
 * Toast stack — Vue port of toast.js: fixed top-right container, slide-in
 * on mount, auto-dismiss driven by the ui store (5s).
 */
import { ref, watch } from 'vue'
import { useUiStore } from '../../stores/ui'

const ui = useUiStore()
const shown = ref<Set<number>>(new Set())

watch(
  () => ui.toasts.map((t) => t.id),
  (ids) => {
    // Slide-in on the frame after mount (legacy double-rAF).
    requestAnimationFrame(() => {
      for (const id of ids) shown.value.add(id)
      shown.value = new Set(shown.value)
    })
    const live = new Set(ids)
    for (const id of [...shown.value]) {
      if (!live.has(id)) shown.value.delete(id)
    }
  },
  { immediate: true, deep: true },
)
</script>

<template>
  <div id="toast-container">
    <div
      v-for="toast in ui.toasts"
      :key="toast.id"
      class="toast"
      :class="[toast.isError ? 'toast-error' : 'toast-success', shown.has(toast.id) ? 'toast-show' : '']"
      @click="ui.dismissToast(toast.id)"
    >
      {{ toast.message }}
    </div>
  </div>
</template>