import React from 'react'
import { SectionLabel } from '../AnimeModalIcons'
import { AnimeHoverTooltip } from '../AnimeHoverTooltip'
import { useHoverPopover } from '../EntityHoverTooltips'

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
      fg: 'var(--accent)',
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
      bg: 'rgba(var(--success-rgb),0.16)',
      fg: 'var(--success)',
      border: 'rgba(var(--success-rgb),0.3)',
    }
  }
  return {
    bg: 'rgba(var(--warning-rgb),0.14)',
    fg: 'var(--warning)',
    border: 'rgba(var(--warning-rgb),0.28)',
  }
}

export function AnimeRelatedTimeline({
  related,
  onOpenAnime,
  onOpenManga,
}: AnimeRelatedTimelineProps) {
  const relatedHover = useHoverPopover<{
    item: RelatedItem
    mediaType: 'anime' | 'manga'
  }>()

  if (!related || related.length === 0) {
    return null
  }

  const isMangaItem = (item: RelatedItem) =>
    Boolean(
      item.url &&
      (item.url.includes('/mangas/') || item.url.includes('/ranobe/'))
    )

  const handleOpen = (item: RelatedItem) => {
    relatedHover.closeNow()
    const isManga = isMangaItem(item)
    if (isManga && onOpenManga) {
      onOpenManga(Number(item.id))
    } else if (!isManga && onOpenAnime) {
      onOpenAnime(Number(item.id))
    }
  }

  return (
    <div className="reveal-on-scroll">
      <SectionLabel icon="ti ti-git-fork">
        {`Связанные тайтлы (${related.length})`}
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
              onMouseEnter={(e) => {
                if (item.id > 0) {
                  relatedHover.triggerEnter(
                    {
                      item,
                      mediaType: isMangaItem(item) ? 'manga' : 'anime',
                    },
                    e.currentTarget
                  )
                }
              }}
              onMouseLeave={relatedHover.scheduleClose}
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
      {relatedHover.active && (
        <AnimeHoverTooltip
          anime={{
            id: Number(relatedHover.active.item.item.id),
            name: relatedHover.active.item.item.name,
            russian: relatedHover.active.item.item.name,
          }}
          mediaType={relatedHover.active.item.mediaType}
          anchorRect={relatedHover.active.rect}
          zIndex={160}
          onSelect={() => handleOpen(relatedHover.active!.item.item)}
          onMouseEnter={relatedHover.cancelClose}
          onMouseLeave={relatedHover.scheduleClose}
          onClose={relatedHover.closeNow}
        />
      )}
    </div>
  )
}
