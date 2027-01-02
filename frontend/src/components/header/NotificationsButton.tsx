import React, { useCallback, useEffect, useRef, useState } from 'react'
import { createPortal } from 'react-dom'
import { fetchCalendar, fetchRates } from '../../api/client'
import { UserProfile } from '../../types/anime'
import { SafeImage } from '../SafeImage'
import {
  loadInterfaceSettings,
  subscribeSettingsChanges,
} from '../../utils/userSettings'

interface EpisodeAlert {
  animeId: number
  title: string
  image: string
  watched: number
  available: number
  key: string
}

const SEEN_KEY = 'shikimx_seen_episode_alerts_v1'

function readSeenKeys(): Set<string> {
  try {
    const raw = localStorage.getItem(SEEN_KEY)
    if (!raw) return new Set()
    const parsed = JSON.parse(raw)
    return new Set(Array.isArray(parsed) ? parsed : [])
  } catch {
    return new Set()
  }
}

function writeSeenKeys(keys: Set<string>): void {
  try {
    localStorage.setItem(SEEN_KEY, JSON.stringify(Array.from(keys).slice(-200)))
  } catch {
    // ignore
  }
}

interface NotificationsButtonProps {
  userProfile: UserProfile | null
  onOpenAnime: (id: number) => void
}

