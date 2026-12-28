import React, { useState, useEffect, useRef } from 'react'
import { UserProfile } from '../../types/anime'
import { TabKey } from './NavigationTabs'
import { DownloadManagerButton } from './DownloadManagerButton'
import { NotificationsButton } from './NotificationsButton'

interface UserMenuProps {
  userProfile: UserProfile | null
  activeTab: TabKey
  setActiveTab: (tab: TabKey) => void
  onOpenAnime: (id: number) => void
  onOpenStats: () => void
  onOpenSettings: () => void
  onOpenAbout: () => void
  onOpenRatesWithType: (type: 'Anime' | 'Manga') => void
}

export function UserMenu({
  userProfile,
  activeTab,
  setActiveTab,
  onOpenAnime,
  onOpenStats,
  onOpenSettings,
  onOpenAbout,
  onOpenRatesWithType,
}: UserMenuProps) {
  const [userMenuOpen, setUserMenuOpen] = useState(false)
  const [loginMenuOpen, setLoginMenuOpen] = useState(false)
  const userMenuRef = useRef<HTMLDivElement>(null)
  const loginMenuRef = useRef<HTMLDivElement>(null)

  useEffect(() => {
    const handleClickOutside = (e: MouseEvent) => {
      if (
        userMenuRef.current &&
        !userMenuRef.current.contains(e.target as Node)
      ) {
        setUserMenuOpen(false)
      }
      if (
        loginMenuRef.current &&
        !loginMenuRef.current.contains(e.target as Node)
      ) {
        setLoginMenuOpen(false)
      }
    }
    const handleKeyDown = (e: KeyboardEvent) => {
      if (e.key === 'Escape') {
        setUserMenuOpen(false)
        setLoginMenuOpen(false)
      }
    }
    document.addEventListener('mousedown', handleClickOutside)
    window.addEventListener('keydown', handleKeyDown)
    return () => {
      document.removeEventListener('mousedown', handleClickOutside)
      window.removeEventListener('keydown', handleKeyDown)
    }
  }, [])

  return (
    <div style={{ display: 'flex', alignItems: 'center', gap: 10 }}>
      {/* Notifications Bell (new ongoing episodes) */}
      <NotificationsButton
        userProfile={userProfile}
        onOpenAnime={onOpenAnime}
      />

      {/* Download Manager button */}
      <DownloadManagerButton />

      {/* Forum button (desktop only, accessible via BottomNav on mobile) */}
      <button
        onClick={() => setActiveTab('forum')}
        className="desktop-only"
        aria-label="Форум и обсуждения"
        style={{
          width: 34,
          height: 34,
          borderRadius: 9,
          background: 'var(--input-bg)',
          border: '1px solid var(--input-border)',
          color: activeTab === 'forum' ? 'var(--accent)' : 'var(--text-muted)',
          cursor: 'pointer',
          display: 'flex',
          alignItems: 'center',
          justifyContent: 'center',
          fontSize: 15,
          transition:
            'background-color 0.16s ease, border-color 0.16s ease, color 0.16s ease, opacity 0.16s ease',
        }}
        title="Форум и обсуждения"
      >
        <i className="ti ti-messages" />
      </button>

      {/* Profile Menu Dropdown */}
      {userProfile ? (
        <div ref={userMenuRef} style={{ position: 'relative' }}>
          <button
            onClick={() => setUserMenuOpen((prev) => !prev)}
            aria-expanded={userMenuOpen}
            aria-label="Меню профиля пользователя"
            style={{
              display: 'flex',
              alignItems: 'center',
              gap: 8,
              background: 'var(--subtle-bg)',
              border: '1px solid var(--card-border)',
              borderRadius: 20,
              padding: '4px 10px 4px 4px',
              cursor: 'pointer',
              color: 'var(--text-primary)',
            }}
          >
            <img
              src={userProfile.avatar}
              alt={userProfile.nickname}
              loading="eager"
              decoding="async"
              style={{
                width: 28,
                height: 28,
                borderRadius: '50%',
                objectFit: 'cover',
                border: '1px solid var(--accent)',
              }}
            />
            <span
              className="desktop-only"
              style={{ fontSize: 13, fontWeight: 600 }}
            >
              {userProfile.nickname}
            </span>
            <i
              className="ti ti-caret-down desktop-only"
              style={{ fontSize: 12, opacity: 0.6 }}
            />
          </button>

          {userMenuOpen && (
            <div
              className="reveal-pop"
              style={{
                position: 'absolute',
                top: 'calc(100% + 8px)',
                right: 0,
                width: 220,
                background: 'var(--modal-bg)',
                backdropFilter: 'blur(24px)',
                border: '1px solid rgba(255, 255, 255, 0.08)',
                borderRadius: 12,
                boxShadow: '0 16px 40px rgba(0, 0, 0, 0.65)',
                padding: '6px',
                zIndex: 100,
                display: 'flex',
                flexDirection: 'column',
                gap: 2,
              }}
            >
              {/* User info banner */}
              <div
                style={{
                  padding: '8px 10px',
                  borderBottom: '1px solid var(--border-sub)',
                  display: 'flex',
                  alignItems: 'center',
                  gap: 10,
                }}
              >
                <img
                  src={userProfile.avatar}
                  alt={userProfile.nickname}
                  loading="lazy"
                  decoding="async"
                  style={{ width: 34, height: 34, borderRadius: '50%' }}
                />
                <div>
                  <div
                    style={{
                      fontSize: 13,
                      fontWeight: 700,
                      color: 'var(--text-primary)',
                    }}
                  >
                    {userProfile.nickname}
                  </div>
                  <div style={{ fontSize: 11, color: 'var(--text-dim)' }}>
                    {userProfile.auth_provider === 'google'
                      ? userProfile.email || 'Google аккаунт'
                      : userProfile.auth_provider === 'anilist'
                        ? `AniList · ID: ${userProfile.id}`
                        : userProfile.auth_provider === 'mal'
                          ? `MyAnimeList · ID: ${userProfile.id}`
                          : `ID: ${userProfile.id}`}
                  </div>
                </div>
              </div>

              <div
                style={{
                  height: 1,
                  background: 'var(--border-sub)',
                  margin: '4px 6px',
                }}
              />

              {/* Lists & Favourites */}
              <button
                onClick={() => {
                  onOpenRatesWithType('Anime')
                  setUserMenuOpen(false)
                }}
                style={{
                  display: 'flex',
                  alignItems: 'center',
                  gap: 10,
                  padding: '8px 10px',
                  borderRadius: 8,
                  border: 'none',
                  background: 'transparent',
                  color: 'var(--text-primary)',
                  fontSize: 12.5,
                  fontWeight: 600,
                  cursor: 'pointer',
                  textAlign: 'left',
                }}
                onMouseEnter={(e) =>
                  (e.currentTarget.style.background = 'var(--subtle-hover-bg)')
                }
                onMouseLeave={(e) =>
                  (e.currentTarget.style.background = 'transparent')
                }
              >
                <i className="ti ti-movie" style={{ color: 'var(--accent)' }} />
                <span>Список аниме</span>
              </button>

              <button
                onClick={() => {
                  onOpenRatesWithType('Manga')
                  setUserMenuOpen(false)
                }}
                style={{
                  display: 'flex',
                  alignItems: 'center',
                  gap: 10,
                  padding: '8px 10px',
                  borderRadius: 8,
                  border: 'none',
                  background: 'transparent',
                  color: 'var(--text-primary)',
                  fontSize: 12.5,
                  fontWeight: 600,
                  cursor: 'pointer',
                  textAlign: 'left',
                }}
                onMouseEnter={(e) =>
                  (e.currentTarget.style.background = 'var(--subtle-hover-bg)')
                }
                onMouseLeave={(e) =>
                  (e.currentTarget.style.background = 'transparent')
                }
              >
                <i
                  className="ti ti-book-2"
                  style={{ color: 'var(--accent)' }}
                />
                <span>Список манги</span>
              </button>

              <button
                onClick={() => {
                  setActiveTab('favourites')
                  setUserMenuOpen(false)
                }}
                style={{
                  display: 'flex',
                  alignItems: 'center',
                  gap: 10,
                  padding: '8px 10px',
                  borderRadius: 8,
                  border: 'none',
                  background: 'transparent',
                  color: 'var(--text-primary)',
                  fontSize: 12.5,
                  fontWeight: 600,
                  cursor: 'pointer',
                  textAlign: 'left',
                }}
                onMouseEnter={(e) =>
                  (e.currentTarget.style.background = 'var(--subtle-hover-bg)')
                }
                onMouseLeave={(e) =>
                  (e.currentTarget.style.background = 'transparent')
                }
              >
                <i className="ti ti-heart" style={{ color: '#f87171' }} />
                <span>Избранное</span>
              </button>

              {(!userProfile.auth_provider ||
                userProfile.auth_provider === 'shikimori') && (
                <button
                  onClick={() => {
                    setActiveTab('friends')
                    setUserMenuOpen(false)
                  }}
                  style={{
                    display: 'flex',
                    alignItems: 'center',
                    gap: 10,
                    padding: '8px 10px',
                    borderRadius: 8,
                    border: 'none',
                    background: 'transparent',
                    color: 'var(--text-primary)',
                    fontSize: 12.5,
                    fontWeight: 600,
                    cursor: 'pointer',
                    textAlign: 'left',
                  }}
                  onMouseEnter={(e) =>
                    (e.currentTarget.style.background =
                      'var(--subtle-hover-bg)')
                  }
                  onMouseLeave={(e) =>
                    (e.currentTarget.style.background = 'transparent')
                  }
                >
                  <i className="ti ti-users" style={{ color: '#38bdf8' }} />
                  <span>Друзья</span>
                </button>
              )}

              <button
                onClick={() => {
                  setActiveTab('history')
                  setUserMenuOpen(false)
                }}
                style={{
                  display: 'flex',
                  alignItems: 'center',
                  gap: 10,
                  padding: '8px 10px',
                  borderRadius: 8,
                  border: 'none',
                  background: 'transparent',
                  color: 'var(--text-primary)',
                  fontSize: 12.5,
                  fontWeight: 600,
                  cursor: 'pointer',
                  textAlign: 'left',
                }}
                onMouseEnter={(e) =>
                  (e.currentTarget.style.background = 'var(--subtle-hover-bg)')
                }
                onMouseLeave={(e) =>
                  (e.currentTarget.style.background = 'transparent')
                }
              >
                <i className="ti ti-history" style={{ color: '#fbbf24' }} />
                <span>История</span>
              </button>

              <button
                onClick={() => {
                  setUserMenuOpen(false)
                  onOpenStats()
                }}
                style={{
                  display: 'flex',
                  alignItems: 'center',
                  gap: 10,
                  padding: '8px 10px',
                  borderRadius: 8,
                  border: 'none',
                  background: 'transparent',
                  color: 'var(--text-primary)',
                  fontSize: 12.5,
                  fontWeight: 600,
                  cursor: 'pointer',
                  textAlign: 'left',
                }}
                onMouseEnter={(e) =>
                  (e.currentTarget.style.background = 'var(--subtle-hover-bg)')
                }
                onMouseLeave={(e) =>
                  (e.currentTarget.style.background = 'transparent')
                }
              >
                <i className="ti ti-chart-bar" style={{ color: '#4ade80' }} />
                <span>Статистика</span>
              </button>

              <div
                style={{
                  height: 1,
                  background: 'var(--border-sub)',
                  margin: '4px 6px',
                }}
              />

              {/* Settings & About */}
              <button
                onClick={() => {
                  setUserMenuOpen(false)
                  onOpenSettings()
                }}
                style={{
                  display: 'flex',
                  alignItems: 'center',
                  gap: 10,
                  padding: '8px 10px',
                  borderRadius: 8,
                  border: 'none',
                  background: 'transparent',
                  color: 'var(--text-primary)',
                  fontSize: 12.5,
                  fontWeight: 600,
                  cursor: 'pointer',
                  textAlign: 'left',
                }}
                onMouseEnter={(e) =>
                  (e.currentTarget.style.background = 'var(--subtle-hover-bg)')
                }
                onMouseLeave={(e) =>
                  (e.currentTarget.style.background = 'transparent')
                }
              >
                <i className="ti ti-settings" />
                <span>Настройки</span>
              </button>

              <button
                onClick={() => {
                  setUserMenuOpen(false)
                  onOpenAbout()
                }}
                style={{
                  display: 'flex',
                  alignItems: 'center',
                  gap: 10,
                  padding: '8px 10px',
                  borderRadius: 8,
                  border: 'none',
                  background: 'transparent',
                  color: 'var(--text-primary)',
                  fontSize: 12.5,
                  fontWeight: 600,
                  cursor: 'pointer',
                  textAlign: 'left',
                }}
                onMouseEnter={(e) =>
                  (e.currentTarget.style.background = 'var(--subtle-hover-bg)')
                }
                onMouseLeave={(e) =>
                  (e.currentTarget.style.background = 'transparent')
                }
              >
                <i className="ti ti-info-circle" />
                <span>О сайте</span>
              </button>

              <div
                style={{
                  height: 1,
                  background: 'var(--border-sub)',
                  margin: '4px 6px',
                }}
              />

              {/* Logout */}
              <button
                type="button"
                onClick={async () => {
                  setUserMenuOpen(false)
                  try {
                    await fetch('/api/auth/logout', {
                      method: 'POST',
                      headers: { 'X-Requested-With': 'XMLHttpRequest' },
                    })
                  } catch {
                    // ignore network error and reload
                  }
                  window.location.href = '/'
                }}
                style={{
                  display: 'flex',
                  alignItems: 'center',
                  gap: 10,
                  padding: '8px 10px',
                  borderRadius: 8,
                  border: 'none',
                  background: 'transparent',
                  color: '#f87171',
                  fontSize: 12.5,
                  fontWeight: 600,
                  cursor: 'pointer',
                  textAlign: 'left',
                  width: '100%',
                  transition: 'background 0.15s ease',
                }}
                onMouseEnter={(e) =>
                  (e.currentTarget.style.background = 'rgba(239, 68, 68, 0.12)')
                }
                onMouseLeave={(e) =>
                  (e.currentTarget.style.background = 'transparent')
                }
              >
                <i className="ti ti-logout" />
                <span>Выйти из аккаунта</span>
              </button>
            </div>
          )}
        </div>
      ) : (
        <div style={{ display: 'flex', alignItems: 'center', gap: 8 }}>
          <button
            type="button"
            className="desktop-only"
            onClick={onOpenSettings}
            aria-label="Настройки"
            title="Настройки"
            style={{
              width: 44,
              height: 44,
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
              e.currentTarget.style.background = 'rgba(255, 255, 255, 0.08)'
              e.currentTarget.style.color = 'var(--text-primary)'
            }}
            onMouseLeave={(e) => {
              e.currentTarget.style.background = 'rgba(255, 255, 255, 0.04)'
              e.currentTarget.style.color = 'var(--text-muted)'
            }}
          >
            <i className="ti ti-settings" style={{ fontSize: 18 }} />
          </button>
          <div ref={loginMenuRef} style={{ position: 'relative' }}>
            <button
              type="button"
              onClick={() => setLoginMenuOpen((prev) => !prev)}
              aria-expanded={loginMenuOpen}
              aria-haspopup="menu"
              style={{
                minHeight: 44,
                padding: '0 14px',
                borderRadius: 8,
                border: 'none',
                background: '#ffffff',
                color: '#0a0b0f',
                fontSize: 13,
                fontWeight: 600,
                cursor: 'pointer',
                display: 'flex',
                alignItems: 'center',
                gap: 6,
                transition: 'opacity 0.15s ease',
              }}
              onMouseEnter={(e) => (e.currentTarget.style.opacity = '0.9')}
              onMouseLeave={(e) => (e.currentTarget.style.opacity = '1')}
            >
              <i className="ti ti-login" />
              <span>Войти</span>
              <i
                className="ti ti-caret-down"
                style={{ fontSize: 11, opacity: 0.7 }}
              />
            </button>

            {loginMenuOpen && (
              <div
                className="reveal-pop"
                role="menu"
                style={{
                  position: 'absolute',
                  top: 'calc(100% + 8px)',
                  right: 0,
                  width: 230,
                  background: 'var(--modal-bg)',
                  backdropFilter: 'blur(24px)',
                  border: '1px solid rgba(255, 255, 255, 0.1)',
                  borderRadius: 12,
                  boxShadow: '0 16px 40px rgba(0, 0, 0, 0.65)',
                  padding: 6,
                  zIndex: 120,
                  display: 'flex',
                  flexDirection: 'column',
                  gap: 4,
                }}
              >
                <a
                  href="/api/auth/login"
                  role="menuitem"
                  style={{
                    display: 'flex',
                    alignItems: 'center',
                    gap: 10,
                    padding: '10px 12px',
                    borderRadius: 8,
                    textDecoration: 'none',
                    color: 'var(--text-primary)',
                    fontSize: 13,
                    fontWeight: 600,
                    background: 'transparent',
                  }}
                  onMouseEnter={(e) =>
                    (e.currentTarget.style.background =
                      'var(--subtle-hover-bg)')
                  }
                  onMouseLeave={(e) =>
                    (e.currentTarget.style.background = 'transparent')
                  }
                >
                  <i
                    className="ti ti-brand-shikimori"
                    style={{ fontSize: 16, color: 'var(--accent)' }}
                  />
                  <span>Войти через Shikimori</span>
                </a>
                <a
                  href="/api/auth/google/login"
                  role="menuitem"
                  style={{
                    display: 'flex',
                    alignItems: 'center',
                    gap: 10,
                    padding: '10px 12px',
                    borderRadius: 8,
                    textDecoration: 'none',
                    color: 'var(--text-primary)',
                    fontSize: 13,
                    fontWeight: 600,
                    background: 'transparent',
                  }}
                  onMouseEnter={(e) =>
                    (e.currentTarget.style.background =
                      'var(--subtle-hover-bg)')
                  }
                  onMouseLeave={(e) =>
                    (e.currentTarget.style.background = 'transparent')
                  }
                >
                  <svg
                    width="16"
                    height="16"
                    viewBox="0 0 24 24"
                    aria-hidden="true"
                  >
                    <path
                      fill="#EA4335"
                      d="M12 10.2v3.9h5.4c-.2 1.3-1.5 3.8-5.4 3.8-3.3 0-6-2.7-6-6s2.7-6 6-6c1.9 0 3.1.8 3.8 1.5l2.6-2.5C16.7 3.3 14.6 2.4 12 2.4 6.7 2.4 2.4 6.7 2.4 12s4.3 9.6 9.6 9.6c5.5 0 9.2-3.9 9.2-9.4 0-.6-.1-1.1-.2-1.6H12z"
                    />
                  </svg>
                  <span>Войти через Google</span>
                </a>
                <a
                  href="/api/auth/anilist/login"
                  role="menuitem"
                  style={{
                    display: 'flex',
                    alignItems: 'center',
                    gap: 10,
                    padding: '10px 12px',
                    borderRadius: 8,
                    textDecoration: 'none',
                    color: 'var(--text-primary)',
                    fontSize: 13,
                    fontWeight: 600,
                    background: 'transparent',
                  }}
                  onMouseEnter={(e) =>
                    (e.currentTarget.style.background =
                      'var(--subtle-hover-bg)')
                  }
                  onMouseLeave={(e) =>
                    (e.currentTarget.style.background = 'transparent')
                  }
                >
                  <svg
                    width="16"
                    height="16"
                    viewBox="0 0 24 24"
                    aria-hidden="true"
                  >
                    <path
                      fill="#02A9FF"
                      d="M6.36 2.91 0 21.09h4.69l1.08-3.25h5.27l1.05 3.25h4.67L10.42 2.91H6.36zm.61 11.44 1.44-4.76 1.49 4.76H6.97z"
                    />
                    <path
                      fill="#38BDF8"
                      d="M14.37 2.91v18.18H24v-3.54h-5.38V2.91h-4.25z"
                    />
                  </svg>
                  <span>Войти через AniList</span>
                </a>
                <a
                  href="/api/auth/mal/login"
                  role="menuitem"
                  style={{
                    display: 'flex',
                    alignItems: 'center',
                    gap: 10,
                    padding: '10px 12px',
                    borderRadius: 8,
                    textDecoration: 'none',
                    color: 'var(--text-primary)',
                    fontSize: 13,
                    fontWeight: 600,
                    background: 'transparent',
                  }}
                  onMouseEnter={(e) =>
                    (e.currentTarget.style.background =
                      'var(--subtle-hover-bg)')
                  }
                  onMouseLeave={(e) =>
                    (e.currentTarget.style.background = 'transparent')
                  }
                >
                  <span
                    aria-hidden="true"
                    style={{
                      display: 'inline-flex',
                      alignItems: 'center',
                      justifyContent: 'center',
                      width: 18,
                      height: 16,
                      borderRadius: 4,
                      background: '#2E51A2',
                      color: '#fff',
                      fontSize: 8,
                      fontWeight: 800,
                      letterSpacing: '-0.03em',
                      flexShrink: 0,
                    }}
                  >
                    MAL
                  </span>
                  <span>Войти через MAL</span>
                </a>
              </div>
            )}
          </div>
        </div>
      )}
    </div>
  )
}
