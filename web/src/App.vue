<script setup lang="ts">
import ToastStack from './components/common/ToastStack.vue'
import { useAuthStore } from './stores/auth'

// The session restore is driven by the router guard; `restoring` holds the
// splash so a hard reload never flashes the wrong view.
const auth = useAuthStore()
</script>

<template>
  <div v-if="auth.restoring" class="app-splash">
    <span class="app-splash-spinner"></span>
  </div>
  <router-view v-else />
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