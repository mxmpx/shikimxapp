import React, { useState, useEffect, useRef } from 'react'
import { MangaItem } from '../types/anime'
import { fetchMangaCatalog } from '../api/client'
import { formatKind } from '../utils/formatters'
import { SafeImage } from '../components/SafeImage'
import { AnimeHoverTooltip } from '../components/AnimeHoverTooltip'

interface MangaViewProps {
  onOpenManga: (id: number) => void
}

export function MangaView({ onOpenManga }: MangaViewProps) {
  const [items, setItems] = useState<MangaItem[]>([])
  const [loading, setLoading] = useState(true)
  const [error, setError] = useState<string | null>(null)
  const [status, setStatus] = useState('')
  const [order, setOrder] = useState('ranked')
  const [searchQuery, setSearchQuery] = useState('')
  const [debouncedQuery, setDebouncedQuery] = useState('')
  const [page, setPage] = useState(1)
  const [reloadTick, setReloadTick] = useState(0)
  const [hovered, setHovered] = useState<{
    item: MangaItem
    rect: DOMRect
  } | null>(null)
  const openTimerRef = useRef<number | null>(null)
  const closeTimerRef = useRef<number | null>(null)

  const clearHoverTimers = () => {
    if (openTimerRef.current !== null) {
      window.clearTimeout(openTimerRef.current)
      openTimerRef.current = null
    }
    if (closeTimerRef.current !== null) {
      window.clearTimeout(closeTimerRef.current)
      closeTimerRef.current = null
    }
  }

  const closeHoverNow = () => {
    clearHoverTimers()
    setHovered(null)
  }

  const scheduleCloseHover = () => {
    if (openTimerRef.current !== null) {
      window.clearTimeout(openTimerRef.current)
      openTimerRef.current = null
    }
    if (closeTimerRef.current !== null) {
      window.clearTimeout(closeTimerRef.current)
    }
    closeTimerRef.current = window.setTimeout(() => {
      setHovered(null)
      closeTimerRef.current = null
    }, 160)
  }

  useEffect(() => () => clearHoverTimers(), [])

  useEffect(() => {
    if (!hovered) return
    const onScroll = () => setHovered(null)
    window.addEventListener('scroll', onScroll, {
      passive: true,
      capture: true,
    })
    return () => window.removeEventListener('scroll', onScroll, true)
  }, [hovered])

  useEffect(() => {
    const timer = setTimeout(() => {
      setDebouncedQuery(searchQuery.trim())
      setPage(1)
    }, 300)
    return () => clearTimeout(timer)
  }, [searchQuery])

  useEffect(() => {
    let cancelled = false
    setLoading(true)
    setError(null)
    fetchMangaCatalog(page, status, order, debouncedQuery)
      .then((data) => {
        if (!cancelled) setItems(data)
      })
      .catch((err) => {
        if (!cancelled) {
          setItems([])
          setError(err?.message || 'Не удалось загрузить каталог манги')
        }
      })
      .finally(() => {
        if (!cancelled) setLoading(false)
      })
    return () => {
      cancelled = true
    }
  }, [page, status, order, debouncedQuery, reloadTick])

  return (
    <div className="page-container">
      {/* Header and Filter Controls */}
      <div
        style={{
          display: 'flex',
          justifyContent: 'space-between',
          alignItems: 'center',
          marginBottom: 24,
          flexWrap: 'wrap',
          gap: 16,
        }}
      >
        <div style={{ display: 'flex', alignItems: 'center', gap: 12 }}>
          <div
            style={{
              width: 40,
              height: 40,
              borderRadius: 10,
              background: 'var(--surface-card, #17181f)',
              border: '1px solid rgba(255, 255, 255, 0.08)',
              display: 'flex',
              alignItems: 'center',
              justifyContent: 'center',
              color: 'var(--text-secondary)',
              fontSize: 19,
            }}
          >
            <i className="ti ti-book-2" />
          </div>
          <div>
            <h2
              style={{
                fontSize: 20,
                fontWeight: 600,
                color: 'var(--text-primary)',
                margin: 0,
                letterSpacing: 0,
              }}
            >
              Каталог манги
            </h2>
            <div
              style={{ fontSize: 13, color: 'var(--text-dim)', marginTop: 2 }}
            >
              Манга, манхва, маньхуа и комиксы
            </div>
          </div>
        </div>

        {/* Filter bar */}
        <div
          style={{
            display: 'flex',
            alignItems: 'center',
            gap: 10,
            flexWrap: 'wrap',
          }}
        >
          <input
            type="search"
            id="manga-filter-search"
            name="manga_search"
            value={searchQuery}
            onChange={(e) => setSearchQuery(e.target.value)}
            placeholder="Поиск манги..."
            aria-label="Поиск манги"
            autoComplete="off"
            autoCorrect="off"
            autoCapitalize="none"
            spellCheck={false}
            style={{
              padding: '6px 12px',
              borderRadius: 8,
              background: 'var(--input-bg)',
              border: '1px solid var(--border-subtle)',
              color: 'var(--text-primary)',
              fontSize: 13,
              outline: 'none',
              width: 180,
              transition: 'border-color 0.18s ease',
            }}
            onFocus={(e) => {
              e.currentTarget.style.borderColor = 'var(--accent)'
            }}
            onBlur={(e) => {
              e.currentTarget.style.borderColor = 'var(--border-subtle)'
            }}
          />

          <select
            value={status}
            onChange={(e) => {
              setStatus(e.target.value)
              setPage(1)
            }}
            aria-label="Фильтр по статусу манги"
            style={{
              padding: '6px 12px',
              borderRadius: 8,
              background: 'var(--input-bg)',
              border: '1px solid var(--border-subtle)',
              color: 'var(--text-primary)',
              fontSize: 12.5,
              outline: 'none',
              cursor: 'pointer',
            }}
          >
            <option value="">Любой статус</option>
            <option value="ongoing">Выходит</option>
            <option value="released">Издано</option>
          </select>

          <select
            value={order}
            onChange={(e) => {
              setOrder(e.target.value)
              setPage(1)
            }}
            aria-label="Сортировка манги"
            style={{
              padding: '6px 12px',
              borderRadius: 8,
              background: 'var(--input-bg)',
              border: '1px solid var(--border-subtle)',
              color: 'var(--text-primary)',
              fontSize: 12.5,
              outline: 'none',
              cursor: 'pointer',
            }}
          >
            <option value="ranked">По рейтингу</option>
            <option value="popularity">По популярности</option>
            <option value="name">По алфавиту</option>
          </select>
        </div>
      </div>

      {/* Grid of Manga Cards */}
      {loading ? (
        <div
          style={{
            display: 'flex',
            alignItems: 'center',
            justifyContent: 'center',
            height: 280,
            color: 'var(--text-dim)',
          }}
        >
          <i
            className="ti ti-loader animate-spin"
            style={{ fontSize: 24, marginRight: 12, color: 'var(--accent)' }}
          />
          <span>Загрузка каталога манги...</span>
        </div>
      ) : error ? (
        <div
          style={{
            textAlign: 'center',
            padding: '60px 0',
            color: 'var(--text-dim)',
          }}
        >
          <div
            style={{ color: 'var(--danger)', marginBottom: 12, fontSize: 14 }}
          >
            {error}
          </div>
          <button
            onClick={() => setReloadTick((t) => t + 1)}
            style={{
              padding: '8px 16px',
              borderRadius: 8,
              border: '1px solid var(--border-subtle)',
              background: 'var(--sub-bg)',
              color: 'var(--text-primary)',
              cursor: 'pointer',
              fontSize: 13,
            }}
          >
            Повторить попытку
          </button>
        </div>
      ) : items.length === 0 ? (
        <div
          style={{
            textAlign: 'center',
            padding: '60px 0',
            color: 'var(--text-dim)',
          }}
        >
          <i
            className="ti ti-book"
            style={{
              fontSize: 36,
              opacity: 0.35,
              marginBottom: 12,
              display: 'block',
            }}
          />
          <div>Манга не найдена по заданным критериям</div>
        </div>
      ) : (
        <div className="responsive-card-grid">
          {items.map((manga) => (
            <div
              key={manga.id}
              role="button"
              tabIndex={0}
              onClick={() => {
                closeHoverNow()
                onOpenManga(manga.id)
              }}
              onKeyDown={(e) => {
                if (e.key === 'Enter' || e.key === ' ') {
                  e.preventDefault()
                  closeHoverNow()
                  onOpenManga(manga.id)
                }
              }}
              style={{
                display: 'flex',
                flexDirection: 'column',
                borderRadius: 12,
                overflow: 'hidden',
                background: 'var(--card-bg)',
                border: '1px solid var(--card-border)',
                cursor: 'pointer',
                transition:
                  'transform 0.18s cubic-bezier(0.16, 1, 0.3, 1), border-color 0.18s ease, box-shadow 0.18s ease',
                position: 'relative',
              }}
              onMouseEnter={(e) => {
                const el = e.currentTarget
                el.style.transform = 'translateY(-2px)'
                el.style.borderColor = 'rgba(255, 255, 255, 0.16)'
                el.style.boxShadow = '0 8px 24px rgba(0, 0, 0, 0.45)'
                clearHoverTimers()
                const canHover =
                  typeof window !== 'undefined' &&
                  typeof window.matchMedia === 'function' &&
                  window.matchMedia('(hover: hover) and (pointer: fine)')
                    .matches
                if (canHover && manga.id > 0) {
                  openTimerRef.current = window.setTimeout(() => {
                    setHovered({
                      item: manga,
                      rect: el.getBoundingClientRect(),
                    })
                    openTimerRef.current = null
                  }, 420)
                }
              }}
              onMouseLeave={(e) => {
                e.currentTarget.style.transform = 'none'
                e.currentTarget.style.borderColor = 'var(--card-border)'
                e.currentTarget.style.boxShadow = 'none'
                scheduleCloseHover()
              }}
            >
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
                  src={manga.image}
                  fallbackSrc={
                    manga.id
                      ? `/api/poster_fallback/manga/${manga.id}`
                      : undefined
                  }
                  alt={manga.russian || manga.name}
                  fallbackIcon="ti-book-2"
                  fallbackIconSize={28}
                  style={{ width: '100%', height: '100%', objectFit: 'cover' }}
                />
                {Number(manga.score) > 0 ? (
                  <div
                    style={{
                      position: 'absolute',
                      top: 8,
                      left: 8,
                      display: 'flex',
                      alignItems: 'center',
                      gap: 4,
                      padding: '2px 6px',
                      borderRadius: 6,
                      background: 'rgba(10, 11, 15, 0.88)',
                      border: '1px solid rgba(255, 255, 255, 0.12)',
                      color: '#eab308',
                      fontSize: 12,
                      fontWeight: 600,
                      fontFamily: 'ui-monospace, SFMono-Regular, monospace',
                      fontVariantNumeric: 'tabular-nums',
                    }}
                  >
                    <i className="ti ti-star-filled" style={{ fontSize: 10 }} />
                    <span>{Number(manga.score).toFixed(1)}</span>
                  </div>
                ) : null}
                {manga.kind && (
                  <div
                    style={{
                      position: 'absolute',
                      bottom: 8,
                      right: 8,
                      padding: '2px 6px',
                      borderRadius: 6,
                      background: 'rgba(10, 11, 15, 0.88)',
                      border: '1px solid rgba(255, 255, 255, 0.12)',
                      color: 'var(--text-muted)',
                      fontSize: 12,
                      fontWeight: 500,
                      fontFamily: 'ui-monospace, SFMono-Regular, monospace',
                      textTransform: 'none',
                    }}
                  >
                    {formatKind(manga.kind)}
                  </div>
                )}
              </div>
              <div
                style={{
                  padding: '10px 12px 14px',
                  display: 'flex',
                  flexDirection: 'column',
                  gap: 4,
                }}
              >
                <span
                  style={{
                    fontSize: 13,
                    fontWeight: 600,
                    color: 'var(--text-primary)',
                    overflow: 'hidden',
                    textOverflow: 'ellipsis',
                    whiteSpace: 'nowrap',
                  }}
                  title={manga.russian || manga.name}
                >
                  {manga.russian || manga.name}
                </span>
                <div
                  style={{
                    display: 'flex',
                    justifyContent: 'space-between',
                    alignItems: 'center',
                    fontSize: 12,
                    color: 'var(--text-dim)',
                    fontFamily: 'ui-monospace, SFMono-Regular, monospace',
                    fontVariantNumeric: 'tabular-nums',
                  }}
                >
                  <span>{manga.volumes ? `${manga.volumes} том.` : '—'}</span>
                  <span>{manga.chapters ? `${manga.chapters} гл.` : ''}</span>
                </div>
              </div>
            </div>
          ))}
        </div>
      )}

      {/* Pagination Controls */}
      <div
        style={{
          display: 'flex',
          justifyContent: 'center',
          alignItems: 'center',
          gap: 12,
          marginTop: 36,
        }}
      >
        <button
          type="button"
          disabled={page <= 1}
          onClick={() => setPage((p) => Math.max(1, p - 1))}
          aria-label="Предыдущая страница"
          title="Предыдущая страница"
          style={{
            width: 38,
            height: 38,
            borderRadius: 10,
            border: '1px solid var(--border-subtle)',
            background: 'var(--sub-bg)',
            color: page <= 1 ? 'var(--text-dim)' : 'var(--text-primary)',
            cursor: page <= 1 ? 'not-allowed' : 'pointer',
            display: 'inline-flex',
            alignItems: 'center',
            justifyContent: 'center',
            fontSize: 18,
          }}
        >
          <i className="ti ti-chevron-left" aria-hidden="true" />
        </button>
        <span
          aria-label={`Страница ${page}`}
          style={{
            minWidth: 32,
            textAlign: 'center',
            fontSize: 14,
            color: 'var(--text-primary)',
            fontWeight: 600,
            fontFamily: 'ui-monospace, SFMono-Regular, monospace',
            fontVariantNumeric: 'tabular-nums',
          }}
        >
          {page}
        </span>
        <button
          type="button"
          disabled={items.length < 48}
          onClick={() => setPage((p) => p + 1)}
          aria-label="Следующая страница"
          title="Следующая страница"
          style={{
            width: 38,
            height: 38,
            borderRadius: 10,
            border: '1px solid var(--border-subtle)',
            background: 'var(--sub-bg)',
            color:
              items.length < 48 ? 'var(--text-dim)' : 'var(--text-primary)',
            cursor: items.length < 48 ? 'not-allowed' : 'pointer',
            display: 'inline-flex',
            alignItems: 'center',
            justifyContent: 'center',
            fontSize: 18,
          }}
        >
          <i className="ti ti-chevron-right" aria-hidden="true" />
        </button>
      </div>

      {hovered && (
        <AnimeHoverTooltip
          anime={hovered.item}
          mediaType="manga"
          anchorRect={hovered.rect}
          onSelect={onOpenManga}
          onMouseEnter={() => {
            if (closeTimerRef.current !== null) {
              window.clearTimeout(closeTimerRef.current)
              closeTimerRef.current = null
            }
          }}
          onMouseLeave={scheduleCloseHover}
          onClose={closeHoverNow}
        />
      )}
    </div>
  )
}
