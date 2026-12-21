import React from 'react'
import { SectionLabel } from '../AnimeModalIcons'

interface RelatedItem {
  id: number
  name: string
  kind: string
  relation?: string
  image: string
  url?: string
}

interface AnimeRelatedTimelineProps {
  related?: RelatedItem[]
  onOpenAnime?: (id: number) => void
  onOpenManga?: (id: number) => void
}

export function relationColor(rel?: string) {
  if (rel === 'Сиквел' || rel === 'Продолжение') {
    return {
      bg: 'rgba(209,153,255,0.16)',
      fg: '#d199ff',
      border: 'rgba(209,153,255,0.3)',
    }
  }
  if (rel === 'Приквел' || rel === 'Предыстория') {
    return {
      bg: 'rgba(56,189,248,0.16)',
      fg: '#38bdf8',
      border: 'rgba(56,189,248,0.3)',
    }
  }
  if (rel === 'Основное') {
    return {
      bg: 'rgba(74,222,128,0.16)',
      fg: '#4ade80',
      border: 'rgba(74,222,128,0.3)',
    }
  }
  return {
    bg: 'rgba(251,191,36,0.14)',
    fg: '#fbbf24',
    border: 'rgba(251,191,36,0.28)',
  }
}

export function AnimeRelatedTimeline({
  related,
  onOpenAnime,
  onOpenManga,
}: AnimeRelatedTimelineProps) {
  if (!related || related.length === 0) {
    return null
  }

  const handleOpen = (item: RelatedItem) => {
    const isManga = Boolean(
      item.url &&
      (item.url.includes('/mangas/') || item.url.includes('/ranobe/'))
    )
    if (isManga && onOpenManga) {
      onOpenManga(Number(item.id))
    } else if (!isManga && onOpenAnime) {
      onOpenAnime(Number(item.id))
    }
  }

  return (
    <div className="reveal-on-scroll">
      <SectionLabel icon="ti ti-git-fork">
        {`СВЯЗАННЫЕ ТАЙТЛЫ (${related.length})`}
      </SectionLabel>
      <div className="mx-related-compact-grid">
        {related.map((item) => {
          const badgeText =
            item.relation &&
            item.relation !== 'Основное' &&
            item.relation !== item.kind
              ? item.relation
              : ''
          const rc = relationColor(badgeText || item.kind)
          const clickable = Boolean(onOpenAnime || onOpenManga)
          return (
            <button
              key={`${item.id}-${item.name}`}
              type="button"
              className="mx-related-compact-card"
              onClick={() => handleOpen(item)}
              disabled={!clickable}
              title={item.name}
            >
              <img
                src={item.image}
                alt={item.name}
                loading="lazy"
                decoding="async"
                className="mx-related-compact-img"
              />
              <div className="mx-related-compact-body">
                <div className="mx-related-compact-title">{item.name}</div>
                <div className="mx-related-compact-meta">
                  {item.kind && (
                    <span
                      className="mx-related-compact-badge"
                      style={{
                        background: rc.bg,
                        color: rc.fg,
                        borderColor: rc.border,
                      }}
                    >
                      {item.kind}
                    </span>
                  )}
                  {badgeText && (
                    <span className="mx-related-compact-sub">{badgeText}</span>
                  )}
                </div>
              </div>
            </button>
          )
        })}
      </div>
    </div>
  )
}
