/**
 * Port of tests/js/md-render.test.js + markdown-normalize.test.js —
 * SynthMD behavior contracts (math extraction, restore, render pipeline,
 * list normalization, code copy buttons).
 */
// @vitest-environment jsdom
import { describe, expect, test } from 'vitest'
import {
  addCodeCopyButtons,
  enhanceMarkdown,
  extractMathSegments,
  normalizeMarkdownLists,
  renderMarkdown,
  restoreMathSegments,
} from '../src/lib/markdown'

describe('extractMathSegments', () => {
  test('extracts \\( ... \\) inline math with subscripts', () => {
    const input = 'summarnoe vremya vseh zaryadok \\(T_{\\text{z}}\\);'
    const result = extractMathSegments(input)
    expect(result.segments).toHaveLength(1)
    expect(result.segments[0]).toBe('\\(T_{\\text{z}}\\)')
    expect(result.text).toContain('%%SYNTHMDM0%%')
  })

  test('extracts \\[ ... \\] display math', () => {
    const input = '\\[E=mc^2\\]'
    const result = extractMathSegments(input)
    expect(result.segments).toHaveLength(1)
    expect(result.segments[0]).toBe('\\[E=mc^2\\]')
  })

  test('extracts multiline $$ ... $$ display math', () => {
    const input = '$$\n\\sum_{i=1}^{n} i\n$$'
    const result = extractMathSegments(input)
    expect(result.segments).toHaveLength(1)
    expect(result.segments[0]).toBe('$$\n\\sum_{i=1}^{n} i\n$$')
  })

  test('extracts single $ ... $ inline math', () => {
    const input = 'value is $x_1$ here'
    const result = extractMathSegments(input)
    expect(result.segments).toHaveLength(1)
    expect(result.segments[0]).toBe('$x_1$')
  })

  test('does not extract currency amounts like $5', () => {
    const input = 'price $5 and $10 plus $100-$200'
    const result = extractMathSegments(input)
    expect(result.segments).toHaveLength(0)
    expect(result.text).toBe(input)
  })

  test('does not extract unclosed $ delimiter', () => {
    const input = 'no closing $x here'
    const result = extractMathSegments(input)
    expect(result.segments).toHaveLength(0)
    expect(result.text).toBe(input)
  })

  test('skips math inside a backtick fenced code block', () => {
    const input = '```\n$$x$$\n```\noutside $$y$$'
    const result = extractMathSegments(input)
    expect(result.segments).toHaveLength(1)
    expect(result.segments[0]).toBe('$$y$$')
    expect(result.text).toContain('$$x$$')
  })

  test('skips math inside a tilde fenced code block', () => {
    const input = '~~~\n$$x$$\n~~~\noutside $$y$$'
    const result = extractMathSegments(input)
    expect(result.segments).toHaveLength(1)
    expect(result.segments[0]).toBe('$$y$$')
    expect(result.text).toContain('$$x$$')
  })

  test('does not extract inline code span content', () => {
    const input = 'code `$$w$$` here'
    const result = extractMathSegments(input)
    expect(result.segments).toHaveLength(0)
    expect(result.text).toBe('code `$$w$$` here')
  })

  test('assigns sequential placeholder tokens for multiple spans', () => {
    const input = '$a$ and $b$'
    const result = extractMathSegments(input)
    expect(result.segments).toHaveLength(2)
    expect(result.segments[0]).toBe('$a$')
    expect(result.segments[1]).toBe('$b$')
    expect(result.text).toContain('%%SYNTHMDM0%%')
    expect(result.text).toContain('%%SYNTHMDM1%%')
  })
})

describe('restoreMathSegments', () => {
  test('escapes HTML in restored math content', () => {
    const html = 'result: %%SYNTHMDM0%%'
    const segments = ['\\(a<b\\)']
    expect(restoreMathSegments(html, segments)).toBe('result: \\(a&lt;b\\)')
  })

  test('leaves unknown / overflowing token as-is', () => {
    const html = 'result: %%SYNTHMDM9%%'
    expect(restoreMathSegments(html, [])).toBe('result: %%SYNTHMDM9%%')
  })
})

describe('renderMarkdown', () => {
  test('end-to-end: math delimiters survive the parse round trip', () => {
    const seen: string[] = []
    const output = renderMarkdown('f: \\(T_{\\text{z}}\\) and $x_1$', {
      parse: (src) => {
        seen.push(src)
        return `<p>${src}</p>`
      },
    })
    expect(output).toContain('\\(')
    expect(output).toContain('$x_1$')
    expect(output).not.toContain('%%SYNTHMDM')
    // marked (here: the parse seam) received placeholders, not raw $x_1$.
    expect(seen[0]).not.toContain('$x_1$')
  })

  test('applies preprocess callback before parsing', () => {
    const seen: string[] = []
    renderMarkdown('AA BB', {
      preprocess: (t) => t.replace('AA', 'BB'),
      parse: (src) => {
        seen.push(src)
        return src
      },
    })
    expect(seen[0]).toContain('BB')
  })

  test('uses fallbackText when parse throws', () => {
    const output = renderMarkdown('hello', {
      parse: () => {
        throw new Error('boom')
      },
      fallbackText: (t) => `<p>fallback: ${t}</p>`,
    })
    expect(output).toBe('<p>fallback: hello</p>')
  })

  test('returns escaped HTML as default fallback when parse throws', () => {
    const output = renderMarkdown('<script>alert(1)</script>', {
      parse: () => {
        throw new Error('boom')
      },
    })
    expect(output).toBe('<p>&lt;script&gt;alert(1)&lt;/script&gt;</p>')
  })

  test('returns empty string for empty input', () => {
    expect(renderMarkdown('')).toBe('')
  })
})

