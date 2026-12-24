import { defineStore } from 'pinia'
import { ref } from 'vue'

/**
 * Cross-view UI state: mobile sidebar, AI chat panel (stage 9), toast queue
 * (later stage). Replaces the legacy body-class + overlay juggling.
 */
export const useUiStore = defineStore('ui', () => {
  const sidebarOpen = ref(false)
  const aiPanelOpen = ref(false)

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

  return { sidebarOpen, aiPanelOpen, openSidebar, closeSidebar, toggleSidebar, toggleAiPanel }
})