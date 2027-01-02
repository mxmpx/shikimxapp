import React, { useEffect, useRef } from 'react'
import { createPortal } from 'react-dom'
import {
  ManagedDownload,
  useDownloadManager,
} from '../../context/DownloadManagerContext'

function formatBytes(bytes: number): string {
  if (!bytes || bytes <= 0) return '0 Б'
  if (bytes < 1024 * 1024) return `${(bytes / 1024).toFixed(0)} КБ`
  if (bytes < 1024 * 1024 * 1024)
    return `${(bytes / (1024 * 1024)).toFixed(1)} МБ`
  return `${(bytes / (1024 * 1024 * 1024)).toFixed(2)} ГБ`
}

function formatEta(sec: number | null): string {
  if (!sec || sec <= 0) return ''
  if (sec < 60) return `~${sec} с`
  const m = Math.floor(sec / 60)
  const s = sec % 60
  return `~${m}м ${s}с`
}

function getStageText(d: ManagedDownload): string {
  switch (d.stage) {
    case 'queued':
      return 'В очереди...'
    case 'preparing':
      return 'Подготовка потока...'
    case 'downloading': {
      const speed = d.speedBps > 0 ? ` • ${formatBytes(d.speedBps)}/с` : ''
      const eta = d.etaSec ? ` • ${formatEta(d.etaSec)}` : ''
      if (d.totalSegments > 0) {
        return `${d.doneSegments}/${d.totalSegments} • ${formatBytes(d.bytesDownloaded)}${speed}${eta}`
      }
      if (d.totalBytes > 0) {
        return `${formatBytes(d.bytesDownloaded)} / ${formatBytes(d.totalBytes)}${speed}${eta}`
      }
      return `${formatBytes(d.bytesDownloaded)}${speed}`
    }
    case 'remuxing':
      return 'Подготовка видео…'
    case 'ready':
      return `Готово • ${formatBytes(d.fileSize || d.bytesDownloaded)}`
    case 'cancelled':
      return 'Отменено'
    case 'error':
      return d.error || 'Ошибка загрузки'
  }
}

