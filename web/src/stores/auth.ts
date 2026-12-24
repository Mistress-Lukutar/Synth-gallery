import { defineStore } from 'pinia'
import { ref } from 'vue'
import { apiGet } from '../api/client'
import type { AuthUser } from '../api/types'

/**
 * Session state: who is logged in and whether the server has the DEK.
 * `restoring` gates the splash so hard reloads never flash the wrong view.
 */
export const useAuthStore = defineStore('auth', () => {
  const user = ref<AuthUser | null>(null)
  const restoring = ref(true)

  async function restore(): Promise<void> {
    try {
      user.value = await apiGet<AuthUser>('/api/auth/me')
    } catch {
      user.value = null
    } finally {
      restoring.value = false
    }
  }

  function setUser(next: AuthUser | null): void {
    user.value = next
  }

  return { user, restoring, restore, setUser }
})