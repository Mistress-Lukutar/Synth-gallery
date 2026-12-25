<script setup lang="ts">
/**
 * Markdown block for assistant text parts — renders via the shared
 * markdown lib (marked + DOMPurify) and post-processes with KaTeX,
 * mirroring the legacy SynthMD.enhanceMarkdown call.
 *
 * While a turn streams, `text` changes on every token; re-parsing markdown
 * (and re-running KaTeX) per token is the main render cost, so paints are
 * throttled to ~10/s with a trailing guarantee — the final text always
 * lands without a per-token re-render.
 */
import { nextTick, onMounted, onScopeDispose, ref, watch } from 'vue'
import { enhanceMarkdown, renderMarkdown } from '../../lib/markdown'

const props = defineProps<{ text: string }>()

const el = ref<HTMLElement | null>(null)

function escapeHtml(text: string): string {
  return text
    .replace(/&/g, '&amp;')
    .replace(/</g, '&lt;')
    .replace(/>/g, '&gt;')
    .replace(/"/g, '&quot;')
    .replace(/'/g, '&#039;')
}

function render(text: string): string {
  return renderMarkdown(text, {
    fallbackText: (t) => `<pre class="ai-chat-plain">${escapeHtml(t)}</pre>`,
  })
}

const html = ref(render(props.text))

const THROTTLE_MS = 100
let lastPaint = 0
let timer: ReturnType<typeof setTimeout> | undefined

function paint(): void {
  lastPaint = Date.now()
  html.value = render(props.text)
  nextTick(() => {
    if (el.value) enhanceMarkdown(el.value, { hljs: false, math: true, copyButtons: false })
  })
}

watch(
  () => props.text,
  () => {
    clearTimeout(timer)
    const wait = THROTTLE_MS - (Date.now() - lastPaint)
    if (wait <= 0) paint()
    else timer = setTimeout(paint, wait)
  },
)

onScopeDispose(() => clearTimeout(timer))

onMounted(() => {
  if (el.value) enhanceMarkdown(el.value, { hljs: false, math: true, copyButtons: false })
})
</script>

<template>
  <div ref="el" class="ai-chat-md markdown-preview" v-html="html"></div>
</template>