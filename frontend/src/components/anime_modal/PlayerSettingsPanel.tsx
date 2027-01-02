import React, { useEffect, useRef, useState } from 'react'
import { HlsQualitySource } from '../../api/client'
import { Anime4KMode, PLAYBACK_SPEEDS } from '../../utils/playerPreferences'

export type VideoZoomMode = '100' | '110' | '125' | 'cover'

const ANIME4K_OPTIONS: Array<{
  key: Anime4KMode
  label: string
  desc?: string
}> = [
  { key: 'off', label: 'Выкл' },
  { key: 'mode-c', label: 'Лёгкий', desc: 'Чёткость при малой нагрузке' },
  {
    key: 'mode-a',
    label: 'Высокое',
    desc: 'Восстановление контуров и повышение чёткости',
  },
  {
    key: 'mode-aa',
    label: 'Максимальное',
    desc: 'Максимум деталей, требует мощной видеокарты',
  },
]

const VIDEO_ZOOM_OPTIONS: Array<{ key: VideoZoomMode; label: string }> = [
  { key: '100', label: '100% (Обычный)' },
  { key: '110', label: '110%' },
  { key: '125', label: '125%' },
  { key: 'cover', label: 'Заполнить экран' },
]

type SubPage =
  | 'main'
  | 'quality'
  | 'speed'
  | 'zoom'
  | 'anime4k'
  | 'extra'
  | 'hotkeys'
  | 'sleep'

const PLAYER_HOTKEYS: Array<{ label: string; keys: string[] }> = [
  { label: 'Пауза / старт', keys: ['Пробел', 'K'] },
  { label: 'Перемотка ±10 сек', keys: ['←', '→'] },
  { label: 'Громкость', keys: ['↑', '↓'] },
  { label: 'Звук вкл/выкл', keys: ['M'] },
  { label: 'На весь экран', keys: ['F'] },
  { label: 'Режим кинотеатра', keys: ['T'] },
  { label: 'Картинка в картинке', keys: ['P'] },
  { label: 'Скорость', keys: ['<', '>'] },
]

export interface PlayerSettingsPanelProps {
  tvMode: boolean
  sleep?: number
  onSelectSleep?: (value: number) => void
  sources: HlsQualitySource[]
  qualityIdx: number
  onSelectQuality: (idx: number) => void
  speed: number
  onSelectSpeed: (s: number) => void
  fillScreen: boolean
  onToggleFillScreen: () => void
  videoZoom?: VideoZoomMode
  onSelectVideoZoom?: (z: VideoZoomMode) => void
  anime4kMode?: Anime4KMode
  anime4kSupported?: boolean
  onSelectAnime4K?: (mode: Anime4KMode) => void
  autoSkipOpening: boolean
  onToggleAutoSkipOpening: () => void
  autoSkipEnding: boolean
  onToggleAutoSkipEnding: () => void
  autoNext: boolean
  onToggleAutoNext: () => void
  autoFullscreen: boolean
  onToggleAutoFullscreen: () => void
  onToggleTvMode: () => void
  onClose: () => void
}

