import React, { useEffect } from 'react'
import { createPortal } from 'react-dom'
import { ShikimoriIcon } from './AnimeModalIcons'

interface LoginModalProps {
  open: boolean
  onClose: () => void
}

interface ProviderOption {
  id: string
  name: string
  subtitle: string
  href: string
  accentBg: string
  icon: React.ReactNode
}

const PROVIDERS: ProviderOption[] = [
  {
    id: 'shikimori',
    name: 'Shikimori',
    subtitle: 'Списки, избранное, история и друзья',
    href: '/api/auth/login',
    accentBg: '#ffffff',
    icon: <ShikimoriIcon size={20} color="#111827" />,
  },
  {
    id: 'google',
    name: 'Google',
    subtitle: 'Локальные списки и бэкап в Google Диск',
    href: '/api/auth/google/login',
    accentBg: 'rgba(255, 255, 255, 0.08)',
    icon: (
      <svg width="20" height="20" viewBox="0 0 24 24" aria-hidden="true">
        <path
          fill="#4285F4"
          d="M23.49 12.27c0-.79-.07-1.54-.19-2.27H12v4.51h6.47c-.29 1.48-1.14 2.73-2.4 3.58v3h3.86c2.26-2.09 3.56-5.17 3.56-8.82z"
        />
        <path
          fill="#34A853"
          d="M12 24c3.24 0 5.95-1.08 7.93-2.91l-3.86-3c-1.08.72-2.45 1.16-4.07 1.16-3.13 0-5.78-2.11-6.73-4.96H1.29v3.09C3.26 21.3 7.31 24 12 24z"
        />
        <path
          fill="#FBBC05"
          d="M5.27 14.29c-.25-.72-.38-1.49-.38-2.29s.14-1.57.38-2.29V6.62H1.29C.47 8.24 0 10.06 0 12s.47 3.76 1.29 5.38l3.98-3.09z"
        />
        <path
          fill="#EA4335"
          d="M12 4.75c1.77 0 3.35.61 4.6 1.8l3.42-3.42C17.95 1.19 15.24 0 12 0 7.31 0 3.26 2.7 1.29 6.62l3.98 3.09c.95-2.85 3.6-4.96 6.73-4.96z"
        />
      </svg>
    ),
  },
  {
    id: 'anilist',
    name: 'AniList',
    subtitle: 'Двусторонняя синхронизация списков и избранного',
    href: '/api/auth/anilist/login',
    accentBg: 'rgba(2, 169, 255, 0.14)',
    icon: (
      <svg width="20" height="20" viewBox="0 0 24 24" aria-hidden="true">
        <path
          fill="#02A9FF"
          d="M6.36 2.91 0 21.09h4.69l1.08-3.25h5.27l1.05 3.25h4.67L10.42 2.91H6.36zm.61 11.44 1.44-4.76 1.49 4.76H6.97z"
        />
        <path fill="#38BDF8" d="M14.37 2.91v18.18H24v-3.54h-5.38V2.91h-4.25z" />
      </svg>
    ),
  },
  {
    id: 'mal',
    name: 'MyAnimeList',
    subtitle: 'Двусторонняя синхронизация списков аниме и манги',
    href: '/api/auth/mal/login',
    accentBg: '#2E51A2',
    icon: (
      <span
        aria-hidden="true"
        style={{
          color: '#ffffff',
          fontSize: 10,
          fontWeight: 900,
          letterSpacing: '-0.04em',
          lineHeight: 1,
        }}
      >
        MAL
      </span>
    ),
  },
]

