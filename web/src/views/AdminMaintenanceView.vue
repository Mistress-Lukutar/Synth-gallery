<script setup lang="ts">
/**
 * Admin: maintenance dashboard (port of the legacy admin_maintenance.html) —
 * thumbnail health stats, regenerate, orphan cleanup and storage info.
 */
import { onMounted, ref } from 'vue'
import {
  cleanupThumbnails,
  cleanupUploads,
  getThumbnailStats,
  regenerateThumbnails,
  type ThumbnailStats,
} from '../api/endpoints/admin'
import { useUiStore } from '../stores/ui'
import '../styles/admin_maintenance.css'

const ui = useUiStore()

const stats = ref<ThumbnailStats | null>(null)

const regenBusy = ref(false)
const regenResult = ref('')
const regenResultClass = ref('result-message')

const cleanupBusy = ref(false)
const cleanupResult = ref('')
const cleanupResultClass = ref('result-message')

const uploadsBusy = ref(false)
const uploadsResult = ref('')
const uploadsResultClass = ref('result-message')

async function loadStats(): Promise<void> {
  try {
    stats.value = await getThumbnailStats()
  } catch (e) {
    ui.showToast(e instanceof Error ? e.message : 'Failed to load stats', true)
  }
}

function formatMB(bytes: number): string {
  return (bytes / 1024 / 1024).toFixed(2)
}

async function onRegenerate(): Promise<void> {
  if (regenBusy.value) return
  regenBusy.value = true
  regenResult.value = ''

  try {
    const data = await regenerateThumbnails()
    regenResultClass.value = 'result-message success'
    let msg = `Regenerated: ${data.regenerated}`
    if (data.dimensions_updated > 0) {
      msg += `, Dimensions fixed: ${data.dimensions_updated}`
    }
    msg += `, Failed: ${data.failed}`
    if (data.skipped_no_original > 0) {
      msg += `, No original: ${data.skipped_no_original}`
    }
    if (data.skipped_encrypted > 0) {
      msg += `, Encrypted (no DEK): ${data.skipped_encrypted}`
    }
    regenResult.value = msg

    setTimeout(() => void loadStats(), 3000)
  } catch (e) {
    regenResultClass.value = 'result-message error'
    regenResult.value = 'Error: ' + (e instanceof Error ? e.message : 'Failed to regenerate')
    regenBusy.value = false
  }
}

async function onCleanupThumbnails(): Promise<void> {
  if (cleanupBusy.value) return
  cleanupBusy.value = true
  cleanupResult.value = ''

  try {
    const data = await cleanupThumbnails()
    const freedMB = (data.freed_bytes / 1024 / 1024).toFixed(2)
    cleanupResultClass.value = 'result-message success'
    cleanupResult.value = `Deleted ${data.deleted} orphaned thumbnails, freed ${freedMB} MB`

    setTimeout(() => void loadStats(), 2000)
  } catch (e) {
    cleanupResultClass.value = 'result-message error'
    cleanupResult.value = 'Error: ' + (e instanceof Error ? e.message : 'Failed to clean up')
    cleanupBusy.value = false
  }
}

async function onCleanupUploads(): Promise<void> {
  if (uploadsBusy.value) return
  uploadsBusy.value = true
  uploadsResult.value = ''

  try {
    const data = await cleanupUploads()
    const freedMB = (data.freed_bytes / 1024 / 1024).toFixed(2)
    uploadsResultClass.value = 'result-message success'
    const msg: string[] = []
    if (data.files_deleted > 0) msg.push(`${data.files_deleted} orphaned files`)
    if (data.db_deleted > 0) msg.push(`${data.db_deleted} missing originals`)
    if (data.thumbs_deleted > 0) msg.push(`${data.thumbs_deleted} thumbs`)
    uploadsResult.value = `Deleted: ${msg.join(', ')}. Freed ${freedMB} MB`

    setTimeout(() => void loadStats(), 2000)
  } catch (e) {
    uploadsResultClass.value = 'result-message error'
    uploadsResult.value = 'Error: ' + (e instanceof Error ? e.message : 'Failed to clean up uploads')
    uploadsBusy.value = false
  }
}

onMounted(loadStats)
</script>

