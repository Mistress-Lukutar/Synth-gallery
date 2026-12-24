import { createRouter, createWebHistory } from 'vue-router'

// The backend injects window.__SYNTH_BASE_URL__ (e.g. "/synth/") when running
// under a subpath; dev uses the document root.
const routerBase = window.__SYNTH_BASE_URL__ ?? '/'

const router = createRouter({
  history: createWebHistory(routerBase),
  routes: [
    { path: '/login', name: 'login', component: () => import('../views/LoginView.vue') },
    {
      path: '/reset-password',
      name: 'reset-password',
      component: () => import('../views/ResetPasswordView.vue'),
    },
    { path: '/', name: 'gallery', component: () => import('../views/GalleryView.vue') },
    { path: '/settings', name: 'settings', component: () => import('../views/SettingsView.vue') },
    {
      path: '/admin/users',
      name: 'admin-users',
      component: () => import('../views/AdminUsersView.vue'),
    },
    {
      path: '/admin/backups',
      name: 'admin-backups',
      component: () => import('../views/AdminBackupsView.vue'),
    },
    {
      path: '/admin/maintenance',
      name: 'admin-maintenance',
      component: () => import('../views/AdminMaintenanceView.vue'),
    },
  ],
})

export default router