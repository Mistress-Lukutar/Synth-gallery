<script setup lang="ts">
/**
 * Markdown block for assistant text parts — renders via the shared
 * markdown lib (marked + DOMPurify) and post-processes with KaTeX,
 * mirroring the legacy SynthMD.enhanceMarkdown call.
 */
import { nextTick, onMounted, ref, watch } from 'vue'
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

watch(
  () => props.text,
  (text) => {
    html.value = render(text)
    nextTick(() => {
      if (el.value) enhanceMarkdown(el.value, { hljs: false, math: true, copyButtons: false })
    })
  },
)

onMounted(() => {
  if (el.value) enhanceMarkdown(el.value, { hljs: false, math: true, copyButtons: false })
})
</script>

<template>
  <div ref="el" class="ai-chat-md markdown-preview" v-html="html"></div>
</template>