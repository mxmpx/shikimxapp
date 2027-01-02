import { clearHistory, historyEntries } from '../utils/watchHistory'
import React, { useState, useEffect } from 'react'
import { fetchHistory } from '../api/client'
import { POSTER_PLACEHOLDER } from '../utils/placeholders'

interface HistoryViewProps {
  authorized: boolean
  profileLoading: boolean
  onOpenAnime: (id: number) => void
  onOpenManga?: (id: number) => void
}

function formatEpisodesCount(count: number): string {
  const mod100 = count % 100
  if (mod100 >= 11 && mod100 <= 14) return `${count} серий`
  const mod10 = count % 10
  if (mod10 === 1) return `${count} серия`
  if (mod10 >= 2 && mod10 <= 4) return `${count} серии`
  return `${count} серий`
}

function formatTimecode(seconds?: number): string {
  const total = Math.max(0, Math.floor(seconds || 0))
  const mins = Math.floor(total / 60)
  const secs = total % 60
  return `${mins}:${String(secs).padStart(2, '0')}`
}

export function HistoryView({
  authorized,
  profileLoading,
  onOpenAnime,
  onOpenManga,
}: HistoryViewProps) {
  const [local, setLocal] = useState(historyEntries)
  const [localOpen, setLocalOpen] = useState(() => local.length <= 5)
  const [history, setHistory] = useState<any[]>([])
  const [loading, setLoading] = useState(true)
  const [error, setError] = useState<string | null>(null)
  const [reloadTick, setReloadTick] = useState(0)

  useEffect(() => {
    if (!authorized) return
    let cancelled = false
    setLoading(true)
    setError(null)
    fetchHistory()
      .then((data) => {
        if (!cancelled) setHistory(data)
      })
      .catch((err) => {
        if (!cancelled) {
          setHistory([])
          setError(err?.message || 'Не удалось загрузить историю')
        }
      })
      .finally(() => {
        if (!cancelled) setLoading(false)
      })
    return () => {
      cancelled = true
    }
  }, [reloadTick, authorized])

  return (
    <div className="page-container" style={{ maxWidth: 1000 }}>
      {/* Header */}
      <div
        style={{
          display: 'flex',
          alignItems: 'center',
          gap: 12,
          marginBottom: 24,
        }}
      >
        <div
          style={{
            width: 40,
            height: 40,
            borderRadius: 10,
            background: '#17181f',
            border: '1px solid rgba(255, 255, 255, 0.08)',
            display: 'flex',
            alignItems: 'center',
            justifyContent: 'center',
            color: 'var(--text-secondary)',
            fontSize: 19,
            flexShrink: 0,
          }}
        >
          <i className="ti ti-history" />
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
            История активности
          </h2>
          <div style={{ fontSize: 13, color: 'var(--text-dim)', marginTop: 2 }}>
            Хронология просмотров и изменений в списках
          </div>
        </div>
      </div>

      {local.length > 0 && (
        <section
          style={{
            marginBottom: 24,
            borderRadius: 12,
            background: '#17181f',
            border: '1px solid rgba(255, 255, 255, 0.08)',
            overflow: 'hidden',
          }}
        >
          <div
            style={{
              display: 'flex',
              alignItems: 'center',
              justifyContent: 'space-between',
              gap: 12,
              padding: '12px 16px',
              background: '#14151b',
              borderBottom: localOpen
                ? '1px solid rgba(255, 255, 255, 0.07)'
                : 'none',
            }}
          >
            <button
              type="button"
              onClick={() => setLocalOpen((prev) => !prev)}
              aria-expanded={localOpen}
              style={{
                display: 'flex',
                alignItems: 'center',
                gap: 10,
                background: 'transparent',
                border: 'none',
                padding: 0,
                color: 'var(--text-primary)',
                cursor: 'pointer',
                fontSize: 13.5,
                fontWeight: 600,
                textAlign: 'left',
              }}
            >
              <i
                className="ti ti-device-desktop"
                style={{ fontSize: 16, color: 'var(--text-secondary)' }}
              />
              <span>На этом устройстве</span>
              <span
                style={{
                  fontSize: 12,
                  fontWeight: 400,
                  color: 'var(--text-dim)',
                  fontVariantNumeric: 'tabular-nums',
                }}
              >
                {formatEpisodesCount(local.length)}
              </span>
              <i
                className="ti ti-chevron-down"
                style={{
                  fontSize: 15,
                  color: 'var(--text-dim)',
                  transform: localOpen ? 'rotate(180deg)' : 'rotate(0deg)',
                  transition: 'transform 150ms cubic-bezier(0.22, 1, 0.36, 1)',
                }}
              />
            </button>

            <button
              type="button"
              onClick={() => {
                clearHistory()
                setLocal([])
              }}
              style={{
                display: 'inline-flex',
                alignItems: 'center',
                gap: 6,
                padding: '6px 10px',
                borderRadius: 6,
                background: 'rgba(255, 255, 255, 0.04)',
                border: '1px solid rgba(255, 255, 255, 0.08)',
                color: 'var(--text-muted)',
                fontSize: 12,
                fontWeight: 500,
                cursor: 'pointer',
              }}
            >
              <i className="ti ti-trash" style={{ fontSize: 13 }} />
              <span>Очистить</span>
            </button>
          </div>

          {localOpen && (
            <div>
              {local.map((x, idx) => (
                <button
                  key={`${x.id}-${x.episode}`}
                  type="button"
                  onClick={() => onOpenAnime(x.id)}
                  style={{
                    width: '100%',
                    display: 'flex',
                    flexWrap: 'wrap',
                    alignItems: 'center',
                    justifyContent: 'space-between',
                    gap: 12,
                    padding: '11px 16px',
                    background: 'transparent',
                    border: 'none',
                    borderTop:
                      idx === 0
                        ? 'none'
                        : '1px solid rgba(255, 255, 255, 0.06)',
                    color: 'var(--text-primary)',
                    textAlign: 'left',
                    cursor: 'pointer',
                    transition: 'background-color 150ms ease',
                  }}
                  onMouseEnter={(e) => {
                    e.currentTarget.style.background =
                      'rgba(255, 255, 255, 0.03)'
                  }}
                  onMouseLeave={(e) => {
                    e.currentTarget.style.background = 'transparent'
                  }}
                >
                  <div
                    style={{
                      display: 'flex',
                      alignItems: 'center',
                      gap: 10,
                      minWidth: 0,
                      flex: 1,
                    }}
                  >
                    <i
                      className="ti ti-player-play"
                      style={{
                        fontSize: 14,
                        color: 'var(--text-dim)',
                        flexShrink: 0,
                      }}
                    />
                    <span
                      style={{
                        fontSize: 13.5,
                        fontWeight: 500,
                        color: 'var(--text-primary)',
                        overflow: 'hidden',
                        textOverflow: 'ellipsis',
                        whiteSpace: 'nowrap',
                      }}
                    >
                      {x.title}
                    </span>
                    <span
                      style={{
                        fontSize: 12,
                        color: 'var(--text-muted)',
                        background: 'rgba(255, 255, 255, 0.04)',
                        border: '1px solid rgba(255, 255, 255, 0.07)',
                        padding: '2px 7px',
                        borderRadius: 6,
                        fontVariantNumeric: 'tabular-nums',
                        flexShrink: 0,
                      }}
                    >
                      серия {x.episode} · {formatTimecode(x.time)}
                    </span>
                  </div>

                  {x.updated_at && (
                    <span
                      style={{
                        fontSize: 12,
                        color: 'var(--text-dim)',
                        fontVariantNumeric: 'tabular-nums',
                        flexShrink: 0,
                      }}
                    >
                      {new Date(x.updated_at).toLocaleString('ru-RU', {
                        day: '2-digit',
                        month: '2-digit',
                        year: 'numeric',
                        hour: '2-digit',
                        minute: '2-digit',
                      })}
                    </span>
                  )}
                </button>
              ))}
            </div>
          )}
        </section>
      )}

      {!profileLoading && !authorized ? (
        <div style={{ display: 'flex', flexWrap: 'wrap', gap: 10 }}>
          <a href="/api/auth/login" className="mx-action">
            Войти через Shikimori
          </a>
          <a href="/api/auth/google/login" className="mx-action">
            Войти через Google
          </a>
          <a href="/api/auth/anilist/login" className="mx-action">
            Войти через AniList
          </a>
          <a href="/api/auth/mal/login" className="mx-action">
            Войти через MAL
          </a>
        </div>
      ) : loading ? (
        <div
          style={{
            display: 'flex',
            alignItems: 'center',
            justifyContent: 'center',
            height: 260,
            color: 'var(--text-dim)',
          }}
        >
          <i
            className="ti ti-loader animate-spin"
            style={{ fontSize: 24, marginRight: 10, color: 'var(--accent)' }}
          />{' '}
          Загрузка истории...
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
      ) : history.length === 0 ? (
        <div
          style={{
            textAlign: 'center',
            padding: '60px 0',
            color: 'var(--text-dim)',
          }}
        >
          <i
            className="ti ti-history"
            style={{
              fontSize: 36,
              opacity: 0.3,
              marginBottom: 12,
              display: 'block',
            }}
          />
          <div>История активности пока пуста</div>
        </div>
      ) : (
        <div style={{ display: 'flex', flexDirection: 'column', gap: 10 }}>
          {history.map((item) => {
            const target = item.target || {}
            const title =
              target.russian || target.name || item.description || 'Действие'
            const img =
              target.image_url ||
              (typeof target.image === 'string'
                ? target.image
                : target.image?.preview || target.image?.original) ||
              ''
            const rawType = String(
              item.target_type || target.type || target.target_type || ''
            ).toLowerCase()
            const isManga =
              rawType.includes('manga') || rawType.includes('ranobe')
            const isAnime = !isManga && (rawType === 'anime' || !rawType)
            const canOpen = Boolean(
              target.id && (isAnime || (isManga && onOpenManga))
            )
            const openTarget = () => {
              if (!target.id) return
              if (isManga) {
                if (onOpenManga) onOpenManga(target.id)
              } else if (isAnime) {
                onOpenAnime(target.id)
              }
            }
            const dateStr = item.created_at
              ? new Date(item.created_at).toLocaleString('ru-RU')
              : ''

            return (
              <div
                key={item.id}
                style={{
                  background: 'var(--card-bg)',
                  border: '1px solid var(--card-border)',
                  borderRadius: 12,
                  padding: '12px 16px',
                  display: 'flex',
                  alignItems: 'center',
                  gap: 14,
                  transition: 'border-color 0.15s ease',
                }}
                onMouseEnter={(e) => {
                  e.currentTarget.style.borderColor =
                    'rgba(255, 255, 255, 0.16)'
                }}
                onMouseLeave={(e) => {
                  e.currentTarget.style.borderColor = 'var(--card-border)'
                }}
              >
                {/* Poster */}
                {img ? (
                  <img
                    src={img}
                    alt={title}
                    loading="lazy"
                    decoding="async"
                    onError={(e) => {
                      const targetEl = e.currentTarget as HTMLImageElement
                      if (targetEl.src !== POSTER_PLACEHOLDER) {
                        targetEl.src = POSTER_PLACEHOLDER
                      }
                    }}
                    style={{
                      width: 40,
                      height: 54,
                      borderRadius: 6,
                      objectFit: 'cover',
                      cursor: canOpen ? 'pointer' : 'default',
                    }}
                    onClick={() => canOpen && openTarget()}
                  />
                ) : (
                  <div
                    style={{
                      width: 40,
                      height: 54,
                      borderRadius: 6,
                      background: 'var(--sub-bg)',
                      display: 'flex',
                      alignItems: 'center',
                      justifyContent: 'center',
                      color: 'var(--text-muted)',
                    }}
                  >
                    <i className="ti ti-movie" style={{ fontSize: 18 }} />
                  </div>
                )}

                {/* Details */}
                <div style={{ flex: 1, minWidth: 0 }}>
                  <div
                    style={{
                      display: 'flex',
                      alignItems: 'center',
                      gap: 8,
                      flexWrap: 'wrap',
                    }}
                  >
                    {canOpen ? (
                      <span
                        onClick={openTarget}
                        style={{
                          fontSize: 14,
                          fontWeight: 600,
                          color: 'var(--text-primary)',
                          cursor: 'pointer',
                          transition: 'color 0.15s ease',
                        }}
                        onMouseEnter={(e) =>
                          (e.currentTarget.style.color = 'var(--accent)')
                        }
                        onMouseLeave={(e) =>
                          (e.currentTarget.style.color = 'var(--text-primary)')
                        }
                      >
                        {title}
                      </span>
                    ) : (
                      <span
                        style={{
                          fontSize: 14,
                          fontWeight: 600,
                          color: 'var(--text-primary)',
                        }}
                      >
                        {title}
                      </span>
                    )}

                    {item.description && (
                      <span
                        style={{
                          fontSize: 11.5,
                          color: 'var(--text-muted)',
                          background: 'rgba(255,255,255,0.05)',
                          border: '1px solid rgba(255,255,255,0.08)',
                          padding: '2px 7px',
                          borderRadius: 4,
                          fontWeight: 500,
                        }}
                      >
                        {item.description}
                      </span>
                    )}
                  </div>

                  <div
                    style={{
                      fontSize: 11.5,
                      color: 'var(--text-dim)',
                      marginTop: 4,
                      fontFamily: 'ui-monospace, SFMono-Regular, monospace',
                      fontVariantNumeric: 'tabular-nums',
                    }}
                  >
                    {dateStr && <span>{dateStr}</span>}
                  </div>
                </div>

                {canOpen && (
                  <button
                    onClick={openTarget}
                    aria-label={`${isManga ? 'Открыть' : 'Смотреть'}: ${title}`}
                    style={{
                      padding: '6px 12px',
                      borderRadius: 6,
                      background: 'var(--primary-container)',
                      border: '1px solid var(--border-subtle)',
                      color: 'var(--text-primary)',
                      fontSize: 12,
                      fontWeight: 500,
                      cursor: 'pointer',
                      display: 'flex',
                      alignItems: 'center',
                      gap: 6,
                      transition: 'background-color 0.18s ease',
                    }}
                  >
                    <i
                      className={isManga ? 'ti ti-book-2' : 'ti ti-player-play'}
                      style={{ fontSize: 12 }}
                    />
                    <span>{isManga ? 'Открыть' : 'Смотреть'}</span>
                  </button>
                )}
              </div>
            )
          })}
        </div>
      )}
    </div>
  )
}
