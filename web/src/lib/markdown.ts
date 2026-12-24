/**
 * Shared Markdown renderer — Vue port of md-render.js (SynthMD successor).
 *
 * Math segments are extracted before parsing so fenced code blocks and
 * inline code spans never have their content misinterpreted as math
 * delimiters; behavior contract lives in tests/markdown.test.ts.
 */
import DOMPurify from 'dompurify'
import hljs from 'highlight.js'
import { marked } from 'marked'
import renderMathInElement from 'katex/contrib/auto-render'
import 'katex/dist/katex.min.css'
import 'highlight.js/styles/github-dark.css'

function escapeHtml(text: string): string {
  return text
    .replace(/&/g, '&amp;')
    .replace(/</g, '&lt;')
    .replace(/>/g, '&gt;')
    .replace(/"/g, '&quot;')
    .replace(/'/g, '&#039;')
}

/** Booru/MediaWiki multi-level list prefixes -> indented "* item" lines. */
export function normalizeMarkdownLists(text: string): string {
  if (!text || typeof text !== 'string' || text.indexOf('*') === -1) {
    return text
  }
  const lines = text.split('\n')
  let fence: string | null = null
  for (let i = 0; i < lines.length; i++) {
    const fenceMatch = lines[i].match(/^ {0,3}(`{3,}|~{3,})/)
    if (fenceMatch) {
      if (!fence) {
        fence = fenceMatch[1]
      } else if (
        fenceMatch[1].charAt(0) === fence.charAt(0) &&
        fenceMatch[1].length >= fence.length
      ) {
        fence = null
      }
      continue
    }
    if (fence) continue
    const listMatch = lines[i].match(/^(\*{2,})[ \t]+/)
    if (listMatch) {
      const indent = new Array(listMatch[1].length).join('  ')
      lines[i] = indent + '* ' + lines[i].slice(listMatch[0].length)
    }
  }
  return lines.join('\n')
}

/** True when only spaces/tabs precede position i on its line. */
function atIndentedLineStart(text: string, i: number): boolean {
  let j = i
  while (j > 0 && (text[j - 1] === ' ' || text[j - 1] === '\t')) j--
  return j === 0 || text[j - 1] === '\n'
}

function findClosingDelim(text: string, start: number, delim: string, len: number): number {
  const dLen = delim.length
  const isBackslashCloser = delim.length > 1 && delim.charAt(0) === '\\'
  for (let j = start; j <= len - dLen; j++) {
    if (text[j] === '\\' && j + 1 < len) {
      if (isBackslashCloser && text[j + 1] === delim.charAt(1)) {
        return j
      }
      j++
      continue
    }
    if (text.slice(j, j + dLen) === delim) {
      return j
    }
  }
  return -1
}

export interface MathExtraction {
  text: string
  segments: string[]
}

/** Pull $$..$$, \[..\], \(..\), $..$ spans into numbered placeholders. */
export function extractMathSegments(text: string): MathExtraction {
  const segments: string[] = []
  let result = ''
  let i = 0
  const len = text.length

  while (i < len) {
    // Fenced code block (``` or ~~~ opener at line start) — copy verbatim.
    if ((text[i] === '`' || text[i] === '~') && atIndentedLineStart(text, i)) {
      const fenceMatch = text.slice(i).match(/^(`{3,}|~{3,})/)
      if (fenceMatch) {
        const markerChar = fenceMatch[0].charAt(0)
        const fenceLen = fenceMatch[0].length
        result += fenceMatch[0]
        i += fenceMatch[0].length
        while (i < len) {
          if (text[i] === '\n') {
            const closeRest = text.slice(i + 1)
            const closeMatch = closeRest.match(/^[ \t]*(`{3,}|~{3,})[ \t]*(?:\n|$)/)
            if (
              closeMatch &&
              closeMatch[1].charAt(0) === markerChar &&
              closeMatch[1].length >= fenceLen
            ) {
              result += '\n' + closeMatch[0]
              i = i + 1 + closeMatch[0].length
              break
            }
            result += '\n'
            i++
          } else {
            result += text[i]
            i++
          }
        }
        continue
      }
    }

    // Inline code span — copy verbatim.
    if (text[i] === '`') {
      const btStart = i
      while (i < len && text[i] === '`') i++
      const btCount = i - btStart
      let foundClose = false
      while (i < len) {
        if (text[i] === '`') {
          const closeStart = i
          while (i < len && text[i] === '`') i++
          if (i - closeStart === btCount) {
            foundClose = true
            break
          }
        } else {
          i++
        }
      }
      result += text.slice(btStart, i)
      void foundClose
      continue
    }

    let matched = false

    // $$ ... $$ (display math)
    if (text[i] === '$' && text[i + 1] === '$') {
      if (text[i + 2] !== '$') {
        const closeDd = findClosingDelim(text, i + 2, '$$', len)
        if (closeDd >= 0) {
          const innerDd = text.slice(i + 2, closeDd).trim()
          if (innerDd.length > 0 && text[closeDd - 1] !== '$') {
            result += `%%SYNTHMDM${segments.length}%%`
            segments.push(text.slice(i, closeDd + 2))
            i = closeDd + 2
            matched = true
          }
        }
      }
    }

    // \[ ... \] (display math)
    if (!matched && text[i] === '\\' && text[i + 1] === '[') {
      const closeBk = findClosingDelim(text, i + 2, '\\]', len)
      if (closeBk >= 0) {
        const innerBk = text.slice(i + 2, closeBk).trim()
        if (innerBk.length > 0) {
          result += `%%SYNTHMDM${segments.length}%%`
          segments.push(text.slice(i, closeBk + 2))
          i = closeBk + 2
          matched = true
        }
      }
    }

    // \( ... \) (inline math)
    if (!matched && text[i] === '\\' && text[i + 1] === '(') {
      const closePn = findClosingDelim(text, i + 2, '\\)', len)
      if (closePn >= 0) {
        const innerPn = text.slice(i + 2, closePn)
        if (innerPn.indexOf('\n') === -1 && innerPn.trim().length > 0) {
          result += `%%SYNTHMDM${segments.length}%%`
          segments.push(text.slice(i, closePn + 2))
          i = closePn + 2
          matched = true
        }
      }
    }

    // $ ... $ (inline math, single dollar)
    if (!matched && text[i] === '$' && text[i + 1] !== '$') {
      if (i + 1 < len && text[i + 1] !== ' ' && text[i + 1] !== '\n') {
        const closeSg = findClosingDelim(text, i + 1, '$', len)
        if (closeSg >= 0) {
          const innerSg = text.slice(i + 1, closeSg)
          if (
            innerSg.indexOf('\n') === -1 &&
            innerSg.trim().length > 0 &&
            closeSg > 0 &&
            text[closeSg - 1] !== ' ' &&
            /[A-Za-z\\]/.test(innerSg)
          ) {
            result += `%%SYNTHMDM${segments.length}%%`
            segments.push(text.slice(i, closeSg + 1))
            i = closeSg + 1
            matched = true
          }
        }
      }
    }

    if (!matched) {
      result += text[i]
      i++
    }
  }

  return { text: result, segments }
}

