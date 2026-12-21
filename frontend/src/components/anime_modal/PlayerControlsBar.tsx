import { device } from '../../utils/device'
import React from 'react'
import { HlsEpisode, HlsQualitySource } from '../../api/client'
import {
  PlayerSettingsPanel,
  PlayerSettingsPanelProps,
} from './PlayerSettingsPanel'

function Preview({ url, time }: { url: string; time: number }) {
  const ref = React.useRef<HTMLVideoElement>(null)
  React.useEffect(() => {
    const timer = setTimeout(() => {
      if (ref.current) ref.current.currentTime = time
    }, 140)
    return () => clearTimeout(timer)
  }, [url, time])
  return (
    <video
      ref={ref}
      style={{ display: 'block', width: 132, aspectRatio: '16/9' }}
      muted
      playsInline
      preload="metadata"
      src={url}
    />
  )
}
export function formatTime(sec: number): string {
  if (!Number.isFinite(sec) || sec < 0) return '0:00'
  const total = Math.floor(sec)
  const h = Math.floor(total / 3600)
  const m = Math.floor((total % 3600) / 60)
  const s = total % 60
  const pad = (n: number) => String(n).padStart(2, '0')
  return h > 0 ? `${h}:${pad(m)}:${pad(s)}` : `${m}:${pad(s)}`
}

export type PlayerOpenMenu = 'settings' | 'download' | 'episodes' | null

interface PlayerControlsBarProps {
  episode: HlsEpisode | null
  sources: HlsQualitySource[]
  qualityIdx: number
  isPlaying: boolean
  currentTime: number
  duration: number
  progressPct: number
  bufferedPct: number
  op?: { start?: number | null; stop?: number | null } | null
  ed?: { start?: number | null; stop?: number | null } | null
  hoverTime: { x: number; time: number } | null
  setHoverTime: (val: { x: number; time: number } | null) => void
  handleProgressSeek: (e: React.MouseEvent<HTMLDivElement>) => void
  handleProgressHover: (e: React.MouseEvent<HTMLDivElement>) => void
  togglePlay: () => void
  seekBy: (delta: number) => void
  hasPrev: boolean
  hasNext: boolean
  nextEpisodeTitle?: string | null
  onPrev: () => void
  onNext: () => void
  hasEpisodesList: boolean
  volume: number
  muted: boolean
  onToggleMute: () => void
  onVolumeChange: (val: number) => void
  openMenu: PlayerOpenMenu
  setOpenMenu: React.Dispatch<React.SetStateAction<PlayerOpenMenu>>
  isDownloading: boolean
  triggerDownload: (src: HlsQualitySource) => void
  onScreenshot?: () => void
  togglePiP: () => void
  theaterMode: boolean
  toggleTheaterMode: () => void
  toggleFullscreen: () => void
  isFullscreen: boolean
  tvMode: boolean
  settingsPanelProps: Omit<PlayerSettingsPanelProps, 'tvMode' | 'onClose'>
}

