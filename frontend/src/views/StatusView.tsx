import React, { useCallback, useEffect, useMemo, useState } from 'react'
import { useDocumentTitle } from '../hooks/useDocumentTitle'

type ServiceState = 'operational' | 'degraded' | 'down' | 'standby'

interface ServiceStatusItem {
  id: string
  name: string
  category: string
  role: string
  host: string
  status: ServiceState
  latency_ms: number | null
  http_status: number | null
  detail: string
}

interface SystemStatusResponse {
  overall: 'operational' | 'degraded' | 'outage'
  checked_at: string
  cached: boolean
  counts: {
    operational: number
    degraded: number
    down: number
    standby: number
    total: number
  }
  services: ServiceStatusItem[]
}

const STATUS_META: Record<
  ServiceState,
  { label: string; color: string; bg: string; border: string }
> = {
  operational: {
    label: 'Работает',
    color: '#34d399',
    bg: 'rgba(52, 211, 153, 0.12)',
    border: 'rgba(52, 211, 153, 0.28)',
  },
  degraded: {
    label: 'Замедление',
    color: '#fbbf24',
    bg: 'rgba(251, 191, 36, 0.12)',
    border: 'rgba(251, 191, 36, 0.28)',
  },
  down: {
    label: 'Недоступен',
    color: '#f87171',
    bg: 'rgba(248, 113, 113, 0.12)',
    border: 'rgba(248, 113, 113, 0.28)',
  },
  standby: {
    label: 'Ожидание',
    color: '#94a3b8',
    bg: 'rgba(148, 163, 184, 0.12)',
    border: 'rgba(148, 163, 184, 0.24)',
  },
}

const OVERALL_META: Record<
  SystemStatusResponse['overall'],
  { title: string; subtitle: string; color: string; bg: string; border: string }
> = {
  operational: {
    title: 'Все сервисы работают стабильно',
    subtitle:
      'Все внешние API, видеоисточники и локальные модули отвечают в штатном режиме.',
    color: '#34d399',
    bg: 'rgba(52, 211, 153, 0.08)',
    border: 'rgba(52, 211, 153, 0.24)',
  },
  degraded: {
    title: 'Частичные сбои у внешних сервисов',
    subtitle:
      'Некоторые сторонние API отвечают медленно или недоступны — работают резервные источники и кэш.',
    color: '#fbbf24',
    bg: 'rgba(251, 191, 36, 0.08)',
    border: 'rgba(251, 191, 36, 0.26)',
  },
  outage: {
    title: 'Наблюдаются сбои у ключевых сервисов',
    subtitle:
      'Основной источник данных временно недоступен — Shiki MX переключён на резервные API.',
    color: '#f87171',
    bg: 'rgba(248, 113, 113, 0.08)',
    border: 'rgba(248, 113, 113, 0.28)',
  },
}

function formatCheckedAt(iso: string): string {
  const ts = Date.parse(iso)
  if (Number.isNaN(ts)) return ''
  return new Date(ts).toLocaleTimeString('ru-RU', {
    hour: '2-digit',
    minute: '2-digit',
    second: '2-digit',
  })
}

