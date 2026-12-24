<script setup lang="ts">
/**
 * Settings page — Vue port of settings.html + settings.js: account/logout,
 * profile, password change, recovery key, WebAuthn keys, plus the AI
 * assistant/memory/agents sections.
 */
import { onMounted, ref } from 'vue'
import { useRouter } from 'vue-router'
import {
  changePassword,
  deleteCredential,
  generateRecoveryKey,
  getRecoveryStatus,
  listCredentials,
  registerBegin,
  registerComplete,
  renameCredential,
  updateDisplayName,
  type WebauthnCredential,
} from '../api/endpoints/userSettings'
import { base64urlToBuffer, bufferToBase64url } from '../lib/webauthn'
import AiAgentsSection from '../components/settings/AiAgentsSection.vue'
import AiMemorySection from '../components/settings/AiMemorySection.vue'
import AiSettingsSection from '../components/settings/AiSettingsSection.vue'
import { useAuthStore } from '../stores/auth'
import { useUiStore } from '../stores/ui'
import '../styles/settings.css'

const router = useRouter()
const auth = useAuthStore()
const ui = useUiStore()

// --- Profile / security ---
const displayName = ref(auth.user?.display_name ?? '')
const oldPassword = ref('')
const newPassword = ref('')
const confirmPassword = ref('')
const nameBusy = ref(false)
const passwordBusy = ref(false)

async function saveDisplayName(): Promise<void> {
  const value = displayName.value.trim()
  if (!value) return ui.showToast('Display name cannot be empty', true)
  nameBusy.value = true
  try {
    await updateDisplayName(value)
    await auth.restore()
    ui.showToast('Profile updated')
  } catch (e) {
    ui.showToast(`Error: ${e instanceof Error ? e.message : e}`, true)
  } finally {
    nameBusy.value = false
  }
}

async function submitPassword(): Promise<void> {
  if (!oldPassword.value || !newPassword.value) {
    ui.showToast('Please fill in all password fields', true)
    return
  }
  if (newPassword.value.length < 4) {
    ui.showToast('New password must be at least 4 characters', true)
    return
  }
  if (newPassword.value !== confirmPassword.value) {
    ui.showToast('New passwords do not match', true)
    return
  }
  passwordBusy.value = true
  try {
    await changePassword(oldPassword.value, newPassword.value)
    oldPassword.value = ''
    newPassword.value = ''
    confirmPassword.value = ''
    ui.showToast('Password changed')
  } catch (e) {
    ui.showToast(`Error: ${e instanceof Error ? e.message : e}`, true)
  } finally {
    passwordBusy.value = false
  }
}

// --- Recovery key ---
const recoveryStatus = ref<'loading' | 'none' | 'has'>('loading')
const recoveryPassword = ref('')
const recoveryKey = ref('')
const recoveryResultOpen = ref(false)
const recoveryBusy = ref(false)

async function loadRecoveryStatus(): Promise<void> {
  try {
    const data = await getRecoveryStatus()
    recoveryStatus.value = data.has_recovery_key ? 'has' : 'none'
  } catch {
    recoveryStatus.value = 'none'
  }
}

async function generateKey(regenerate = false): Promise<void> {
  if (
    regenerate &&
    !window.confirm(
      'WARNING: This will invalidate your current recovery key.\n\n' +
        'If you have not saved the current key and lose your password, your files will be UNRECOVERABLE.\n\n' +
        'Are you sure you want to generate a new recovery key?',
    )
  ) {
    return
  }
  const password = recoveryPassword.value
  if (!password) {
    recoveryStatus.value = 'none'
    ui.showToast('Please enter your password', true)
    return
  }
  recoveryBusy.value = true
  try {
    const data = await generateRecoveryKey(password)
    recoveryKey.value = data.recovery_key
    recoveryResultOpen.value = true
    recoveryPassword.value = ''
  } catch (e) {
    ui.showToast(`Error: ${e instanceof Error ? e.message : e}`, true)
  } finally {
    recoveryBusy.value = false
  }
}

function finishRecovery(): void {
  recoveryResultOpen.value = false
  recoveryKey.value = ''
  void loadRecoveryStatus()
}

