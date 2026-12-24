/// <reference types="vite/client" />

declare module '*.vue' {
  import type { DefineComponent } from 'vue'
  const component: DefineComponent<Record<string, unknown>, Record<string, unknown>, unknown>
  export default component
}

declare interface Window {
  /** Runtime subpath base injected by the backend (e.g. "/synth/"); absent in dev. */
  __SYNTH_BASE_URL__?: string
  /** JPEG XL transcoding flag injected by the backend (legacy SYNTH_USE_JXL). */
  __SYNTH_USE_JXL__?: boolean
}