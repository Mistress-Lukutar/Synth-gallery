/// <reference types="vitest/config" />
import vue from '@vitejs/plugin-vue'
import { defineConfig } from 'vite'

const API_TARGET = process.env.SYNTH_API_TARGET ?? 'http://127.0.0.1:8008'

// Pure API/data prefixes proxied to uvicorn in dev. Client-side routes
// (/login, /settings, ...) are intentionally NOT proxied — they belong to
// the SPA history fallback.
const PROXY_PREFIXES = ['/api', '/files', '/upload-bulk', '/upload-album']

export default defineConfig(({ command }) => ({
  plugins: [vue()],
  // Relative base for builds so the SPA works under any SYNTH_BASE_URL subpath.
  base: command === 'build' ? './' : '/',
  build: {
    outDir: '../app/static/dist',
    emptyOutDir: true,
  },
  server: {
    port: 5173,
    proxy: Object.fromEntries(
      PROXY_PREFIXES.map((prefix) => [prefix, { target: API_TARGET, changeOrigin: true }]),
    ),
  },
  test: {
    environment: 'jsdom',
    include: ['tests/**/*.test.ts'],
  },
}))