export const PlayerSettingsPanel: React.FC<PlayerSettingsPanelProps> = ({
  tvMode,
  sleep = 0,
  onSelectSleep,
  sources,
  qualityIdx,
  onSelectQuality,
  speed,
  onSelectSpeed,
  fillScreen,
  onToggleFillScreen,
  videoZoom = fillScreen ? 'cover' : '100',
  onSelectVideoZoom,
  anime4kMode = 'off',
  anime4kSupported = false,
  onSelectAnime4K,
  autoSkipOpening,
  onToggleAutoSkipOpening,
  autoSkipEnding,
  onToggleAutoSkipEnding,
  autoNext,
  onToggleAutoNext,
  autoFullscreen,
  onToggleAutoFullscreen,
  onToggleTvMode,
  onClose,
}) => {
  const [page, setPage] = useState<SubPage>('main')
  const panelRef = useRef<HTMLDivElement>(null)

  const activeQualityLabel = sources[qualityIdx]?.label || 'Авто'
  const speedLabel = speed === 1 ? 'Обычная' : `${speed}×`
  const zoomLabel =
    videoZoom === 'cover'
      ? 'Заполнить'
      : videoZoom === '100'
        ? '100%'
        : `${videoZoom}%`
  const anime4kLabel = !anime4kSupported
    ? 'Недоступно'
    : anime4kMode === 'mode-c'
      ? 'Лёгкий'
      : anime4kMode === 'mode-a'
        ? 'Высокое'
        : anime4kMode === 'mode-aa'
          ? 'Максимальное'
          : 'Выкл'

  // Focus first interactive item when panel or subpage opens (essential for TV D-pad)
  useEffect(() => {
    const root = panelRef.current
    if (!root) return
    const first = root.querySelector<HTMLElement>('button:not([disabled])')
    if (first && tvMode) {
      first.focus()
    }
  }, [tvMode, page])

  const handleKeyDown = (e: React.KeyboardEvent<HTMLDivElement>) => {
    const root = panelRef.current
    if (!root) return

    if (e.key === 'Escape' || (tvMode && e.key === 'ArrowLeft')) {
      e.preventDefault()
      e.stopPropagation()
      if (page !== 'main') {
        setPage('main')
      } else {
        onClose()
      }
      return
    }

    if (e.key === 'ArrowDown' || e.key === 'ArrowUp') {
      const items = Array.from(
        root.querySelectorAll<HTMLElement>('button:not([disabled])')
      )
      if (items.length === 0) return
      e.preventDefault()
      e.stopPropagation()
      const currentIdx = items.indexOf(document.activeElement as HTMLElement)
      const delta = e.key === 'ArrowDown' ? 1 : -1
      const nextIdx =
        currentIdx === -1
          ? 0
          : (currentIdx + delta + items.length) % items.length
      items[nextIdx]?.focus()
      items[nextIdx]?.scrollIntoView({ block: 'nearest' })
    }
  }

  const renderToggleRow = (
    label: string,
    checked: boolean,
    onToggle: () => void,
    desc?: string
  ) => (
    <button
      type="button"
      role="switch"
      aria-checked={checked}
      className={tvMode ? 'sp-tv-item' : 'sp-set-row'}
      onClick={onToggle}
    >
      <span className="sp-set-row-text">
        <span className="sp-set-row-label">{label}</span>
        {desc && <span className="sp-set-row-desc">{desc}</span>}
      </span>
      <span className={`sp-toggle ${checked ? 'on' : ''}`} aria-hidden="true">
        <span className="sp-toggle-knob" />
      </span>
    </button>
  )

  const renderSubHeader = (title: string) => (
    <button
      type="button"
      className={tvMode ? 'sp-tv-back' : 'sp-set-back'}
      onClick={() => setPage('main')}
    >
      <svg viewBox="0 0 24 24" width="16" height="16" fill="currentColor">
        <path d="M15.41 7.41L14 6l-6 6 6 6 1.41-1.41L10.83 12z" />
      </svg>
      <span>{title}</span>
    </button>
  )

  /* ── TV DRAWER MODE ── */
  const sleepOptions = [
    { value: 0, label: 'Выключен' },
    ...[15, 30, 60].map((value) => ({ value, label: `${value} мин` })),
    { value: -1, label: 'До конца серии' },
  ]
  const sleepRow = onSelectSleep && (
    <button
      type="button"
      className={tvMode ? 'sp-tv-item' : 'sp-set-row'}
      onClick={() => setPage('sleep')}
    >
      <span className="sp-set-row-label">Таймер сна</span>
      <span className="sp-set-row-val">
        {sleepOptions.find((option) => option.value === sleep)?.label} ›
      </span>
    </button>
  )
  const sleepPage = (
    <>
      {renderSubHeader('Таймер сна')}
      {sleepOptions.map(({ value, label }) => (
        <button
          key={value}
          type="button"
          className={tvMode ? 'sp-tv-item' : 'sp-popover-item'}
          aria-pressed={value === sleep}
          onClick={() => {
            onSelectSleep?.(value)
            onClose()
          }}
        >
          {label}
          {value === sleep && (
            <span className="sp-check-mark" aria-hidden="true">
              {' '}
              ✓
            </span>
          )}
        </button>
      ))}
    </>
  )

  if (tvMode) {
    return (
      <div
        ref={panelRef}
        className="sp-tv-drawer"
        role="dialog"
        aria-label="Настройки плеера (Режим TV)"
        onClick={(e) => e.stopPropagation()}
        onKeyDown={handleKeyDown}
      >
        <div className="sp-tv-drawer-head">
          <span className="sp-tv-drawer-title">Настройки плеера</span>
          <button
            type="button"
            className="sp-tv-close"
            onClick={onClose}
            aria-label="Закрыть настройки"
          >
            <svg viewBox="0 0 24 24" width="18" height="18" fill="currentColor">
              <path d="M19 6.41L17.59 5 12 10.59 6.41 5 5 6.41 10.59 12 5 17.59 6.41 19 12 13.41 17.59 19 19 17.59 13.41 12z" />
            </svg>
          </button>
        </div>

        <div className="sp-tv-drawer-body custom-scroll">
          {page === 'sleep' ? (
            sleepPage
          ) : page === 'anime4k' && onSelectAnime4K ? (
            <>
              {renderSubHeader('Anime4K (WebGPU)')}
              {ANIME4K_OPTIONS.map((opt) => (
                <button
                  key={opt.key}
                  type="button"
                  className={`sp-tv-item ${opt.key === anime4kMode ? 'active' : ''}`}
                  onClick={() => {
                    onSelectAnime4K(opt.key)
                    setPage('main')
                  }}
                >
                  <span className="sp-set-row-text">
                    <span className="sp-set-row-label">{opt.label}</span>
                    {opt.desc && (
                      <span className="sp-set-row-desc">{opt.desc}</span>
                    )}
                  </span>
                  {opt.key === anime4kMode && (
                    <span className="sp-check-mark" aria-hidden="true">
                      ✓
                    </span>
                  )}
                </button>
              ))}
            </>
          ) : page === 'quality' ? (
            <>
              {renderSubHeader('Качество')}
              {sources.map((src, i) => (
                <button
                  key={src.label}
                  type="button"
                  className={`sp-tv-item ${i === qualityIdx ? 'active' : ''}`}
                  onClick={() => {
                    onSelectQuality(i)
                    setPage('main')
                  }}
                >
                  <span className="sp-set-row-label">{src.label}</span>
                  {i === qualityIdx && (
                    <span className="sp-check-mark" aria-hidden="true">
                      ✓
                    </span>
                  )}
                </button>
              ))}
            </>
          ) : page === 'speed' ? (
            <>
              {renderSubHeader('Скорость')}
              {PLAYBACK_SPEEDS.map((s) => (
                <button
                  key={s}
                  type="button"
                  className={`sp-tv-item ${s === speed ? 'active' : ''}`}
                  onClick={() => {
                    onSelectSpeed(s)
                    setPage('main')
                  }}
                >
                  <span className="sp-set-row-label">
                    {s === 1 ? 'Обычная (1×)' : `${s}×`}
                  </span>
                  {s === speed && (
                    <span className="sp-check-mark" aria-hidden="true">
                      ✓
                    </span>
                  )}
                </button>
              ))}
            </>
          ) : (
            <>
              {sources.length > 0 && (
                <button
                  type="button"
                  className="sp-tv-item"
                  onClick={() => setPage('quality')}
                >
                  <span className="sp-set-row-label">Качество</span>
                  <span className="sp-set-row-val">{activeQualityLabel} ›</span>
                </button>
              )}

              <button
                type="button"
                className="sp-tv-item"
                onClick={() => setPage('speed')}
              >
                <span className="sp-set-row-label">Скорость</span>
                <span className="sp-set-row-val">{speedLabel} ›</span>
              </button>

              {sleepRow}
              <div className="sp-tv-group-label">Картинка</div>
              {onSelectAnime4K && (
                <button
                  type="button"
                  className="sp-tv-item"
                  disabled={!anime4kSupported}
                  onClick={() => setPage('anime4k')}
                >
                  <span className="sp-set-row-label">Anime4K (WebGPU)</span>
                  <span className="sp-set-row-val">
                    {anime4kLabel}
                    {anime4kSupported ? ' ›' : ''}
                  </span>
                </button>
              )}
              {renderToggleRow(
                'Заполнить экран',
                fillScreen,
                onToggleFillScreen
              )}

              <div className="sp-tv-group-label">Опенинг и эндинг</div>
              {renderToggleRow(
                'Пропускать опенинг',
                autoSkipOpening,
                onToggleAutoSkipOpening
              )}
              {renderToggleRow(
                'Пропускать эндинг',
                autoSkipEnding,
                onToggleAutoSkipEnding
              )}

              <div className="sp-tv-group-label">Воспроизведение</div>
              {renderToggleRow(
                'Следующий эпизод сам',
                autoNext,
                onToggleAutoNext
              )}
              {renderToggleRow(
                'Сразу на весь экран',
                autoFullscreen,
                onToggleAutoFullscreen
              )}

              <div className="sp-tv-group-label">Управление</div>
              {renderToggleRow(
                'Режим TV',
                tvMode,
                onToggleTvMode,
                'Крупный интерфейс для пульта'
              )}
            </>
          )}
        </div>
      </div>
    )
  }

  /* ── POINTER POPOVER MODE ── */
  return (
    <div
      ref={panelRef}
      className="sp-popover sp-settings-popover"
      role="dialog"
      aria-label="Настройки плеера"
      onClick={(e) => e.stopPropagation()}
      onKeyDown={handleKeyDown}
    >
      {page === 'main' && (
        <>
          {sources.length > 0 && (
            <button
              type="button"
              className="sp-set-row"
              onClick={() => setPage('quality')}
            >
              <span className="sp-set-row-label">Качество</span>
              <span className="sp-set-row-val">{activeQualityLabel} ›</span>
            </button>
          )}

          <button
            type="button"
            className="sp-set-row"
            onClick={() => setPage('speed')}
          >
            <span className="sp-set-row-label">Скорость</span>
            <span className="sp-set-row-val">{speedLabel} ›</span>
          </button>

          {sleepRow}
          {onSelectVideoZoom && (
            <button
              type="button"
              className="sp-set-row"
              onClick={() => setPage('zoom')}
            >
              <span className="sp-set-row-label">Масштаб</span>
              <span className="sp-set-row-val">{zoomLabel} ›</span>
            </button>
          )}

          {onSelectAnime4K && (
            <button
              type="button"
              className="sp-set-row"
              disabled={!anime4kSupported}
              onClick={() => setPage('anime4k')}
            >
              <span className="sp-set-row-label">Anime4K</span>
              <span className="sp-set-row-val">
                {anime4kLabel}
                {anime4kSupported ? ' ›' : ''}
              </span>
            </button>
          )}

          <button
            type="button"
            className="sp-set-row"
            onClick={() => setPage('extra')}
          >
            <span className="sp-set-row-label">Дополнительно</span>
            <span className="sp-set-row-val">›</span>
          </button>

          <button
            type="button"
            className="sp-set-row"
            onClick={() => setPage('hotkeys')}
          >
            <span className="sp-set-row-label">Горячие клавиши</span>
            <span className="sp-set-row-val">›</span>
          </button>
        </>
      )}

      {page === 'sleep' && sleepPage}
      {page === 'quality' && (
        <>
          {renderSubHeader('Качество')}
          {sources.map((src, i) => (
            <button
              key={src.label}
              type="button"
              className={`sp-popover-item ${i === qualityIdx ? 'active' : ''}`}
              onClick={() => {
                onSelectQuality(i)
                onClose()
              }}
            >
              <span>{src.label}</span>
              {i === qualityIdx && <span aria-hidden="true">✓</span>}
            </button>
          ))}
        </>
      )}

      {page === 'speed' && (
        <>
          {renderSubHeader('Скорость')}
          <div className="sp-set-scroll custom-scroll">
            {PLAYBACK_SPEEDS.map((s) => (
              <button
                key={s}
                type="button"
                className={`sp-popover-item ${s === speed ? 'active' : ''}`}
                onClick={() => {
                  onSelectSpeed(s)
                  onClose()
                }}
              >
                <span>{s === 1 ? 'Обычная (1×)' : `${s}×`}</span>
                {s === speed && <span aria-hidden="true">✓</span>}
              </button>
            ))}
          </div>
        </>
      )}

      {page === 'anime4k' && onSelectAnime4K && (
        <>
          {renderSubHeader('Anime4K (WebGPU)')}
          {ANIME4K_OPTIONS.map((opt) => (
            <button
              key={opt.key}
              type="button"
              className={`sp-popover-item ${opt.key === anime4kMode ? 'active' : ''}`}
              onClick={() => {
                onSelectAnime4K(opt.key)
                onClose()
              }}
            >
              <span className="sp-set-row-text">
                <span>{opt.label}</span>
                {opt.desc && (
                  <span className="sp-set-row-desc">{opt.desc}</span>
                )}
              </span>
              {opt.key === anime4kMode && <span aria-hidden="true">✓</span>}
            </button>
          ))}
        </>
      )}

      {page === 'zoom' && onSelectVideoZoom && (
        <>
          {renderSubHeader('Масштаб')}
          {VIDEO_ZOOM_OPTIONS.map((opt) => (
            <button
              key={opt.key}
              type="button"
              className={`sp-popover-item ${opt.key === videoZoom ? 'active' : ''}`}
              onClick={() => {
                onSelectVideoZoom(opt.key)
                onClose()
              }}
            >
              <span>{opt.label}</span>
              {opt.key === videoZoom && <span aria-hidden="true">✓</span>}
            </button>
          ))}
        </>
      )}

      {page === 'extra' && (
        <>
          {renderSubHeader('Дополнительно')}
          <div className="sp-set-scroll custom-scroll">
            <div className="sp-set-group-label">Картинка</div>
            {renderToggleRow('Заполнить экран', fillScreen, onToggleFillScreen)}

            <div className="sp-set-group-label">Опенинг и эндинг</div>
            {renderToggleRow(
              'Пропускать опенинг',
              autoSkipOpening,
              onToggleAutoSkipOpening
            )}
            {renderToggleRow(
              'Пропускать эндинг',
              autoSkipEnding,
              onToggleAutoSkipEnding
            )}

            <div className="sp-set-group-label">Воспроизведение</div>
            {renderToggleRow(
              'Следующий эпизод сам',
              autoNext,
              onToggleAutoNext
            )}
            {renderToggleRow(
              'Сразу на весь экран',
              autoFullscreen,
              onToggleAutoFullscreen
            )}

            <div className="sp-set-group-label">Управление</div>
            {renderToggleRow('Режим TV', tvMode, onToggleTvMode)}
          </div>
        </>
      )}

      {page === 'hotkeys' && (
        <>
          {renderSubHeader('Горячие клавиши')}
          <div className="sp-hotkeys-list">
            {PLAYER_HOTKEYS.map((item) => (
              <div key={item.label} className="sp-hotkey-row">
                <span className="sp-hotkey-label">{item.label}</span>
                <span className="sp-hotkey-keys">
                  {item.keys.map((k) => (
                    <kbd key={k} className="sp-kbd">
                      {k}
                    </kbd>
                  ))}
                </span>
              </div>
            ))}
          </div>
        </>
      )}
    </div>
  )
}
