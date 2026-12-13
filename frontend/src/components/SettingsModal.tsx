import React, { useEffect, useRef, useState } from 'react'
import { createPortal } from 'react-dom'
import { fetchSettings, saveSettings } from '../api/client'
import { useToast } from '../context/ToastContext'
import { UserProfile } from '../types/anime'
import {
  applyBackgroundSettings,
  clearLocalBackgroundSettings,
  persistLocalBackgroundSettings,
  sanitizeBgColor,
  sanitizeBgImage,
  sanitizeBgImageDim,
} from '../utils/backgroundTheme'
import {
  clearEpisodeProgress,
  clearPreferredDubs,
  getEpisodeProgressCount,
  getPreferredDubCount,
} from '../utils/playerPreferences'
import {
  ACCENT_PRESETS,
  AccentId,
  AllUserSettings,
  CardDensity,
  StartTabId,
  clearLocalContinueWatching,
  clearSeenAlerts,
  getLocalContinueWatchingCount,
  getSeenAlertsCount,
  hydrateSettingsFromServer,
  loadAllUserSettings,
  resetAllUserSettings,
  saveAppearanceSettings,
  saveInterfaceSettings,
  savePlayerSettings,
  serializeSettingsForServer,
} from '../utils/userSettings'

interface SettingsModalProps {
  onClose: () => void
  onOpenAbout: () => void
  onOpenShortcuts?: () => void
  userProfile?: UserProfile | null
}

type SettingsSection = 'appearance' | 'player' | 'interface' | 'data'

const SECTIONS: {
  id: SettingsSection
  label: string
  icon: string
  desc: string
}[] = [
  {
    id: 'appearance',
    label: 'Внешний вид',
    icon: 'ti-palette',
    desc: 'Акцент, фон, плотность сетки и анимации',
  },
  {
    id: 'player',
    label: 'Плеер',
    icon: 'ti-player-play',
    desc: 'Качество, Auto-Next, пропуски OP/ED и Shikimori',
  },
  {
    id: 'interface',
    label: 'Интерфейс',
    icon: 'ti-layout-dashboard',
    desc: 'Стартовый раздел, уведомления и виджеты',
  },
  {
    id: 'data',
    label: 'Данные',
    icon: 'ti-database',
    desc: 'Таймкоды, кэш памяти, экспорт и сброс',
  },
]

const COLOR_PRESETS = [
  { id: 'default', name: 'По умолчанию', color: '' },
  { id: 'cinema', name: 'Кинозал', color: '#0a0b0f' },
  { id: 'obsidian', name: 'Обсидиан', color: '#101116' },
  { id: 'midnight', name: 'Полночь', color: '#0c101c' },
  { id: 'graphite', name: 'Графит', color: '#14161f' },
  { id: 'charcoal', name: 'Уголь', color: '#121318' },
]

const QUALITY_OPTIONS = [
  { value: '', label: 'Авто (лучшее)' },
  { value: '1080p', label: '1080p Full HD' },
  { value: '720p', label: '720p HD' },
  { value: '480p', label: '480p SD' },
  { value: '360p', label: '360p' },
]

const SPEED_OPTIONS = [0.5, 0.75, 1, 1.25, 1.5, 1.75, 2, 2.25, 2.5]

const START_TAB_OPTIONS: { value: StartTabId; label: string }[] = [
  { value: 'profile', label: 'Обзор (главная)' },
  { value: 'catalog-anime', label: 'Каталог аниме' },
  { value: 'rates', label: 'Мои списки' },
  { value: 'calendar', label: 'Календарь онгоингов' },
  { value: 'top100', label: 'Топ-100' },
]

const DENSITY_OPTIONS: { value: CardDensity; label: string; hint: string }[] = [
  { value: 'compact', label: 'Компактная', hint: 'Больше постеров в ряду' },
  { value: 'comfortable', label: 'Обычная', hint: 'Баланс по умолчанию' },
  { value: 'large', label: 'Крупная', hint: 'Увеличенные обложки' },
]

interface SwitchRowProps {
  title: string
  description: string
  checked: boolean
  onChange: (next: boolean) => void
  badge?: string
}

function SwitchRow({
  title,
  description,
  checked,
  onChange,
  badge,
}: SwitchRowProps) {
  return (
    <div className="mx-set-row">
      <div className="mx-set-row-info">
        <div className="mx-set-row-title">
          <span>{title}</span>
          {badge && <span className="mx-set-badge">{badge}</span>}
        </div>
        <div className="mx-set-row-desc">{description}</div>
      </div>
      <button
        type="button"
        role="switch"
        aria-checked={checked}
        aria-label={title}
        className={`mx-switch ${checked ? 'is-on' : ''}`}
        onClick={() => onChange(!checked)}
      >
        <span className="mx-switch-thumb" />
      </button>
    </div>
  )
}

