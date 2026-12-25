<script setup lang="ts">
/**
 * Share modal — Vue port of #share-modal (folder-actions.js): user search,
 * add/update/remove folder permissions. Rendered while `folder` is set.
 */
import { computed, ref, watch } from 'vue'
import {
  addFolderPermission,
  getFolderPermissions,
  removeFolderPermission,
  searchUsers,
  updateFolderPermission,
  type FolderPermission,
  type UserSearchResult,
} from '../../api/endpoints/folders'
import { useBackStack } from '../../composables/useBackStack'
import { useUiStore } from '../../stores/ui'

const props = defineProps<{ folder: { id: string; name: string } | null }>()
const emit = defineEmits<{ close: [] }>()

const ui = useUiStore()
const open = computed(() => props.folder !== null)

const permissions = ref<FolderPermission[]>([])
const query = ref('')
const results = ref<UserSearchResult[] | null>(null)
const selected = ref<{ id: number; name: string } | null>(null)
const newPermission = ref<'viewer' | 'editor'>('viewer')
const busy = ref(false)
let searchTimer: ReturnType<typeof setTimeout> | undefined

useBackStack(open, 'share-modal', () => emit('close'))

async function loadPermissions(): Promise<void> {
  if (!props.folder) return
  try {
    const data = await getFolderPermissions(props.folder.id)
    permissions.value = data.permissions ?? []
  } catch {
    permissions.value = []
  }
}

watch(
  open,
  (isOpen) => {
    if (!isOpen) return
    query.value = ''
    results.value = null
    selected.value = null
    newPermission.value = 'viewer'
    void loadPermissions()
  },
  { immediate: true },
)

function onSearchInput(): void {
  clearTimeout(searchTimer)
  const q = query.value.trim()
  if (q.length < 2) {
    results.value = null
    return
  }
  searchTimer = setTimeout(() => {
    void searchUsers(q)
      .then((data) => {
        results.value = data.users ?? []
      })
      .catch(() => {
        results.value = []
      })
  }, 250)
}

function selectUser(user: UserSearchResult): void {
  selected.value = { id: user.id, name: user.display_name || user.username }
  results.value = null
  query.value = ''
}

async function addPermission(): Promise<void> {
  if (!props.folder || !selected.value || busy.value) return
  busy.value = true
  try {
    const data = await addFolderPermission(props.folder.id, selected.value.id, newPermission.value)
    permissions.value = data.permissions ?? []
    selected.value = null
  } catch (e) {
    ui.showToast(e instanceof Error ? e.message : 'Failed to add permission', true)
  } finally {
    busy.value = false
  }
}

async function updatePermission(user: FolderPermission, permission: 'viewer' | 'editor'): Promise<void> {
  if (!props.folder || busy.value) return
  busy.value = true
  try {
    const data = await updateFolderPermission(props.folder.id, user.user_id, permission)
    permissions.value = data.permissions ?? []
  } catch (e) {
    ui.showToast(e instanceof Error ? e.message : 'Failed to update permission', true)
    void loadPermissions()
  } finally {
    busy.value = false
  }
}

async function removePermission(user: FolderPermission): Promise<void> {
  if (!props.folder || busy.value) return
  if (!window.confirm('Remove access for this user?')) return
  busy.value = true
  try {
    await removeFolderPermission(props.folder.id, user.user_id)
    void loadPermissions()
  } catch (e) {
    ui.showToast(e instanceof Error ? e.message : 'Failed to remove permission', true)
  } finally {
    busy.value = false
  }
}
</script>

<template>
  <div v-if="open" class="modal">
    <div class="modal-content share-modal-content">
      <span class="close" @click="emit('close')">&times;</span>
      <h2>Share Folder</h2>

      <!-- User search -->
      <div class="share-search">
        <input
          v-model="query"
          type="text"
          placeholder="Search users..."
          autocomplete="off"
          aria-label="Search users"
          @input="onSearchInput"
        />
        <div v-if="results" class="user-search-results">
          <div v-if="!results.length" class="no-results">No users found</div>
          <div
            v-for="user in results"
            :key="user.id"
            class="search-result-item"
            @click="selectUser(user)"
          >
            {{ user.display_name || user.username }}
            <span class="search-result-username">@{{ user.username }}</span>
          </div>
        </div>
      </div>

      <!-- Add permission form -->
      <div v-if="selected" class="add-permission-form">
        <span id="selected-user-name">{{ selected.name }}</span>
        <select v-model="newPermission" aria-label="Permission level">
          <option value="viewer">Viewer (view only)</option>
          <option value="editor">Editor (can upload)</option>
        </select>
        <button type="button" class="btn" :disabled="busy" @click="addPermission">Add</button>
        <button type="button" class="btn btn-secondary" @click="selected = null">Cancel</button>
      </div>

      <!-- Current permissions list -->
      <div class="permissions-section">
        <h3>People with access</h3>
        <div class="permissions-list">
          <p v-if="!permissions.length" class="no-permissions">No one else has access</p>
          <div v-for="perm in permissions" :key="perm.user_id" class="permission-item">
            <span class="permission-user">{{ perm.display_name || perm.username }}</span>
            <select
              class="permission-select"
              :value="perm.permission"
              :disabled="busy"
              @change="updatePermission(perm, ($event.target as HTMLSelectElement).value as 'viewer' | 'editor')"
            >
              <option value="viewer">Viewer</option>
              <option value="editor">Editor</option>
            </select>
            <button
              class="btn-remove-permission"
              :disabled="busy"
              title="Remove"
              @click="removePermission(perm)"
            >
              <svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" width="16" height="16">
                <line x1="18" y1="6" x2="6" y2="18" /><line x1="6" y1="6" x2="18" y2="18" />
              </svg>
            </button>
          </div>
        </div>
      </div>

      <div class="modal-actions">
        <button type="button" class="btn" @click="emit('close')">Done</button>
      </div>
    </div>
  </div>
</template>