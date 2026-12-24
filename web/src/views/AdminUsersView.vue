<script setup lang="ts">
/**
 * Admin: user management (port of the legacy admin_users.html) — user list
 * with avatar/admin badge, add-user modal, grant/revoke admin, delete.
 */
import { onMounted, ref } from 'vue'
import { useRoute } from 'vue-router'
import {
  createUser,
  deleteUser,
  listUsers,
  setAdmin,
  type AdminUser,
} from '../api/endpoints/admin'
import { useUiStore } from '../stores/ui'
import '../styles/admin_users.css'

const route = useRoute()
const ui = useUiStore()

const users = ref<AdminUser[]>([])
const showModal = ref(false)
const newUsername = ref('')
const newDisplayName = ref('')
const newPassword = ref('')
const newIsAdmin = ref(false)

// The legacy page received this via ?default_admin=1 on the page route.
const defaultAdminCreated = route.query.default_admin === '1'

async function loadUsers(): Promise<void> {
  try {
    users.value = (await listUsers()).users
  } catch (e) {
    ui.showToast(e instanceof Error ? e.message : 'Failed to load users', true)
  }
}

function avatarLetter(user: AdminUser): string {
  return user.display_name ? user.display_name[0].toUpperCase() : ''
}

function formatCreated(user: AdminUser): string {
  return user.created_at ? user.created_at.slice(0, 10) : 'Unknown'
}

function openModal(): void {
  showModal.value = true
}

function closeModal(): void {
  showModal.value = false
  newUsername.value = ''
  newDisplayName.value = ''
  newPassword.value = ''
  newIsAdmin.value = false
}

async function addUser(): Promise<void> {
  const username = newUsername.value.trim()
  const displayName = newDisplayName.value.trim()
  const password = newPassword.value

  if (!username || !displayName || !password) {
    ui.showToast('Please fill in all fields', true)
    return
  }

  if (password.length < 12) {
    ui.showToast('Password must be at least 12 characters', true)
    return
  }

  try {
    await createUser({
      username,
      display_name: displayName,
      password,
      is_admin: newIsAdmin.value,
    })
    ui.showToast('User created successfully')
    closeModal()
    setTimeout(() => void loadUsers(), 1000)
  } catch (e) {
    ui.showToast(e instanceof Error ? e.message : 'Failed to create user', true)
  }
}

async function deleteUserById(user: AdminUser): Promise<void> {
  if (!window.confirm(`Delete user "${user.username}"?\n\nThis action cannot be undone!`)) {
    return
  }

  try {
    await deleteUser(user.id)
    ui.showToast('User deleted')
    await loadUsers()
  } catch (e) {
    ui.showToast(e instanceof Error ? e.message : 'Failed to delete user', true)
  }
}

async function makeAdmin(user: AdminUser): Promise<void> {
  try {
    await setAdmin(user.id, true)
    ui.showToast('Admin rights granted')
    setTimeout(() => void loadUsers(), 1000)
  } catch (e) {
    ui.showToast(e instanceof Error ? e.message : 'Failed to grant admin rights', true)
  }
}

async function revokeAdmin(user: AdminUser): Promise<void> {
  if (!window.confirm('Revoke admin rights from this user?')) {
    return
  }

  try {
    await setAdmin(user.id, false)
    ui.showToast('Admin rights revoked')
    setTimeout(() => void loadUsers(), 1000)
  } catch (e) {
    ui.showToast(e instanceof Error ? e.message : 'Failed to revoke admin rights', true)
  }
}

onMounted(loadUsers)
</script>

