import { createRouter, createWebHistory } from 'vue-router'
import { listenForPopstate } from '../lib/backStack'
import { useAuthStore } from '../stores/auth'

// The backend injects window.__SYNTH_BASE_URL__ (e.g. "/synth/") when running
// under a subpath; dev uses the document root.
const routerBase = window.__SYNTH_BASE_URL__ ?? '/'

// The back stack must see popstate before the router does (its guard bounce
// hides the first-entry excursion from the router), so its listener goes up
// before createRouter() registers the router's own.
listenForPopstate()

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

const PUBLIC_ROUTES = new Set(['login', 'reset-password'])

router.beforeEach(async (to) => {
  const auth = useAuthStore()
  await auth.ensureRestored()

  // Already signed in with a ready DEK: the login page redirects home
  // (mirrors the legacy GET /login behavior).
  if (to.name === 'login' && auth.user && !auth.needsPassword) {
    return { path: '/' }
  }
  if (PUBLIC_ROUTES.has(String(to.name))) return true
  if (!auth.user || auth.needsPassword) {
    return { name: 'login', query: { next: to.fullPath } }
  }
  if (to.path.startsWith('/admin') && !auth.user.is_admin) {
    return { path: '/' }
  }
  return true
})

export default router