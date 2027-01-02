import { historyEntries, weeklyTop } from '../utils/watchHistory'
import React, { useEffect, useRef } from 'react'
import { UserProfile } from '../types/anime'

interface StatsModalProps {
  userProfile: UserProfile | null
  onClose: () => void
}

function formatEpisodesCount(count: number): string {
  const mod100 = count % 100
  if (mod100 >= 11 && mod100 <= 14) return `${count} серий`
  const mod10 = count % 10
  if (mod10 === 1) return `${count} серия`
  if (mod10 >= 2 && mod10 <= 4) return `${count} серии`
  return `${count} серий`
}

export function StatsModal({ userProfile, onClose }: StatsModalProps) {
  const modalRef = useRef<HTMLDivElement>(null)
  const recent = historyEntries()
  const topWeekly = weeklyTop(recent)
  const localMinutes = Math.round(
    recent.reduce((sum, x) => sum + (x.seconds || 0), 0) / 60
  )
  const stats = userProfile?.stats

  useEffect(() => {
    const handleKeyDown = (e: KeyboardEvent) => {
      if (e.key === 'Escape') onClose()
    }
    window.addEventListener('keydown', handleKeyDown)
    modalRef.current?.focus()
    return () => window.removeEventListener('keydown', handleKeyDown)
  }, [onClose])

  const animeStatuses = [
    { key: 'watching', label: 'Смотрю', color: '#38bdf8' },
    { key: 'completed', label: 'Просмотрено', color: '#4cc38a' },
    { key: 'planned', label: 'В планах', color: '#a78bfa' },
    { key: 'on_hold', label: 'Отложено', color: '#e5b567' },
    { key: 'dropped', label: 'Брошено', color: '#e5484d' },
    { key: 'rewatching', label: 'Пересматриваю', color: '#e879a9' },
  ]

  const mangaStatuses = [
    { key: 'watching', label: 'Читаю', color: '#38bdf8' },
    { key: 'completed', label: 'Прочитано', color: '#4cc38a' },
    { key: 'planned', label: 'В планах', color: '#a78bfa' },
    { key: 'on_hold', label: 'Отложено', color: '#e5b567' },
    { key: 'dropped', label: 'Брошено', color: '#e5484d' },
    { key: 'rereading', label: 'Перечитываю', color: '#e879a9' },
  ]

  const getAnimeCount = (key: string) => {
    if (!stats?.statuses?.anime) return 0
    const item = stats.statuses.anime.find((s: any) => s.name === key)
    return item ? item.size : 0
  }

  const getMangaCount = (key: string) => {
    if (!stats?.statuses?.manga) return 0
    const item = stats.statuses.manga.find((s: any) => s.name === key)
    return item ? item.size : 0
  }

  const totalAnime = animeStatuses.reduce(
    (acc, s) => acc + getAnimeCount(s.key),
    0
  )
  const totalManga = mangaStatuses.reduce(
    (acc, s) => acc + getMangaCount(s.key),
    0
  )

  return (
    <div
      className="modal-overlay"
      role="dialog"
      aria-modal="true"
      aria-labelledby="stats-modal-title"
      ref={modalRef}
      tabIndex={-1}
      style={{
        position: 'fixed',
        inset: 0,
        background: 'rgba(4, 6, 12, 0.72)',
        backdropFilter: 'blur(12px)',
        zIndex: 1000,
        display: 'flex',
        alignItems: 'center',
        justifyContent: 'center',
        padding: 'clamp(10px, 3vw, 20px)',
        outline: 'none',
      }}
      onClick={(e) => {
        if (e.target === e.currentTarget) onClose()
      }}
    >
      <div
        className="modal-content"
        style={{
          width: '100%',
          maxWidth: 600,
          background: '#111217',
          border: '1px solid rgba(255, 255, 255, 0.09)',
          borderRadius: 16,
          boxShadow: '0 24px 64px rgba(0, 0, 0, 0.6)',
          overflow: 'hidden',
          display: 'flex',
          flexDirection: 'column',
          maxHeight: 'min(90vh, 100dvh)',
        }}
      >
        {/* Header */}
        <div
          style={{
            padding: '16px 20px',
            borderBottom: '1px solid rgba(255, 255, 255, 0.08)',
            display: 'flex',
            alignItems: 'center',
            justifyContent: 'space-between',
            background: '#14151b',
          }}
        >
          <div style={{ display: 'flex', alignItems: 'center', gap: 12 }}>
            <div
              style={{
                width: 36,
                height: 36,
                borderRadius: 8,
                background: 'rgba(255, 255, 255, 0.05)',
                border: '1px solid rgba(255, 255, 255, 0.08)',
                display: 'flex',
                alignItems: 'center',
                justifyContent: 'center',
                color: 'var(--text-secondary)',
                fontSize: 18,
              }}
            >
              <i className="ti ti-chart-bar" />
            </div>
            <div>
              <h3
                id="stats-modal-title"
                style={{
                  fontSize: 16,
                  fontWeight: 600,
                  color: 'var(--text-primary)',
                  margin: 0,
                  letterSpacing: 0,
                }}
              >
                Статистика просмотров
              </h3>
              <div
                style={{
                  fontSize: 12.5,
                  color: 'var(--text-dim)',
                  marginTop: 2,
                }}
              >
                {userProfile
                  ? `Пользователь: ${userProfile.nickname}`
                  : 'Общая статистика'}
              </div>
            </div>
          </div>

          <button
            type="button"
            onClick={onClose}
            aria-label="Закрыть статистику просмотров"
            style={{
              width: 36,
              height: 36,
              borderRadius: 8,
              border: '1px solid rgba(255, 255, 255, 0.08)',
              background: 'rgba(255, 255, 255, 0.04)',
              color: 'var(--text-muted)',
              cursor: 'pointer',
              display: 'flex',
              alignItems: 'center',
              justifyContent: 'center',
              fontSize: 16,
            }}
          >
            <i className="ti ti-x" />
          </button>
        </div>

        {/* Body */}
        <div
          className="custom-scroll"
          style={{
            padding: 20,
            overflowY: 'auto',
            display: 'flex',
            flexDirection: 'column',
            gap: 16,
          }}
        >
          {recent.length > 0 && (
            <section
              style={{
                background: '#17181f',
                border: '1px solid rgba(255, 255, 255, 0.08)',
                borderRadius: 12,
                padding: 16,
              }}
            >
              <div
                style={{
                  display: 'flex',
                  flexWrap: 'wrap',
                  alignItems: 'center',
                  justifyContent: 'space-between',
                  gap: 8,
                }}
              >
                <div
                  style={{
                    display: 'flex',
                    alignItems: 'center',
                    gap: 8,
                    fontSize: 14,
                    fontWeight: 600,
                    color: 'var(--text-primary)',
                  }}
                >
                  <i
                    className="ti ti-device-desktop"
                    style={{ color: 'var(--text-secondary)', fontSize: 16 }}
                  />
                  <span>На этом устройстве</span>
                </div>
                <span
                  style={{
                    fontSize: 12.5,
                    color: 'var(--text-dim)',
                    fontVariantNumeric: 'tabular-nums',
                  }}
                >
                  {formatEpisodesCount(recent.length)} · {localMinutes} мин
                </span>
              </div>

              {topWeekly.length > 0 && (
                <div
                  style={{
                    marginTop: 12,
                    paddingTop: 12,
                    borderTop: '1px solid rgba(255, 255, 255, 0.06)',
                  }}
                >
                  <div
                    style={{
                      fontSize: 12,
                      fontWeight: 500,
                      color: 'var(--text-dim)',
                      marginBottom: 8,
                    }}
                  >
                    Чаще смотрели за неделю
                  </div>
                  <div
                    style={{
                      display: 'flex',
                      flexDirection: 'column',
                      gap: 6,
                    }}
                  >
                    {topWeekly.map((x) => (
                      <div
                        key={x.id}
                        style={{
                          display: 'flex',
                          alignItems: 'center',
                          justifyContent: 'space-between',
                          gap: 12,
                          padding: '7px 10px',
                          borderRadius: 8,
                          background: '#14151b',
                          border: '1px solid rgba(255, 255, 255, 0.06)',
                          fontSize: 13,
                        }}
                      >
                        <span
                          style={{
                            color: 'var(--text-primary)',
                            fontWeight: 500,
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
                            color: 'var(--text-dim)',
                            fontVariantNumeric: 'tabular-nums',
                            flexShrink: 0,
                          }}
                        >
                          {Math.round(x.seconds / 60)} мин
                        </span>
                      </div>
                    ))}
                  </div>
                </div>
              )}
            </section>
          )}

          {/* Anime Stats */}
          <div
            style={{
              background: '#17181f',
              border: '1px solid rgba(255, 255, 255, 0.08)',
              borderRadius: 12,
              padding: 16,
            }}
          >
            <div
              style={{
                display: 'flex',
                alignItems: 'center',
                justifyContent: 'space-between',
                marginBottom: 12,
              }}
            >
              <div
                style={{
                  display: 'flex',
                  alignItems: 'center',
                  gap: 8,
                  fontSize: 14,
                  fontWeight: 600,
                  color: 'var(--text-primary)',
                }}
              >
                <i
                  className="ti ti-device-tv"
                  style={{ color: 'var(--text-secondary)', fontSize: 16 }}
                />
                <span>Аниме</span>
              </div>
              <span
                style={{
                  fontSize: 12.5,
                  color: 'var(--text-dim)',
                  fontVariantNumeric: 'tabular-nums',
                }}
              >
                Всего: {totalAnime}
              </span>
            </div>

            {/* Multi-segment progress bar */}
            <div
              style={{
                height: 6,
                borderRadius: 3,
                background: 'rgba(255, 255, 255, 0.06)',
                overflow: 'hidden',
                display: 'flex',
                marginBottom: 14,
              }}
            >
              {totalAnime > 0 ? (
                animeStatuses.map((s) => {
                  const count = getAnimeCount(s.key)
                  if (!count) return null
                  const widthPct = (count / totalAnime) * 100
                  return (
                    <div
                      key={s.key}
                      style={{ width: `${widthPct}%`, background: s.color }}
                      title={`${s.label}: ${count}`}
                    />
                  )
                })
              ) : (
                <div
                  style={{
                    width: '100%',
                    background: 'rgba(255, 255, 255, 0.08)',
                  }}
                />
              )}
            </div>

            {/* Grid of stats */}
            <div
              style={{
                display: 'grid',
                gridTemplateColumns: 'repeat(auto-fit, minmax(140px, 1fr))',
                gap: 8,
              }}
            >
              {animeStatuses.map((s) => {
                const count = getAnimeCount(s.key)
                return (
                  <div
                    key={s.key}
                    style={{
                      background: '#14151b',
                      borderRadius: 8,
                      border: '1px solid rgba(255, 255, 255, 0.06)',
                      padding: '8px 12px',
                      display: 'flex',
                      alignItems: 'center',
                      justifyContent: 'space-between',
                    }}
                  >
                    <div
                      style={{
                        display: 'flex',
                        alignItems: 'center',
                        gap: 8,
                        fontSize: 12.5,
                        color: 'var(--text-muted)',
                      }}
                    >
                      <span
                        style={{
                          width: 6,
                          height: 6,
                          borderRadius: '50%',
                          background: s.color,
                        }}
                      />
                      <span>{s.label}</span>
                    </div>
                    <span
                      style={{
                        fontSize: 13,
                        fontWeight: 600,
                        color: 'var(--text-primary)',
                        fontVariantNumeric: 'tabular-nums',
                      }}
                    >
                      {count}
                    </span>
                  </div>
                )
              })}
            </div>
          </div>

          {/* Manga Stats */}
          <div
            style={{
              background: '#17181f',
              border: '1px solid rgba(255, 255, 255, 0.08)',
              borderRadius: 12,
              padding: 16,
            }}
          >
            <div
              style={{
                display: 'flex',
                alignItems: 'center',
                justifyContent: 'space-between',
                marginBottom: 12,
              }}
            >
              <div
                style={{
                  display: 'flex',
                  alignItems: 'center',
                  gap: 8,
                  fontSize: 14,
                  fontWeight: 600,
                  color: 'var(--text-primary)',
                }}
              >
                <i
                  className="ti ti-book"
                  style={{ color: 'var(--text-secondary)', fontSize: 16 }}
                />
                <span>Манга</span>
              </div>
              <span
                style={{
                  fontSize: 12.5,
                  color: 'var(--text-dim)',
                  fontVariantNumeric: 'tabular-nums',
                }}
              >
                Всего: {totalManga}
              </span>
            </div>

            {/* Multi-segment progress bar */}
            <div
              style={{
                height: 6,
                borderRadius: 3,
                background: 'rgba(255, 255, 255, 0.06)',
                overflow: 'hidden',
                display: 'flex',
                marginBottom: 14,
              }}
            >
              {totalManga > 0 ? (
                mangaStatuses.map((s) => {
                  const count = getMangaCount(s.key)
                  if (!count) return null
                  const widthPct = (count / totalManga) * 100
                  return (
                    <div
                      key={s.key}
                      style={{ width: `${widthPct}%`, background: s.color }}
                      title={`${s.label}: ${count}`}
                    />
                  )
                })
              ) : (
                <div
                  style={{
                    width: '100%',
                    background: 'rgba(255, 255, 255, 0.08)',
                  }}
                />
              )}
            </div>

            {/* Grid of stats */}
            <div
              style={{
                display: 'grid',
                gridTemplateColumns: 'repeat(auto-fit, minmax(140px, 1fr))',
                gap: 8,
              }}
            >
              {mangaStatuses.map((s) => {
                const count = getMangaCount(s.key)
                return (
                  <div
                    key={s.key}
                    style={{
                      background: '#14151b',
                      borderRadius: 8,
                      border: '1px solid rgba(255, 255, 255, 0.06)',
                      padding: '8px 12px',
                      display: 'flex',
                      alignItems: 'center',
                      justifyContent: 'space-between',
                    }}
                  >
                    <div
                      style={{
                        display: 'flex',
                        alignItems: 'center',
                        gap: 8,
                        fontSize: 12.5,
                        color: 'var(--text-muted)',
                      }}
                    >
                      <span
                        style={{
                          width: 6,
                          height: 6,
                          borderRadius: '50%',
                          background: s.color,
                        }}
                      />
                      <span>{s.label}</span>
                    </div>
                    <span
                      style={{
                        fontSize: 13,
                        fontWeight: 600,
                        color: 'var(--text-primary)',
                        fontVariantNumeric: 'tabular-nums',
                      }}
                    >
                      {count}
                    </span>
                  </div>
                )
              })}
            </div>
          </div>
        </div>
      </div>
    </div>
  )
}