/** Swap %%SYNTHMDMk%% placeholders back (HTML-escaped) into the rendered html. */
export function restoreMathSegments(html: string, segments: string[]): string {
  return html.replace(/%%SYNTHMDM(\d+)%%/g, (all, idx: string) => {
    const raw = segments[Number(idx)]
    return raw == null ? all : escapeHtml(raw)
  })
}

export interface RenderMarkdownOptions {
  preprocess?: (text: string) => string
  fallbackText?: (text: string) => string
  /** Test seam: replaces the marked parse step. */
  parse?: (text: string) => string
}

/** normalize -> extract math -> marked -> DOMPurify -> restore math. */
export function renderMarkdown(text: string, opts: RenderMarkdownOptions = {}): string {
  if (!text) return ''
  try {
    const parse = opts.parse ?? ((src: string) => marked.parse(src, { async: false }) as string)
    let src = opts.preprocess ? opts.preprocess(text) : text
    src = normalizeMarkdownLists(src)
    const ex = extractMathSegments(src)
    let html = parse(ex.text)
    if (DOMPurify?.sanitize) {
      html = DOMPurify.sanitize(html, { USE_PROFILES: { html: true } })
    }
    return restoreMathSegments(html, ex.segments)
  } catch {
    if (opts.fallbackText) return opts.fallbackText(text)
    return `<p>${escapeHtml(text)}</p>`
  }
}

export interface EnhanceOptions {
  hljs?: boolean
  math?: boolean
  copyButtons?: boolean
}

/** Post-render pass: syntax highlight, KaTeX, code copy buttons. */
export function enhanceMarkdown(container: HTMLElement, opts: EnhanceOptions = {}): void {
  if (opts.hljs) {
    container.querySelectorAll('pre code').forEach((el) => {
      try {
        hljs.highlightElement(el as HTMLElement)
      } catch {
        // Keep plain text for unknown languages.
      }
    })
  }
  if (opts.math !== false) {
    try {
      renderMathInElement(container, {
        delimiters: [
          { left: '$$', right: '$$', display: true },
          { left: '\\[', right: '\\]', display: true },
          { left: '\\(', right: '\\)', display: false },
          { left: '$', right: '$', display: false },
        ],
        throwOnError: false,
      })
    } catch {
      // KaTeX failure must never break the rendered document.
    }
  }
  if (opts.copyButtons) addCodeCopyButtons(container)
}

/** Append a copy button to every code block that lacks one. */
export function addCodeCopyButtons(container: HTMLElement): void {
  container.querySelectorAll('pre code').forEach((codeBlock) => {
    const pre = codeBlock.parentElement
    if (!pre || pre.querySelector('.code-copy-btn')) return

    const btn = document.createElement('button')
    btn.className = 'code-copy-btn'
    btn.title = 'Copy code'
    btn.innerHTML =
      '<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" width="14" height="14"><rect x="9" y="9" width="13" height="13" rx="2" ry="2"></rect><path d="M5 15H4a2 2 0 0 1-2-2V4a2 2 0 0 1 2-2h9a2 2 0 0 1 2 2v1"></path></svg>'
    btn.addEventListener('click', async () => {
      const code = (codeBlock as HTMLElement).innerText
      let ok = false
      try {
        if (navigator.clipboard?.writeText) {
          await navigator.clipboard.writeText(code)
          ok = true
        }
      } catch {
        // Clipboard unavailable — keep the button plain.
      }
      btn.classList.toggle('copied', ok)
      setTimeout(() => btn.classList.remove('copied'), 1500)
    })

    pre.style.position = 'relative'
    pre.appendChild(btn)
  })
}