export function LoginModal({ open, onClose }: LoginModalProps) {
  useEffect(() => {
    if (!open) return
    const handleKey = (e: KeyboardEvent) => {
      if (e.key === 'Escape') onClose()
    }
    window.addEventListener('keydown', handleKey)
    return () => window.removeEventListener('keydown', handleKey)
  }, [open, onClose])

  if (!open) return null

  return createPortal(
    <div
      className="modal-overlay"
      role="dialog"
      aria-modal="true"
      aria-labelledby="login-modal-title"
      onClick={(e) => {
        if (e.target === e.currentTarget) onClose()
      }}
      style={{
        position: 'fixed',
        inset: 0,
        zIndex: 1100,
        background: 'rgba(6, 8, 14, 0.72)',
        backdropFilter: 'blur(10px)',
        display: 'flex',
        alignItems: 'center',
        justifyContent: 'center',
        padding: 16,
      }}
    >
      <div
        className="reveal-pop"
        style={{
          width: '100%',
          maxWidth: 420,
          background: 'var(--modal-bg)',
          border: '1px solid var(--card-border)',
          borderRadius: 18,
          boxShadow: '0 24px 64px rgba(0, 0, 0, 0.65)',
          overflow: 'hidden',
        }}
      >
        {/* Header */}
        <div
          style={{
            display: 'flex',
            alignItems: 'center',
            justifyContent: 'space-between',
            padding: '18px 20px 14px',
            borderBottom: '1px solid var(--border-sub)',
          }}
        >
          <div style={{ display: 'flex', alignItems: 'center', gap: 12 }}>
            <img
              src="/static/icons/icon-192.png?v=2"
              alt="Shiki MX"
              width={36}
              height={36}
              style={{ borderRadius: 10, display: 'block', flexShrink: 0 }}
            />
            <div>
              <h2
                id="login-modal-title"
                style={{
                  margin: 0,
                  fontSize: 16.5,
                  fontWeight: 700,
                  color: 'var(--text-primary)',
                  lineHeight: 1.25,
                }}
              >
                Вход в Shiki MX
              </h2>
              <div
                style={{
                  fontSize: 12,
                  color: 'var(--text-dim)',
                  marginTop: 2,
                }}
              >
                Выберите сервис для авторизации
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
              border: '1px solid var(--border-subtle)',
              background: 'rgba(255, 255, 255, 0.04)',
              color: 'var(--text-muted)',
              display: 'flex',
              alignItems: 'center',
              justifyContent: 'center',
              cursor: 'pointer',
              transition: 'background 0.15s ease, color 0.15s ease',
            }}
            onMouseEnter={(e) => {
              e.currentTarget.style.background = 'rgba(255, 255, 255, 0.1)'
              e.currentTarget.style.color = 'var(--text-primary)'
            }}
            onMouseLeave={(e) => {
              e.currentTarget.style.background = 'rgba(255, 255, 255, 0.04)'
              e.currentTarget.style.color = 'var(--text-muted)'
            }}
          >
            <i className="ti ti-x" style={{ fontSize: 16 }} />
          </button>
        </div>

        {/* Provider list */}
        <div
          style={{
            padding: '16px 20px 20px',
            display: 'flex',
            flexDirection: 'column',
            gap: 10,
          }}
        >
          {PROVIDERS.map((p) => (
            <a
              key={p.id}
              href={p.href}
              style={{
                display: 'flex',
                alignItems: 'center',
                gap: 14,
                padding: '12px 14px',
                borderRadius: 12,
                border: '1px solid var(--card-border)',
                background: 'var(--subtle-bg)',
                textDecoration: 'none',
                color: 'var(--text-primary)',
                transition:
                  'background 0.15s ease, border-color 0.15s ease, transform 0.12s ease',
              }}
              onMouseEnter={(e) => {
                e.currentTarget.style.background = 'var(--subtle-hover-bg)'
                e.currentTarget.style.borderColor = 'rgba(255, 255, 255, 0.2)'
              }}
              onMouseLeave={(e) => {
                e.currentTarget.style.background = 'var(--subtle-bg)'
                e.currentTarget.style.borderColor = 'var(--card-border)'
              }}
            >
              <span
                style={{
                  width: 38,
                  height: 38,
                  borderRadius: 10,
                  background: p.accentBg,
                  display: 'flex',
                  alignItems: 'center',
                  justifyContent: 'center',
                  flexShrink: 0,
                }}
              >
                {p.icon}
              </span>
              <span style={{ flex: 1, minWidth: 0 }}>
                <span
                  style={{
                    display: 'block',
                    fontSize: 14,
                    fontWeight: 700,
                    color: 'var(--text-primary)',
                    lineHeight: 1.25,
                  }}
                >
                  Войти через {p.name}
                </span>
                <span
                  style={{
                    display: 'block',
                    fontSize: 11.5,
                    color: 'var(--text-dim)',
                    marginTop: 2,
                    lineHeight: 1.35,
                  }}
                >
                  {p.subtitle}
                </span>
              </span>
              <i
                className="ti ti-chevron-right"
                style={{
                  fontSize: 16,
                  color: 'var(--text-dim)',
                  flexShrink: 0,
                }}
              />
            </a>
          ))}
        </div>
      </div>
    </div>,
    document.body
  )
}