export const PlayerControlsBar: React.FC<PlayerControlsBarProps> = ({
  episode,
  sources,
  qualityIdx,
  isPlaying,
  currentTime,
  duration,
  progressPct,
  bufferedPct,
  op,
  ed,
  hoverTime,
  setHoverTime,
  handleProgressSeek,
  handleProgressHover,
  togglePlay,
  seekBy,
  hasPrev,
  hasNext,
  nextEpisodeTitle,
  onPrev,
  onNext,
  hasEpisodesList,
  volume,
  muted,
  onToggleMute,
  onVolumeChange,
  openMenu,
  setOpenMenu,
  isDownloading,
  triggerDownload,
  onScreenshot,
  togglePiP,
  theaterMode,
  toggleTheaterMode,
  toggleFullscreen,
  isFullscreen,
  tvMode,
  settingsPanelProps,
}) => {
  const handleControlsKeyDown = (e: React.KeyboardEvent<HTMLDivElement>) => {
    if (!tvMode) return
    if (e.key !== 'ArrowLeft' && e.key !== 'ArrowRight') return
    const buttons = Array.from(
      e.currentTarget.querySelectorAll<HTMLElement>('button:not([disabled])')
    )
    if (buttons.length === 0) return
    const idx = buttons.indexOf(document.activeElement as HTMLElement)
    if (idx === -1) return
    e.preventDefault()
    e.stopPropagation()
    const delta = e.key === 'ArrowRight' ? 1 : -1
    const nextIdx = (idx + delta + buttons.length) % buttons.length
    buttons[nextIdx]?.focus()
  }

  const nextTitle = nextEpisodeTitle
    ? `Следующая серия: ${nextEpisodeTitle}`
    : 'Следующая серия'

  const activeQualityLabel = (sources[qualityIdx]?.label || '').toLowerCase()
  const qualityBadge =
    activeQualityLabel.includes('2160') || activeQualityLabel.includes('4k')
      ? '4K'
      : activeQualityLabel.includes('1080')
        ? 'FHD'
        : activeQualityLabel.includes('720')
          ? 'HD'
          : activeQualityLabel.includes('480') ||
              activeQualityLabel.includes('360')
            ? 'SD'
            : ''

  return (
    <div className="sp-bottom-bar" onClick={(e) => e.stopPropagation()}>
      <div
        className="sp-timeline"
        onClick={handleProgressSeek}
        onMouseMove={handleProgressHover}
        onMouseLeave={() => setHoverTime(null)}
      >
        {hoverTime && (
          <div className="sp-hover-time" style={{ left: hoverTime.x }}>
            {device().preview &&
              sources[qualityIdx] &&
              /mp4/i.test(
                sources[qualityIdx].type || sources[qualityIdx].url
              ) && (
                <Preview url={sources[qualityIdx].url} time={hoverTime.time} />
              )}
            {formatTime(hoverTime.time)}
          </div>
        )}
        <div className="sp-track">
          <div className="sp-buffered" style={{ width: `${bufferedPct}%` }} />
          {op?.start != null && op?.stop != null && duration > 0 && (
            <div
              className="sp-segment sp-segment-op"
              style={{
                left: `${(op.start / duration) * 100}%`,
                width: `${((op.stop - op.start) / duration) * 100}%`,
              }}
              title="Опенинг"
            />
          )}
          {ed?.start != null && ed?.stop != null && duration > 0 && (
            <div
              className="sp-segment sp-segment-ed"
              style={{
                left: `${(ed.start / duration) * 100}%`,
                width: `${((ed.stop - ed.start) / duration) * 100}%`,
              }}
              title="Эндинг"
            />
          )}
          <div className="sp-progress" style={{ width: `${progressPct}%` }} />
          <div className="sp-thumb" style={{ left: `${progressPct}%` }} />
        </div>
      </div>

      <div className="sp-controls-row" onKeyDown={handleControlsKeyDown}>
        <div className="sp-controls-left">
          {hasEpisodesList && (
            <button
              type="button"
              className={`sp-icon-btn ${openMenu === 'episodes' ? 'sp-icon-active' : ''}`}
              onClick={() =>
                setOpenMenu((m) => (m === 'episodes' ? null : 'episodes'))
              }
              title="Эпизоды"
              aria-label="Список эпизодов"
              aria-expanded={openMenu === 'episodes'}
            >
              <svg
                viewBox="0 0 24 24"
                width="19"
                height="19"
                fill="currentColor"
              >
                <path d="M3 13h2v-2H3v2zm0 4h2v-2H3v2zm0-8h2V7H3v2zm4 4h14v-2H7v2zm0 4h14v-2H7v2zM7 7v2h14V7H7z" />
              </svg>
            </button>
          )}

          <button
            type="button"
            className="sp-icon-btn sp-play-btn"
            onClick={togglePlay}
            title={
              isPlaying ? 'Пауза (Пробел / K)' : 'Воспроизвести (Пробел / K)'
            }
            aria-label={isPlaying ? 'Пауза' : 'Воспроизвести'}
          >
            {isPlaying ? (
              <svg
                viewBox="0 0 24 24"
                width="20"
                height="20"
                fill="currentColor"
              >
                <path d="M6 5h4v14H6V5zm8 0h4v14h-4V5z" />
              </svg>
            ) : (
              <svg
                viewBox="0 0 24 24"
                width="20"
                height="20"
                fill="currentColor"
              >
                <path d="M8 5.14v14l11-7-11-7z" />
              </svg>
            )}
          </button>

          <button
            type="button"
            className="sp-icon-btn sp-mobile-hide"
            disabled={!hasPrev}
            onClick={onPrev}
            title="Предыдущая серия"
            aria-label="Предыдущая серия"
          >
            <svg viewBox="0 0 24 24" width="18" height="18" fill="currentColor">
              <path d="M6 6h2v12H6V6zm3.5 6l8.5 6V6l-8.5 6z" />
            </svg>
          </button>

          {!tvMode && (
            <>
              <button
                type="button"
                className="sp-icon-btn sp-seek-step-btn sp-mobile-hide"
                onClick={() => seekBy(-10)}
                title="Назад 10 сек (←)"
                aria-label="Назад 10 секунд"
              >
                <svg
                  viewBox="0 0 24 24"
                  width="18"
                  height="18"
                  fill="currentColor"
                >
                  <path d="M11.99 5V1l-5 5 5 5V7c3.31 0 6 2.69 6 6s-2.69 6-6 6-6-2.69-6-6h-2c0 4.42 3.58 8 8 8s8-3.58 8-8-3.58-8-8-8z" />
                </svg>
                <span className="sp-seek-step-num">10</span>
              </button>

              <button
                type="button"
                className="sp-icon-btn sp-seek-step-btn sp-mobile-hide"
                onClick={() => seekBy(10)}
                title="Вперёд 10 сек (→)"
                aria-label="Вперёд 10 секунд"
              >
                <svg
                  viewBox="0 0 24 24"
                  width="18"
                  height="18"
                  fill="currentColor"
                >
                  <path d="M12.01 5V1l5 5-5 5V7c-3.31 0-6 2.69-6 6s2.69 6 6 6 6-2.69 6-6h2c0 4.42-3.58 8-8 8s-8-3.58-8-8 3.58-8 8-8z" />
                </svg>
                <span className="sp-seek-step-num">10</span>
              </button>
            </>
          )}

          <button
            type="button"
            className="sp-icon-btn sp-mobile-hide"
            disabled={!hasNext}
            onClick={onNext}
            title={nextTitle}
            aria-label={nextTitle}
          >
            <svg viewBox="0 0 24 24" width="18" height="18" fill="currentColor">
              <path d="M16 6h2v12h-2V6zM6 18l8.5-6L6 6v12z" />
            </svg>
          </button>

          {!tvMode && (
            <div className="sp-volume-wrap">
              <button
                type="button"
                className="sp-icon-btn"
                onClick={onToggleMute}
                title={muted ? 'Включить звук (M)' : 'Выключить звук (M)'}
                aria-label={muted ? 'Включить звук' : 'Выключить звук'}
              >
                {muted || volume === 0 ? (
                  <svg
                    viewBox="0 0 24 24"
                    width="19"
                    height="19"
                    fill="currentColor"
                  >
                    <path d="M16.5 12A4.5 4.5 0 0014 7.97v2.21l2.45 2.45c.03-.2.05-.41.05-.63zm2.5 0c0 .94-.2 1.82-.54 2.64l1.51 1.51A8.8 8.8 0 0021 12c0-4.28-2.99-7.86-7-8.77v2.06c2.89.86 5 3.54 5 6.71zM4.27 3L3 4.27 7.73 9H3v6h4l5 5v-6.73l4.25 4.25c-.67.52-1.42.93-2.25 1.18v2.06a8.99 8.99 0 003.69-1.81L19.73 21 21 19.73l-9-9L4.27 3zM12 4L9.91 6.09 12 8.18V4z" />
                  </svg>
                ) : (
                  <svg
                    viewBox="0 0 24 24"
                    width="19"
                    height="19"
                    fill="currentColor"
                  >
                    <path d="M3 9v6h4l5 5V4L7 9H3zm13.5 3A4.5 4.5 0 0014 7.97v8.05c1.48-.73 2.5-2.25 2.5-4.02zM14 3.23v2.06c2.89.86 5 3.54 5 6.71s-2.11 5.85-5 6.71v2.06c4.01-.91 7-4.49 7-8.77s-2.99-7.86-7-8.77z" />
                  </svg>
                )}
              </button>
              <input
                type="range"
                min={0}
                max={1}
                step={0.02}
                value={muted ? 0 : volume}
                onChange={(e) => onVolumeChange(Number(e.target.value))}
                className="sp-volume-slider"
                aria-label="Громкость"
              />
            </div>
          )}

          <span className="sp-time">
            {formatTime(currentTime)} <span>/</span> {formatTime(duration)}
          </span>
        </div>

        <div className="sp-controls-right">
          {!tvMode && (
            <div className="sp-menu-anchor sp-mobile-hide">
              <button
                type="button"
                className="sp-icon-btn"
                disabled={!episode || sources.length === 0 || isDownloading}
                aria-busy={isDownloading || undefined}
                onClick={(e) => {
                  e.stopPropagation()
                  if (!episode || sources.length === 0 || isDownloading) return
                  if (sources.length > 1) {
                    setOpenMenu((m) => (m === 'download' ? null : 'download'))
                  } else {
                    triggerDownload(sources[0])
                  }
                }}
                title="Скачать серию"
                aria-label="Скачать серию"
              >
                {isDownloading ? (
                  <span className="sp-btn-spinner" aria-hidden="true" />
                ) : (
                  <svg
                    viewBox="0 0 24 24"
                    width="18"
                    height="18"
                    fill="currentColor"
                  >
                    <path d="M5 20h14v-2H5v2zm14-9h-4V3H9v8H5l7 7 7-7z" />
                  </svg>
                )}
              </button>
              {openMenu === 'download' && sources.length > 1 && (
                <div className="sp-popover">
                  {sources.map((src, i) => (
                    <button
                      key={src.label}
                      type="button"
                      className={`sp-popover-item ${i === qualityIdx ? 'active' : ''}`}
                      onClick={(e) => {
                        e.stopPropagation()
                        triggerDownload(src)
                      }}
                    >
                      {src.label}
                    </button>
                  ))}
                </div>
              )}
            </div>
          )}

          {!tvMode && onScreenshot && (
            <button
              type="button"
              className="sp-icon-btn sp-mobile-hide"
              disabled={!episode}
              onClick={(e) => {
                e.stopPropagation()
                onScreenshot()
              }}
              title="Скриншот кадра"
              aria-label="Скриншот кадра"
            >
              <svg
                viewBox="0 0 24 24"
                width="18"
                height="18"
                fill="currentColor"
              >
                <path d="M9 2L7.17 4H4c-1.1 0-2 .9-2 2v12c0 1.1.9 2 2 2h16c1.1 0 2-.9 2-2V6c0-1.1-.9-2-2-2h-3.17L15 2H9zm3 15c-2.76 0-5-2.24-5-5s2.24-5 5-5 5 2.24 5 5-2.24 5-5 5zm0-8c-1.66 0-3 1.34-3 3s1.34 3 3 3 3-1.34 3-3-1.34-3-3-3z" />
              </svg>
            </button>
          )}

          <div className="sp-menu-anchor">
            <button
              type="button"
              className={`sp-icon-btn sp-settings-btn ${openMenu === 'settings' ? 'sp-icon-active' : ''}`}
              onClick={() =>
                setOpenMenu((m) => (m === 'settings' ? null : 'settings'))
              }
              title="Настройки плеера"
              aria-label="Настройки плеера"
              aria-expanded={openMenu === 'settings'}
            >
              <svg
                viewBox="0 0 24 24"
                width="19"
                height="19"
                fill="currentColor"
              >
                <path d="M19.14 12.94c.04-.31.06-.63.06-.94s-.02-.63-.06-.94l2.03-1.58a.49.49 0 00.12-.61l-1.92-3.32a.49.49 0 00-.59-.22l-2.39.96a7.02 7.02 0 00-1.62-.94l-.36-2.54a.48.48 0 00-.48-.41h-3.84a.48.48 0 00-.48.41l-.36 2.54c-.59.24-1.13.57-1.62.94l-2.39-.96a.49.49 0 00-.59.22L2.74 8.87a.48.48 0 00.12.61l2.03 1.58c-.04.31-.06.63-.06.94s.02.63.06.94l-2.03 1.58a.49.49 0 00-.12.61l1.92 3.32c.12.22.37.29.59.22l2.39-.96c.5.38 1.03.7 1.62.94l.36 2.54c.05.24.24.41.48.41h3.84c.24 0 .44-.17.48-.41l.36-2.54c.59-.24 1.13-.56 1.62-.94l2.39.96c.22.08.47 0 .59-.22l1.92-3.32a.49.49 0 00-.12-.61l-2.01-1.58zM12 15.6A3.6 3.6 0 1112 8.4a3.6 3.6 0 010 7.2z" />
              </svg>
              {qualityBadge && (
                <span className="sp-quality-badge" aria-hidden="true">
                  {qualityBadge}
                </span>
              )}
            </button>
            {openMenu === 'settings' && !tvMode && (
              <PlayerSettingsPanel
                {...settingsPanelProps}
                tvMode={false}
                onClose={() => setOpenMenu(null)}
              />
            )}
          </div>

          {!tvMode && (
            <button
              type="button"
              className="sp-icon-btn sp-mobile-hide"
              onClick={togglePiP}
              title="Картинка в картинке (P)"
              aria-label="Картинка в картинке"
            >
              <svg
                viewBox="0 0 24 24"
                width="18"
                height="18"
                fill="currentColor"
              >
                <path d="M19 11h-8v6h8v-6zm4 8V4.98C23 3.88 22.1 3 21 3H3c-1.1 0-2 .88-2 1.98V19c0 1.1.9 2 2 2h18c1.1 0 2-.9 2-2zm-2 .02H3V4.97h18v14.05z" />
              </svg>
            </button>
          )}

          {!isFullscreen && (
            <button
              type="button"
              className={`sp-icon-btn sp-mobile-hide ${theaterMode ? 'sp-icon-active' : ''}`}
              onClick={toggleTheaterMode}
              title={
                theaterMode
                  ? 'Выйти из режима кинотеатра (T)'
                  : 'Режим кинотеатра (T)'
              }
              aria-label="Режим кинотеатра"
              aria-pressed={theaterMode}
            >
              <svg
                viewBox="0 0 24 24"
                width="18"
                height="18"
                fill="currentColor"
              >
                <path d="M19 6H5c-1.1 0-2 .9-2 2v8c0 1.1.9 2 2 2h14c1.1 0 2-.9 2-2V8c0-1.1-.9-2-2-2zm0 10H5V8h14v8z" />
              </svg>
            </button>
          )}

          <button
            type="button"
            className="sp-icon-btn"
            onClick={toggleFullscreen}
            title="Во весь экран (F)"
            aria-label="Во весь экран"
          >
            {isFullscreen ? (
              <svg
                viewBox="0 0 24 24"
                width="19"
                height="19"
                fill="currentColor"
              >
                <path d="M5 16h3v3h2v-5H5v2zm3-8H5v2h5V5H8v3zm6 11h2v-3h3v-2h-5v5zm2-11V5h-2v5h5V8h-3z" />
              </svg>
            ) : (
              <svg
                viewBox="0 0 24 24"
                width="19"
                height="19"
                fill="currentColor"
              >
                <path d="M7 14H5v5h5v-2H7v-3zm-2-4h2V7h3V5H5v5zm12 7h-3v2h5v-5h-2v3zM14 5v2h3v3h2V5h-5z" />
              </svg>
            )}
          </button>
        </div>
      </div>
    </div>
  )
}
