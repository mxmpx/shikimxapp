import React, { useCallback, useEffect, useMemo, useState } from 'react'
import { useDocumentTitle } from '../hooks/useDocumentTitle'
import { PageSpeedResult, fetchPageSpeedInsights } from '../api/googleWorkspace'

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
    color: '#4cc38a',
    bg: 'rgba(76, 195, 138, 0.1)',
    border: 'rgba(76, 195, 138, 0.22)',
  },
  degraded: {
    label: 'Замедление',
    color: '#e5b567',
    bg: 'rgba(229, 181, 103, 0.1)',
    border: 'rgba(229, 181, 103, 0.22)',
  },
  down: {
    label: 'Недоступен',
    color: '#e5484d',
    bg: 'rgba(229, 72, 77, 0.1)',
    border: 'rgba(229, 72, 77, 0.24)',
  },
  standby: {
    label: 'Ожидание',
    color: '#85858b',
    bg: 'rgba(255, 255, 255, 0.04)',
    border: 'rgba(255, 255, 255, 0.09)',
  },
}

const OVERALL_META: Record<
  SystemStatusResponse['overall'],
  { title: string; subtitle: string; color: string; border: string }
> = {
  operational: {
    title: 'Все сервисы работают стабильно',
    subtitle:
      'Все источники данных, плееры и сервисы сайта отвечают в штатном режиме',
    color: '#4cc38a',
    border: 'rgba(76, 195, 138, 0.24)',
  },
  degraded: {
    title: 'Частичные сбои у внешних сервисов',
    subtitle:
      'Часть внешних источников отвечает медленно или недоступна — используются резервные',
    color: '#e5b567',
    border: 'rgba(229, 181, 103, 0.24)',
  },
  outage: {
    title: 'Наблюдаются сбои у ключевых сервисов',
    subtitle:
      'Основной источник временно недоступен — сайт переключён на резервные',
    color: '#e5484d',
    border: 'rgba(229, 72, 77, 0.26)',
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
  const [psiStrategy, setPsiStrategy] = useState<'mobile' | 'desktop'>('mobile')
  const [psiLoading, setPsiLoading] = useState(false)
  const [psiError, setPsiError] = useState<string | null>(null)
  const [psiData, setPsiData] = useState<PageSpeedResult | null>(null)

  const runPageSpeed = useCallback(
    async (strategy: 'mobile' | 'desktop', force = false) => {
      setPsiStrategy(strategy)
      setPsiLoading(true)
      setPsiError(null)
      try {
        const res = await fetchPageSpeedInsights(strategy, force)
        setPsiData(res)
      } catch (err) {
        setPsiError(
          err instanceof Error
            ? err.message
            : 'Не удалось проверить скорость сайта'
        )
      } finally {
        setPsiLoading(false)
      }
    },
    []
  )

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
    <div className="page-container" style={{ maxWidth: 1000 }}>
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
        <div style={{ display: 'flex', alignItems: 'center', gap: 12 }}>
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
            <i className="ti ti-activity-heartbeat" />
          </div>
          <div>
            <h1
              style={{
                margin: 0,
                fontSize: 20,
                fontWeight: 600,
                color: 'var(--text-primary)',
                letterSpacing: 0,
              }}
            >
              Статус сервисов
            </h1>
            <div
              style={{
                fontSize: 13,
                color: 'var(--text-dim)',
                marginTop: 2,
              }}
            >
              Проверка работы источников данных, плееров и сервисов сайта
            </div>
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
            padding: '8px 14px',
            borderRadius: 8,
            background: '#17181f',
            border: '1px solid rgba(255, 255, 255, 0.09)',
            fontSize: 13,
            fontWeight: 500,
            cursor: loading || refreshing ? 'wait' : 'pointer',
            opacity: loading || refreshing ? 0.7 : 1,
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
            height: 200,
            borderRadius: 12,
            background: '#17181f',
            border: '1px solid rgba(255, 255, 255, 0.08)',
            color: 'var(--text-dim)',
            fontSize: 13.5,
          }}
        >
          <i
            className="ti ti-loader animate-spin"
            style={{ fontSize: 20, color: 'var(--text-secondary)' }}
          />
          <span>Проверяем состояние сервисов…</span>
        </div>
      )}

      {/* Error */}
      {error && !data && (
        <div
          style={{
            padding: '16px 20px',
            borderRadius: 12,
            background: 'rgba(229, 72, 77, 0.08)',
            border: '1px solid rgba(229, 72, 77, 0.24)',
            color: '#f2a1a4',
            fontSize: 13.5,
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
              padding: '16px 20px',
              borderRadius: 12,
              background: '#17181f',
              border: `1px solid ${overallMeta.border}`,
              display: 'flex',
              flexWrap: 'wrap',
              alignItems: 'center',
              justifyContent: 'space-between',
              gap: 14,
              marginBottom: 20,
            }}
          >
            <div style={{ display: 'flex', alignItems: 'center', gap: 12 }}>
              <span
                style={{
                  width: 10,
                  height: 10,
                  borderRadius: '50%',
                  background: overallMeta.color,
                  flexShrink: 0,
                }}
              />
              <div>
                <div
                  style={{
                    fontSize: 15,
                    fontWeight: 600,
                    color: 'var(--text-primary)',
                  }}
                >
                  {overallMeta.title}
                </div>
                <div
                  style={{
                    fontSize: 12.5,
                    color: 'var(--text-dim)',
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
                fontVariantNumeric: 'tabular-nums',
              }}
            >
              <span
                style={{
                  padding: '3px 8px',
                  borderRadius: 6,
                  background: 'rgba(76, 195, 138, 0.1)',
                  border: '1px solid rgba(76, 195, 138, 0.22)',
                  color: '#4cc38a',
                  fontWeight: 500,
                }}
              >
                {data.counts.operational} в норме
              </span>
              {data.counts.degraded > 0 && (
                <span
                  style={{
                    padding: '3px 8px',
                    borderRadius: 6,
                    background: 'rgba(229, 181, 103, 0.1)',
                    border: '1px solid rgba(229, 181, 103, 0.22)',
                    color: '#e5b567',
                    fontWeight: 500,
                  }}
                >
                  {data.counts.degraded} замедл.
                </span>
              )}
              {data.counts.down > 0 && (
                <span
                  style={{
                    padding: '3px 8px',
                    borderRadius: 6,
                    background: 'rgba(229, 72, 77, 0.1)',
                    border: '1px solid rgba(229, 72, 77, 0.24)',
                    color: '#e5484d',
                    fontWeight: 500,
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
          <div style={{ display: 'flex', flexDirection: 'column', gap: 16 }}>
            {grouped.map(([category, items]) => (
              <section
                key={category}
                style={{
                  borderRadius: 12,
                  background: '#17181f',
                  border: '1px solid rgba(255, 255, 255, 0.08)',
                  overflow: 'hidden',
                }}
              >
                <div
                  style={{
                    padding: '10px 16px',
                    background: '#14151b',
                    borderBottom: '1px solid rgba(255, 255, 255, 0.07)',
                    fontSize: 12.5,
                    fontWeight: 500,
                    color: 'var(--text-secondary)',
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
                          padding: '12px 16px',
                          borderTop:
                            idx === 0
                              ? 'none'
                              : '1px solid rgba(255, 255, 255, 0.06)',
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
                                width: 7,
                                height: 7,
                                borderRadius: '50%',
                                background: meta.color,
                                flexShrink: 0,
                              }}
                            />
                            <span
                              style={{
                                fontSize: 13.5,
                                fontWeight: 500,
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
                                paddingLeft: 15,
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
                                color: 'var(--text-dim)',
                                fontVariantNumeric: 'tabular-nums',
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
                              padding: '3px 8px',
                              borderRadius: 6,
                              fontSize: 12,
                              fontWeight: 500,
                              color: meta.color,
                              background: meta.bg,
                              border: `1px solid ${meta.border}`,
                              fontVariantNumeric: 'tabular-nums',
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

      {/* PageSpeed Insights Card */}
      <section
        style={{
          marginTop: 20,
          padding: '16px 20px',
          borderRadius: 12,
          background: '#17181f',
          border: '1px solid rgba(255, 255, 255, 0.08)',
        }}
      >
        <div
          style={{
            display: 'flex',
            flexWrap: 'wrap',
            alignItems: 'center',
            justifyContent: 'space-between',
            gap: 12,
          }}
        >
          <div>
            <div
              style={{
                fontSize: 14,
                fontWeight: 600,
                color: 'var(--text-primary)',
                display: 'flex',
                alignItems: 'center',
                gap: 8,
              }}
            >
              <i
                className="ti ti-gauge"
                style={{ color: 'var(--text-secondary)', fontSize: 16 }}
              />
              <span>Скорость сайта</span>
            </div>
            <div
              style={{
                fontSize: 12,
                color: 'var(--text-dim)',
                marginTop: 2,
              }}
            >
              Оценка загрузки, доступности и удобства сайта
            </div>
          </div>

          <div style={{ display: 'flex', alignItems: 'center', gap: 8 }}>
            <button
              type="button"
              className={
                psiStrategy === 'mobile'
                  ? 'mx-set-btn-secondary'
                  : 'mx-set-btn-ghost'
              }
              disabled={psiLoading}
              onClick={() => void runPageSpeed('mobile', false)}
            >
              <i className="ti ti-device-mobile" />
              <span>Mobile</span>
            </button>
            <button
              type="button"
              className={
                psiStrategy === 'desktop'
                  ? 'mx-set-btn-secondary'
                  : 'mx-set-btn-ghost'
              }
              disabled={psiLoading}
              onClick={() => void runPageSpeed('desktop', false)}
            >
              <i className="ti ti-device-desktop" />
              <span>Desktop</span>
            </button>
            <button
              type="button"
              className="mx-action"
              disabled={psiLoading}
              onClick={() => void runPageSpeed(psiStrategy, Boolean(psiData))}
              style={{
                padding: '7px 12px',
                borderRadius: 8,
                fontSize: 12.5,
                fontWeight: 500,
              }}
            >
              <i
                className={`ti ${psiLoading ? 'ti-loader animate-spin' : 'ti-player-play'}`}
              />
              <span>
                {psiLoading
                  ? 'Анализ…'
                  : psiData
                    ? 'Обновить'
                    : 'Проверить скорость'}
              </span>
            </button>
          </div>
        </div>

        {psiError && (
          <div style={{ marginTop: 12, fontSize: 13, color: '#e5484d' }}>
            {psiError}
          </div>
        )}

        {psiData && (
          <div style={{ marginTop: 16 }}>
            <div
              style={{
                display: 'grid',
                gridTemplateColumns: 'repeat(auto-fit, minmax(140px, 1fr))',
                gap: 10,
              }}
            >
              {(
                [
                  ['Скорость', psiData.scores.performance],
                  ['Доступность', psiData.scores.accessibility],
                  ['Практики', psiData.scores.best_practices],
                  ['SEO', psiData.scores.seo],
                ] as const
              ).map(([label, score]) => {
                const color =
                  score === null
                    ? '#85858b'
                    : score >= 90
                      ? '#4cc38a'
                      : score >= 50
                        ? '#e5b567'
                        : '#e5484d'
                return (
                  <div
                    key={label}
                    style={{
                      padding: '12px 14px',
                      borderRadius: 8,
                      background: '#14151b',
                      border: '1px solid rgba(255, 255, 255, 0.06)',
                      textAlign: 'center',
                    }}
                  >
                    <div
                      style={{
                        fontSize: 20,
                        fontWeight: 600,
                        color,
                        fontVariantNumeric: 'tabular-nums',
                      }}
                    >
                      {score ?? '—'}
                    </div>
                    <div
                      style={{
                        fontSize: 12,
                        color: 'var(--text-dim)',
                        marginTop: 2,
                      }}
                    >
                      {label}
                    </div>
                  </div>
                )
              })}
            </div>
            <div
              style={{
                display: 'flex',
                flexWrap: 'wrap',
                gap: 12,
                marginTop: 12,
                fontSize: 12,
                color: 'var(--text-muted)',
                fontVariantNumeric: 'tabular-nums',
              }}
            >
              <span>Первый экран: {psiData.metrics.fcp}</span>
              <span>Основной контент: {psiData.metrics.lcp}</span>
              <span>Сдвиг макета: {psiData.metrics.cls}</span>
              <span>Отклик: {psiData.metrics.tbt}</span>
              <span>Индекс загрузки: {psiData.metrics.si}</span>
            </div>
          </div>
        )}
      </section>
    </div>
  )
}
