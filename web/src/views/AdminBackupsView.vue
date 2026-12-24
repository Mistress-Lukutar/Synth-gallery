<script setup lang="ts">
/**
 * Admin: full backups management (port of the legacy admin_backups.html) —
 * scheduler status, create/verify/restore/delete full backups (DB + media).
 */
import { onMounted, ref } from 'vue'
import { apiUrl } from '../api/client'
import {
  createFullBackup,
  deleteFullBackup,
  listFullBackups,
  restoreFullBackup,
  verifyFullBackup,
  type BackupSchedulerStatus,
  type FullBackup,
} from '../api/endpoints/admin'
import { useUiStore } from '../stores/ui'
import '../styles/admin_backups.css'

const ui = useUiStore()

const backups = ref<FullBackup[]>([])
const scheduler = ref<BackupSchedulerStatus | null>(null)
const backupPath = ref('')
const creating = ref(false)

async function loadBackups(): Promise<void> {
  try {
    const data = await listFullBackups()
    backups.value = data.backups
    scheduler.value = data.scheduler
    backupPath.value = data.backup_path
  } catch (e) {
    ui.showToast(e instanceof Error ? e.message : 'Failed to load backups', true)
  }
}

function downloadUrl(filename: string): string {
  return apiUrl(`/api/admin/full-backup/${encodeURIComponent(filename)}/download`)
}

function formatTimestamp(value: string, length: number): string {
  return value.slice(0, length).replace('T', ' ')
}

async function createBackup(): Promise<void> {
  if (creating.value) return
  creating.value = true

  try {
    const data = await createFullBackup()
    ui.showToast(`Full backup created: ${data.filename} (${data.size}, ${data.stats.total_files} files)`)
    setTimeout(() => void loadBackups(), 1000)
  } catch (e) {
    ui.showToast('Failed to create full backup: ' + (e instanceof Error ? e.message : 'Failed to create backup'), true)
    creating.value = false
  }
}

async function verifyBackup(filename: string): Promise<void> {
  ui.showToast(`Verifying ${filename}...`)

  try {
    const data = await verifyFullBackup(filename)
    if (data.valid) {
      ui.showToast(`Backup is VALID: ${data.verified_files}/${data.total_files} files verified`)
    } else {
      ui.showToast(`Backup is INVALID: ${data.error || data.errors?.join(', ')}`, true)
    }
  } catch (e) {
    ui.showToast('Verification failed: ' + (e instanceof Error ? e.message : 'Verification request failed'), true)
  }
}

async function restoreBackup(filename: string): Promise<void> {
  if (!window.confirm(`Restore from "${filename}"?\n\nWARNING: This will overwrite the current database and ALL media files!`)) {
    return
  }

  ui.showToast(`Restoring from ${filename}...`)

  try {
    const data = await restoreFullBackup(filename)
    ui.showToast(`${data.message} (${data.restored_files} files restored)`)
    setTimeout(() => void loadBackups(), 3000)
  } catch (e) {
    ui.showToast('Restore failed: ' + (e instanceof Error ? e.message : 'Restore failed'), true)
  }
}

async function deleteBackup(filename: string): Promise<void> {
  if (!window.confirm(`Delete full backup "${filename}"?\n\nThis cannot be undone!`)) {
    return
  }

  try {
    await deleteFullBackup(filename)
    ui.showToast('Full backup deleted')
    await loadBackups()
  } catch (e) {
    ui.showToast('Failed to delete: ' + (e instanceof Error ? e.message : ''), true)
  }
}

onMounted(loadBackups)
</script>

<template>
  <div class="admin-layout">
    <header class="admin-header">
      <h1>
        <svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" width="24" height="24">
          <path d="M21 15v4a2 2 0 0 1-2 2H5a2 2 0 0 1-2-2v-4" />
          <polyline points="17 8 12 3 7 8" />
          <line x1="12" y1="3" x2="12" y2="15" />
        </svg>
        Backups (Database + Media)
      </h1>
      <nav class="admin-nav">
        <RouterLink to="/admin/users">Users</RouterLink>
        <RouterLink to="/admin/backups" class="active">Backups</RouterLink>
        <RouterLink to="/admin/maintenance">Maintenance</RouterLink>
        <RouterLink :to="{ path: '/', query: { view: 'tags' } }">Tags</RouterLink>
        <span style="color: var(--border);">|</span>
        <RouterLink to="/" class="back-link">&larr; Gallery</RouterLink>
      </nav>
    </header>

    <div class="backup-actions" style="display: flex; gap: 1rem; align-items: center; flex-wrap: wrap;">
      <button id="create-full-backup-btn" class="btn" :disabled="creating" @click="createBackup">
        <template v-if="!creating">
          <svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" width="16" height="16">
            <line x1="12" y1="5" x2="12" y2="19" />
            <line x1="5" y1="12" x2="19" y2="12" />
          </svg>
          Create Full Backup
        </template>
        <template v-else>Creating...</template>
      </button>
      <div style="font-size: 0.8rem; color: var(--text-muted);">
        Scheduler:
        <template v-if="scheduler?.enabled">
          <span style="color: #22c55e;">{{ scheduler.schedule }}</span>
          <template v-if="scheduler.last_backup">
            | Last: {{ formatTimestamp(scheduler.last_backup, 16) }}
          </template>
        </template>
        <span v-else style="color: var(--text-muted);">disabled</span>
      </div>
    </div>
    <div style="font-size: 0.75rem; color: var(--text-muted); margin-bottom: 1rem;">
      Path: {{ backupPath }}
    </div>

    <div id="full-backup-list" class="backup-list">
      <div v-if="creating" class="backup-item full-backup-item backup-in-progress">
        <div class="backup-info">
          <div class="backup-name">Creating backup...</div>
          <div class="backup-meta">
            <span class="backup-reason" style="background: rgba(234, 179, 8, 0.2); color: #eab308;">in progress</span>
            <span class="spinner"></span>
          </div>
        </div>
      </div>
      <div
        v-for="backup in backups"
        :key="backup.filename"
        class="backup-item full-backup-item"
        :data-name="backup.filename"
      >
        <div class="backup-info">
          <div class="backup-name">{{ backup.filename }}</div>
          <div class="backup-meta">
            <span>{{ backup.size_human }}</span>
            <span v-if="backup.created_at">{{ formatTimestamp(backup.created_at, 19) }}</span>
            <template v-if="backup.valid">
              <span class="backup-reason" style="background: rgba(34, 197, 94, 0.2); color: #22c55e;">valid</span>
              <span v-if="backup.stats" style="color: var(--text-muted);">{{ backup.stats.total_files }} files</span>
            </template>
            <span v-else class="backup-reason" style="background: rgba(239, 68, 68, 0.2); color: #ef4444;">{{ backup.error || 'invalid' }}</span>
          </div>
        </div>
        <div class="backup-item-actions">
          <button class="btn btn-small btn-secondary" @click="verifyBackup(backup.filename)">Verify</button>
          <a :href="downloadUrl(backup.filename)" class="btn btn-small btn-secondary">Download</a>
          <button class="btn btn-small btn-secondary" @click="restoreBackup(backup.filename)">Restore</button>
          <button class="btn btn-small btn-danger" @click="deleteBackup(backup.filename)">Delete</button>
        </div>
      </div>
      <div v-if="backups.length === 0 && !creating" class="empty-state">
        <p>No full backups yet</p>
        <p>Full backups include the database and all encrypted media files</p>
      </div>
    </div>
  </div>
</template>