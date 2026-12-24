<script setup lang="ts">
import { onMounted, reactive, ref } from 'vue'
import { useRoute, useRouter } from 'vue-router'
import { ApiError } from '../api/client'
import { recoverWithKey } from '../api/endpoints/auth'
import {
  authenticateBegin,
  authenticateComplete,
  checkWebauthnKeys,
} from '../api/endpoints/webauthn'
import { base64urlToBuffer, bufferToBase64url } from '../lib/webauthn'
import { useAuthStore } from '../stores/auth'
import faviconUrl from '../assets/favicon.svg'

const route = useRoute()
const router = useRouter()
const auth = useAuthStore()

const username = ref('')
const password = ref('')
const error = ref('')
const submitting = ref(false)

const hardwareKeyVisible = ref(false)
const hardwareKeyBusy = ref(false)
const recoveryKeyInput = ref<HTMLInputElement | null>(null)
let checkTimeout: ReturnType<typeof setTimeout> | null = null

const recovery = reactive({
  visible: false,
  username: '',
  key: '',
  error: '',
  success: '',
  busy: false,
})

function nextParam(): string {
  return typeof route.query.next === 'string' ? route.query.next : ''
}

onMounted(() => {
  // Session exists but the DEK is not cached (server restart / cache expiry):
  // ask for the password again, exactly like the legacy login page.
  if (auth.needsPassword) {
    username.value = auth.user?.username ?? ''
    error.value = 'Session restored. Please enter password to decrypt your files.'
  }
  if (username.value) void checkKeys(username.value)
})

async function checkKeys(name: string): Promise<void> {
  if (!name || name.length < 2) {
    hardwareKeyVisible.value = false
    return
  }
  try {
    const data = await checkWebauthnKeys(name)
    hardwareKeyVisible.value = data.has_keys
  } catch {
    hardwareKeyVisible.value = false
  }
}

function onUsernameInput(): void {
  if (checkTimeout) clearTimeout(checkTimeout)
  checkTimeout = setTimeout(() => void checkKeys(username.value.trim()), 300)
}

async function submitLogin(): Promise<void> {
  if (submitting.value) return
  submitting.value = true
  error.value = ''
  try {
    const redirect = await auth.login(username.value.trim(), password.value, nextParam())
    await router.push(redirect || '/')
  } catch (e) {
    error.value = e instanceof ApiError ? e.message : 'Network error. Please try again.'
  } finally {
    submitting.value = false
  }
}

async function hardwareLogin(): Promise<void> {
  const name = username.value.trim()
  if (!name) {
    error.value = 'Please enter your username first'
    return
  }
  hardwareKeyBusy.value = true
  error.value = ''
  try {
    const { options, challenge } = await authenticateBegin(name)
    const publicKey: Record<string, unknown> = { ...options }
    publicKey.challenge = base64urlToBuffer(options.challenge)
    if (options.allowCredentials) {
      publicKey.allowCredentials = options.allowCredentials.map((cred) => ({
        ...cred,
        id: base64urlToBuffer(cred.id),
      }))
    }

    const assertion = (await navigator.credentials.get({
      publicKey: publicKey as unknown as PublicKeyCredentialRequestOptions,
    })) as PublicKeyCredential | null
    if (!assertion) throw new Error('Authentication was cancelled')
    const response = assertion.response as AuthenticatorAssertionResponse

    await authenticateComplete({
      credential: {
        id: bufferToBase64url(assertion.rawId),
        rawId: bufferToBase64url(assertion.rawId),
        type: assertion.type,
        response: {
          clientDataJSON: bufferToBase64url(response.clientDataJSON),
          authenticatorData: bufferToBase64url(response.authenticatorData),
          signature: bufferToBase64url(response.signature),
          userHandle: response.userHandle ? bufferToBase64url(response.userHandle) : null,
        },
      },
      challenge,
    })

    const next = nextParam()
    await router.push(next.startsWith('/') ? next : '/')
  } catch (e) {
    if (e instanceof DOMException && e.name === 'NotAllowedError') {
      error.value = 'Authentication was cancelled or timed out'
    } else {
      error.value = `Authentication failed: ${e instanceof Error ? e.message : String(e)}`
    }
  } finally {
    hardwareKeyBusy.value = false
  }
}

function openRecovery(): void {
  recovery.visible = true
  recovery.key = ''
  recovery.username = username.value || ''
  recovery.error = ''
  recovery.success = ''
}

function closeRecovery(): void {
  recovery.visible = false
}