<template>
  <div class="admin-layout">
    <header class="admin-header">
      <h1>
        <svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" width="24" height="24">
          <path d="M17 21v-2a4 4 0 0 0-4-4H5a4 4 0 0 0-4 4v2" />
          <circle cx="9" cy="7" r="4" />
          <path d="M23 21v-2a4 4 0 0 0-3-3.87" />
          <path d="M16 3.13a4 4 0 0 1 0 7.75" />
        </svg>
        User Management
      </h1>
      <nav class="admin-nav">
        <RouterLink to="/admin/users" class="active">Users</RouterLink>
        <RouterLink to="/admin/backups">Backups</RouterLink>
        <RouterLink to="/admin/maintenance">Maintenance</RouterLink>
        <RouterLink :to="{ path: '/', query: { view: 'tags' } }">Tags</RouterLink>
        <span style="color: var(--border);">|</span>
        <RouterLink to="/" class="back-link">&larr; Gallery</RouterLink>
      </nav>
    </header>

    <div v-if="defaultAdminCreated" class="default-admin-notice">
      <strong>⚠️ Default Admin Account Created</strong>
      <p>A temporary admin account has been created:</p>
      <p><strong>Username:</strong> admin<br><strong>Password:</strong> admin</p>
      <p style="margin-top: 0.5rem; font-size: 0.875rem;">
        Please log out and log back in with these credentials, then create a new admin user and delete this temporary account for security.
      </p>
    </div>

    <div class="user-actions">
      <button id="add-user-btn" class="btn" @click="openModal">
        <svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" width="16" height="16">
          <line x1="12" y1="5" x2="12" y2="19" />
          <line x1="5" y1="12" x2="19" y2="12" />
        </svg>
        Add User
      </button>
    </div>

    <div id="user-list" class="user-list">
      <div v-for="user in users" :key="user.id" class="user-item" :data-id="user.id">
        <div class="user-avatar">{{ avatarLetter(user) }}</div>
        <div class="user-info">
          <div class="user-name">
            {{ user.display_name }}
            <span v-if="user.is_admin" class="admin-badge">
              <svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" width="12" height="12">
                <path d="M12 2l3.09 6.26L22 9.27l-5 4.87 1.18 6.88L12 17.77l-6.18 3.25L7 14.14 2 9.27l6.91-1.01L12 2z" />
              </svg>
              Admin
            </span>
          </div>
          <div class="user-meta">
            <span>@{{ user.username }}</span>
            <span>ID: {{ user.id }}</span>
            <span>Created: {{ formatCreated(user) }}</span>
          </div>
        </div>
        <div class="user-item-actions">
          <button v-if="!user.is_admin" class="btn btn-small btn-secondary" @click="makeAdmin(user)">
            Make Admin
          </button>
          <button v-else class="btn btn-small btn-secondary" @click="revokeAdmin(user)">
            Revoke Admin
          </button>
          <button class="btn btn-small btn-danger" @click="deleteUserById(user)">
            Delete
          </button>
        </div>
      </div>
      <div v-if="users.length === 0" class="empty-state">
        <p>No users found</p>
      </div>
    </div>
  </div>

  <!-- Add User Modal -->
  <div
    id="add-user-modal"
    class="modal-overlay"
    :class="{ active: showModal }"
    @click.self="closeModal"
  >
    <div class="modal-content">
      <h3>Add New User</h3>
      <div class="form-group">
        <label for="new-username">Username</label>
        <input id="new-username" v-model="newUsername" type="text" placeholder="username" autocomplete="off">
      </div>
      <div class="form-group">
        <label for="new-display-name">Display Name</label>
        <input id="new-display-name" v-model="newDisplayName" type="text" placeholder="Full Name" autocomplete="off">
      </div>
      <div class="form-group">
        <label for="new-password">Password</label>
        <input id="new-password" v-model="newPassword" type="password" placeholder="Password (min 12 chars)" autocomplete="new-password">
      </div>
      <div class="form-group">
        <label>
          <input id="new-is-admin" v-model="newIsAdmin" type="checkbox"> Grant admin rights
        </label>
      </div>
      <div class="modal-actions">
        <button class="btn btn-secondary" @click="closeModal">Cancel</button>
        <button class="btn" @click="addUser">Create User</button>
      </div>
    </div>
  </div>
</template>