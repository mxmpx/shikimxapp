import React, { useMemo } from 'react'
import { useEntityModal } from '../../context/ModalStackContext'
import { sanitizeHtml } from '../../utils/sanitizeHtml'

interface RichHtmlContentProps {
  html?: string | null
  className?: string
  emptyText?: string
}

const SHIKI_ENTITY_RE =
  /^\/(animes|mangas|ranobe|characters|people|clubs)\/[a-zA-Z]?(\d+)/i

function parseInternalEntityHref(href: string): {
  kind: 'anime' | 'manga' | 'character' | 'person' | 'club'
  id: number
} | null {
  try {
    const parsed = new URL(href, 'https://shikimori.io')
    const host = parsed.hostname.toLowerCase()
    const isShiki =
      host === 'shikimori.one' ||
      host === 'shikimori.io' ||
      host === 'shiki.one' ||
      host === window.location.hostname.toLowerCase()
    if (!isShiki) return null
    const match = parsed.pathname.match(SHIKI_ENTITY_RE)
    if (!match) return null
    const seg = match[1].toLowerCase()
    const id = Number(match[2])
    if (!Number.isFinite(id) || id <= 0) return null
    if (seg === 'animes') return { kind: 'anime', id }
    if (seg === 'mangas' || seg === 'ranobe') return { kind: 'manga', id }
    if (seg === 'characters') return { kind: 'character', id }
    if (seg === 'people') return { kind: 'person', id }
    if (seg === 'clubs') return { kind: 'club', id }
    return null
  } catch {
    return null
  }
}

export function RichHtmlContent({
  html,
  className = 'mx-rich-html',
  emptyText = 'Описание отсутствует.',
}: RichHtmlContentProps) {
  const { openAnime, openManga, openCharacter, openPerson, openClub } =
    useEntityModal()

  const safeHtml = useMemo(() => {
    if (!html || !html.trim()) return ''
    return sanitizeHtml(html)
      .replace(/<div[^>]*>\s*none\s*<\/div>/gi, '')
      .replace(/<span[^>]*>\s*none\s*<\/span>/gi, '')
      .replace(/(^|>)\s*none\s*(<|$)/gi, '$1$2')
      .replace(/(\d+(?:\.\d+)?)(рейтинг)/gi, '$1 $2')
  }, [html])

  if (!safeHtml) {
    return <p className="mx-rich-empty">{emptyText}</p>
  }

  const handleClick = (e: React.MouseEvent<HTMLDivElement>) => {
    const target = e.target as HTMLElement | null
    if (!target) return

    // Toggle Shikimori spoilers inline
    const spoilerEl = target.closest(
      '.b-spoiler_inline, .b-spoiler_block > label, .b-spoiler'
    ) as HTMLElement | null
    if (spoilerEl) {
      spoilerEl.classList.toggle('is-opened')
      const parent = spoilerEl.closest('.b-spoiler_block')
      if (parent) parent.classList.toggle('is-opened')
    }

    // Intercept Shikimori entity links so they open in-app modals
    const anchor = target.closest('a[href]') as HTMLAnchorElement | null
    if (anchor) {
      const href = anchor.getAttribute('href') || ''
      const entity = parseInternalEntityHref(href)
      if (entity) {
        e.preventDefault()
        if (entity.kind === 'anime') openAnime(entity.id)
        else if (entity.kind === 'manga') openManga(entity.id)
        else if (entity.kind === 'character') openCharacter(entity.id)
        else if (entity.kind === 'person') openPerson(entity.id)
        else if (entity.kind === 'club') openClub(entity.id)
      }
    }
  }

  return (
    <div
      className={className}
      onClick={handleClick}
      dangerouslySetInnerHTML={{ __html: safeHtml }}
    />
  )
}
