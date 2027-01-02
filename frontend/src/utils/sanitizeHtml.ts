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

const VALID_YT_ID_RE = /^[A-Za-z0-9_-]{6,20}$/

function extractYoutubeId(rawUrl: string, fallbackId = ''): string {
  if (fallbackId && VALID_YT_ID_RE.test(fallbackId.trim())) {
    return fallbackId.trim()
  }
  try {
    const u = new URL(rawUrl, 'https://www.youtube.com')
    const host = u.hostname.toLowerCase()
    let id = ''
    if (host === 'youtu.be' || host.endsWith('.youtu.be')) {
      id = u.pathname.replace(/^\/+/, '').split('/')[0] || ''
    } else if (host === 'youtube.com' || host.endsWith('.youtube.com')) {
      if (u.pathname.startsWith('/watch')) {
        id = u.searchParams.get('v') || ''
      } else if (
        u.pathname.startsWith('/embed/') ||
        u.pathname.startsWith('/shorts/') ||
        u.pathname.startsWith('/v/')
      ) {
        id = u.pathname.split('/')[2] || ''
      }
    }
    return VALID_YT_ID_RE.test(id) ? id : ''
  } catch {
    return ''
  }
}

function buildVideoCardElement(doc: Document, el: Element): Element | null {
  const link = el.querySelector('a[href]')
  const rawHref = (link?.getAttribute('href') || '').trim()
  const rawDataId = (el.getAttribute('data-video_id') || '').trim()
  const ytId = extractYoutubeId(rawHref, rawDataId)

  const targetHref = ytId
    ? `https://www.youtube.com/watch?v=${encodeURIComponent(ytId)}`
    : resolveSafeImgSrc(rawHref) || ''
  if (!targetHref) return null

  const img = el.querySelector('img')
  const rawThumb =
    img?.getAttribute('data-original') ||
    img?.getAttribute('data-src') ||
    img?.getAttribute('src') ||
    ''
  const thumbSrc = ytId
    ? `https://i.ytimg.com/vi/${encodeURIComponent(ytId)}/hqdefault.jpg`
    : resolveSafeImgSrc(rawThumb) || ''

  const rawTitle = (
    el.querySelector('.name')?.textContent ||
    link?.getAttribute('title') ||
    img?.getAttribute('alt') ||
    ''
  ).trim()
  const markerText = (
    el.querySelector('.marker')?.textContent || (ytId ? 'YouTube' : 'Видео')
  ).trim()

  const card = doc.createElement('a')
  card.href = targetHref
  card.setAttribute('target', '_blank')
  card.setAttribute('rel', 'noopener noreferrer')
  card.setAttribute('class', 'mx-yt-card')

  const media = doc.createElement('span')
  media.setAttribute('class', 'mx-yt-card-media')
  if (thumbSrc) {
    const thumb = doc.createElement('img')
    thumb.src = thumbSrc
    thumb.alt = rawTitle || markerText
    thumb.setAttribute('loading', 'lazy')
    thumb.setAttribute('referrerpolicy', 'no-referrer')
    thumb.setAttribute('class', 'mx-yt-card-thumb')
    media.appendChild(thumb)
  }

  const play = doc.createElement('span')
  play.setAttribute('class', 'mx-yt-card-play')
  play.setAttribute('aria-hidden', 'true')
  media.appendChild(play)

  const badge = doc.createElement('span')
  badge.setAttribute('class', 'mx-yt-card-badge')
  badge.textContent = ytId ? 'YouTube' : markerText || 'Видео'
  media.appendChild(badge)

  card.appendChild(media)

  const footer = doc.createElement('span')
  footer.setAttribute('class', 'mx-yt-card-footer')
  const titleSpan = doc.createElement('span')
  titleSpan.setAttribute('class', 'mx-yt-card-title')
  titleSpan.textContent =
    rawTitle || (ytId ? 'Смотреть видео на YouTube' : 'Открыть видео')
  footer.appendChild(titleSpan)
  card.appendChild(footer)

  return card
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

        // Transform Shikimori video embeds (.b-video) into clean preview cards
        if (el.classList.contains('b-video')) {
          const card = buildVideoCardElement(doc, el)
          if (card && el.parentNode) {
            el.parentNode.replaceChild(card, el)
          } else {
            el.remove()
          }
          continue
        }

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