export function StatusView() {
  useDocumentTitle('Статус сервисов', 20)
  const [data, setData] = useState<SystemStatusResponse | null>(null)
  const [loading, setLoading] = useState(true)
  const [refreshing, setRefreshing] = useState(false)
  const [error, setError] = useState<string | null>(null)

  const loadStatus = useCallback(async (force = false) => {
    if (force) setRefreshing(true)
    else setLoading(true)
    setError(null)
    try {
      const res = await fetch(
        force ? '/api/system/status?refresh=1' : '/api/system/status'
      )
      if (!res.ok) throw new Error(`HTTP ${res.status}`)
      const json: SystemStatusResponse = await res.json()
      setData(json)
    } catch (err) {
      setError(
        err instanceof Error
          ? err.message
          : 'Не удалось получить статус сервисов'
      )
    } finally {
      setLoading(false)
      setRefreshing(false)
    }
  }, [])

  useEffect(() => {
    void loadStatus(false)
  }, [loadStatus])

  const grouped = useMemo(() => {
    const map = new Map<string, ServiceStatusItem[]>()
    for (const s of data?.services || []) {
      const list = map.get(s.category) || []
      list.push(s)
      map.set(s.category, list)
    }
    return Array.from(map.entries())
  }, [data])

  const overallMeta = data ? OVERALL_META[data.overall] : null

  return (
    <div className="page-container" style={{ maxWidth: 1080 }}>
      {/* Header */}
      <div
        style={{
          display: 'flex',
          flexWrap: 'wrap',
          alignItems: 'center',
          justifyContent: 'space-between',
          gap: 14,
          marginBottom: 20,
        }}
      >
        <div>
          <h1
            style={{
              margin: 0,
              fontSize: 22,
              fontWeight: 700,
              color: 'var(--text-primary)',
              display: 'flex',
              alignItems: 'center',
              gap: 10,
            }}
          >
            <i
              className="ti ti-activity-heartbeat"
              style={{ color: 'var(--accent)', fontSize: 24 }}
            />
            <span>Статус сервисов и API</span>
          </h1>
          <div
            style={{
              fontSize: 13,
              color: 'var(--text-dim)',
              marginTop: 4,
            }}
          >
            Доступность всех внешних сайтов, баз данных, видеоисточников и
            модулей Shiki MX с сервера
          </div>
        </div>

        <button
          type="button"
          onClick={() => void loadStatus(true)}
          disabled={loading || refreshing}
          className="mx-action"
          style={{
            display: 'inline-flex',
            alignItems: 'center',
            gap: 8,
            padding: '9px 16px',
            borderRadius: 10,
            cursor: loading || refreshing ? 'wait' : 'pointer',
            opacity: loading || refreshing ? 0.75 : 1,
          }}
        >
          <i
            className={`ti ti-refresh ${refreshing ? 'animate-spin' : ''}`}
            style={{ fontSize: 15 }}
          />
          <span>{refreshing ? 'Проверка...' : 'Проверить сейчас'}</span>
        </button>
      </div>

      {/* Loading */}
      {loading && !data && (
        <div
          style={{
            display: 'flex',
            alignItems: 'center',
            justifyContent: 'center',
            gap: 10,
            height: 220,
            borderRadius: 16,
            background: 'var(--card-bg)',
            border: '1px solid var(--card-border)',
            color: 'var(--text-dim)',
            fontSize: 14,
          }}
        >
          <i
            className="ti ti-loader animate-spin"
            style={{ fontSize: 22, color: 'var(--accent)' }}
          />
          <span>Опрашиваем внешние API и локальные сервисы...</span>
        </div>
      )}

      {/* Error */}
      {error && !data && (
        <div
          style={{
            padding: 24,
            borderRadius: 16,
            background: 'rgba(248, 113, 113, 0.08)',
            border: '1px solid rgba(248, 113, 113, 0.25)',
            color: '#fca5a5',
            fontSize: 14,
          }}
        >
          Не удалось загрузить статус сервисов: {error}
        </div>
      )}

      {/* Overall Summary Banner */}
      {data && overallMeta && (
        <>
          <div
            style={{
              padding: '18px 20px',
              borderRadius: 16,
              background: overallMeta.bg,
              border: `1px solid ${overallMeta.border}`,
              display: 'flex',
              flexWrap: 'wrap',
              alignItems: 'center',
              justifyContent: 'space-between',
              gap: 14,
              marginBottom: 22,
            }}
          >
            <div style={{ display: 'flex', alignItems: 'center', gap: 14 }}>
              <span
                style={{
                  width: 12,
                  height: 12,
                  borderRadius: '50%',
                  background: overallMeta.color,
                  boxShadow: `0 0 12px ${overallMeta.color}`,
                  flexShrink: 0,
                }}
              />
              <div>
                <div
                  style={{
                    fontSize: 16,
                    fontWeight: 700,
                    color: 'var(--text-primary)',
                  }}
                >
                  {overallMeta.title}
                </div>
                <div
                  style={{
                    fontSize: 12.5,
                    color: 'var(--text-muted)',
                    marginTop: 2,
                  }}
                >
                  {overallMeta.subtitle}
                </div>
              </div>
            </div>

            <div
              style={{
                display: 'flex',
                flexWrap: 'wrap',
                alignItems: 'center',
                gap: 8,
                fontSize: 12,
                color: 'var(--text-muted)',
              }}
            >
              <span
                style={{
                  padding: '4px 10px',
                  borderRadius: 999,
                  background: 'rgba(52, 211, 153, 0.14)',
                  color: '#34d399',
                  fontWeight: 600,
                }}
              >
                {data.counts.operational} в норме
              </span>
              {data.counts.degraded > 0 && (
                <span
                  style={{
                    padding: '4px 10px',
                    borderRadius: 999,
                    background: 'rgba(251, 191, 36, 0.14)',
                    color: '#fbbf24',
                    fontWeight: 600,
                  }}
                >
                  {data.counts.degraded} замедл.
                </span>
              )}
              {data.counts.down > 0 && (
                <span
                  style={{
                    padding: '4px 10px',
                    borderRadius: 999,
                    background: 'rgba(248, 113, 113, 0.14)',
                    color: '#f87171',
                    fontWeight: 600,
                  }}
                >
                  {data.counts.down} недоступно
                </span>
              )}
              <span style={{ color: 'var(--text-dim)', marginLeft: 4 }}>
                Обновлено: {formatCheckedAt(data.checked_at)}
              </span>
            </div>
          </div>

          {/* Service Groups */}
          <div style={{ display: 'flex', flexDirection: 'column', gap: 20 }}>
            {grouped.map(([category, items]) => (
              <section
                key={category}
                style={{
                  borderRadius: 16,
                  background: 'var(--card-bg)',
                  border: '1px solid var(--card-border)',
                  overflow: 'hidden',
                }}
              >
                <div
                  style={{
                    padding: '13px 18px',
                    borderBottom: '1px solid var(--border-sub)',
                    fontSize: 13,
                    fontWeight: 700,
                    color: 'var(--text-muted)',
                    letterSpacing: '0.02em',
                    textTransform: 'uppercase',
                  }}
                >
                  {category}
                </div>

                <div>
                  {items.map((item, idx) => {
                    const meta = STATUS_META[item.status]
                    return (
                      <div
                        key={item.id}
                        style={{
                          display: 'flex',
                          flexWrap: 'wrap',
                          alignItems: 'center',
                          justifyContent: 'space-between',
                          gap: 12,
                          padding: '14px 18px',
                          borderTop:
                            idx === 0 ? 'none' : '1px solid var(--border-sub)',
                        }}
                      >
                        <div style={{ minWidth: 220, flex: 1 }}>
                          <div
                            style={{
                              display: 'flex',
                              alignItems: 'center',
                              gap: 8,
                              flexWrap: 'wrap',
                            }}
                          >
                            <span
                              style={{
                                width: 8,
                                height: 8,
                                borderRadius: '50%',
                                background: meta.color,
                                flexShrink: 0,
                              }}
                            />
                            <span
                              style={{
                                fontSize: 14,
                                fontWeight: 700,
                                color: 'var(--text-primary)',
                              }}
                            >
                              {item.name}
                            </span>
                            {item.host && item.host !== 'local' && (
                              <span
                                style={{
                                  fontSize: 11.5,
                                  color: 'var(--text-dim)',
                                  fontFamily: 'monospace',
                                }}
                              >
                                {item.host}
                              </span>
                            )}
                          </div>
                          {item.role && (
                            <div
                              style={{
                                fontSize: 12,
                                color: 'var(--text-dim)',
                                marginTop: 3,
                                paddingLeft: 16,
                              }}
                            >
                              {item.role}
                            </div>
                          )}
                        </div>

                        <div
                          style={{
                            display: 'flex',
                            alignItems: 'center',
                            gap: 10,
                            flexShrink: 0,
                          }}
                        >
                          {item.latency_ms !== null && (
                            <span
                              style={{
                                fontSize: 12,
                                fontFamily: 'monospace',
                                color: 'var(--text-dim)',
                              }}
                            >
                              {item.latency_ms} мс
                            </span>
                          )}
                          <span
                            style={{
                              display: 'inline-flex',
                              alignItems: 'center',
                              gap: 6,
                              padding: '4px 10px',
                              borderRadius: 999,
                              fontSize: 12,
                              fontWeight: 600,
                              color: meta.color,
                              background: meta.bg,
                              border: `1px solid ${meta.border}`,
                            }}
                          >
                            {item.detail || meta.label}
                          </span>
                        </div>
                      </div>
                    )
                  })}
                </div>
              </section>
            ))}
          </div>
        </>
      )}
    </div>
  )
}
