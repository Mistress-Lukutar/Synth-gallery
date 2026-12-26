import { defineStore } from 'pinia'
import { computed, ref } from 'vue'
import { authMe, jsonLogin, jsonLogout, type AuthMeResponse } from '../api/endpoints/auth'
import { clearFolderCache } from '../lib/folderCache'

/**
 * Session state: who is logged in and whether the server has the DEK.
 * `restoring` gates the splash so hard reloads never flash the wrong view;
 * the router guard awaits `ensureRestored()` before deciding navigation.
 */
export const useAuthStore = defineStore('auth', () => {
  const user = ref<AuthMeResponse | null>(null)
  const restoring = ref(true)
  let restorePromise: Promise<void> | null = null

  const dekReady = computed(() => user.value?.dek_ready ?? false)
  const needsPassword = computed(() => user.value?.needs_password ?? false)

  async function restore(): Promise<void> {
    try {
      user.value = await authMe()
    } catch {
      user.value = null
    } finally {
      restoring.value = false
    }
  }

  /** Idempotent restore — safe to await from router guards. */
  function ensureRestored(): Promise<void> {
    if (!restorePromise) restorePromise = restore()
    return restorePromise
  }

  async function login(username: string, password: string, next: string): Promise<string> {
    const { redirect } = await jsonLogin({ username, password, next })
    try {
      user.value = await authMe()
    } catch {
      user.value = null
    }
    return redirect
  }

  async function logout(): Promise<void> {
    try {
      await jsonLogout()
    } finally {
      // The sidebar tree cache must not survive the session it belonged to.
      if (user.value) clearFolderCache(localStorage, user.value.id)
      user.value = null
    }
  }

  return { user, restoring, dekReady, needsPassword, restore, ensureRestored, login, logout }
})