const ALLOWED_TAGS = new Set([
  'a',
  'article',
  'b',
  'blockquote',
  'br',
  'code',
  'del',
  'div',
  'em',
  'figcaption',
  'figure',
  'h1',
  'h2',
  'h3',
  'h4',
  'h5',
  'h6',
  'hr',
  'i',
  'img',
  'li',
  'ol',
  'p',
  'pre',
  's',
  'section',
  'small',
  'span',
  'strong',
  'sub',
  'sup',
  'table',
  'tbody',
  'td',
  'th',
  'thead',
  'tr',
  'u',
  'ul',
])

const ALLOWED_ATTRS = new Set([
  'alt',
  'class',
  'colspan',
  'href',
  'loading',
  'referrerpolicy',
  'rel',
  'rowspan',
  'src',
  'target',
  'title',
])

function isSafeHref(href: string): boolean {
  const trimmed = href.trim()
  if (!trimmed) return false
  if (trimmed.startsWith('/')) return true
  try {
    const parsed = new URL(trimmed)
    return parsed.protocol === 'http:' || parsed.protocol === 'https:'
  } catch {
    return false
  }
}

function resolveSafeImgSrc(rawSrc: string): string | null {
  const trimmed = rawSrc.trim()
  if (!trimmed) return null
  try {
    const candidate = trimmed.startsWith('//')
      ? `https:${trimmed}`
      : trimmed.startsWith('/')
        ? new URL(trimmed, 'https://shikimori.io').href
        : trimmed
    const parsed = new URL(candidate)
    if (parsed.protocol !== 'http:' && parsed.protocol !== 'https:') {
      return null
    }
    if (!parsed.hostname) return null
    return `${parsed.protocol}//${parsed.host}${parsed.pathname}${parsed.search}`
  } catch {
    return null
  }
}

/**
 * Sanitize untrusted HTML descriptions using DOMParser with an explicit tag/attribute allowlist.
 */
export function sanitizeHtml(dirtyHtml: string): string {
  if (!dirtyHtml || typeof dirtyHtml !== 'string') return ''
  if (typeof DOMParser === 'undefined') {
    return dirtyHtml
      .replace(/&/g, '&amp;')
      .replace(/</g, '&lt;')
      .replace(/>/g, '&gt;')
      .replace(/"/g, '&quot;')
      .replace(/'/g, '&#39;')
  }

  const doc = new DOMParser().parseFromString(dirtyHtml, 'text/html')

  const sanitizeNode = (node: Node): void => {
    const children = Array.from(node.childNodes)
    for (const child of children) {
      if (child.nodeType === Node.ELEMENT_NODE) {
        const el = child as Element
        const tag = el.tagName.toLowerCase()

        if (!ALLOWED_TAGS.has(tag)) {
          // Drop dangerous containers entirely, unwrap benign inline/unknown tags
          if (
            tag === 'script' ||
            tag === 'style' ||
            tag === 'iframe' ||
            tag === 'object' ||
            tag === 'embed' ||
            tag === 'svg' ||
            tag === 'math'
          ) {
            el.remove()
          } else {
            sanitizeNode(el)
            const parent = el.parentNode
            if (parent) {
              while (el.firstChild) {
                parent.insertBefore(el.firstChild, el)
              }
              el.remove()
            }
          }
          continue
        }

        // Preserve Shikimori lazy image source before stripping data-* attributes
        const lazySrc =
          tag === 'img'
            ? el.getAttribute('data-original') ||
              el.getAttribute('data-src') ||
              el.getAttribute('src') ||
              ''
            : ''

        // Strip disallowed attributes and unsafe URLs
        for (const attr of Array.from(el.attributes)) {
          const attrName = attr.name.toLowerCase()
          if (attrName.startsWith('on') || !ALLOWED_ATTRS.has(attrName)) {
            el.removeAttribute(attr.name)
            continue
          }
          if (attrName === 'href' && !isSafeHref(attr.value)) {
            el.removeAttribute(attr.name)
          }
          if (attrName === 'src') {
            const safe = resolveSafeImgSrc(attr.value)
            if (safe) {
              el.setAttribute('src', safe)
            } else {
              el.removeAttribute(attr.name)
            }
          }
        }

        if (tag === 'img') {
          const safeSrc = resolveSafeImgSrc(lazySrc)
          if (!safeSrc) {
            el.remove()
            continue
          }
          el.setAttribute('src', safeSrc)
          el.setAttribute('loading', 'lazy')
          el.setAttribute('referrerpolicy', 'no-referrer')
        }

        if (tag === 'a') {
          if (el.getAttribute('href')) {
            el.setAttribute('target', '_blank')
            el.setAttribute('rel', 'noopener noreferrer')
          }
        }

        sanitizeNode(el)
      } else if (child.nodeType === Node.COMMENT_NODE) {
        child.parentNode?.removeChild(child)
      }
    }
  }

  sanitizeNode(doc.body)
  return doc.body.innerHTML
}
