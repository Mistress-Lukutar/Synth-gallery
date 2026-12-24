/**
 * Shared DTO types mirroring the backend responses (snake_case preserved).
 * Grows with each ported feature area.
 */

export interface AuthUser {
  id: number
  username: string
  display_name: string
  is_admin: boolean
}

export interface Folder {
  id: number
  name: string
  parent_id: number | null
  user_id: number
  item_count?: number
  share_status?: string
  permission?: string
  [key: string]: unknown
}