/** WebAuthn endpoints (login-side ceremony; registration lives in settings). */
import { apiGet, apiSend } from '../client'

/** Server-provided public key options with base64url-encoded fields. */
export interface ServerPublicKeyOptions {
  challenge: string
  rpId?: string
  timeout?: number
  userVerification?: string
  allowCredentials?: {
    id: string
    type?: string
    transports?: string[]
  }[]
}

export function checkWebauthnKeys(
  username: string,
): Promise<{ has_keys: boolean }> {
  return apiGet<{ has_keys: boolean }>(
    `/api/webauthn/check/${encodeURIComponent(username)}`,
  )
}

export function authenticateBegin(
  username: string,
): Promise<{ options: ServerPublicKeyOptions; challenge: string }> {
  return apiGet<{ options: ServerPublicKeyOptions; challenge: string }>(
    `/api/webauthn/authenticate/begin?username=${encodeURIComponent(username)}`,
  )
}

export function authenticateComplete(body: {
  credential: Record<string, unknown>
  challenge: string
}): Promise<unknown> {
  return apiSend('/api/webauthn/authenticate/complete', 'POST', body)
}