// --- WebAuthn ---
const credentials = ref<WebauthnCredential[]>([])
const keyName = ref('')
const keyBusy = ref(false)
const renameTarget = ref<WebauthnCredential | null>(null)
const renameValue = ref('')

async function loadCredentials(): Promise<void> {
  try {
    credentials.value = await listCredentials()
  } catch {
    credentials.value = []
    ui.showToast('Failed to load keys', true)
  }
}

function formatDate(dateStr: string): string {
  return new Date(dateStr).toLocaleDateString('en-US', {
    month: 'short',
    day: 'numeric',
    year: 'numeric',
  })
}

async function addKey(): Promise<void> {
  const name = keyName.value.trim() || 'Security Key'
  keyBusy.value = true
  try {
    const { options, challenge } = await registerBegin()
    const publicKey = { ...(options as Record<string, unknown>) }
    publicKey.challenge = base64urlToBuffer(String(publicKey.challenge))
    const user = publicKey.user as Record<string, unknown>
    user.id = base64urlToBuffer(String(user.id))
    if (Array.isArray(publicKey.excludeCredentials)) {
      publicKey.excludeCredentials = (publicKey.excludeCredentials as Record<string, unknown>[]).map(
        (cred) => ({ ...cred, id: base64urlToBuffer(String(cred.id)) }),
      )
    }
    const credential = (await navigator.credentials.create({
      publicKey: publicKey as unknown as PublicKeyCredentialCreationOptions,
    })) as PublicKeyCredential
    const response = credential.response as AuthenticatorAttestationResponse
    await registerComplete({
      credential: {
        id: bufferToBase64url(credential.rawId),
        rawId: bufferToBase64url(credential.rawId),
        type: credential.type,
        response: {
          clientDataJSON: bufferToBase64url(response.clientDataJSON),
          attestationObject: bufferToBase64url(response.attestationObject),
        },
      },
      challenge,
      name,
    })
    keyName.value = ''
    await loadCredentials()
  } catch (e) {
    const err = e as { name?: string; message?: string }
    if (err.name === 'NotAllowedError') ui.showToast('Registration was cancelled or timed out', true)
    else ui.showToast(`Failed to register key: ${err.message ?? String(e)}`, true)
  } finally {
    keyBusy.value = false
  }
}

async function removeCredential(cred: WebauthnCredential): Promise<void> {
  if (!window.confirm('Delete this hardware key? You will not be able to use it for login anymore.')) return
  try {
    await deleteCredential(cred.id)
    await loadCredentials()
  } catch {
    ui.showToast('Failed to delete key', true)
  }
}

async function saveRename(): Promise<void> {
  if (!renameTarget.value) return
  const name = renameValue.value.trim()
  if (!name) return ui.showToast('Name cannot be empty', true)
  try {
    await renameCredential(renameTarget.value.id, name)
    renameTarget.value = null
    await loadCredentials()
  } catch {
    ui.showToast('Failed to rename key', true)
  }
}

async function logout(): Promise<void> {
  await auth.logout()
  await router.push({ path: '/login' })
}

onMounted(() => {
  void loadCredentials()
  void loadRecoveryStatus()
})
</script>