export const DownloadManagerButton: React.FC = () => {
  const {
    downloads,
    isOpen,
    setIsOpen,
    toggleOpen,
    cancelDownload,
    removeDownload,
    clearCompleted,
    saveDownloadFile,
  } = useDownloadManager()

  const anchorRef = useRef<HTMLDivElement>(null)
  const panelRef = useRef<HTMLDivElement>(null)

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
  }, [isOpen, setIsOpen])

  const activeDownloads = downloads.filter(
    (d) =>
      d.stage === 'queued' ||
      d.stage === 'preparing' ||
      d.stage === 'downloading' ||
      d.stage === 'remuxing'
  )
  const completedCount = downloads.filter(
    (d) => d.stage === 'ready' || d.stage === 'error' || d.stage === 'cancelled'
  ).length

  const avgProgress =
    activeDownloads.length > 0
      ? Math.round(
          activeDownloads.reduce((acc, d) => acc + d.progress, 0) /
            activeDownloads.length
        )
      : 0

  return (
    <div ref={anchorRef} style={{ position: 'relative' }}>
      <button
        type="button"
        onClick={toggleOpen}
        aria-expanded={isOpen}
        aria-label="Менеджер загрузок"
        title="Менеджер загрузок"
        style={{
          position: 'relative',
          height: 44,
          minWidth: 44,
          padding: activeDownloads.length > 0 ? '0 10px' : '0',
          borderRadius: 9,
          background: isOpen
            ? 'rgba(var(--accent-rgb), 0.16)'
            : 'var(--input-bg)',
          border: `1px solid ${
            isOpen || activeDownloads.length > 0
              ? 'rgba(var(--accent-rgb), 0.45)'
              : 'var(--input-border)'
          }`,
          color:
            isOpen || activeDownloads.length > 0
              ? 'var(--accent)'
              : 'var(--text-muted)',
          cursor: 'pointer',
          display: 'inline-flex',
          alignItems: 'center',
          justifyContent: 'center',
          gap: 6,
          fontSize: 13,
          fontWeight: 700,
          overflow: 'hidden',
          transition:
            'background-color 0.16s ease, border-color 0.16s ease, color 0.16s ease, opacity 0.16s ease',
        }}
      >
        <svg viewBox="0 0 24 24" width="16" height="16" fill="currentColor">
          <path d="M5 20h14v-2H5v2zm14-9h-4V3H9v8H5l7 7 7-7z" />
        </svg>

        {activeDownloads.length > 0 && (
          <span style={{ fontVariantNumeric: 'tabular-nums', fontSize: 12 }}>
            {avgProgress}%
          </span>
        )}

        {activeDownloads.length === 0 && downloads.length > 0 && (
          <span
            style={{
              position: 'absolute',
              top: 3,
              right: 3,
              width: 7,
              height: 7,
              borderRadius: '50%',
              background: 'var(--success)',
            }}
          />
        )}

        {activeDownloads.length > 0 && (
          <span
            style={{
              position: 'absolute',
              left: 0,
              bottom: 0,
              height: 2.5,
              width: `${avgProgress}%`,
              background: 'var(--accent)',
              transition: 'width 0.25s ease',
            }}
          />
        )}
      </button>

      {isOpen &&
        createPortal(
          <div
            ref={panelRef}
            className="reveal-pop"
            role="dialog"
            aria-label="Менеджер загрузок"
            style={{
              position: 'fixed',
              top: 'calc(var(--header-height, 56px) + 8px)',
              right:
                'max(var(--site-gutter, 32px), calc((100vw - var(--site-max-width, 1400px)) / 2 + var(--site-gutter, 32px)))',
              width: 'min(360px, calc(100vw - 24px))',
              maxHeight: 'min(460px, calc(100dvh - 88px))',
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
            {/* Header */}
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
              <div style={{ display: 'flex', alignItems: 'center', gap: 8 }}>
                <span
                  style={{
                    fontSize: 13.5,
                    fontWeight: 700,
                    color: 'var(--text-primary)',
                  }}
                >
                  Менеджер загрузок
                </span>
                {activeDownloads.length > 0 && (
                  <span
                    style={{
                      fontSize: 11,
                      fontWeight: 700,
                      padding: '2px 7px',
                      borderRadius: 999,
                      background: 'rgba(var(--accent-rgb), 0.16)',
                      color: 'var(--accent)',
                    }}
                  >
                    {activeDownloads.length} акт.
                  </span>
                )}
              </div>
              {completedCount > 0 && (
                <button
                  type="button"
                  onClick={clearCompleted}
                  style={{
                    background: 'none',
                    border: 'none',
                    color: 'var(--text-muted)',
                    fontSize: 12,
                    fontWeight: 600,
                    cursor: 'pointer',
                    padding: '2px 6px',
                    borderRadius: 6,
                  }}
                >
                  Очистить
                </button>
              )}
            </div>

            {/* List */}
            <div
              style={{
                padding: 10,
                overflowY: 'auto',
                display: 'flex',
                flexDirection: 'column',
                gap: 8,
              }}
            >
              {downloads.length === 0 ? (
                <div
                  style={{
                    padding: '26px 14px',
                    textAlign: 'center',
                    color: 'var(--text-muted)',
                    fontSize: 12.5,
                    lineHeight: 1.5,
                  }}
                >
                  Загрузок пока нет.
                  <br />
                  Нажмите кнопку скачивания в плеере, чтобы сохранить серию.
                </div>
              ) : (
                downloads.map((d) => {
                  const isActive =
                    d.stage === 'queued' ||
                    d.stage === 'preparing' ||
                    d.stage === 'downloading' ||
                    d.stage === 'remuxing'
                  const barColor =
                    d.stage === 'ready'
                      ? 'var(--success)'
                      : d.stage === 'error'
                        ? 'var(--danger)'
                        : d.stage === 'cancelled'
                          ? 'var(--text-dim)'
                          : 'var(--accent)'

                  return (
                    <div
                      key={d.id}
                      style={{
                        padding: '10px 12px',
                        borderRadius: 12,
                        background: 'rgba(255, 255, 255, 0.03)',
                        border: '1px solid var(--card-border)',
                        display: 'flex',
                        flexDirection: 'column',
                        gap: 7,
                      }}
                    >
                      <div
                        style={{
                          display: 'flex',
                          alignItems: 'flex-start',
                          justifyContent: 'space-between',
                          gap: 8,
                        }}
                      >
                        <div style={{ minWidth: 0, flex: 1 }}>
                          <div
                            style={{
                              fontSize: 13,
                              fontWeight: 700,
                              color: 'var(--text-primary)',
                              overflow: 'hidden',
                              textOverflow: 'ellipsis',
                              whiteSpace: 'nowrap',
                            }}
                            title={d.animeTitle}
                          >
                            {d.animeTitle}
                          </div>
                          <div
                            style={{
                              fontSize: 11.5,
                              color: 'var(--text-muted)',
                              marginTop: 2,
                            }}
                          >
                            {d.subtitle ||
                              `Серия ${d.episodeOrdinal} • ${d.qualityLabel}`}
                          </div>
                        </div>

                        <div
                          style={{
                            display: 'flex',
                            alignItems: 'center',
                            gap: 4,
                            flexShrink: 0,
                          }}
                        >
                          {d.ready && (
                            <button
                              type="button"
                              onClick={() => saveDownloadFile(d.id)}
                              title="Сохранить файл снова"
                              aria-label="Сохранить файл снова"
                              style={{
                                padding: '4px 8px',
                                borderRadius: 7,
                                border:
                                  '1px solid rgba(var(--success-rgb), 0.35)',
                                background: 'rgba(var(--success-rgb), 0.12)',
                                color: 'var(--success)',
                                fontSize: 11.5,
                                fontWeight: 700,
                                cursor: 'pointer',
                              }}
                            >
                              Сохранить
                            </button>
                          )}
                          {isActive ? (
                            <button
                              type="button"
                              onClick={() => cancelDownload(d.id)}
                              title="Отменить загрузку"
                              aria-label="Отменить загрузку"
                              style={{
                                width: 26,
                                height: 26,
                                borderRadius: 7,
                                border: '1px solid var(--card-border)',
                                background: 'rgba(255, 255, 255, 0.05)',
                                color: 'var(--text-muted)',
                                cursor: 'pointer',
                                display: 'inline-flex',
                                alignItems: 'center',
                                justifyContent: 'center',
                                fontSize: 13,
                              }}
                            >
                              <i className="ti ti-x" aria-hidden="true" />
                            </button>
                          ) : (
                            <button
                              type="button"
                              onClick={() => removeDownload(d.id)}
                              title="Убрать из списка"
                              aria-label="Убрать из списка"
                              style={{
                                width: 26,
                                height: 26,
                                borderRadius: 7,
                                border: 'none',
                                background: 'transparent',
                                color: 'var(--text-dim)',
                                cursor: 'pointer',
                                display: 'inline-flex',
                                alignItems: 'center',
                                justifyContent: 'center',
                                fontSize: 13,
                              }}
                            >
                              <i className="ti ti-x" aria-hidden="true" />
                            </button>
                          )}
                        </div>
                      </div>

                      {/* Progress bar */}
                      <div
                        style={{
                          height: 6,
                          width: '100%',
                          borderRadius: 999,
                          background: 'rgba(255, 255, 255, 0.08)',
                          overflow: 'hidden',
                        }}
                      >
                        <div
                          style={{
                            height: '100%',
                            width: `${
                              d.stage === 'preparing'
                                ? 8
                                : Math.max(0, Math.min(100, d.progress))
                            }%`,
                            borderRadius: 999,
                            background: barColor,
                            transition: 'width 0.25s ease',
                          }}
                        />
                      </div>

                      {/* Status line */}
                      <div
                        style={{
                          display: 'flex',
                          alignItems: 'center',
                          justifyContent: 'space-between',
                          gap: 8,
                          fontSize: 11.5,
                          color:
                            d.stage === 'error'
                              ? 'var(--danger)'
                              : d.stage === 'ready'
                                ? 'var(--success)'
                                : 'var(--text-muted)',
                        }}
                      >
                        <span
                          style={{
                            overflow: 'hidden',
                            textOverflow: 'ellipsis',
                            whiteSpace: 'nowrap',
                          }}
                          title={getStageText(d)}
                        >
                          {getStageText(d)}
                        </span>
                        <span
                          style={{
                            fontVariantNumeric: 'tabular-nums',
                            fontWeight: 700,
                            flexShrink: 0,
                          }}
                        >
                          {d.progress}%
                        </span>
                      </div>
                    </div>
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