<template>
  <div class="admin-layout">
    <header class="admin-header">
      <h1>
        <svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" width="24" height="24">
          <path d="M14.7 6.3a1 1 0 0 0 0 1.4l1.6 1.6a1 1 0 0 0 1.4 0l3.77-3.77a6 6 0 0 1-7.94 7.94l-6.91 6.91a2.12 2.12 0 0 1-3-3l6.91-6.91a6 6 0 0 1 7.94-7.94l-3.76 3.76z" />
        </svg>
        Maintenance
      </h1>
      <nav class="admin-nav">
        <RouterLink to="/admin/users">Users</RouterLink>
        <RouterLink to="/admin/backups">Backups</RouterLink>
        <RouterLink to="/admin/maintenance" class="active">Maintenance</RouterLink>
        <RouterLink :to="{ path: '/', query: { view: 'tags' } }">Tags</RouterLink>
        <span style="color: var(--border);">|</span>
        <RouterLink to="/" class="back-link">&larr; Gallery</RouterLink>
      </nav>
    </header>

    <div class="stats-grid">
      <div class="stat-card healthy">
        <div class="stat-value">{{ stats?.healthy ?? 0 }}</div>
        <div class="stat-label">Healthy Photos</div>
      </div>
      <div class="stat-card" :class="{ warning: (stats?.missing_thumbnails ?? 0) > 0 }">
        <div class="stat-value">{{ stats?.missing_thumbnails ?? 0 }}</div>
        <div class="stat-label">Missing Thumbnails<span v-if="(stats?.missing_dimensions ?? 0) > 0"> / Dimensions</span></div>
      </div>
      <div class="stat-card" :class="{ warning: (stats?.orphaned_thumbnails ?? 0) > 0 }">
        <div class="stat-value">{{ stats?.orphaned_thumbnails ?? 0 }}</div>
        <div class="stat-label">Orphaned Thumbnails</div>
      </div>
      <div class="stat-card" :class="{ error: (stats?.missing_originals ?? 0) > 0 }">
        <div class="stat-value">{{ stats?.missing_originals ?? 0 }}</div>
        <div class="stat-label">Missing Originals</div>
      </div>
      <div class="stat-card" :class="{ warning: (stats?.orphaned_uploads ?? 0) > 0 }">
        <div class="stat-value">{{ stats?.orphaned_uploads ?? 0 }}</div>
        <div class="stat-label">Orphaned Uploads</div>
      </div>
    </div>

    <div class="section">
      <h2>
        <svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" width="20" height="20">
          <path d="M21.21 15.89A10 10 0 1 1 8 2.83" />
          <path d="M22 12A10 10 0 0 0 12 2v10z" />
        </svg>
        Regenerate Missing Thumbnails
      </h2>
      <p>
        Recreate thumbnails for photos that are missing them and update dimension information.
        <template v-if="(stats?.missing_thumbnails ?? 0) > 0">
          <strong>{{ stats?.missing_thumbnails }} thumbnails need attention</strong>
          <template v-if="(stats?.missing_dimensions ?? 0) > 0"> ({{ stats?.missing_dimensions }} missing dimensions)</template>
          <template v-if="(stats?.encrypted_no_dek ?? 0) > 0"> ({{ stats?.encrypted_no_dek }} encrypted - need unlock)</template>.
        </template>
        <template v-else>
          All thumbnails are up to date.
        </template>
      </p>
      <div class="section-actions">
        <button id="regenerate-btn" class="btn" :disabled="regenBusy || (stats?.missing_thumbnails ?? 0) === 0" @click="onRegenerate">
          {{ regenBusy ? 'Regenerating...' : 'Regenerate All' }}
        </button>
        <span id="regenerate-result" :class="regenResultClass">{{ regenResult }}</span>
      </div>
    </div>

    <div class="section">
      <h2>
        <svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" width="20" height="20">
          <polyline points="3 6 5 6 21 6" />
          <path d="M19 6v14a2 2 0 0 1-2 2H7a2 2 0 0 1-2-2V6m3 0V4a2 2 0 0 1 2-2h4a2 2 0 0 1 2 2v2" />
        </svg>
        Clean Up Orphaned Thumbnails
      </h2>
      <p>
        Remove thumbnail files that no longer have corresponding photos in the database.
        This can happen if photos were deleted but thumbnails remained.
        <strong v-if="(stats?.orphaned_thumbnails ?? 0) > 0">{{ stats?.orphaned_thumbnails }} orphaned thumbnails ({{ formatMB(stats?.orphaned_size ?? 0) }} MB) can be cleaned up.</strong>
      </p>
      <div class="section-actions">
        <button id="cleanup-btn" class="btn btn-secondary" :disabled="cleanupBusy || (stats?.orphaned_thumbnails ?? 0) === 0" @click="onCleanupThumbnails">
          {{ cleanupBusy ? 'Cleaning...' : 'Clean Up' }}
        </button>
        <span id="cleanup-result" :class="cleanupResultClass">{{ cleanupResult }}</span>
      </div>
    </div>

    <div class="section">
      <h2>
        <svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" width="20" height="20">
          <path d="M14.7 6.3a1 1 0 0 0 0 1.4l1.6 1.6a1 1 0 0 0 1.4 0l3.77-3.77a6 6 0 0 1-7.94 7.94l-6.91 6.91a2.12 2.12 0 0 1-3-3l6.91-6.91a6 6 0 0 1 7.94-7.94l-3.76 3.76z" />
        </svg>
        Clean Up Orphaned Uploads
      </h2>
      <p>
        Remove upload files that are not registered in the database.
        These can be leftover files from failed uploads or deleted photos.
        <template v-if="(stats?.orphaned_uploads ?? 0) > 0">
          <strong>{{ stats?.orphaned_uploads }} orphaned uploads ({{ formatMB(stats?.orphaned_uploads_size ?? 0) }} MB)</strong> can be cleaned up.<br>
        </template>
        <template v-if="(stats?.missing_originals ?? 0) > 0">
          <strong>{{ stats?.missing_originals }} database entries with missing files</strong> can be removed.
        </template>
      </p>
      <div class="section-actions">
        <button id="cleanup-uploads-btn" class="btn btn-secondary" :disabled="uploadsBusy || ((stats?.orphaned_uploads ?? 0) === 0 && (stats?.missing_originals ?? 0) === 0)" @click="onCleanupUploads">
          {{ uploadsBusy ? 'Cleaning...' : 'Clean Up Uploads' }}
        </button>
        <span id="cleanup-uploads-result" :class="uploadsResultClass">{{ uploadsResult }}</span>
      </div>
    </div>

    <div class="section">
      <h2>
        <svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" width="20" height="20">
          <circle cx="12" cy="12" r="10" />
          <line x1="12" y1="8" x2="12" y2="12" />
          <line x1="12" y1="16" x2="12.01" y2="16" />
        </svg>
        Storage Info
      </h2>
      <p>
        Total uploads storage: <strong>{{ formatMB(stats?.uploads_total_size ?? 0) }} MB</strong><br>
        Total thumbnail storage: <strong>{{ formatMB(stats?.total_thumbnail_size ?? 0) }} MB</strong>
        for {{ stats?.total_photos ?? 0 }} photos.
      </p>
    </div>
  </div>
</template>