import { prefetchAnimeDetails } from '../api/anime'
import { bookmark, readLocal, type Bookmark } from '../utils/device'
import React, { useEffect, useRef, useState } from 'react'
import { CatalogItem } from '../types/anime'
import { formatKind, formatStatus } from '../utils/formatters'
import { SafeImage } from './SafeImage'
import { AnimeHoverTooltip } from './AnimeHoverTooltip'

interface AnimeCardProps {
  anime: CatalogItem
  onSelect: (id: number) => void
  scheduleBadge?: React.ReactNode
}

export function AnimeCard({ anime, onSelect, scheduleBadge }: AnimeCardProps) {
  const title = anime.russian || anime.name
  const year = anime.year || ''
  const cardRef = useRef<HTMLDivElement | null>(null)
  const prefetchTimer = useRef<number>(0)
  const openTimerRef = useRef<number | null>(null)
  const closeTimerRef = useRef<number | null>(null)
  const [saved, setSaved] = useState(() =>
    readLocal<Bookmark[]>('mx.later', []).some((x) => x.id === anime.id)
  )
  useEffect(() => {
    const update = () =>
      setSaved(
        readLocal<Bookmark[]>('mx.later', []).some((x) => x.id === anime.id)
      )
    window.addEventListener('mx.later', update)
    return () => window.removeEventListener('mx.later', update)
  }, [anime.id])
  const [tooltipRect, setTooltipRect] = useState<DOMRect | null>(null)

  const clearTimers = () => {
    window.clearTimeout(prefetchTimer.current)
    if (openTimerRef.current !== null) {
      window.clearTimeout(openTimerRef.current)
      openTimerRef.current = null
    }
    if (closeTimerRef.current !== null) {
      window.clearTimeout(closeTimerRef.current)
      closeTimerRef.current = null
    }
  }

  const closeTooltipNow = () => {
    clearTimers()
    setTooltipRect(null)
  }

  const scheduleCloseTooltip = () => {
    window.clearTimeout(prefetchTimer.current)
    if (openTimerRef.current !== null) {
      window.clearTimeout(openTimerRef.current)
      openTimerRef.current = null
    }
    if (closeTimerRef.current !== null) {
      window.clearTimeout(closeTimerRef.current)
    }
    closeTimerRef.current = window.setTimeout(() => {
      setTooltipRect(null)
      closeTimerRef.current = null
    }, 160)
  }

  useEffect(() => {
    return () => clearTimers()
  }, [])

  useEffect(() => {
    if (!tooltipRect) return
    const handleScroll = () => setTooltipRect(null)
    window.addEventListener('scroll', handleScroll, {
      passive: true,
      capture: true,
    })
    return () => window.removeEventListener('scroll', handleScroll, true)
  }, [tooltipRect])

  return (
    <div
      ref={cardRef}
      style={{
        display: 'flex',
        flexDirection: 'column',
        borderRadius: 'var(--radius-card, 14px)',
        overflow: 'hidden',
        background: 'var(--card-bg)',
        border: '1px solid var(--card-border)',
        cursor: 'pointer',
        transition:
          'border-color 0.18s ease, transform 0.18s cubic-bezier(0.16, 1, 0.3, 1), box-shadow 0.18s ease',
        position: 'relative',
      }}
      className="reveal-pop motion-reduce:transform-none motion-reduce:transition-none"
      onMouseEnter={(e) => {
        e.currentTarget.style.transform = 'translateY(-2px)'
        e.currentTarget.style.borderColor = 'var(--card-hover-border)'
        e.currentTarget.style.boxShadow = '0 8px 24px rgba(0, 0, 0, 0.45)'
        if (closeTimerRef.current !== null) {
          window.clearTimeout(closeTimerRef.current)
          closeTimerRef.current = null
        }
        const canHover =
          typeof window !== 'undefined' &&
          window.innerWidth > 900 &&
          typeof window.matchMedia === 'function' &&
          window.matchMedia('(hover: hover) and (pointer: fine)').matches
        if (canHover && anime.id > 0) {
          if (!anime.is_manga && anime.content_type !== 'manga') {
            window.clearTimeout(prefetchTimer.current)
            prefetchTimer.current = window.setTimeout(
              () => prefetchAnimeDetails(anime.id),
              90
            )
          }
          openTimerRef.current = window.setTimeout(() => {
            if (cardRef.current) {
              setTooltipRect(cardRef.current.getBoundingClientRect())
            }
            openTimerRef.current = null
          }, 420)
        }
      }}
      onMouseLeave={(e) => {
        e.currentTarget.style.transform = 'none'
        e.currentTarget.style.borderColor = 'var(--card-border)'
        e.currentTarget.style.boxShadow = 'none'
        scheduleCloseTooltip()
      }}
    >
      <button
        className="mx-open-card"
        type="button"
        aria-label={title}
        onClick={() => {
          closeTooltipNow()
          onSelect(anime.id)
        }}
      />
      {/* Poster with 2/3 aspect ratio */}
      <div
        style={{
          position: 'relative',
          width: '100%',
          aspectRatio: '2/3',
          overflow: 'hidden',
          background: 'var(--sub-bg)',
        }}
      >
        <SafeImage
          src={anime.image}
          fallbackSrc={
            anime.id ? `/api/poster_fallback/anime/${anime.id}` : undefined
          }
          alt={title}
          fallbackIcon="ti-movie"
          fallbackIconSize={28}
          style={{
            width: '100%',
            height: '100%',
            objectFit: 'cover',
          }}
        />

        {!anime.is_manga && anime.content_type !== 'manga' && (
          <button
            className={`mx-action mx-later ${scheduleBadge ? 'mx-later--right' : ''}`}
            aria-label={
              saved ? 'Убрать из отложенного' : 'Отложить на этом устройстве'
            }
            aria-pressed={saved}
            onKeyDown={(e) => e.stopPropagation()}
            onClick={(e) => {
              e.stopPropagation()
              bookmark('mx.later', { id: anime.id, title }, true)
            }}
          >
            {saved ? '✓' : '+'}
          </button>
        )}
        {/* Score Badge */}
        {Number(anime.score) > 0 ? (
          <div
            style={{
              position: 'absolute',
              top: 8,
              left: 8,
              display: 'flex',
              alignItems: 'center',
              gap: 4,
              padding: '2px 7px',
              borderRadius: 6,
              background: 'rgba(10, 11, 15, 0.85)',
              backdropFilter: 'blur(6px)',
              border:
                '1px solid var(--accent-gold-border, rgba(234, 179, 8, 0.3))',
              color: 'var(--score-color, #eab308)',
              fontSize: 12,
              fontWeight: 700,
              fontFamily: 'ui-monospace, SFMono-Regular, monospace',
              fontVariantNumeric: 'tabular-nums',
            }}
          >
            <i className="ti ti-star-filled" style={{ fontSize: 10.5 }} />
            <span>{Number(anime.score).toFixed(1)}</span>
          </div>
        ) : null}

        {/* Schedule Badge (full bottom width; kind moves to top-right so nothing clips) */}
        {scheduleBadge && (
          <div
            style={{
              position: 'absolute',
              bottom: 8,
              left: 8,
              display: 'inline-flex',
              alignItems: 'center',
              gap: 4,
              padding: '2px 7px',
              borderRadius: 6,
              background: 'rgba(10, 11, 15, 0.88)',
              border: '1px solid rgba(255, 255, 255, 0.14)',
              color: '#e2e8f0',
              fontSize: 11.5,
              fontWeight: 600,
              fontFamily: 'ui-monospace, SFMono-Regular, monospace',
              fontVariantNumeric: 'tabular-nums',
              maxWidth:
                !anime.is_manga && anime.content_type !== 'manga'
                  ? 'calc(100% - 48px)'
                  : 'calc(100% - 16px)',
              whiteSpace: 'nowrap',
              overflow: 'hidden',
              textOverflow: 'ellipsis',
              zIndex: 5,
              pointerEvents: 'none',
            }}
          >
            {scheduleBadge}
          </div>
        )}

        {/* Kind badge (top-right when scheduleBadge is present so bottom badge never clips) */}
        {anime.kind && (
          <div
            style={{
              position: 'absolute',
              ...(scheduleBadge ? { top: 8 } : { bottom: 8 }),
              right: 8,
              padding: '2px 7px',
              borderRadius: 4,
              background: 'rgba(0, 0, 0, 0.75)',
              backdropFilter: 'blur(4px)',
              border: '1px solid var(--border-subtle)',
              color: 'var(--text-muted)',
              fontSize: 11.5,
              fontWeight: 600,
              textTransform: 'none',
              fontFamily: 'ui-monospace, SFMono-Regular, monospace',
            }}
          >
            {formatKind(anime.kind)}
          </div>
        )}
      </div>

      {/* Info Block */}
      <div
        style={{
          padding: '10px 12px 12px',
          display: 'flex',
          flexDirection: 'column',
          gap: 4,
          flex: 1,
        }}
      >
        <h3
          style={{
            margin: 0,
            fontSize: 13,
            fontWeight: 600,
            lineHeight: 1.35,
            color: 'var(--text-primary)',
            overflow: 'hidden',
            textOverflow: 'ellipsis',
            display: '-webkit-box',
            WebkitLineClamp: 2,
            WebkitBoxOrient: 'vertical',
            minHeight: 34,
          }}
          title={title}
        >
          {title}
        </h3>
        <div
          style={{
            display: 'flex',
            alignItems: 'center',
            justifyContent: 'space-between',
            gap: 6,
            fontSize: 12,
            color: 'var(--text-dim)',
            marginTop: 'auto',
          }}
        >
          <span>{year || (anime.episodes ? `${anime.episodes} эп.` : '')}</span>
          {anime.status && (
            <span
              style={{
                color:
                  formatStatus(anime.status) === 'Онгоинг'
                    ? 'var(--accent)'
                    : 'var(--text-dim)',
                overflow: 'hidden',
                textOverflow: 'ellipsis',
                whiteSpace: 'nowrap',
                minWidth: 0,
              }}
              title={formatStatus(anime.status)}
            >
              {formatStatus(anime.status)}
            </span>
          )}
        </div>
      </div>

      {tooltipRect && (
        <AnimeHoverTooltip
          anime={anime}
          anchorRect={tooltipRect}
          onSelect={onSelect}
          onMouseEnter={() => {
            if (closeTimerRef.current !== null) {
              window.clearTimeout(closeTimerRef.current)
              closeTimerRef.current = null
            }
          }}
          onMouseLeave={scheduleCloseTooltip}
          onClose={closeTooltipNow}
        />
      )}
    </div>
  )
}
