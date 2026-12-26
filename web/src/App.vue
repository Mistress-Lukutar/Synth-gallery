<script setup lang="ts">
import { onMounted } from 'vue'
import { useRouter } from 'vue-router'
import AiChatPanel from './components/ai-chat/AiChatPanel.vue'
import ToastStack from './components/common/ToastStack.vue'
import { installBackStack } from './lib/backStack'
import { useAuthStore } from './stores/auth'
import { useUiStore } from './stores/ui'

// The session restore is driven by the router guard; `restoring` holds the
// splash so a hard reload never flashes the wrong view.
const auth = useAuthStore()
const ui = useUiStore()
const router = useRouter()

// Global Escape + mobile back-button handling for modals/lightbox. Installed
// once the first navigation has committed: the back guard is parked above
// the router's own history entry and must not replace its state.
onMounted(() => {
  void router.isReady().then(
    () => installBackStack(router),
    () => installBackStack(router),
  )
})
</script>

<template>
  <div v-if="auth.restoring" class="app-splash">
    <span class="app-splash-spinner"></span>
  </div>
  <router-view v-else />
  <!-- The panel lives above the views: closing a turn keeps streaming in
       the background while the gallery (or settings) is on screen. -->
  <AiChatPanel v-if="!auth.restoring && ui.aiPanelOpen" />
  <ToastStack />
</template>

<style scoped>
.app-splash {
  display: flex;
  align-items: center;
  justify-content: center;
  min-height: 100vh;
}

.app-splash-spinner {
  width: 32px;
  height: 32px;
  border: 3px solid var(--border);
  border-top-color: var(--accent);
  border-radius: 50%;
  animation: app-splash-spin 0.8s linear infinite;
}

@keyframes app-splash-spin {
  to {
    transform: rotate(360deg);
  }
}
</style>
