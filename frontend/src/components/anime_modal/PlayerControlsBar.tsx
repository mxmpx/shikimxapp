import React from 'react'
import { HlsEpisode, HlsQualitySource } from '../../api/client'

export function formatTime(sec: number): string {
  if (!Number.isFinite(sec) || sec < 0) return '0:00'
  const total = Math.floor(sec)
  const h = Math.floor(total / 3600)
  const m = Math.floor((total % 3600) / 60)
  const s = total % 60
  const pad = (n: number) => String(n).padStart(2, '0')
  return h > 0 ? `${h}:${pad(m)}:${pad(s)}` : `${m}:${pad(s)}`
}

const SPEEDS = [0.5, 0.75, 1, 1.25, 1.5, 2]

export type PlayerOpenMenu = 'quality' | 'speed' | 'download' | null

interface PlayerControlsBarProps {
  episode: HlsEpisode | null
  sources: HlsQualitySource[]
  activeSource: HlsQualitySource | null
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
  hasPrev: boolean
  hasNext: boolean
  onPrev: () => void
  onNext: () => void
  volume: number
  muted: boolean
  onToggleMute: () => void
  onVolumeChange: (val: number) => void
  autoNext: boolean
  onToggleAutoNext: () => void
  speed: number
  onSelectSpeed: (s: number) => void
  openMenu: PlayerOpenMenu
  setOpenMenu: React.Dispatch<React.SetStateAction<PlayerOpenMenu>>
  handleQualitySwitch: (idx: number) => void
  isDownloading: boolean
  triggerDownload: (src: HlsQualitySource) => void
  togglePiP: () => void
  toggleFullscreen: () => void
  isFullscreen: boolean
}

export const PlayerControlsBar: React.FC<PlayerControlsBarProps> = ({
  episode,
  sources,
  activeSource,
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
  hasPrev,
  hasNext,
  onPrev,
  onNext,
  volume,
  muted,
  onToggleMute,
  onVolumeChange,
  autoNext,
  onToggleAutoNext,
  speed,
  onSelectSpeed,
  openMenu,
  setOpenMenu,
  handleQualitySwitch,
  isDownloading,
  triggerDownload,
  togglePiP,
  toggleFullscreen,
  isFullscreen,
}) => {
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

      <div className="sp-controls-row">
        <div className="sp-controls-left">
          <button
            type="button"
            className="sp-icon-btn"
            onClick={togglePlay}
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
            className="sp-icon-btn"
            disabled={!hasPrev}
            onClick={onPrev}
            title="Предыдущая серия"
            aria-label="Предыдущая серия"
          >
            <svg
              viewBox="0 0 24 24"
              width="18"
              height="18"
              fill="currentColor"
            >
              <path d="M6 6h2v12H6V6zm3.5 6l8.5 6V6l-8.5 6z" />
            </svg>
          </button>

          <button
            type="button"
            className="sp-icon-btn"
            disabled={!hasNext}
            onClick={onNext}
            title="Следующая серия"
            aria-label="Следующая серия"
          >
            <svg
              viewBox="0 0 24 24"
              width="18"
              height="18"
              fill="currentColor"
            >
              <path d="M16 6h2v12h-2V6zM6 18l8.5-6L6 6v12z" />
            </svg>
          </button>

          <div className="sp-volume-wrap">
            <button
              type="button"
              className="sp-icon-btn"
              onClick={onToggleMute}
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

          <span className="sp-time">
            {formatTime(currentTime)} <span>/</span> {formatTime(duration)}
          </span>
        </div>

        <div className="sp-controls-right">
          {hasNext && (
            <button
              type="button"
              className={`sp-pill-btn ${autoNext ? 'sp-pill-active' : ''}`}
              onClick={onToggleAutoNext}
              title={
                autoNext
                  ? 'Автопереход на следующую серию: Вкл'
                  : 'Автопереход на следующую серию: Выкл'
              }
              aria-label="Автопереход на следующую серию"
              aria-pressed={autoNext}
            >
              Auto
            </button>
          )}

          <div className="sp-menu-anchor">
            <button
              type="button"
              className="sp-pill-btn"
              onClick={() =>
                setOpenMenu((m) => (m === 'speed' ? null : 'speed'))
              }
            >
              {speed}×
            </button>
            {openMenu === 'speed' && (
              <div className="sp-popover">
                {SPEEDS.map((s) => (
                  <button
                    key={s}
                    type="button"
                    className={`sp-popover-item ${s === speed ? 'active' : ''}`}
                    onClick={() => {
                      onSelectSpeed(s)
                      setOpenMenu(null)
                    }}
                  >
                    {s === 1 ? 'Обычная (1×)' : `${s}×`}
                  </button>
                ))}
              </div>
            )}
          </div>

          {sources.length > 0 && (
            <div className="sp-menu-anchor">
              <button
                type="button"
                className="sp-pill-btn"
                onClick={() =>
                  setOpenMenu((m) => (m === 'quality' ? null : 'quality'))
                }
              >
                {activeSource?.label || 'HD'}
              </button>
              {openMenu === 'quality' && (
                <div className="sp-popover">
                  {sources.map((src, i) => (
                    <button
                      key={src.label}
                      type="button"
                      className={`sp-popover-item ${i === qualityIdx ? 'active' : ''}`}
                      onClick={() => handleQualitySwitch(i)}
                    >
                      {src.label}
                    </button>
                  ))}
                </div>
              )}
            </div>
          )}

          <div className="sp-menu-anchor">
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

          <button
            type="button"
            className="sp-icon-btn"
            onClick={togglePiP}
            title="Картинка в картинке (PiP)"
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