async function submitRecovery(): Promise<void> {
  const name = recovery.username.trim()
  const key = recovery.key.trim().toUpperCase()
  if (!name) {
    recovery.error = 'Please enter your username'
    return
  }
  if (!key || key.length < 20) {
    recovery.error = 'Please enter a valid recovery key'
    return
  }
  recovery.error = ''
  recovery.busy = true
  try {
    const data = await recoverWithKey({ username: name, recovery_key: key })
    recovery.success = 'Success! Redirecting...'
    await router.push(
      { name: 'reset-password', query: { token: data.reset_token } },
    )
  } catch (e) {
    recovery.error = e instanceof ApiError ? e.message : 'Network error. Please try again.'
  } finally {
    recovery.busy = false
  }
}
</script>

<template>
  <div class="login-container">
    <div class="login-box">
      <div class="login-header">
        <RouterLink to="/" class="logo">
          <img :src="faviconUrl" alt="" class="logo-icon" />
          Synth
        </RouterLink>
        <p>Sign in to access the gallery</p>
      </div>

      <div v-if="error" class="error-message">{{ error }}</div>

      <form @submit.prevent="submitLogin">
        <div class="form-group">
          <label for="username">Username</label>
          <input
            id="username"
            v-model="username"
            type="text"
            placeholder="Enter your username"
            required
            autofocus
            autocomplete="username"
            @input="onUsernameInput"
          />
        </div>

        <div class="form-group">
          <label for="password">Password</label>
          <input
            id="password"
            v-model="password"
            type="password"
            placeholder="Enter your password"
            required
            autocomplete="current-password"
          />
        </div>

        <button type="submit" class="login-btn" :disabled="submitting">Sign In</button>
      </form>

      <div class="forgot-password">
        <a href="#" @click.prevent="openRecovery">Forgot password? Use recovery key</a>
      </div>

      <!-- Hardware key login (shown when the user has keys) -->
      <div class="hardware-key-section" :class="{ visible: hardwareKeyVisible }">
        <div class="divider"><span>or</span></div>
        <button
          type="button"
          class="hardware-key-btn"
          :disabled="hardwareKeyBusy"
          @click="hardwareLogin"
        >
          <svg v-if="!hardwareKeyBusy" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2">
            <rect x="3" y="11" width="18" height="11" rx="2" ry="2" />
            <path d="M7 11V7a5 5 0 0 1 10 0v4" />
          </svg>
          <svg
            v-else
            viewBox="0 0 24 24"
            fill="none"
            stroke="currentColor"
            stroke-width="2"
            style="animation: spin 1s linear infinite"
          >
            <circle cx="12" cy="12" r="10" stroke-dasharray="32" stroke-dashoffset="32" />
          </svg>
          {{ hardwareKeyBusy ? 'Waiting for key...' : 'Sign in with Hardware Key' }}
        </button>
      </div>
    </div>
  </div>

  <!-- Recovery key modal -->
  <div class="recovery-modal" :class="{ visible: recovery.visible }" @click.self="closeRecovery">
    <div class="recovery-modal-content">
      <h3>Sign in with Recovery Key</h3>
      <p>
        Enter your username and recovery key to regain access to your account. You will be
        required to set a new password.
      </p>

      <div v-if="recovery.error" class="error-message">{{ recovery.error }}</div>
      <div v-if="recovery.success" class="success-message">{{ recovery.success }}</div>

      <div class="form-group">
        <label for="recovery-username">Username</label>
        <input
          id="recovery-username"
          v-model="recovery.username"
          type="text"
          class="recovery-key-input"
          placeholder="Enter your username"
          autocomplete="username"
          @keyup.enter="recoveryKeyInput?.focus()"
        />
      </div>

      <div class="form-group">
        <label for="recovery-key-input">Recovery Key</label>
        <input
          id="recovery-key-input"
          ref="recoveryKeyInput"
          v-model="recovery.key"
          type="text"
          class="recovery-key-input"
          placeholder="XXXX-XXXX-XXXX-XXXX-XXXX-XXXX-XXXX-XXXX"
          autocomplete="off"
          @keyup.enter="submitRecovery"
        />
      </div>

      <div class="recovery-modal-actions">
        <button type="button" class="btn-secondary" @click="closeRecovery">Cancel</button>
        <button type="button" class="btn-primary" :disabled="recovery.busy" @click="submitRecovery">
          {{ recovery.busy ? 'Verifying...' : 'Sign In with Recovery Key' }}
        </button>
      </div>
    </div>
  </div>
</template>

<style scoped>
.login-container {
  min-height: 100vh;
  display: flex;
  align-items: flex-start;
  justify-content: center;
  padding: 15vh 2rem 2rem;
}

.login-box {
  background: var(--bg-secondary);
  border: 1px solid var(--border);
  border-radius: 12px;
  padding: 2.5rem;
  width: 100%;
  max-width: 400px;
}