export function SettingsModal({
  onClose,
  onOpenAbout,
  onOpenShortcuts,
  userProfile,
}: SettingsModalProps) {
  const dialogRef = useRef<HTMLDialogElement>(null)
  const fileInputRef = useRef<HTMLInputElement>(null)
  const { showToast } = useToast()

  const [section, setSection] = useState<SettingsSection>('appearance')
  const [settings, setSettings] = useState<AllUserSettings>(() =>
    loadAllUserSettings()
  )
  const [syncState, setSyncState] = useState<
    'idle' | 'saving' | 'saved' | 'local'
  >('idle')
  const [confirmReset, setConfirmReset] = useState(false)
  const [storageStats, setStorageStats] = useState(() => ({
    progress: getEpisodeProgressCount(),
    dubs: getPreferredDubCount(),
    continueWatching: getLocalContinueWatchingCount(),
    seenAlerts: getSeenAlertsCount(),
  }))

  const userDirtyRef = useRef(false)
  const saveTimerRef = useRef<number | null>(null)

  const refreshStats = () => {
    setStorageStats({
      progress: getEpisodeProgressCount(),
      dubs: getPreferredDubCount(),
      continueWatching: getLocalContinueWatchingCount(),
      seenAlerts: getSeenAlertsCount(),
    })
  }

  // Open native modal dialog via showModal() + Safari light-dismiss fallback
  useEffect(() => {
    const dialog = dialogRef.current
    if (!dialog) return
    if (!dialog.open) {
      dialog.showModal()
    }

    const handleNativeClose = () => {
      onClose()
    }
    dialog.addEventListener('close', handleNativeClose)

    let cleanupFallback: (() => void) | undefined
    if (!('closedBy' in HTMLDialogElement.prototype)) {
      let pressedOutside = false
      const isOutside = (e: PointerEvent) => {
        const r = dialog.getBoundingClientRect()
        return (
          e.clientX < r.left ||
          e.clientX > r.right ||
          e.clientY < r.top ||
          e.clientY > r.bottom
        )
      }
      const onPointerDown = (e: PointerEvent) => {
        pressedOutside = isOutside(e)
      }
      const onPointerUp = (e: PointerEvent) => {
        if (pressedOutside && isOutside(e)) {
          dialog.close()
        }
        pressedOutside = false
      }
      dialog.addEventListener('pointerdown', onPointerDown)
      dialog.addEventListener('pointerup', onPointerUp)
      cleanupFallback = () => {
        dialog.removeEventListener('pointerdown', onPointerDown)
        dialog.removeEventListener('pointerup', onPointerUp)
      }
    }

    return () => {
      dialog.removeEventListener('close', handleNativeClose)
      cleanupFallback?.()
      if (saveTimerRef.current) {
        window.clearTimeout(saveTimerRef.current)
      }
    }
  }, [onClose])

  // Hydrate from server once on open (only if user hasn't edited yet)
  useEffect(() => {
    fetchSettings()
      .then((s) => {
        if (!s || typeof s !== 'object' || userDirtyRef.current) return
        const hydrated = hydrateSettingsFromServer(s)
        if (hydrated) {
          setSettings(hydrated)
        }
      })
      .catch(() => {
        // Offline / guest — local settings already active
      })
  }, [])

  const scheduleServerSync = (next: AllUserSettings) => {
    setSyncState('saving')
    if (saveTimerRef.current) {
      window.clearTimeout(saveTimerRef.current)
    }
    saveTimerRef.current = window.setTimeout(() => {
      saveSettings(serializeSettingsForServer(next))
        .then((ok) => {
          setSyncState(ok ? 'saved' : 'local')
        })
        .catch(() => {
          setSyncState('local')
        })
    }, 400)
  }

  const updateBackground = (patch: Partial<AllUserSettings['background']>) => {
    userDirtyRef.current = true
    setSettings((prev) => {
      const nextBg = {
        ...prev.background,
        ...patch,
      }
      const cleanBg = {
        mode: nextBg.mode,
        color: sanitizeBgColor(nextBg.color),
        image: sanitizeBgImage(nextBg.image),
        imageDim: sanitizeBgImageDim(nextBg.imageDim),
      }
      applyBackgroundSettings(cleanBg)
      if (cleanBg.mode === 'color' && !cleanBg.color && !cleanBg.image) {
        clearLocalBackgroundSettings()
      } else {
        persistLocalBackgroundSettings(cleanBg)
      }
      const next: AllUserSettings = { ...prev, background: cleanBg }
      scheduleServerSync(next)
      return next
    })
  }

  const updateAppearance = (patch: Partial<AllUserSettings['appearance']>) => {
    userDirtyRef.current = true
    setSettings((prev) => {
      const nextAppearance = { ...prev.appearance, ...patch }
      saveAppearanceSettings(nextAppearance)
      const next: AllUserSettings = { ...prev, appearance: nextAppearance }
      scheduleServerSync(next)
      return next
    })
  }

  const updatePlayer = (patch: Partial<AllUserSettings['player']>) => {
    userDirtyRef.current = true
    setSettings((prev) => {
      const nextPlayer = { ...prev.player, ...patch }
      savePlayerSettings(nextPlayer)
      const next: AllUserSettings = { ...prev, player: nextPlayer }
      scheduleServerSync(next)
      return next
    })
  }

  const updateInterface = (patch: Partial<AllUserSettings['interface']>) => {
    userDirtyRef.current = true
    setSettings((prev) => {
      const nextInterface = { ...prev.interface, ...patch }
      saveInterfaceSettings(nextInterface)
      const next: AllUserSettings = { ...prev, interface: nextInterface }
      scheduleServerSync(next)
      return next
    })
  }

  const handleResetBackground = () => {
    updateBackground({ mode: 'color', color: '', image: '', imageDim: 45 })
    showToast('Фон сброшен к стандартному', 'info')
  }

  const handleExportSettings = () => {
    const payload = {
      app: 'Shiki MX App',
      exportedAt: new Date().toISOString(),
      settings: serializeSettingsForServer(settings),
    }
    const blob = new Blob([JSON.stringify(payload, null, 2)], {
      type: 'application/json',
    })
    const url = URL.createObjectURL(blob)
    const a = document.createElement('a')
    a.href = url
    a.download = `shikimx-settings-${new Date().toISOString().slice(0, 10)}.json`
    a.click()
    URL.revokeObjectURL(url)
    showToast('Настройки экспортированы в JSON', 'success')
  }

  const handleImportSettings = (e: React.ChangeEvent<HTMLInputElement>) => {
    const file = e.target.files?.[0]
    e.target.value = ''
    if (!file) return
    const reader = new FileReader()
    reader.onload = () => {
      try {
        const parsed = JSON.parse(String(reader.result || '{}'))
        const rawSettings = parsed?.settings || parsed
        const hydrated = hydrateSettingsFromServer(rawSettings)
        if (!hydrated) {
          showToast('Файл не содержит корректных настроек', 'error')
          return
        }
        userDirtyRef.current = true
        setSettings(hydrated)
        scheduleServerSync(hydrated)
        showToast('Настройки успешно импортированы', 'success')
      } catch {
        showToast('Не удалось прочитать JSON-файл настроек', 'error')
      }
    }
    reader.readAsText(file)
  }

  const handleResetAll = () => {
    userDirtyRef.current = true
    const defaults = resetAllUserSettings()
    setSettings(defaults)
    setConfirmReset(false)
    scheduleServerSync(defaults)
    showToast('Все настройки сброшены по умолчанию', 'info')
  }

  const handleCloseClick = () => {
    if (dialogRef.current?.open) {
      dialogRef.current.close()
    } else {
      onClose()
    }
  }

  const handleTabKeyDown = (
    e: React.KeyboardEvent<HTMLButtonElement>,
    idx: number
  ) => {
    if (e.key === 'ArrowDown' || e.key === 'ArrowRight') {
      e.preventDefault()
      const next = SECTIONS[(idx + 1) % SECTIONS.length]
      setSection(next.id)
    } else if (e.key === 'ArrowUp' || e.key === 'ArrowLeft') {
      e.preventDefault()
      const prev = SECTIONS[(idx - 1 + SECTIONS.length) % SECTIONS.length]
      setSection(prev.id)
    }
  }

  const activeSectionMeta =
    SECTIONS.find((s) => s.id === section) || SECTIONS[0]
  const safeBgPreview = sanitizeBgImage(settings.background.image)
  const bgDim = sanitizeBgImageDim(settings.background.imageDim)

  return createPortal(
    <dialog
      ref={dialogRef}
      className="mx-settings-dialog"
      aria-labelledby="settings-modal-title"
      {...({ closedby: 'any' } as Record<string, string>)}
    >
      {/* Top Header */}
      <div className="mx-set-header">
        <div className="mx-set-header-left">
          <div className="mx-set-header-icon" aria-hidden="true">
            <i className="ti ti-settings" />
          </div>
          <div>
            <h1 id="settings-modal-title" className="mx-set-title">
              Настройки
            </h1>
            <div className="mx-set-subtitle">
              {userProfile
                ? `Синхронизация с аккаунтом ${userProfile.nickname}`
                : 'Локальный режим (войдите для облачной синхронизации)'}
            </div>
          </div>
        </div>

        <div className="mx-set-header-right">
          {syncState !== 'idle' && (
            <span
              role="status"
              className={`mx-set-sync-pill is-${syncState}`}
            >
              {syncState === 'saving' && 'Сохранение…'}
              {syncState === 'saved' && 'Сохранено'}
              {syncState === 'local' && 'Сохранено локально'}
            </span>
          )}
          <button
            type="button"
            className="mx-set-close-btn"
            onClick={handleCloseClick}
            aria-label="Закрыть настройки"
            autoFocus
          >
            <i className="ti ti-x" />
          </button>
        </div>
      </div>

      {/* Main 2-column body */}
      <div className="mx-set-layout">
        {/* Left navigation rail */}
        <aside className="mx-set-sidebar">
          <div
            className="mx-set-nav"
            role="tablist"
            aria-label="Разделы настроек"
          >
            {SECTIONS.map((item, idx) => {
              const isActive = item.id === section
              return (
                <button
                  key={item.id}
                  id={`settings-tab-${item.id}`}
                  type="button"
                  role="tab"
                  aria-selected={isActive}
                  aria-controls={`settings-panel-${item.id}`}
                  tabIndex={isActive ? 0 : -1}
                  className={`mx-set-nav-btn ${isActive ? 'active' : ''}`}
                  onClick={() => setSection(item.id)}
                  onKeyDown={(e) => handleTabKeyDown(e, idx)}
                >
                  <i className={`ti ${item.icon}`} aria-hidden="true" />
                  <span>{item.label}</span>
                </button>
              )
            })}
          </div>

          <div className="mx-set-sidebar-footer">
            {onOpenShortcuts && (
              <button
                type="button"
                className="mx-set-quick-link"
                onClick={() => {
                  handleCloseClick()
                  onOpenShortcuts()
                }}
              >
                <i className="ti ti-keyboard" aria-hidden="true" />
                <span>Горячие клавиши</span>
                <kbd className="mx-kbd">?</kbd>
              </button>
            )}
            <button
              type="button"
              className="mx-set-quick-link"
              onClick={() => {
                handleCloseClick()
                onOpenAbout()
              }}
            >
              <i className="ti ti-info-circle" aria-hidden="true" />
              <span>О Shiki MX App</span>
              <i className="ti ti-chevron-right mx-set-chevron" />
            </button>
          </div>
        </aside>

        {/* Right content panel */}
        <div
          id={`settings-panel-${section}`}
          role="tabpanel"
          aria-labelledby={`settings-tab-${section}`}
          className="mx-set-content custom-scroll"
        >
          <div className="mx-set-section-head">
            <h2 className="mx-set-section-title">{activeSectionMeta.label}</h2>
            <p className="mx-set-section-desc">{activeSectionMeta.desc}</p>
          </div>

          {/* ── 1. ВНЕШНИЙ ВИД ── */}
          {section === 'appearance' && (
            <div className="mx-set-stack">
              {/* Accent color */}
              <div className="mx-set-card">
                <div className="mx-set-card-head">
                  <div>
                    <div className="mx-set-card-title">Акцентный цвет</div>
                    <div className="mx-set-card-desc">
                      Подсветка кнопок, активных вкладок и элементов плеера
                    </div>
                  </div>
                </div>
                <div className="mx-set-accent-grid">
                  {ACCENT_PRESETS.map((preset) => {
                    const active = settings.appearance.accent === preset.id
                    return (
                      <button
                        key={preset.id}
                        type="button"
                        aria-pressed={active}
                        className={`mx-set-accent-btn ${active ? 'active' : ''}`}
                        onClick={() =>
                          updateAppearance({ accent: preset.id as AccentId })
                        }
                      >
                        <span
                          className="mx-set-accent-dot"
                          style={{ background: preset.accent }}
                        >
                          {active && <i className="ti ti-check" />}
                        </span>
                        <span>{preset.name}</span>
                      </button>
                    )
                  })}
                </div>
              </div>

              {/* Site Background */}
              <div className="mx-set-card">
                <div className="mx-set-card-head">
                  <div>
                    <div className="mx-set-card-title">Фон сайта</div>
                    <div className="mx-set-card-desc">
                      Тёмные оттенки подложки или собственные фото-обои
                    </div>
                  </div>
                  <div className="mx-set-segmented">
                    <button
                      type="button"
                      className={
                        settings.background.mode === 'color' ? 'active' : ''
                      }
                      onClick={() => updateBackground({ mode: 'color' })}
                    >
                      Цвет
                    </button>
                    <button
                      type="button"
                      className={
                        settings.background.mode === 'image' ? 'active' : ''
                      }
                      onClick={() => updateBackground({ mode: 'image' })}
                    >
                      Фото
                    </button>
                  </div>
                </div>

                {settings.background.mode === 'color' ? (
                  <>
                    <div className="mx-set-bg-grid">
                      {COLOR_PRESETS.map((p) => {
                        const isSelected =
                          (!p.color && !settings.background.color) ||
                          settings.background.color === p.color
                        return (
                          <button
                            key={p.id}
                            type="button"
                            aria-pressed={isSelected}
                            className={`mx-set-bg-swatch ${isSelected ? 'active' : ''}`}
                            style={{
                              background: p.color || '#0a0b0f',
                            }}
                            onClick={() => updateBackground({ color: p.color })}
                          >
                            {isSelected && (
                              <i className="ti ti-check mx-set-swatch-check" />
                            )}
                            <span>{p.name}</span>
                          </button>
                        )
                      })}
                    </div>

                    <div className="mx-set-bg-footer">
                      <label
                        htmlFor="settings-custom-bgcolor"
                        className="mx-set-color-picker"
                      >
                        <input
                          id="settings-custom-bgcolor"
                          type="color"
                          value={settings.background.color || '#0a0b0f'}
                          onChange={(e) =>
                            updateBackground({ color: e.target.value })
                          }
                        />
                        <span>
                          Свой цвет ({settings.background.color || 'по умолчанию'}
                          )
                        </span>
                      </label>

                      <button
                        type="button"
                        className="mx-set-link-btn"
                        onClick={handleResetBackground}
                      >
                        <i className="ti ti-rotate-clockwise" /> Сбросить
                      </button>
                    </div>
                  </>
                ) : (
                  <div className="mx-set-stack-sm">
                    <input
                      id="settings-bg-image-url"
                      type="url"
                      className="mx2-input"
                      aria-label="Ссылка на фоновое изображение"
                      placeholder="https://example.com/wallpaper.jpg"
                      value={settings.background.image}
                      onChange={(e) =>
                        updateBackground({ image: e.target.value })
                      }
                      autoComplete="off"
                      spellCheck={false}
                    />

                    {safeBgPreview && (
                      <div
                        className="mx-set-wallpaper-preview"
                        style={{
                          backgroundImage: `linear-gradient(rgba(8, 9, 14, ${(bgDim / 100).toFixed(2)}), rgba(8, 9, 14, ${(bgDim / 100).toFixed(2)})), url("${safeBgPreview}")`,
                        }}
                      >
                        <span>Предпросмотр обоев</span>
                      </div>
                    )}

                    <div className="mx-set-slider-row">
                      <div className="mx-set-slider-head">
                        <span>Затемнение обоев</span>
                        <span className="mx-set-slider-val">{bgDim}%</span>
                      </div>
                      <input
                        type="range"
                        min={0}
                        max={85}
                        step={5}
                        value={bgDim}
                        aria-label="Затемнение фоновых обоев"
                        className="mx-set-range"
                        onChange={(e) =>
                          updateBackground({ imageDim: Number(e.target.value) })
                        }
                      />
                    </div>

                    <button
                      type="button"
                      className="mx-set-link-btn"
                      onClick={handleResetBackground}
                    >
                      <i className="ti ti-rotate-clockwise" /> Сбросить обои
                    </button>
                  </div>
                )}
              </div>

              {/* Card density & reduced motion */}
              <div className="mx-set-card">
                <div className="mx-set-card-head">
                  <div>
                    <div className="mx-set-card-title">
                      Плотность сетки карточек
                    </div>
                    <div className="mx-set-card-desc">
                      Размер постеров в каталоге, Топ-100 и списках
                    </div>
                  </div>
                </div>
                <div className="mx-set-density-grid">
                  {DENSITY_OPTIONS.map((opt) => {
                    const active = settings.appearance.cardDensity === opt.value
                    return (
                      <button
                        key={opt.value}
                        type="button"
                        aria-pressed={active}
                        className={`mx-set-density-btn ${active ? 'active' : ''}`}
                        onClick={() =>
                          updateAppearance({ cardDensity: opt.value })
                        }
                      >
                        <span className="mx-set-density-label">
                          {opt.label}
                        </span>
                        <span className="mx-set-density-hint">{opt.hint}</span>
                      </button>
                    )
                  })}
                </div>

                <div className="mx-set-divider" />

                <SwitchRow
                  title="Уменьшить анимации"
                  description="Отключает плавные переходы и эффекты появления для более резкого отклика"
                  checked={settings.appearance.reducedMotion}
                  onChange={(v) => updateAppearance({ reducedMotion: v })}
                />
              </div>
            </div>
          )}

          {/* ── 2. ПЛЕЕР SHIKIPLAYER ── */}
          {section === 'player' && (
            <div className="mx-set-stack">
              <div className="mx-set-card">
                <SwitchRow
                  title="Автопереход к следующей серии (Auto-Next)"
                  description="Запускает 5-секундный таймер перехода к следующему эпизоду в конце серии"
                  checked={settings.player.autoNext}
                  onChange={(v) => updatePlayer({ autoNext: v })}
                />

                <div className="mx-set-divider" />

                <SwitchRow
                  title="Авто-отметка просмотренной серии в Shikimori"
                  description="Автоматически увеличивает счётчик серий в списке при просмотре ≥ 85%"
                  badge="OAuth"
                  checked={settings.player.autoMarkWatched}
                  onChange={(v) => updatePlayer({ autoMarkWatched: v })}
                />

                <div className="mx-set-divider" />

                <SwitchRow
                  title="Автопропуск опенинга"
                  description="Мгновенно перематывает вступительную заставку, если доступны таймкоды AniLibria"
                  checked={settings.player.autoSkipOpening}
                  onChange={(v) => updatePlayer({ autoSkipOpening: v })}
                />

                <div className="mx-set-divider" />

                <SwitchRow
                  title="Автопропуск эндинга"
                  description="Автоматически пропускает финальные титры при наличии меток эндинга"
                  checked={settings.player.autoSkipEnding}
                  onChange={(v) => updatePlayer({ autoSkipEnding: v })}
                />

                <div className="mx-set-divider" />

                <SwitchRow
                  title="Режим TV"
                  description="Крупный интерфейс плеера для пульта и дивана: боковая панель настроек и навигация стрелками"
                  checked={settings.player.tvMode}
                  onChange={(v) => updatePlayer({ tvMode: v })}
                />

                <div className="mx-set-divider" />

                <SwitchRow
                  title="Заполнить экран"
                  description="Масштабирует видео на весь кадр без чёрных полос по краям"
                  checked={settings.player.fillScreen}
                  onChange={(v) => updatePlayer({ fillScreen: v })}
                />

                <div className="mx-set-divider" />

                <SwitchRow
                  title="Сразу на весь экран"
                  description="Автоматически разворачивает плеер на весь экран при запуске серии"
                  checked={settings.player.autoFullscreen}
                  onChange={(v) => updatePlayer({ autoFullscreen: v })}
                />
              </div>

              <div className="mx-set-card">
                <div className="mx-set-row">
                  <div className="mx-set-row-info">
                    <div className="mx-set-row-title">
                      Предпочитаемое качество видео
                    </div>
                    <div className="mx-set-row-desc">
                      Выбирается автоматически при запуске новой серии
                    </div>
                  </div>
                  <select
                    aria-label="Предпочитаемое качество видео"
                    className="mx2-input mx-set-select"
                    value={settings.player.preferredQuality}
                    onChange={(e) =>
                      updatePlayer({ preferredQuality: e.target.value })
                    }
                  >
                    {QUALITY_OPTIONS.map((q) => (
                      <option key={q.value || 'auto'} value={q.value}>
                        {q.label}
                      </option>
                    ))}
                  </select>
                </div>

                <div className="mx-set-divider" />

                <div className="mx-set-row">
                  <div className="mx-set-row-info">
                    <div className="mx-set-row-title">
                      Скорость воспроизведения по умолчанию
                    </div>
                    <div className="mx-set-row-desc">
                      Применяется при открытии плеера
                    </div>
                  </div>
                  <div className="mx-set-speed-pills">
                    {SPEED_OPTIONS.map((sp) => (
                      <button
                        key={sp}
                        type="button"
                        aria-pressed={settings.player.defaultSpeed === sp}
                        className={`mx-set-pill ${settings.player.defaultSpeed === sp ? 'active' : ''}`}
                        onClick={() => updatePlayer({ defaultSpeed: sp })}
                      >
                        {sp}×
                      </button>
                    ))}
                  </div>
                </div>

                <div className="mx-set-divider" />

                <div className="mx-set-slider-row">
                  <div className="mx-set-slider-head">
                    <div>
                      <div className="mx-set-row-title">
                        Громкость по умолчанию
                      </div>
                      <div className="mx-set-row-desc">
                        Стартовый уровень звука при открытии серии
                      </div>
                    </div>
                    <span className="mx-set-slider-val">
                      {Math.round(settings.player.defaultVolume * 100)}%
                    </span>
                  </div>
                  <input
                    type="range"
                    min={0}
                    max={100}
                    step={5}
                    value={Math.round(settings.player.defaultVolume * 100)}
                    aria-label="Громкость плеера по умолчанию"
                    className="mx-set-range"
                    onChange={(e) =>
                      updatePlayer({
                        defaultVolume: Number(e.target.value) / 100,
                      })
                    }
                  />
                </div>
              </div>
            </div>
          )}

          {/* ── 3. ИНТЕРФЕЙС И УВЕДОМЛЕНИЯ ── */}
          {section === 'interface' && (
            <div className="mx-set-stack">
              <div className="mx-set-card">
                <div className="mx-set-row">
                  <div className="mx-set-row-info">
                    <div className="mx-set-row-title">Стартовая страница</div>
                    <div className="mx-set-row-desc">
                      Какой раздел открывать при переходе на главную (/)
                    </div>
                  </div>
                  <select
                    aria-label="Стартовая страница"
                    className="mx2-input mx-set-select"
                    value={settings.interface.startTab}
                    onChange={(e) =>
                      updateInterface({
                        startTab: e.target.value as StartTabId,
                      })
                    }
                  >
                    {START_TAB_OPTIONS.map((t) => (
                      <option key={t.value} value={t.value}>
                        {t.label}
                      </option>
                    ))}
                  </select>
                </div>

                <div className="mx-set-divider" />

                <SwitchRow
                  title="Уведомления о новых сериях онгоингов"
                  description="Показывать колокольчик в шапке при выходе новых серий из вашего списка «Смотрю»"
                  checked={settings.interface.episodeAlerts}
                  onChange={(v) => updateInterface({ episodeAlerts: v })}
                />

                <div className="mx-set-divider" />

                <SwitchRow
                  title="Блок «Продолжить просмотр» на главной"
                  description="Отображает последние просмотренные тайтлы в верхней части вкладки Обзор"
                  checked={settings.interface.showContinueWatching}
                  onChange={(v) => updateInterface({ showContinueWatching: v })}
                />
              </div>

              <div className="mx-set-card">
                <div className="mx-set-row">
                  <div className="mx-set-row-info">
                    <div className="mx-set-row-title">
                      Командная палитра и горячие клавиши
                    </div>
                    <div className="mx-set-row-desc">
                      Быстрый поиск по разделам и тайтлам —{' '}
                      <kbd className="mx-kbd">Ctrl</kbd> +{' '}
                      <kbd className="mx-kbd">K</kbd>, шпаргалка —{' '}
                      <kbd className="mx-kbd">?</kbd>
                    </div>
                  </div>
                  {onOpenShortcuts && (
                    <button
                      type="button"
                      className="mx-set-btn-secondary"
                      onClick={() => {
                        handleCloseClick()
                        onOpenShortcuts()
                      }}
                    >
                      Открыть список
                    </button>
                  )}
                </div>
              </div>
            </div>
          )}

          {/* ── 4. ДАННЫЕ И ПАМЯТЬ ── */}
          {section === 'data' && (
            <div className="mx-set-stack">
              <div className="mx-set-card">
                <div className="mx-set-card-head">
                  <div>
                    <div className="mx-set-card-title">
                      Локальная память браузера
                    </div>
                    <div className="mx-set-card-desc">
                      Управление сохранёнными таймкодами, озвучками и историей
                    </div>
                  </div>
                </div>

                <div className="mx-set-storage-list">
                  <div className="mx-set-storage-row">
                    <div>
                      <div className="mx-set-row-title">
                        Таймкоды серий
                        <span className="mx-set-count">
                          {storageStats.progress}
                        </span>
                      </div>
                      <div className="mx-set-row-desc">
                        Точные позиции паузы для продолжения с того же места
                      </div>
                    </div>
                    <button
                      type="button"
                      className="mx-set-btn-ghost"
                      disabled={storageStats.progress === 0}
                      onClick={() => {
                        clearEpisodeProgress()
                        refreshStats()
                        showToast('Таймкоды серий очищены', 'info')
                      }}
                    >
                      Очистить
                    </button>
                  </div>

                  <div className="mx-set-storage-row">
                    <div>
                      <div className="mx-set-row-title">
                        Запомненные озвучки
                        <span className="mx-set-count">
                          {storageStats.dubs}
                        </span>
                      </div>
                      <div className="mx-set-row-desc">
                        Выбранные студии озвучки для отдельных тайтлов
                      </div>
                    </div>
                    <button
                      type="button"
                      className="mx-set-btn-ghost"
                      disabled={storageStats.dubs === 0}
                      onClick={() => {
                        clearPreferredDubs()
                        refreshStats()
                        showToast('Память озвучек очищена', 'info')
                      }}
                    >
                      Очистить
                    </button>
                  </div>

                  <div className="mx-set-storage-row">
                    <div>
                      <div className="mx-set-row-title">
                        Локальное «Продолжить просмотр»
                        <span className="mx-set-count">
                          {storageStats.continueWatching}
                        </span>
                      </div>
                      <div className="mx-set-row-desc">
                        Локальный кэш последних открытых серий
                      </div>
                    </div>
                    <button
                      type="button"
                      className="mx-set-btn-ghost"
                      disabled={storageStats.continueWatching === 0}
                      onClick={() => {
                        clearLocalContinueWatching()
                        refreshStats()
                        showToast('Локальная история просмотров очищена', 'info')
                      }}
                    >
                      Очистить
                    </button>
                  </div>

                  <div className="mx-set-storage-row">
                    <div>
                      <div className="mx-set-row-title">
                        Просмотренные уведомления
                        <span className="mx-set-count">
                          {storageStats.seenAlerts}
                        </span>
                      </div>
                      <div className="mx-set-row-desc">
                        Метки прочитанных новых серий в колокольчике
                      </div>
                    </div>
                    <button
                      type="button"
                      className="mx-set-btn-ghost"
                      disabled={storageStats.seenAlerts === 0}
                      onClick={() => {
                        clearSeenAlerts()
                        refreshStats()
                        showToast('Метки уведомлений сброшены', 'info')
                      }}
                    >
                      Сбросить
                    </button>
                  </div>
                </div>
              </div>

              {/* Backup export/import */}
              <div className="mx-set-card">
                <div className="mx-set-row">
                  <div className="mx-set-row-info">
                    <div className="mx-set-row-title">
                      Резервная копия настроек
                    </div>
                    <div className="mx-set-row-desc">
                      Перенесите оформление и параметры плеера на другое
                      устройство
                    </div>
                  </div>
                  <div className="mx-set-actions-inline">
                    <button
                      type="button"
                      className="mx-set-btn-secondary"
                      onClick={handleExportSettings}
                    >
                      <i className="ti ti-download" /> Экспорт
                    </button>
                    <button
                      type="button"
                      className="mx-set-btn-secondary"
                      onClick={() => fileInputRef.current?.click()}
                    >
                      <i className="ti ti-upload" /> Импорт
                    </button>
                    <input
                      ref={fileInputRef}
                      type="file"
                      accept="application/json,.json"
                      className="sr-only"
                      onChange={handleImportSettings}
                    />
                  </div>
                </div>
              </div>

              {/* Reset all settings */}
              <div className="mx-set-card mx-set-danger-card">
                <div className="mx-set-row">
                  <div className="mx-set-row-info">
                    <div className="mx-set-row-title">
                      Сбросить все настройки
                    </div>
                    <div className="mx-set-row-desc">
                      Вернёт оформление, плеер и интерфейс к заводским
                      значениям (таймкоды и списки Shikimori не затронутся)
                    </div>
                  </div>
                  <div className="mx-set-actions-inline">
                    {confirmReset ? (
                      <>
                        <button
                          type="button"
                          className="mx-set-btn-danger"
                          onClick={handleResetAll}
                        >
                          Подтвердить сброс
                        </button>
                        <button
                          type="button"
                          className="mx-set-btn-ghost"
                          onClick={() => setConfirmReset(false)}
                        >
                          Отмена
                        </button>
                      </>
                    ) : (
                      <button
                        type="button"
                        className="mx-set-btn-danger"
                        onClick={() => setConfirmReset(true)}
                      >
                        <i className="ti ti-refresh" /> Сбросить всё
                      </button>
                    )}
                  </div>
                </div>
              </div>
            </div>
          )}
        </div>
      </div>
    </dialog>,
    document.body
  )
}
