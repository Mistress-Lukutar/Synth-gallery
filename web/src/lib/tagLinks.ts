/**
 * [[tag_name]] wiki-link helpers — 1:1 port of tag-links.js.
 *
 * [[name]] becomes a same-document Markdown link (#tag=<encoded>) before
 * parsing; parseTagLinkHref reverses such hrefs. parseTagPageHref also
 * recognizes plain Markdown links pointing at the tag page (?tag=name).
 * Behavior contract: tests/tag-links.test.ts.
 */

export const TAG_LINK_HREF_PREFIX = '#tag='

export function preprocessTagLinks(text: string | null | undefined): string | null | undefined {
  if (!text || typeof text !== 'string' || text.indexOf('[[') === -1) {
    return text
  }
  return text.replace(/\[\[([^\[\]\n]+)\]\]/g, (match, inner: string) => {
    const name = inner.trim()
    if (!name) return match
    return `[${name}](${TAG_LINK_HREF_PREFIX}${encodeURIComponent(name)})`
  })
}

export function parseTagLinkHref(href: string | null | undefined): string | null {
  if (typeof href !== 'string' || href.indexOf(TAG_LINK_HREF_PREFIX) !== 0) {
    return null
  }
  const encoded = href.slice(TAG_LINK_HREF_PREFIX.length)
  if (!encoded) return null
  try {
    return decodeURIComponent(encoded) || null
  } catch {
    return null
  }
}

export function parseTagPageHref(href: string | null | undefined): string | null {
  if (typeof href !== 'string') return null
  const qIdx = href.indexOf('?')
  if (qIdx === -1) return null
  const name = new URLSearchParams(href.slice(qIdx + 1)).get('tag')
  if (!name) return null
  const path = href.slice(0, qIdx).split('#')[0]
  if (path === '' || /\/tags$/.test(path) || path.replace(/^\/+/, '') === 'tags') {
    return name
  }
  return null
}