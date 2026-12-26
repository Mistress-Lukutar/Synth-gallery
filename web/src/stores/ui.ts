import { defineStore } from 'pinia'
import { ref } from 'vue'

export interface ToastItem {
  id: number
  message: string
  isError: boolean
}

let nextToastId = 1

/**
 * Cross-view UI state: mobile sidebar, AI chat panel (stage 9) and the toast
 * queue (port of toast.js: top-right, auto-dismiss after 5s).
 */
export const useUiStore = defineStore('ui', () => {
  const sidebarOpen = ref(false)
  const aiPanelOpen = ref(false)
  const toasts = ref<ToastItem[]>([])

  function openSidebar(): void {
    sidebarOpen.value = true
  }

  function closeSidebar(): void {
    sidebarOpen.value = false
  }

  function toggleSidebar(): void {
    sidebarOpen.value = !sidebarOpen.value
  }

  function toggleAiPanel(): void {
    aiPanelOpen.value = !aiPanelOpen.value
  }

  function closeAiPanel(): void {
    aiPanelOpen.value = false
  }

  function showToast(message: string, isError = false): void {
    const id = nextToastId++
    toasts.value.push({ id, message, isError })
    setTimeout(() => dismissToast(id), 5000)
  }

  function dismissToast(id: number): void {
    toasts.value = toasts.value.filter((t) => t.id !== id)
  }

  return {
    sidebarOpen,
    aiPanelOpen,
    toasts,
    openSidebar,
    closeSidebar,
    toggleSidebar,
    toggleAiPanel,
    closeAiPanel,
    showToast,
    dismissToast,
  }
})