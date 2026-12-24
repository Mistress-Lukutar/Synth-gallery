<script setup lang="ts">
import { onMounted, ref } from 'vue'
import { useRoute, useRouter } from 'vue-router'
import { ApiError } from '../api/client'
import { resetPassword, resetStatus } from '../api/endpoints/auth'
import faviconUrl from '../assets/favicon.svg'

const route = useRoute()
const router = useRouter()

const token = ref(typeof route.query.token === 'string' ? route.query.token : '')
const checking = ref(true)
const validToken = ref(false)
const error = ref('')
const newPassword = ref('')
const confirmPassword = ref('')
const submitting = ref(false)

onMounted(async () => {
  try {
    const { valid_token } = await resetStatus(token.value)
    validToken.value = valid_token
  } catch {
    validToken.value = false
  } finally {
    checking.value = false
  }
})

async function submitReset(): Promise<void> {
  if (submitting.value) return
  error.value = ''
  if (newPassword.value !== confirmPassword.value) {
    error.value = 'Passwords do not match'
    return
  }
  submitting.value = true
  try {
    const { redirect } = await resetPassword({
      reset_token: token.value,
      new_password: newPassword.value,
      confirm_password: confirmPassword.value,
    })
    await router.push(redirect || '/')
  } catch (e) {
    error.value = e instanceof ApiError ? e.message : 'Network error. Please try again.'
  } finally {
    submitting.value = false
  }
}
</script>

<template>
  <div class="reset-container">
    <div class="reset-box">
      <div class="reset-header">
        <RouterLink to="/" class="logo">
          <img :src="faviconUrl" alt="" class="logo-icon" />
          Synth
        </RouterLink>
        <template v-if="validToken">
          <h1>Set New Password</h1>
          <p>You have successfully authenticated with your recovery key. Please set a new password.</p>
        </template>
        <template v-else-if="!checking">
          <h1>Link Expired</h1>
        </template>
      </div>

      <div v-if="error" class="error-message">{{ error }}</div>

      <template v-if="validToken">
        <div class="info-message">
          Your recovery key worked! For security, you must set a new password.
        </div>
        <form @submit.prevent="submitReset">
          <div class="form-group">
            <label for="new_password">New Password</label>
            <input
              id="new_password"
              v-model="newPassword"
              type="password"
              placeholder="Enter new password"
              required
              autofocus
              autocomplete="new-password"
              minlength="12"
            />
          </div>

          <div class="form-group">
            <label for="confirm_password">Confirm Password</label>
            <input
              id="confirm_password"
              v-model="confirmPassword"
              type="password"
              placeholder="Confirm new password"
              required
              autocomplete="new-password"
            />
          </div>

          <button type="submit" class="reset-btn" :disabled="submitting">Set New Password</button>
        </form>
      </template>

      <div class="back-link">
        <RouterLink to="/login">Back to Login</RouterLink>
      </div>
    </div>
  </div>
</template>

<style scoped>
.reset-container {
  min-height: 100vh;
  display: flex;
  align-items: flex-start;
  justify-content: center;
  padding: 15vh 2rem 2rem;
}

.reset-box {
  background: var(--bg-secondary);
  border: 1px solid var(--border);
  border-radius: 12px;
  padding: 2.5rem;
  width: 100%;
  max-width: 400px;
}

.reset-header {
  text-align: center;
  margin-bottom: 2rem;
}

.reset-header .logo {
  display: flex;
  align-items: center;
  justify-content: center;
  gap: 0.5rem;
  font-size: 1.5rem;
  font-weight: 600;
  color: var(--text);
  text-decoration: none;
}

.reset-header .logo-icon {
  width: 32px;
  height: 32px;
}

.reset-header h1 {
  font-size: 1.25rem;
  margin: 0.5rem 0 0;
  color: var(--text);
}

.reset-header p {
  color: var(--text-muted);
  font-size: 0.9rem;
  margin-top: 0.5rem;
}

.form-group {
  margin-bottom: 1.25rem;
}

.form-group label {
  display: block;
  margin-bottom: 0.5rem;
  color: var(--text);
  font-size: 0.9rem;
}

.form-group input {
  width: 100%;
  padding: 0.75rem 1rem;
  background: var(--bg);
  border: 1px solid var(--border);
  border-radius: 8px;
  color: var(--text);
  font-size: 1rem;
  transition: border-color 0.2s;
}

.form-group input:focus {
  outline: none;
  border-color: var(--accent);
}

.reset-btn {
  width: 100%;
  padding: 0.75rem;
  background: var(--accent);
  color: white;
  border: none;
  border-radius: 8px;
  font-size: 1rem;
  font-weight: 500;
  cursor: pointer;
  transition: background 0.2s;
}

.reset-btn:hover {
  background: var(--accent-hover);
}

.error-message {
  background: rgba(239, 68, 68, 0.1);
  border: 1px solid rgba(239, 68, 68, 0.3);
  color: #ef4444;
  padding: 0.75rem 1rem;
  border-radius: 8px;
  margin-bottom: 1.25rem;
  font-size: 0.9rem;
}

.info-message {
  background: rgba(59, 130, 246, 0.1);
  border: 1px solid rgba(59, 130, 246, 0.3);
  color: #3b82f6;
  padding: 0.75rem 1rem;
  border-radius: 8px;
  margin-bottom: 1.25rem;
  font-size: 0.9rem;
}

.back-link {
  text-align: center;
  margin-top: 1.5rem;
}

.back-link a {
  color: var(--accent);
  font-size: 0.9rem;
  text-decoration: none;
}

.back-link a:hover {
  text-decoration: underline;
}
</style>