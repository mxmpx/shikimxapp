import React, { useState, useEffect, useLayoutEffect, useRef } from 'react'
import { UserProfile } from '../../types/anime'
import { LoginModal } from '../LoginModal'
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
}

export function UserMenu({
  userProfile,
  activeTab,
  setActiveTab,
  onOpenAnime,
  onOpenStats,
  onOpenSettings,
}: UserMenuProps) {
  const [userMenuOpen, setUserMenuOpen] = useState(false)
  const [loginMenuOpen, setLoginMenuOpen] = useState(false)
  const userMenuRef = useRef<HTMLDivElement>(null)
  const nameRef = useRef<HTMLSpanElement>(null)

  useLayoutEffect(() => {
    const slot = nameRef.current
    const text = slot?.firstElementChild
    const button = slot?.parentElement
    if (!slot || !text || !button) return

    // The hidden slot stays measurable when the viewport or font changes.
    const measure = () => {
      button.toggleAttribute(
        'data-avatar-only',
        text.getBoundingClientRect().width > slot.getBoundingClientRect().width
      )
    }
    measure()
    const observer = new ResizeObserver(measure)
    observer.observe(slot)
    observer.observe(text)
    return () => observer.disconnect()
  }, [userProfile?.nickname])

  useEffect(() => {
    const handleClickOutside = (e: MouseEvent) => {
      if (
        userMenuRef.current &&
        !userMenuRef.current.contains(e.target as Node)
      ) {
        setUserMenuOpen(false)
      }
    }
    const handleKeyDown = (e: KeyboardEvent) => {
      if (e.key === 'Escape') {
        if (userMenuRef.current?.contains(document.activeElement)) {
          userMenuRef.current.querySelector('button')?.focus()
        }
        setUserMenuOpen(false)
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
          width: 44,
          height: 44,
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
            className="mx-profile-trigger"
            title={userProfile.nickname}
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
              ref={nameRef}
              className="desktop-only mx-profile-name"
              style={{ fontSize: 13, fontWeight: 600 }}
            >
              <span>{userProfile.nickname}</span>
            </span>
            <i
              className="ti ti-caret-down desktop-only"
              style={{ fontSize: 12, opacity: 0.6 }}
            />
          </button>

          {userMenuOpen && (
            <div
              className="reveal-pop mx-header-menu"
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
                  style={{
                    width: 34,
                    height: 34,
                    borderRadius: '50%',
                    flexShrink: 0,
                    objectFit: 'cover',
                  }}
                />
                <div style={{ minWidth: 0, overflowWrap: 'anywhere' }}>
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
                  setActiveTab('rates')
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
                  className="ti ti-list-check"
                  style={{ color: 'var(--accent)' }}
                />
                <span>Мои списки</span>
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
                <i className="ti ti-heart" style={{ color: 'var(--danger)' }} />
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
                <i
                  className="ti ti-history"
                  style={{ color: 'var(--warning)' }}
                />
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
                <i
                  className="ti ti-chart-bar"
                  style={{ color: 'var(--success)' }}
                />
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
                  color: 'var(--danger)',
                  fontSize: 12.5,
                  fontWeight: 600,
                  cursor: 'pointer',
                  textAlign: 'left',
                  width: '100%',
                  transition: 'background 0.15s ease',
                }}
                onMouseEnter={(e) =>
                  (e.currentTarget.style.background =
                    'rgba(var(--danger-rgb), 0.12)')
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
          <div style={{ position: 'relative' }}>
            <button
              type="button"
              onClick={() => setLoginMenuOpen(true)}
              aria-haspopup="dialog"
              style={{
                minHeight: 44,
                padding: '0 16px',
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
            </button>

            <LoginModal
              open={loginMenuOpen}
              onClose={() => setLoginMenuOpen(false)}
            />
          </div>
        </div>
      )}
    </div>
  )
}
