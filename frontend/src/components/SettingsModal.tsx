import React, { useState, useEffect, useRef } from 'react'
import { fetchSettings, saveSettings } from '../api/client'
import {
  applyBackgroundSettings,
  clearLocalBackgroundSettings,
  loadLocalBackgroundSettings,
  persistLocalBackgroundSettings,
  sanitizeBgColor,
  sanitizeBgImage,
} from '../utils/backgroundTheme'

interface SettingsModalProps {
  onClose: () => void
  onOpenAbout: () => void
}

const COLOR_PRESETS = [
  { id: 'default', name: 'По умолчанию', color: '' },
  { id: 'cinema', name: 'Кинозал', color: '#0a0b0f' },
  { id: 'obsidian', name: 'Обсидиан', color: '#101116' },
  { id: 'midnight', name: 'Полночь', color: '#0c101c' },
  { id: 'graphite', name: 'Графит', color: '#14161f' },
  { id: 'charcoal', name: 'Уголь', color: '#121318' },
]

export function SettingsModal({ onClose, onOpenAbout }: SettingsModalProps) {
  const modalRef = useRef<HTMLDivElement>(null)
  const initialLocal = useRef(loadLocalBackgroundSettings())
  const [bgMode, _setBgMode] = useState<'color' | 'image'>(
    initialLocal.current.mode
  )
  const [bgColor, _setBgColor] = useState<string>(initialLocal.current.color)
  const [bgImageUrl, _setBgImageUrl] = useState<string>(
    initialLocal.current.image
  )
  const [saveError, setSaveError] = useState<string | null>(null)
  const userDirtyRef = useRef(false)
  const resettingRef = useRef(false)

  // Escape key handler and focus trap initialization
  useEffect(() => {
    const handleKeyDown = (e: KeyboardEvent) => {
      if (e.key === 'Escape') onClose()
    }
    window.addEventListener('keydown', handleKeyDown)
    modalRef.current?.focus()
    return () => window.removeEventListener('keydown', handleKeyDown)
  }, [onClose])

  // Load settings from the server (only apply if user has not edited locally yet)
  useEffect(() => {
    fetchSettings()
      .then((s) => {
        if (!s || typeof s !== 'object' || userDirtyRef.current) return
        const bg = s.background
        if (bg && typeof bg === 'object') {
          if (bg.mode === 'image') _setBgMode('image')
          else if (bg.mode === 'color') _setBgMode('color')
          if (typeof bg.color === 'string') {
            _setBgColor(sanitizeBgColor(bg.color))
          }
          const safeImage = sanitizeBgImage(bg.image)
          if (safeImage) _setBgImageUrl(safeImage)
        }
      })
      .catch(() => {
        /* оффлайн / гость — используем localStorage */
      })
  }, [])

  // Apply background changes immediately and persist locally unless reset cleared them
  useEffect(() => {
    const next = {
      mode: bgMode,
      color: sanitizeBgColor(bgColor),
      image: sanitizeBgImage(bgImageUrl),
    } as const
    applyBackgroundSettings(next)
    if (resettingRef.current) {
      resettingRef.current = false
      clearLocalBackgroundSettings()
    } else if (userDirtyRef.current) {
      persistLocalBackgroundSettings(next)
    }

    if (!userDirtyRef.current) return
    const timer = setTimeout(() => {
      saveSettings({ background: next })
        .then((ok) => {
          setSaveError(
            ok
              ? null
              : 'Не удалось сохранить настройки на сервере (применено локально)'
          )
        })
        .catch(() => {
          setSaveError(
            'Не удалось сохранить настройки на сервере (применено локально)'
          )
        })
    }, 400)
    return () => clearTimeout(timer)
  }, [bgMode, bgColor, bgImageUrl])

  const setBgMode = (mode: 'color' | 'image') => {
    userDirtyRef.current = true
    _setBgMode(mode)
  }

  const setBgColor = (color: string) => {
    userDirtyRef.current = true
    _setBgColor(color)
  }

  const setBgImageUrl = (url: string) => {
    userDirtyRef.current = true
    _setBgImageUrl(url)
  }

  const handleResetBg = () => {
    userDirtyRef.current = true
    resettingRef.current = true
    _setBgColor('')
    _setBgImageUrl('')
    _setBgMode('color')
    clearLocalBackgroundSettings()
    applyBackgroundSettings({ mode: 'color', color: '', image: '' })
  }

  return (
    <div
      className="modal-overlay"
      role="dialog"
      aria-modal="true"
      aria-labelledby="settings-modal-title"
      ref={modalRef}
      tabIndex={-1}
      style={{
        position: 'fixed',
        inset: 0,
        background: 'rgba(5, 7, 12, 0.82)',
        backdropFilter: 'blur(16px)',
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
          maxWidth: 620,
          background: 'var(--card-bg)',
          border: '1px solid var(--card-border)',
          borderRadius: 16,
          boxShadow: '0 24px 48px rgba(0, 0, 0, 0.65)',
          overflow: 'hidden',
          display: 'flex',
          flexDirection: 'column',
          maxHeight: 'min(90vh, 100dvh)',
        }}
      >
        {/* Header */}
        <div
          style={{
            padding: '20px 24px',
            borderBottom: '1px solid var(--border-subtle)',
            display: 'flex',
            alignItems: 'center',
            justifyContent: 'space-between',
            background: 'var(--modal-bg)',
          }}
        >
          <div style={{ display: 'flex', alignItems: 'center', gap: 12 }}>
            <div
              style={{
                width: 38,
                height: 38,
                borderRadius: 10,
                background: 'var(--sub-bg)',
                border: '1px solid var(--border-subtle)',
                display: 'flex',
                alignItems: 'center',
                justifyContent: 'center',
                color: 'var(--accent)',
                fontSize: 18,
              }}
            >
              <i className="ti ti-settings" />
            </div>
            <div>
              <h3
                id="settings-modal-title"
                style={{
                  fontSize: 17,
                  fontWeight: 700,
                  color: 'var(--text-primary)',
                  margin: 0,
                  letterSpacing: '-0.01em',
                }}
              >
                Настройки
              </h3>
              <div
                style={{ fontSize: 12, color: 'var(--text-dim)', marginTop: 2 }}
              >
                Персонализация внешнего вида и навигации
              </div>
            </div>
          </div>

          <button
            onClick={onClose}
            aria-label="Закрыть настройки"
            className="touch-btn"
            style={{
              width: 44,
              height: 44,
              borderRadius: 10,
              border: '1px solid var(--border-subtle)',
              background: 'var(--subtle-bg)',
              color: 'var(--text-muted)',
              cursor: 'pointer',
              display: 'flex',
              alignItems: 'center',
              justifyContent: 'center',
            }}
          >
            <i className="ti ti-x" />
          </button>
        </div>

        {/* Body */}
        <div
          style={{
            padding: '24px',
            overflowY: 'auto',
            display: 'flex',
            flexDirection: 'column',
            gap: 20,
          }}
        >
          {/* Background customizer */}
          <div
            style={{
              background: 'var(--subtle-bg)',
              border: '1px solid var(--border-subtle)',
              borderRadius: 14,
              padding: '16px',
            }}
          >
            <div
              style={{
                display: 'flex',
                alignItems: 'center',
                justifyContent: 'space-between',
                flexWrap: 'wrap',
                gap: 10,
                marginBottom: 14,
              }}
            >
              <div style={{ display: 'flex', alignItems: 'center', gap: 10 }}>
                <i
                  className="ti ti-palette"
                  style={{ color: 'var(--accent)', fontSize: 18 }}
                />
                <div>
                  <div
                    style={{
                      fontSize: 14,
                      fontWeight: 700,
                      color: 'var(--text-primary)',
                    }}
                  >
                    Фон сайта
                  </div>
                  <div style={{ fontSize: 11.5, color: 'var(--text-dim)' }}>
                    Цветовые оттенки или фото-обои
                  </div>
                </div>
              </div>

              <div
                style={{
                  display: 'flex',
                  gap: 4,
                  background: 'rgba(0,0,0,0.2)',
                  padding: 3,
                  borderRadius: 8,
                }}
              >
                <button
                  onClick={() => setBgMode('color')}
                  style={{
                    padding: '5px 12px',
                    borderRadius: 6,
                    border: 'none',
                    background:
                      bgMode === 'color'
                        ? 'var(--accent-btn-bg)'
                        : 'transparent',
                    color: bgMode === 'color' ? '#ffffff' : 'var(--text-muted)',
                    fontSize: 12,
                    fontWeight: 600,
                    cursor: 'pointer',
                  }}
                >
                  Цвет
                </button>
                <button
                  onClick={() => setBgMode('image')}
                  style={{
                    padding: '5px 12px',
                    borderRadius: 6,
                    border: 'none',
                    background:
                      bgMode === 'image'
                        ? 'var(--accent-btn-bg)'
                        : 'transparent',
                    color: bgMode === 'image' ? '#ffffff' : 'var(--text-muted)',
                    fontSize: 12,
                    fontWeight: 600,
                    cursor: 'pointer',
                  }}
                >
                  Фото
                </button>
              </div>
            </div>

            {bgMode === 'color' ? (
              <div>
                <div
                  style={{
                    display: 'grid',
                    gridTemplateColumns: 'repeat(auto-fit, minmax(80px, 1fr))',
                    gap: 8,
                    marginBottom: 14,
                  }}
                >
                  {COLOR_PRESETS.map((p) => {
                    const isSelected =
                      (!p.color && !bgColor) || bgColor === p.color
                    return (
                      <button
                        key={p.id}
                        onClick={() => setBgColor(p.color)}
                        style={{
                          padding: '8px 4px',
                          borderRadius: 8,
                          border: isSelected
                            ? '2px solid var(--accent)'
                            : '1px solid var(--border-subtle)',
                          background: p.color || 'var(--card-bg)',
                          color: 'var(--text-primary)',
                          fontSize: 11,
                          fontWeight: 600,
                          cursor: 'pointer',
                          display: 'flex',
                          flexDirection: 'column',
                          alignItems: 'center',
                          gap: 4,
                          boxShadow: isSelected
                            ? '0 4px 12px rgba(0, 0, 0, 0.45)'
                            : 'none',
                        }}
                      >
                        {isSelected && (
                          <i
                            className="ti ti-check"
                            style={{ fontSize: 12, color: 'var(--accent)' }}
                          />
                        )}
                        <span>{p.name}</span>
                      </button>
                    )
                  })}
                </div>

                <div
                  style={{
                    display: 'flex',
                    alignItems: 'center',
                    justifyContent: 'space-between',
                  }}
                >
                  <label
                    htmlFor="settings-custom-bgcolor"
                    style={{
                      display: 'flex',
                      alignItems: 'center',
                      gap: 8,
                      cursor: 'pointer',
                      fontSize: 12,
                      color: 'var(--text-muted)',
                    }}
                  >
                    <input
                      id="settings-custom-bgcolor"
                      name="bg_color"
                      aria-label="Выбор цвета фона"
                      type="color"
                      value={bgColor || '#0a0b0f'}
                      onChange={(e) => setBgColor(e.target.value)}
                      style={{
                        width: 28,
                        height: 28,
                        border: 'none',
                        borderRadius: 6,
                        background: 'none',
                        cursor: 'pointer',
                      }}
                    />
                    <span>Свой цвет ({bgColor || 'по умолчанию'})</span>
                  </label>

                  <button
                    type="button"
                    onClick={handleResetBg}
                    style={{
                      background: 'none',
                      border: 'none',
                      color: 'var(--text-dim)',
                      fontSize: 12,
                      cursor: 'pointer',
                      display: 'flex',
                      alignItems: 'center',
                      gap: 4,
                    }}
                  >
                    <i className="ti ti-rotate-clockwise" /> Сбросить
                  </button>
                </div>
              </div>
            ) : (
              <div
                style={{ display: 'flex', flexDirection: 'column', gap: 10 }}
              >
                <label
                  htmlFor="settings-bg-image-url"
                  style={{ display: 'none' }}
                >
                  Ссылка на фоновое изображение
                </label>
                <input
                  id="settings-bg-image-url"
                  name="bg_image_url"
                  aria-label="Ссылка на фоновое изображение"
                  type="url"
                  placeholder="Вставьте ссылку на фоновое изображение (https://...)"
                  value={bgImageUrl}
                  onChange={(e) => setBgImageUrl(e.target.value)}
                  autoComplete="off"
                  autoCorrect="off"
                  autoCapitalize="none"
                  spellCheck={false}
                  style={{
                    width: '100%',
                    height: 38,
                    borderRadius: 8,
                    background: 'var(--input-bg)',
                    border: '1px solid var(--input-border)',
                    color: 'var(--text-primary)',
                    padding: '0 12px',
                    fontSize: 12.5,
                    outline: 'none',
                  }}
                />
                <button
                  onClick={handleResetBg}
                  style={{
                    alignSelf: 'flex-start',
                    background: 'none',
                    border: 'none',
                    color: 'var(--text-dim)',
                    fontSize: 12,
                    cursor: 'pointer',
                    display: 'flex',
                    alignItems: 'center',
                    gap: 4,
                  }}
                >
                  <i className="ti ti-rotate-clockwise" /> Сбросить обои
                </button>
              </div>
            )}
          </div>

          {/* About app link button */}
          <button
            type="button"
            onClick={() => {
              onClose()
              onOpenAbout()
            }}
            aria-label="Открыть подробную информацию о сайте Shiki MX"
            style={{
              background: 'rgba(var(--accent-rgb), 0.08)',
              border: '1px solid rgba(var(--accent-rgb), 0.25)',
              borderRadius: 14,
              padding: '14px 18px',
              display: 'flex',
              alignItems: 'center',
              justifyContent: 'space-between',
              cursor: 'pointer',
              width: '100%',
              textAlign: 'left',
              transition: 'all 0.18s ease',
            }}
            onMouseEnter={(e) =>
              (e.currentTarget.style.background =
                'rgba(var(--accent-rgb), 0.14)')
            }
            onMouseLeave={(e) =>
              (e.currentTarget.style.background =
                'rgba(var(--accent-rgb), 0.08)')
            }
          >
            <div style={{ display: 'flex', alignItems: 'center', gap: 12 }}>
              <i
                className="ti ti-info-circle"
                style={{ color: 'var(--accent)', fontSize: 20 }}
              />
              <div>
                <div
                  style={{
                    fontSize: 13.5,
                    fontWeight: 700,
                    color: 'var(--text-primary)',
                  }}
                >
                  О сайте Shiki MX
                </div>
                <div style={{ fontSize: 11.5, color: 'var(--text-dim)' }}>
                  Версия, возможности и технологический стек
                </div>
              </div>
            </div>
            <i
              className="ti ti-chevron-right"
              style={{ color: 'var(--accent)' }}
            />
          </button>
          {saveError && (
            <div
              role="status"
              style={{
                marginTop: 12,
                padding: '8px 12px',
                borderRadius: 10,
                background: 'rgba(239, 68, 68, 0.1)',
                border: '1px solid rgba(239, 68, 68, 0.25)',
                color: '#fca5a5',
                fontSize: 12,
              }}
            >
              {saveError}
            </div>
          )}
        </div>
      </div>
    </div>
  )
}
