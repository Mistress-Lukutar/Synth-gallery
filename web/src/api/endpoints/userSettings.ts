/** Profile, recovery-key and WebAuthn credential endpoints. */
import { apiGet, apiSend } from '../client'

export function updateDisplayName(displayName: string): Promise<unknown> {
  return apiSend('/api/user/profile/display-name', 'POST', { display_name: displayName })
}

export function changePassword(oldPassword: string, newPassword: string): Promise<unknown> {
  return apiSend('/api/user/profile/change-password', 'POST', {
    old_password: oldPassword,
    new_password: newPassword,
  })
}

export function getRecoveryStatus(): Promise<{ has_recovery_key: boolean }> {
  return apiGet<{ has_recovery_key: boolean }>('/api/user/recovery-key/status')
}

export function generateRecoveryKey(password: string): Promise<{ recovery_key: string }> {
  return apiSend('/api/user/recovery-key/generate', 'POST', { password })
}

export interface WebauthnCredential {
  id: number
  name: string
  created_at: string
  has_dek: boolean
}

export function listCredentials(): Promise<WebauthnCredential[]> {
  return apiGet<WebauthnCredential[]>('/api/webauthn/credentials')
}

export function deleteCredential(id: number): Promise<unknown> {
  return apiSend(`/api/webauthn/credentials/${id}`, 'DELETE')
}

export function renameCredential(id: number, name: string): Promise<unknown> {
  return apiSend(`/api/webauthn/credentials/${id}`, 'PATCH', { name })
}

export interface RegisterBeginResponse {
  options: Record<string, unknown>
  challenge: string
}

export function registerBegin(): Promise<RegisterBeginResponse> {
  return apiGet<RegisterBeginResponse>('/api/webauthn/register/begin')
}

export function registerComplete(body: unknown): Promise<unknown> {
  return apiSend('/api/webauthn/register/complete', 'POST', body)
}