import { version as buildVersion } from '../../package.json'
import React, { useState, useEffect, useRef } from 'react'
import { createPortal } from 'react-dom'
import { AppInfo } from '../types/anime'
import { fetchAboutInfo } from '../api/client'

interface AboutModalProps {
  onClose: () => void
}

const INLINE_MD_RE = /(\*\*[^*]+\*\*|`[^`]+`)/g

function renderInlineMarkdown(text: string): React.ReactNode {
  const parts = text.split(INLINE_MD_RE)
  return parts.map((part, idx) => {
    if (part.startsWith('**') && part.endsWith('**') && part.length > 4) {
      return (
        <strong
          key={idx}
          style={{ color: 'var(--text-primary)', fontWeight: 600 }}
        >
          {part.slice(2, -2)}
        </strong>
      )
    }
    if (part.startsWith('`') && part.endsWith('`') && part.length > 2) {
      return (
        <code
          key={idx}
          style={{
            padding: '1px 5px',
            borderRadius: 5,
            background: 'rgba(255, 255, 255, 0.08)',
            border: '1px solid rgba(255, 255, 255, 0.1)',
            color: 'var(--text-primary)',
            fontSize: '0.92em',
            fontFamily:
              'ui-monospace, SFMono-Regular, Menlo, Consolas, monospace',
          }}
        >
          {part.slice(1, -1)}
        </code>
      )
    }
    return <React.Fragment key={idx}>{part}</React.Fragment>
  })
}

export function AboutModal({ onClose }: AboutModalProps) {
  const [info, setInfo] = useState<AppInfo | null>(null)
  const [tab, setTab] = useState<'overview' | 'changelog'>('overview')
  const modalRef = useRef<HTMLDivElement>(null)

  useEffect(() => {
    fetchAboutInfo()
      .then(setInfo)
      .catch(() => {})
  }, [])

  useEffect(() => {
    const handleKeyDown = (e: KeyboardEvent) => {
      if (e.key === 'Escape') onClose()
    }
    window.addEventListener('keydown', handleKeyDown)
    modalRef.current?.focus()
    return () => window.removeEventListener('keydown', handleKeyDown)
  }, [onClose])

  const features =
    info?.features && info.features.length > 0
      ? info.features
      : [
          'Встроенный плеер с пропуском опенингов, автопереходом серий и картинкой в картинке',
          'Менеджер загрузок серий и сезонов прямо на устройство',
          'Память таймкода, озвучки, качества и автоотметка просмотренных серий',
          'Уведомления о новых сериях онгоингов, быстрый поиск Ctrl+K и горячие клавиши',
        ]

  const stack =
    info?.stack && info.stack.length > 0
      ? info.stack
      : [
          'Python 3.13',
          'Flask',
          'React 19',
          'TypeScript',
          'Vite',
          'hls.js',
          'FFmpeg',
          'SQLite',
        ]

  const changelog = info?.changelog || []
  const version = info?.version || buildVersion

  return createPortal(
    <div
      className="modal-overlay"
      role="dialog"
      aria-modal="true"
      aria-labelledby="about-modal-title"
      ref={modalRef}
      tabIndex={-1}
      style={{
        position: 'fixed',
        inset: 0,
        background: 'rgba(4, 6, 12, 0.72)',
        backdropFilter: 'blur(10px)',
        WebkitBackdropFilter: 'blur(10px)',
        zIndex: 1350,
        display: 'flex',
        alignItems: 'center',
        justifyContent: 'center',
        padding: 'clamp(12px, 3vw, 24px)',
        outline: 'none',
      }}
      onClick={(e) => {
        if (e.target === e.currentTarget) onClose()
      }}
    >
      <div
        className="modal-content reveal-pop"
        style={{
          width: '100%',
          maxWidth: 640,
          background: 'rgba(13, 15, 23, 0.96)',
          border: '1px solid rgba(255, 255, 255, 0.12)',
          borderRadius: 20,
          boxShadow: '0 24px 64px rgba(0, 0, 0, 0.7)',
          overflow: 'hidden',
          display: 'flex',
          flexDirection: 'column',
          maxHeight: 'min(86dvh, 720px)',
          contain: 'layout paint style',
        }}
      >
        {/* Top Header */}
        <div
          style={{
            padding: '20px 24px 16px',
            borderBottom: '1px solid rgba(255, 255, 255, 0.08)',
            display: 'flex',
            alignItems: 'center',
            justifyContent: 'space-between',
            gap: 16,
          }}
        >
          <div style={{ display: 'flex', alignItems: 'center', gap: 12 }}>
            <img
              src="/static/icons/icon-192.png?v=2"
              alt="Shiki MX App"
              width={44}
              height={44}
              style={{
                width: 44,
                height: 44,
                borderRadius: 12,
                display: 'block',
                objectFit: 'cover',
                flexShrink: 0,
              }}
            />
            <div>
              <div style={{ display: 'flex', alignItems: 'center', gap: 8 }}>
                <h3
                  id="about-modal-title"
                  style={{
                    margin: 0,
                    fontSize: 18,
                    fontWeight: 600,
                    color: '#fff',
                    letterSpacing: '-0.01em',
                  }}
                >
                  {info?.app_name || 'Shiki MX App'}
                </h3>
                <span
                  style={{
                    padding: '2px 8px',
                    borderRadius: 6,
                    background: 'rgba(var(--accent-rgb), 0.14)',
                    border: '1px solid rgba(var(--accent-rgb), 0.3)',
                    color: 'var(--accent)',
                    fontSize: 11,
                    fontWeight: 600,
                    fontFamily:
                      'ui-monospace, SFMono-Regular, Menlo, Consolas, monospace',
                  }}
                >
                  v{version}
                </span>
              </div>
              <div
                style={{
                  fontSize: 12.5,
                  color: 'var(--text-muted)',
                  marginTop: 3,
                }}
              >
                Современный веб-клиент Shikimori с плеером и загрузчиком
              </div>
            </div>
          </div>

          <button
            type="button"
            onClick={onClose}
            aria-label="Закрыть"
            style={{
              width: 34,
              height: 34,
              borderRadius: 10,
              border: '1px solid rgba(255, 255, 255, 0.12)',
              background: 'rgba(255, 255, 255, 0.04)',
              color: 'var(--text-muted)',
              display: 'inline-flex',
              alignItems: 'center',
              justifyContent: 'center',
              cursor: 'pointer',
              flexShrink: 0,
            }}
          >
            <i className="ti ti-x" style={{ fontSize: 16 }} />
          </button>
        </div>

        {/* Tabs */}
        <div
          style={{
            display: 'flex',
            gap: 6,
            padding: '12px 24px 0',
            borderBottom: '1px solid rgba(255, 255, 255, 0.08)',
          }}
        >
          {(
            [
              { key: 'overview', label: 'Обзор и стек' },
              {
                key: 'changelog',
                label: `История версий${changelog.length ? ` (${changelog.length})` : ''}`,
              },
            ] as const
          ).map((t) => {
            const active = tab === t.key
            return (
              <button
                key={t.key}
                type="button"
                onClick={() => setTab(t.key)}
                style={{
                  padding: '8px 14px 10px',
                  background: 'none',
                  border: 'none',
                  borderBottom: `2px solid ${active ? 'var(--accent)' : 'transparent'}`,
                  color: active ? '#fff' : 'var(--text-muted)',
                  fontSize: 13,
                  fontWeight: 700,
                  cursor: 'pointer',
                  transition: 'color 0.15s ease',
                }}
              >
                {t.label}
              </button>
            )
          })}
        </div>

        {/* Body */}
        <div
          style={{
            padding: '20px 24px 22px',
            overflowY: 'auto',
            display: 'flex',
            flexDirection: 'column',
            gap: 20,
          }}
        >
          {tab === 'overview' ? (
            <>
              <p
                style={{
                  margin: 0,
                  fontSize: 13.5,
                  lineHeight: 1.65,
                  color: 'var(--text-secondary)',
                }}
              >
                {info?.description ||
                  'Быстрый веб-клиент для отслеживания и просмотра аниме и манги со встроенным плеером, загрузкой серий, уведомлениями об онгоингах и синхронизацией списков.'}
              </p>

              {/* Features Grid */}
              <div>
                <div
                  style={{
                    fontSize: 11,
                    fontWeight: 700,
                    letterSpacing: '0.08em',
                    color: 'var(--text-dim)',
                    marginBottom: 10,
                  }}
                >
                  Ключевые возможности
                </div>
                <div
                  style={{
                    display: 'grid',
                    gridTemplateColumns: 'repeat(auto-fit, minmax(240px, 1fr))',
                    gap: 8,
                  }}
                >
                  {features.map((feat) => (
                    <div
                      key={feat}
                      style={{
                        display: 'flex',
                        alignItems: 'flex-start',
                        gap: 9,
                        padding: '10px 12px',
                        borderRadius: 11,
                        background: 'rgba(255, 255, 255, 0.03)',
                        border: '1px solid rgba(255, 255, 255, 0.07)',
                        fontSize: 12.5,
                        lineHeight: 1.45,
                        color: '#e5e7eb',
                      }}
                    >
                      <span
                        style={{
                          width: 6,
                          height: 6,
                          borderRadius: '50%',
                          background: 'var(--accent)',
                          marginTop: 6,
                          flexShrink: 0,
                        }}
                      />
                      <span>{renderInlineMarkdown(feat)}</span>
                    </div>
                  ))}
                </div>
              </div>

              {/* Tech Stack */}
              <div>
                <div
                  style={{
                    fontSize: 11,
                    fontWeight: 700,
                    letterSpacing: '0.08em',
                    color: 'var(--text-dim)',
                    marginBottom: 10,
                  }}
                >
                  Технологический стек
                </div>
                <div style={{ display: 'flex', flexWrap: 'wrap', gap: 6 }}>
                  {stack.map((tech) => (
                    <span
                      key={tech}
                      style={{
                        padding: '4px 10px',
                        borderRadius: 8,
                        background: 'rgba(255, 255, 255, 0.05)',
                        border: '1px solid rgba(255, 255, 255, 0.09)',
                        fontSize: 11.5,
                        fontWeight: 600,
                        color: 'var(--text-secondary)',
                        fontFamily:
                          'ui-monospace, SFMono-Regular, Menlo, Consolas, monospace',
                      }}
                    >
                      {tech}
                    </span>
                  ))}
                </div>
              </div>
            </>
          ) : (
            <div style={{ display: 'flex', flexDirection: 'column', gap: 14 }}>
              {changelog.length === 0 ? (
                <div
                  style={{
                    textAlign: 'center',
                    padding: '24px 0',
                    color: 'var(--text-muted)',
                    fontSize: 13,
                  }}
                >
                  История изменений загружается...
                </div>
              ) : (
                changelog.map((rel, idx) => (
                  <div
                    key={`${rel.version}-${idx}`}
                    style={{
                      padding: '14px 16px',
                      borderRadius: 13,
                      background:
                        idx === 0
                          ? 'rgba(var(--accent-rgb), 0.07)'
                          : 'rgba(255, 255, 255, 0.025)',
                      border: `1px solid ${
                        idx === 0
                          ? 'rgba(var(--accent-rgb), 0.28)'
                          : 'rgba(255, 255, 255, 0.07)'
                      }`,
                    }}
                  >
                    <div
                      style={{
                        display: 'flex',
                        alignItems: 'center',
                        justifyContent: 'space-between',
                        gap: 8,
                        marginBottom: 8,
                      }}
                    >
                      <span
                        style={{
                          fontSize: 13,
                          fontWeight: 600,
                          color: idx === 0 ? 'var(--accent)' : '#fff',
                        }}
                      >
                        v{rel.version}
                        {rel.title ? ` — ${rel.title}` : ''}
                      </span>
                      {rel.date && (
                        <span
                          style={{
                            fontSize: 11.5,
                            color: 'var(--text-dim)',
                            flexShrink: 0,
                          }}
                        >
                          {rel.date}
                        </span>
                      )}
                    </div>
                    <ul
                      style={{
                        margin: 0,
                        paddingLeft: 0,
                        listStyle: 'none',
                        display: 'flex',
                        flexDirection: 'column',
                        gap: 8,
                        fontSize: 12.5,
                        lineHeight: 1.55,
                        color: 'var(--text-secondary)',
                      }}
                    >
                      {rel.changes.map((c, i) => (
                        <li
                          key={i}
                          style={{
                            display: 'flex',
                            alignItems: 'flex-start',
                            gap: 9,
                          }}
                        >
                          <span
                            aria-hidden="true"
                            style={{
                              width: 5,
                              height: 5,
                              borderRadius: '50%',
                              background:
                                idx === 0
                                  ? 'var(--accent)'
                                  : 'rgba(255, 255, 255, 0.35)',
                              marginTop: 7,
                              flexShrink: 0,
                            }}
                          />
                          <span style={{ flex: 1, minWidth: 0 }}>
                            {renderInlineMarkdown(c)}
                          </span>
                        </li>
                      ))}
                    </ul>
                  </div>
                ))
              )}
            </div>
          )}
        </div>

        {/* Footer bar */}
        <div
          style={{
            padding: '12px 24px',
            borderTop: '1px solid rgba(255, 255, 255, 0.08)',
            display: 'flex',
            alignItems: 'center',
            justifyContent: 'space-between',
            flexWrap: 'wrap',
            gap: 10,
            fontSize: 12,
            color: 'var(--text-dim)',
          }}
        >
          <span>© {new Date().getFullYear()} Shiki MX App • Mxmpx</span>
          <div style={{ display: 'flex', alignItems: 'center', gap: 14 }}>
            <a
              href="https://github.com/mxmpx/shikimxapp"
              target="_blank"
              rel="noreferrer"
              style={{
                color: 'var(--text-muted)',
                textDecoration: 'none',
                display: 'inline-flex',
                alignItems: 'center',
                gap: 5,
                fontWeight: 600,
              }}
            >
              <i className="ti ti-brand-github" style={{ fontSize: 15 }} />
              GitHub
            </a>
            <a
              href="https://shikimori.io"
              target="_blank"
              rel="noreferrer"
              style={{
                color: 'var(--text-muted)',
                textDecoration: 'none',
                fontWeight: 600,
              }}
            >
              Shikimori.io
            </a>
          </div>
        </div>
      </div>
    </div>,
    document.body
  )
}