describe('normalizeMarkdownLists', () => {
  test('demotes a second-level booru list to an indented markdown list', () => {
    expect(normalizeMarkdownLists('** [[andromorph]] — male body with vulva')).toBe(
      '  * [[andromorph]] — male body with vulva',
    )
  })

  test('rewrites the full gender-tags example', () => {
    const input = [
      '* [[ambiguous_gender]]',
      '* [[male]]',
      '* [[female]]',
      '* [[intersex]]',
      '** [[andromorph]] — male body with vulva, no penis',
      '** [[gynomorph]] — female body with penis, no vulva',
      '** [[herm]] — female body with both vulva and penis',
      '** [[maleherm]] — male body with both vulva and penis',
    ].join('\n')
    const expected = [
      '* [[ambiguous_gender]]',
      '* [[male]]',
      '* [[female]]',
      '* [[intersex]]',
      '  * [[andromorph]] — male body with vulva, no penis',
      '  * [[gynomorph]] — female body with penis, no vulva',
      '  * [[herm]] — female body with both vulva and penis',
      '  * [[maleherm]] — male body with both vulva and penis',
    ].join('\n')
    expect(normalizeMarkdownLists(input)).toBe(expected)
  })

  test('indents one extra step per additional asterisk level', () => {
    expect(normalizeMarkdownLists('* a\n** b\n*** c\n**** d')).toBe(
      '* a\n  * b\n    * c\n      * d',
    )
  })

  test('leaves single-asterisk list items untouched', () => {
    expect(normalizeMarkdownLists('* a\n* b')).toBe('* a\n* b')
  })

  test('leaves bold spans untouched (no space after the asterisks)', () => {
    expect(normalizeMarkdownLists('**bold** text\nand **more**')).toBe('**bold** text\nand **more**')
  })

  test('leaves a thematic break untouched', () => {
    expect(normalizeMarkdownLists('***\n---')).toBe('***\n---')
  })

  test('leaves code fences and their content untouched', () => {
    const input = '* a\n```\n** not a list\n*** inside code\n```\n** b'
    expect(normalizeMarkdownLists(input)).toBe(
      '* a\n```\n** not a list\n*** inside code\n```\n  * b',
    )
  })

  test('a tilde fence does not close a backtick fence', () => {
    const input = '```\n~~~\n** code\n~~~\n```\n** list'
    expect(normalizeMarkdownLists(input)).toBe('```\n~~~\n** code\n~~~\n```\n  * list')
  })

  test('converts a list marker with tab whitespace', () => {
    expect(normalizeMarkdownLists('**\tsub')).toBe('  * sub')
  })

  test('passes through non-markdown text unchanged', () => {
    expect(normalizeMarkdownLists('plain text')).toBe('plain text')
    expect(normalizeMarkdownLists('')).toBe('')
    expect(normalizeMarkdownLists(null as unknown as string)).toBe(null)
    expect(normalizeMarkdownLists(undefined as unknown as string)).toBe(undefined)
  })
})

describe('enhanceMarkdown + addCodeCopyButtons', () => {
  test('appends a code-copy-btn to each pre when copyButtons is on', () => {
    const container = document.createElement('div')
    container.innerHTML = '<pre><code>x=1</code></pre>'
    document.body.appendChild(container)

    enhanceMarkdown(container, { copyButtons: true, math: false })
    const btn = container.querySelector('.code-copy-btn')
    expect(btn).toBeTruthy()
    expect((btn as HTMLButtonElement).title).toBe('Copy code')

    document.body.innerHTML = ''
  })

  test('addCodeCopyButtons is idempotent per pre', () => {
    const container = document.createElement('div')
    container.innerHTML = '<pre><code>x=1</code></pre>'
    document.body.appendChild(container)

    addCodeCopyButtons(container)
    addCodeCopyButtons(container)
    expect(container.querySelectorAll('.code-copy-btn')).toHaveLength(1)

    document.body.innerHTML = ''
  })

  test('hljs pass runs without throwing on unknown languages', () => {
    const container = document.createElement('div')
    container.innerHTML = '<pre><code class="language-nosuchlang">x</code></pre>'
    document.body.appendChild(container)
    expect(() => enhanceMarkdown(container, { hljs: true, math: false })).not.toThrow()
    document.body.innerHTML = ''
  })
})