export const NotificationsButton: React.FC<NotificationsButtonProps> = ({
  userProfile,
  onOpenAnime,
}) => {
  const [isOpen, setIsOpen] = useState(false)
  const [alerts, setAlerts] = useState<EpisodeAlert[]>([])
  const [seenKeys, setSeenKeys] = useState<Set<string>>(() => readSeenKeys())
  const [alertsEnabled, setAlertsEnabled] = useState<boolean>(
    () => loadInterfaceSettings().episodeAlerts
  )
  const [loading, setLoading] = useState(false)

  useEffect(() => {
    return subscribeSettingsChanges(() => {
      setAlertsEnabled(loadInterfaceSettings().episodeAlerts)
      setSeenKeys(readSeenKeys())
    })
  }, [])

  const anchorRef = useRef<HTMLDivElement>(null)
  const panelRef = useRef<HTMLDivElement>(null)

  const loadAlerts = useCallback(async () => {
    if (!userProfile) {
      setAlerts([])
      return
    }
    setLoading(true)
    try {
      const [rates, calendar] = await Promise.all([
        fetchRates().catch(() => []),
        fetchCalendar().catch(() => []),
      ])

      const calById = new Map<
        number,
        { airedEp: number; image: string; title: string }
      >()
      const now = Date.now()
      for (const entry of calendar) {
        const aid = Number(entry.id)
        if (!aid) continue
        const nextEp = Number(entry.next_episode || 0)
        const nextAt = entry.next_episode_at
          ? Date.parse(entry.next_episode_at)
          : NaN
        const airedFromNext =
          Number.isFinite(nextAt) && nextAt <= now
            ? nextEp
            : Math.max(0, nextEp - 1)
        const airedEp = Math.max(
          Number(entry.episodes_aired || 0),
          airedFromNext
        )
        if (airedEp > 0) {
          calById.set(aid, {
            airedEp,
            image: entry.image || '',
            title: entry.russian || entry.name || '',
          })
        }
      }

      const found: EpisodeAlert[] = []
      for (const rate of rates) {
        if (rate.target_type && rate.target_type !== 'Anime') continue
        if (rate.status !== 'watching' && rate.status !== 'rewatching') continue
        const aid = Number(rate.target_id)
        if (!aid) continue
        const watched = Number(rate.episodes || 0)
        const cal = calById.get(aid)
        const td = rate.target_data
        const rateAired = Number(td?.episodes_aired || 0)
        const available = Math.max(rateAired, cal?.airedEp || 0)
        if (available > watched) {
          found.push({
            animeId: aid,
            title: td?.russian || td?.name || cal?.title || `Аниме #${aid}`,
            image: td?.image || cal?.image || '',
            watched,
            available,
            key: `${aid}:${available}`,
          })
        }
      }

      found.sort((a, b) => b.available - b.watched - (a.available - a.watched))
      setAlerts(found.slice(0, 20))
    } finally {
      setLoading(false)
    }
  }, [userProfile])

  useEffect(() => {
    if (!alertsEnabled) return
    void loadAlerts()
  }, [loadAlerts, alertsEnabled])

  useEffect(() => {
    if (!isOpen) return
    const handleClickOutside = (e: MouseEvent) => {
      const target = e.target as Node
      if (
        anchorRef.current &&
        !anchorRef.current.contains(target) &&
        (!panelRef.current || !panelRef.current.contains(target))
      ) {
        setIsOpen(false)
      }
    }
    const handleKeyDown = (e: KeyboardEvent) => {
      if (e.key === 'Escape') setIsOpen(false)
    }
    document.addEventListener('mousedown', handleClickOutside)
    window.addEventListener('keydown', handleKeyDown)
    return () => {
      document.removeEventListener('mousedown', handleClickOutside)
      window.removeEventListener('keydown', handleKeyDown)
    }
  }, [isOpen])

  if (!userProfile || !alertsEnabled) return null

  const unreadCount = alerts.filter((a) => !seenKeys.has(a.key)).length

  const markAllSeen = () => {
    const next = new Set(seenKeys)
    for (const a of alerts) next.add(a.key)
    setSeenKeys(next)
    writeSeenKeys(next)
  }

  return (
    <div ref={anchorRef} style={{ position: 'relative' }}>
      <button
        type="button"
        onClick={() => setIsOpen((v) => !v)}
        aria-expanded={isOpen}
        aria-label="Новые серии онгоингов"
        title="Новые серии онгоингов"
        style={{
          position: 'relative',
          width: 44,
          height: 44,
          borderRadius: 9,
          background: isOpen
            ? 'rgba(var(--accent-rgb), 0.16)'
            : 'var(--input-bg)',
          border: `1px solid ${
            isOpen || unreadCount > 0
              ? 'rgba(var(--accent-rgb), 0.45)'
              : 'var(--input-border)'
          }`,
          color:
            isOpen || unreadCount > 0 ? 'var(--accent)' : 'var(--text-muted)',
          cursor: 'pointer',
          display: 'inline-flex',
          alignItems: 'center',
          justifyContent: 'center',
          fontSize: 16,
          transition:
            'background-color 0.16s ease, border-color 0.16s ease, color 0.16s ease, opacity 0.16s ease',
        }}
      >
        <i className="ti ti-bell" />
        {unreadCount > 0 && (
          <span
            style={{
              position: 'absolute',
              top: -3,
              right: -3,
              minWidth: 16,
              height: 16,
              padding: '0 4px',
              borderRadius: 999,
              background: 'var(--accent)',
              color: '#090a10',
              fontSize: 10,
              fontWeight: 600,
              display: 'inline-flex',
              alignItems: 'center',
              justifyContent: 'center',
              lineHeight: 1,
            }}
          >
            {unreadCount > 9 ? '9+' : unreadCount}
          </span>
        )}
      </button>

      {isOpen &&
        createPortal(
          <div
            ref={panelRef}
            className="reveal-pop"
            role="dialog"
            aria-label="Новые серии онгоингов"
            style={{
              position: 'fixed',
              top: 'calc(var(--header-height, 56px) + 8px)',
              right:
                'max(var(--site-gutter, 32px), calc((100vw - var(--site-max-width, 1400px)) / 2 + var(--site-gutter, 32px)))',
              width: 'min(360px, calc(100vw - 24px))',
              maxHeight: 'min(440px, calc(100dvh - 88px))',
              display: 'flex',
              flexDirection: 'column',
              borderRadius: 16,
              background: 'rgba(17, 18, 23, 0.94)',
              border: '1px solid var(--card-border)',
              boxShadow: '0 16px 40px rgba(0, 0, 0, 0.55)',
              backdropFilter: 'blur(12px)',
              WebkitBackdropFilter: 'blur(12px)',
              contain: 'layout paint style',
              zIndex: 1200,
              overflow: 'hidden',
            }}
          >
            <div
              style={{
                padding: '12px 14px',
                borderBottom: '1px solid var(--card-border)',
                display: 'flex',
                alignItems: 'center',
                justifyContent: 'space-between',
                gap: 8,
              }}
            >
              <span
                style={{
                  fontSize: 13.5,
                  fontWeight: 700,
                  color: 'var(--text-primary)',
                }}
              >
                Новые серии
              </span>
              <div style={{ display: 'flex', alignItems: 'center', gap: 6 }}>
                {unreadCount > 0 && (
                  <button
                    type="button"
                    onClick={markAllSeen}
                    style={{
                      background: 'none',
                      border: 'none',
                      color: 'var(--accent)',
                      fontSize: 11.5,
                      fontWeight: 600,
                      cursor: 'pointer',
                    }}
                  >
                    Прочитать все
                  </button>
                )}
                <button
                  type="button"
                  onClick={() => void loadAlerts()}
                  title="Обновить"
                  aria-label="Обновить уведомления"
                  style={{
                    background: 'none',
                    border: 'none',
                    color: 'var(--text-muted)',
                    cursor: 'pointer',
                    fontSize: 14,
                    display: 'inline-flex',
                  }}
                >
                  <i className="ti ti-refresh" />
                </button>
              </div>
            </div>

            <div
              style={{
                padding: 10,
                overflowY: 'auto',
                display: 'flex',
                flexDirection: 'column',
                gap: 6,
              }}
            >
              {loading && alerts.length === 0 ? (
                <div
                  style={{
                    padding: '24px 12px',
                    textAlign: 'center',
                    color: 'var(--text-muted)',
                    fontSize: 12.5,
                  }}
                >
                  Проверка обновлений...
                </div>
              ) : alerts.length === 0 ? (
                <div
                  style={{
                    padding: '24px 12px',
                    textAlign: 'center',
                    color: 'var(--text-muted)',
                    fontSize: 12.5,
                    lineHeight: 1.5,
                  }}
                >
                  Все серии из списка «Смотрю» просмотрены
                </div>
              ) : (
                alerts.map((a) => {
                  const isUnread = !seenKeys.has(a.key)
                  const diff = a.available - a.watched
                  return (
                    <button
                      key={a.key}
                      type="button"
                      onClick={() => {
                        const next = new Set(seenKeys)
                        next.add(a.key)
                        setSeenKeys(next)
                        writeSeenKeys(next)
                        setIsOpen(false)
                        onOpenAnime(a.animeId)
                      }}
                      style={{
                        width: '100%',
                        textAlign: 'left',
                        display: 'flex',
                        alignItems: 'center',
                        gap: 10,
                        padding: '8px 10px',
                        borderRadius: 10,
                        border: `1px solid ${
                          isUnread
                            ? 'rgba(var(--accent-rgb), 0.3)'
                            : 'var(--card-border)'
                        }`,
                        background: isUnread
                          ? 'rgba(var(--accent-rgb), 0.08)'
                          : 'rgba(255, 255, 255, 0.025)',
                        cursor: 'pointer',
                        color: 'var(--text-primary)',
                      }}
                    >
                      <SafeImage
                        src={a.image}
                        alt={a.title}
                        style={{
                          width: 36,
                          height: 50,
                          borderRadius: 6,
                          objectFit: 'cover',
                          flexShrink: 0,
                        }}
                      />
                      <div style={{ minWidth: 0, flex: 1 }}>
                        <div
                          style={{
                            fontSize: 12.5,
                            fontWeight: 700,
                            overflow: 'hidden',
                            textOverflow: 'ellipsis',
                            whiteSpace: 'nowrap',
                          }}
                        >
                          {a.title}
                        </div>
                        <div
                          style={{
                            fontSize: 11.5,
                            color: 'var(--accent)',
                            fontWeight: 600,
                            marginTop: 3,
                          }}
                        >
                          Доступна серия {a.available} (+{diff} нов.)
                        </div>
                        <div
                          style={{
                            fontSize: 11,
                            color: 'var(--text-dim)',
                            marginTop: 1,
                          }}
                        >
                          У вас отмечено: {a.watched}
                        </div>
                      </div>
                    </button>
                  )
                })
              )}
            </div>
          </div>,
          document.body
        )}
    </div>
  )
}