.login-header {
  text-align: center;
  margin-bottom: 2rem;
}

.login-header .logo {
  display: flex;
  align-items: center;
  justify-content: center;
  gap: 0.5rem;
  font-size: 1.5rem;
  font-weight: 600;
  color: var(--text);
  text-decoration: none;
  margin-bottom: 0.5rem;
}

.login-header .logo-icon {
  width: 32px;
  height: 32px;
}

.login-header p {
  color: var(--text-muted);
  font-size: 0.9rem;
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

.form-group input::placeholder {
  color: var(--text-muted);
}

.login-btn {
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

.login-btn:hover {
  background: var(--accent-hover);
}

.login-btn:disabled {
  opacity: 0.6;
  cursor: not-allowed;
}

.divider {
  display: flex;
  align-items: center;
  margin: 1.5rem 0;
  gap: 1rem;
}

.divider::before,
.divider::after {
  content: '';
  flex: 1;
  height: 1px;
  background: var(--border);
}

.divider span {
  color: var(--text-muted);
  font-size: 0.85rem;
}

.hardware-key-btn {
  width: 100%;
  padding: 0.75rem;
  background: var(--bg);
  color: var(--text);
  border: 1px solid var(--border);
  border-radius: 8px;
  font-size: 1rem;
  font-weight: 500;
  cursor: pointer;
  transition: all 0.2s;
  display: flex;
  align-items: center;
  justify-content: center;
  gap: 0.5rem;
}

.hardware-key-btn:hover {
  background: var(--bg-secondary);
  border-color: var(--accent);
}

.hardware-key-btn:disabled {
  opacity: 0.6;
  cursor: not-allowed;
}

.hardware-key-btn svg {
  width: 20px;
  height: 20px;
}

.hardware-key-section {
  opacity: 0;
  max-height: 0;
  overflow: hidden;
  transform: translateY(-10px);
  transition:
    opacity 0.25s ease,
    max-height 0.25s ease,
    transform 0.25s ease;
}

.hardware-key-section.visible {
  opacity: 1;
  max-height: 200px;
  transform: translateY(0);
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

.success-message {
  background: rgba(34, 197, 94, 0.1);
  border: 1px solid rgba(34, 197, 94, 0.3);
  color: #22c55e;
  padding: 0.75rem 1rem;
  border-radius: 8px;
  margin-bottom: 1.25rem;
  font-size: 0.9rem;
}

.forgot-password {
  text-align: center;
  margin-top: 1rem;
}

.forgot-password a {
  color: var(--accent);
  font-size: 0.9rem;
  text-decoration: none;
}

.forgot-password a:hover {
  text-decoration: underline;
}

/* Recovery key modal */
.recovery-modal {
  position: fixed;
  inset: 0;
  background: rgba(0, 0, 0, 0.7);
  display: flex;
  align-items: center;
  justify-content: center;
  z-index: 1000;
  opacity: 0;
  visibility: hidden;
  transition:
    opacity 0.2s,
    visibility 0.2s;
}

.recovery-modal.visible {
  opacity: 1;
  visibility: visible;
}

.recovery-modal-content {
  background: var(--bg-secondary);
  border: 1px solid var(--border);
  border-radius: 12px;
  padding: 2rem;
  width: 90%;
  max-width: 500px;
  max-height: 90vh;
  overflow-y: auto;
}

.recovery-modal h3 {
  margin-top: 0;
  margin-bottom: 1rem;
  color: var(--text);
}

.recovery-modal p {
  color: var(--text-muted);
  font-size: 0.9rem;
  margin-bottom: 1.5rem;
}

.recovery-key-input {
  font-family: monospace;
  font-size: 1rem;
  letter-spacing: 0.05em;
  text-transform: uppercase;
}

.recovery-modal-actions {
  display: flex;
  gap: 0.75rem;
  margin-top: 1.5rem;
}

.recovery-modal-actions button {
  flex: 1;
  padding: 0.75rem;
  border-radius: 8px;
  font-size: 1rem;
  cursor: pointer;
  transition: all 0.2s;
}

.recovery-modal-actions .btn-primary {
  background: var(--accent);
  color: white;
  border: none;
}

.recovery-modal-actions .btn-primary:hover {
  background: var(--accent-hover);
}

.recovery-modal-actions .btn-secondary {
  background: var(--bg);
  color: var(--text);
  border: 1px solid var(--border);
}

.recovery-modal-actions .btn-secondary:hover {
  background: var(--bg-secondary);
}

.recovery-modal-actions .btn-primary:disabled {
  opacity: 0.6;
  cursor: not-allowed;
}

@keyframes spin {
  to {
    transform: rotate(360deg);
  }
}
</style>