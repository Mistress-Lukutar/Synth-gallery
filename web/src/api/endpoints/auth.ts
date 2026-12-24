/** JSON auth endpoints for the SPA (session-cookie based). */
import { apiGet, apiSend } from '../client'
import type { AuthUser } from '../types'

export interface AuthMeResponse extends AuthUser {
  dek_ready: boolean
  needs_password: boolean
}

export interface LoginResult {
  redirect: string
}

export function authMe(): Promise<AuthMeResponse> {
  return apiGet<AuthMeResponse>('/api/auth/me')
}

export function jsonLogin(body: {
  username: string
  password: string
  next?: string
}): Promise<LoginResult> {
  return apiSend<LoginResult>('/api/auth/login', 'POST', body)
}

export function jsonLogout(): Promise<{ status: string }> {
  return apiSend<{ status: string }>('/api/auth/logout', 'POST')
}

export function recoverWithKey(body: {
  username: string
  recovery_key: string
}): Promise<{ status: string; reset_token: string; username: string }> {
  return apiSend('/api/auth/recover', 'POST', body)
}

export function resetStatus(token: string): Promise<{ valid_token: boolean }> {
  return apiGet<{ valid_token: boolean }>(
    `/api/auth/reset-status?token=${encodeURIComponent(token)}`,
  )
}

export function resetPassword(body: {
  reset_token: string
  new_password: string
  confirm_password: string
}): Promise<LoginResult> {
  return apiSend<LoginResult>('/api/auth/reset-password', 'POST', body)
}