<template>
  <div class="settings-container">
    <div class="settings-header">
      <RouterLink to="/" title="Back to Gallery">
        <svg width="24" height="24" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2">
          <path d="M19 12H5M12 19l-7-7 7-7" />
        </svg>
      </RouterLink>
      <h1>Settings</h1>
    </div>

    <div class="settings-section">
      <h2>
        <svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2">
          <path d="M20 21v-2a4 4 0 0 0-4-4H8a4 4 0 0 0-4 4v2" />
          <circle cx="12" cy="7" r="4" />
        </svg>
        Account
      </h2>
      <p>
        Logged in as <strong id="current-display-name">{{ auth.user?.display_name }}</strong>
        (@{{ auth.user?.username }})
      </p>
      <button type="button" class="btn btn-secondary" @click="logout">
        <svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" width="16" height="16">
          <path d="M9 21H5a2 2 0 0 1-2-2V5a2 2 0 0 1 2-2h4" />
          <polyline points="16 17 21 12 16 7" />
          <line x1="21" y1="12" x2="9" y2="12" />
        </svg>
        Logout
      </button>
    </div>

    <div class="settings-section">
      <h2>
        <svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2">
          <path d="M11 4H4a2 2 0 0 0-2 2v14a2 2 0 0 0 2 2h14a2 2 0 0 0 2-2v-7" />
          <path d="M18.5 2.5a2.121 2.121 0 0 1 3 3L12 15l-4 1 1-4 9.5-9.5z" />
        </svg>
        Profile
      </h2>
      <p>Update your display name.</p>
      <div class="form-row">
        <input
          id="display-name-input"
          v-model="displayName"
          type="text"
          placeholder="Display name"
          maxlength="50"
          aria-label="Display name"
          @keydown.enter="saveDisplayName"
        />
        <button id="update-name-btn" type="button" class="btn" :disabled="nameBusy" @click="saveDisplayName">
          {{ nameBusy ? 'Saving...' : 'Update Name' }}
        </button>
      </div>
    </div>

    <div class="settings-section">
      <h2>
        <svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2">
          <rect x="3" y="11" width="18" height="11" rx="2" ry="2" />
          <path d="M7 11V7a5 5 0 0 1 10 0v4" />
        </svg>
        Security
      </h2>
      <p>Change your password. You'll need to enter your current password.</p>
      <form id="change-password-form" class="form-stack" @submit.prevent="submitPassword">
        <input
          id="old-password"
          v-model="oldPassword"
          type="password"
          placeholder="Current password"
          aria-label="Current password"
          autocomplete="current-password"
        />
        <input
          id="new-password"
          v-model="newPassword"
          type="password"
          placeholder="New password (min 4 chars)"
          aria-label="New password"
          autocomplete="new-password"
        />
        <input
          id="confirm-password"
          v-model="confirmPassword"
          type="password"
          placeholder="Confirm new password"
          aria-label="Confirm new password"
          autocomplete="new-password"
        />
        <button id="change-password-btn" type="submit" class="btn" :disabled="passwordBusy">
          {{ passwordBusy ? 'Changing...' : 'Change Password' }}
        </button>
      </form>
    </div>

    <div class="settings-section">
      <h2>
        <svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2">
          <path
            d="M21 2l-2 2m-7.61 7.61a5.5 5.5 0 1 1-7.778 7.778 5.5 5.5 0 0 1 7.777-7.777zm0 0L15.5 7.5m0 0l3 3L22 7l-3-3m-3.5 3.5L19 4"
          />
        </svg>
        Recovery Key
      </h2>
      <p>
        A recovery key allows you to recover access to your encrypted files if you forget your
        password. Save it in a secure location!
      </p>

      <div v-if="recoveryStatus === 'loading'" id="recovery-key-status" class="recovery-status">
        <span class="loading-spinner"></span> Checking status...
      </div>

      <div v-if="recoveryStatus !== 'loading' && !recoveryResultOpen" id="recovery-key-actions" class="recovery-actions">
        <div v-if="recoveryStatus === 'none'" id="recovery-key-no-key">
          <p class="warning-text">
            You don't have a recovery key set up yet. Generate one to protect your encrypted files.
          </p>
          <form id="recovery-key-form" class="form-row" @submit.prevent="generateKey(false)">
            <input
              id="recovery-password"
              v-model="recoveryPassword"
              type="password"
              placeholder="Enter your password to generate"
              aria-label="Password"
              autocomplete="current-password"
            />
            <button id="generate-recovery-btn" type="submit" class="btn" :disabled="recoveryBusy">
              {{ recoveryBusy ? 'Generating...' : 'Generate Recovery Key' }}
            </button>
          </form>
        </div>

        <div v-else id="recovery-key-has-key">
          <p class="success-text">Recovery key is configured.</p>
          <button id="regenerate-recovery-btn" type="button" class="btn btn-secondary" @click="generateKey(true)">
            Generate New Recovery Key
          </button>
          <p class="text-muted" style="font-size: 0.85rem; margin-top: 0.5rem">
            This will invalidate your current recovery key. Save the new one immediately!
          </p>
        </div>
      </div>

      <div v-if="recoveryResultOpen" id="recovery-key-result" class="recovery-result">
        <div class="recovery-key-box">
          <h4>Your Recovery Key (shown ONCE)</h4>
          <div id="recovery-key-value" class="recovery-key-value">{{ recoveryKey }}</div>
          <p class="recovery-warning">
            Save this key in a secure location! If you lose both your password AND this key, your
            encrypted files will be UNRECOVERABLE!
          </p>
        </div>
        <button id="recovery-key-done-btn" type="button" class="btn btn-secondary" @click="finishRecovery">
          I've Saved It
        </button>
      </div>
    </div>

    <div class="settings-section">
      <h2>
        <svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2">
          <rect x="3" y="11" width="18" height="11" rx="2" ry="2" />
          <path d="M7 11V7a5 5 0 0 1 10 0v4" />
        </svg>
        Hardware Security Keys
      </h2>
      <p>
        Use hardware keys like YubiKey for passwordless login. Keys are linked to your encrypted
        files.
      </p>

      <div id="credentials-list" class="credentials-list">
        <p v-if="!credentials.length" class="no-credentials">No hardware keys registered</p>
        <div v-for="cred in credentials" :key="cred.id" class="credential-item" :data-id="cred.id">
          <div class="credential-info">
            <span class="credential-name">{{ cred.name }}</span>
            <span class="credential-date">Added {{ formatDate(cred.created_at) }}</span>
          </div>
          <div style="display: flex; align-items: center; gap: 1rem">
            <span class="status-badge" :class="cred.has_dek ? 'has-dek' : 'no-dek'">
              {{ cred.has_dek ? 'Encryption linked' : 'No encryption' }}
            </span>
            <div class="credential-actions">
              <button type="button" title="Rename" @click="renameTarget = cred; renameValue = cred.name">
                <svg width="14" height="14" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2">
                  <path d="M11 4H4a2 2 0 0 0-2 2v14a2 2 0 0 0 2 2h14a2 2 0 0 0 2-2v-7" />
                  <path d="M18.5 2.5a2.121 2.121 0 0 1 3 3L12 15l-4 1 1-4 9.5-9.5z" />
                </svg>
              </button>
              <button type="button" class="btn-delete" title="Delete" @click="removeCredential(cred)">
                <svg width="14" height="14" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2">
                  <polyline points="3 6 5 6 21 6" />
                  <path d="M19 6v14a2 2 0 0 1-2 2H7a2 2 0 0 1-2-2V6m3 0V4a2 2 0 0 1 2-2h4a2 2 0 0 1 2 2v2" />
                </svg>
              </button>
            </div>
          </div>
        </div>
      </div>

      <div class="add-key-section">
        <div class="add-key-form">
          <input
            id="key-name-input"
            v-model="keyName"
            type="text"
            placeholder="Key name (e.g., YubiKey 5)"
            maxlength="50"
            aria-label="Key name"
            @keydown.enter="addKey"
          />
          <button id="add-key-btn" type="button" class="btn" :disabled="keyBusy" @click="addKey">
            <span v-if="keyBusy" class="loading-spinner"></span>
            <template v-else>Add Key</template>
          </button>
        </div>
      </div>
    </div>

    <AiSettingsSection />
    <AiMemorySection />
    <AiAgentsSection />
  </div>

  <div v-if="renameTarget" id="rename-modal" class="rename-modal" @click.self="renameTarget = null">
    <div class="rename-modal-content">
      <h3>Rename Key</h3>
      <input
        id="rename-input"
        v-model="renameValue"
        type="text"
        placeholder="New name"
        maxlength="50"
        aria-label="New key name"
        @keydown.enter="saveRename"
      />
      <div class="rename-modal-actions">
        <button id="rename-cancel-btn" type="button" class="btn btn-secondary" @click="renameTarget = null">
          Cancel
        </button>
        <button id="rename-save-btn" type="button" class="btn" @click="saveRename">Save</button>
      </div>
    </div>
  </div>
</template>