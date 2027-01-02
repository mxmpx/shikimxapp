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
          style={{ color: 'var(--text-primary)', fontWeight: 500 }}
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
            padding: '1px 6px',
            borderRadius: 4,
            background: 'rgba(255, 255, 255, 0.06)',
            border: '1px solid rgba(255, 255, 255, 0.08)',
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
          '**Онлайн-просмотр аниме** — плеер с выбором озвучек и субтитров, повышением чёткости, пропуском опенингов и эндингов, автопереходом серий и запоминанием таймкода',
          '**Встроенная читалка манги** — сотни источников, режимы вертикальной ленты и постраничного чтения с сохранением прочитанных глав',
          '**Умный поиск, каталог и календарь** — фильтры по жанрам, сезонам и статусам, Топ-100 и расписание выхода новых серий онгоингов',
          '**Списки и синхронизация** — вход через Shikimori, Google, AniList и MyAnimeList, учёт серий и глав, оценки, избранное, история и статистика',
          '**Загрузка серий и уведомления** — скачивание серий и сезонов на устройство и уведомления о выходе новых эпизодов из списка «Смотрю»',
          '**Рекомендации и сообщество** — подбор аниме по описанию сюжета, форум, клубы, коллекции, рецензии, статьи и резервная копия в Google Диск',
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
        backdropFilter: 'blur(12px)',
        WebkitBackdropFilter: 'blur(12px)',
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
        className="modal-content"
        style={{
          width: '100%',
          maxWidth: 640,
          background: '#111217',
          border: '1px solid rgba(255, 255, 255, 0.09)',
          borderRadius: 16,
          boxShadow: '0 24px 64px rgba(0, 0, 0, 0.6)',
          overflow: 'hidden',
          display: 'flex',
          flexDirection: 'column',
          maxHeight: 'min(86dvh, 680px)',
          contain: 'layout paint style',
        }}
      >
        {/* Top Header */}
        <div
          style={{
            padding: '16px 20px',
            borderBottom: '1px solid rgba(255, 255, 255, 0.08)',
            background: '#14151b',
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
              width={40}
              height={40}
              style={{
                width: 40,
                height: 40,
                borderRadius: 8,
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
                    fontSize: 16,
                    fontWeight: 600,
                    color: 'var(--text-primary)',
                    lineHeight: 1.25,
                  }}
                >
                  {info?.app_name || 'Shiki MX App'}
                </h3>
                <span
                  style={{
                    padding: '2px 8px',
                    borderRadius: 6,
                    background: 'rgba(255, 255, 255, 0.06)',
                    border: '1px solid rgba(255, 255, 255, 0.08)',
                    color: 'var(--text-secondary)',
                    fontSize: 12,
                    fontWeight: 500,
                    fontVariantNumeric: 'tabular-nums',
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
                  color: 'var(--text-dim)',
                  marginTop: 2,
                }}
              >
                Клиент для отслеживания и просмотра аниме и манги
              </div>
            </div>
          </div>

          <button
            type="button"
            onClick={onClose}
            aria-label="Закрыть окно о приложении"
            style={{
              width: 36,
              height: 36,
              borderRadius: 8,
              border: '1px solid rgba(255, 255, 255, 0.08)',
              background: 'rgba(255, 255, 255, 0.04)',
              color: 'var(--text-muted)',
              display: 'inline-flex',
              alignItems: 'center',
              justifyContent: 'center',
              cursor: 'pointer',
              flexShrink: 0,
              transition:
                'background-color 0.15s cubic-bezier(0.22, 1, 0.36, 1), color 0.15s cubic-bezier(0.22, 1, 0.36, 1)',
            }}
          >
            <i className="ti ti-x" style={{ fontSize: 18 }} />
          </button>
        </div>

        {/* Tabs */}
        <div
          role="tablist"
          aria-label="Разделы окна о приложении"
          style={{
            display: 'flex',
            gap: 4,
            padding: '8px 20px 0',
            borderBottom: '1px solid rgba(255, 255, 255, 0.08)',
            background: '#14151b',
          }}
        >
          {(
            [
              { key: 'overview', label: 'О приложении' },
              {
                key: 'changelog',
                label: 'История версий',
                count: changelog.length || undefined,
              },
            ] as Array<{
              key: 'overview' | 'changelog'
              label: string
              count?: number
            }>
          ).map((t) => {
            const active = tab === t.key
            return (
              <button
                key={t.key}
                type="button"
                role="tab"
                aria-selected={active}
                onClick={() => setTab(t.key)}
                style={{
                  display: 'inline-flex',
                  alignItems: 'center',
                  gap: 6,
                  padding: '8px 12px 10px',
                  background: 'none',
                  border: 'none',
                  borderBottom: `2px solid ${active ? 'var(--accent)' : 'transparent'}`,
                  color: active ? 'var(--text-primary)' : 'var(--text-muted)',
                  fontSize: 13.5,
                  fontWeight: 500,
                  cursor: 'pointer',
                  transition:
                    'color 0.15s cubic-bezier(0.22, 1, 0.36, 1), border-color 0.15s cubic-bezier(0.22, 1, 0.36, 1)',
                }}
              >
                <span>{t.label}</span>
                {t.count !== undefined && (
                  <span
                    style={{
                      fontSize: 12,
                      color: 'var(--text-dim)',
                      fontVariantNumeric: 'tabular-nums',
                    }}
                  >
                    {t.count}
                  </span>
                )}
              </button>
            )
          })}
        </div>

        {/* Body */}
        <div
          className="custom-scroll"
          style={{
            padding: '20px 24px 24px',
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
                  lineHeight: 1.6,
                  color: 'var(--text-secondary)',
                }}
              >
                {info?.description ||
                  'Быстрый веб-клиент для отслеживания и просмотра аниме и манги со встроенным плеером, загрузкой серий, уведомлениями об онгоингах и синхронизацией списков.'}
              </p>

              {/* Features List */}
              <div>
                <div
                  style={{
                    fontSize: 12.5,
                    fontWeight: 500,
                    color: 'var(--text-dim)',
                    marginBottom: 8,
                  }}
                >
                  Возможности
                </div>
                <div
                  style={{
                    background: '#17181f',
                    border: '1px solid rgba(255, 255, 255, 0.08)',
                    borderRadius: 12,
                    overflow: 'hidden',
                  }}
                >
                  {features.map((feat, idx) => (
                    <div
                      key={feat}
                      style={{
                        display: 'flex',
                        alignItems: 'flex-start',
                        gap: 10,
                        padding: '12px 16px',
                        borderTop:
                          idx > 0
                            ? '1px solid rgba(255, 255, 255, 0.06)'
                            : 'none',
                        fontSize: 13,
                        lineHeight: 1.5,
                        color: 'var(--text-secondary)',
                      }}
                    >
                      <span
                        aria-hidden="true"
                        style={{
                          width: 4,
                          height: 4,
                          borderRadius: '50%',
                          background: 'var(--text-dim)',
                          marginTop: 8,
                          flexShrink: 0,
                        }}
                      />
                      <span>{renderInlineMarkdown(feat)}</span>
                    </div>
                  ))}
                </div>
              </div>
            </>
          ) : (
            <div style={{ display: 'flex', flexDirection: 'column', gap: 12 }}>
              {changelog.length === 0 ? (
                <div
                  style={{
                    textAlign: 'center',
                    padding: '24px 0',
                    color: 'var(--text-muted)',
                    fontSize: 13,
                  }}
                >
                  История изменений загружается…
                </div>
              ) : (
                changelog.map((rel, idx) => (
                  <div
                    key={`${rel.version}-${idx}`}
                    style={{
                      padding: 16,
                      borderRadius: 12,
                      background: idx === 0 ? '#1b1d26' : '#17181f',
                      border: `1px solid ${
                        idx === 0
                          ? 'rgba(255, 255, 255, 0.12)'
                          : 'rgba(255, 255, 255, 0.07)'
                      }`,
                      boxShadow:
                        idx === 0
                          ? 'inset 0 1px 0 rgba(255, 255, 255, 0.08)'
                          : 'none',
                    }}
                  >
                    <div
                      style={{
                        display: 'flex',
                        alignItems: 'center',
                        justifyContent: 'space-between',
                        gap: 12,
                        marginBottom: 8,
                      }}
                    >
                      <div
                        style={{
                          display: 'flex',
                          alignItems: 'center',
                          gap: 8,
                          minWidth: 0,
                        }}
                      >
                        <span
                          style={{
                            fontSize: 13.5,
                            fontWeight: 600,
                            color: 'var(--text-primary)',
                            fontVariantNumeric: 'tabular-nums',
                          }}
                        >
                          v{rel.version}
                          {rel.title ? ` — ${rel.title}` : ''}
                        </span>
                        {idx === 0 && (
                          <span
                            style={{
                              padding: '2px 6px',
                              borderRadius: 6,
                              background: 'rgba(255, 255, 255, 0.08)',
                              color: 'var(--text-secondary)',
                              fontSize: 11,
                              fontWeight: 500,
                              flexShrink: 0,
                            }}
                          >
                            Текущая
                          </span>
                        )}
                      </div>
                      {rel.date && (
                        <span
                          style={{
                            fontSize: 12,
                            color: 'var(--text-dim)',
                            fontVariantNumeric: 'tabular-nums',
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
                        fontSize: 13,
                        lineHeight: 1.5,
                        color: 'var(--text-secondary)',
                      }}
                    >
                      {rel.changes.map((c, i) => (
                        <li
                          key={i}
                          style={{
                            display: 'flex',
                            alignItems: 'flex-start',
                            gap: 10,
                          }}
                        >
                          <span
                            aria-hidden="true"
                            style={{
                              width: 4,
                              height: 4,
                              borderRadius: '50%',
                              background: 'var(--text-dim)',
                              marginTop: 8,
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
            padding: '12px 20px',
            borderTop: '1px solid rgba(255, 255, 255, 0.08)',
            background: '#14151b',
            display: 'flex',
            alignItems: 'center',
            justifyContent: 'space-between',
            flexWrap: 'wrap',
            gap: 12,
            fontSize: 12,
            color: 'var(--text-dim)',
          }}
        >
          <span>© {new Date().getFullYear()} Shiki MX App · Mxmpx</span>
          <div style={{ display: 'flex', alignItems: 'center', gap: 16 }}>
            <a
              href="https://github.com/mxmpx/shikimxapp"
              target="_blank"
              rel="noreferrer"
              style={{
                color: 'var(--text-muted)',
                textDecoration: 'none',
                display: 'inline-flex',
                alignItems: 'center',
                gap: 6,
                fontWeight: 500,
              }}
            >
              <i className="ti ti-brand-github" style={{ fontSize: 16 }} />
              GitHub
            </a>
            <a
              href="https://shikimori.io"
              target="_blank"
              rel="noreferrer"
              style={{
                color: 'var(--text-muted)',
                textDecoration: 'none',
                fontWeight: 500,
              }}
            >
              Shikimori
            </a>
          </div>
        </div>
      </div>
    </div>,
    document.body
  )
}
