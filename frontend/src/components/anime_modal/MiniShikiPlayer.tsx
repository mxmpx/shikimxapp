import React, { useEffect, useRef, useState } from 'react'
import { formatTime } from './PlayerControlsBar'

interface MiniShikiPlayerProps {
  src: string
  badge?: string
  title?: string
  onDownload?: () => void
  loop?: boolean
  muted?: boolean
  autoPlay?: boolean
  compact?: boolean
  onClose?: () => void
}

export function MiniShikiPlayer({
  src,
  badge,
  title,
  onDownload,
  loop = false,
  muted = false,
  autoPlay = true,
  compact = false,
  onClose,
}: MiniShikiPlayerProps) {
  const containerRef = useRef<HTMLDivElement>(null)
  const videoRef = useRef<HTMLVideoElement>(null)
  const timelineRef = useRef<HTMLDivElement>(null)
  const [isPlaying, setIsPlaying] = useState(false)
  const [isBuffering, setIsBuffering] = useState(true)
  const [currentTime, setCurrentTime] = useState(0)
  const [duration, setDuration] = useState(0)
  const [bufferedEnd, setBufferedEnd] = useState(0)
  const [hoverTime, setHoverTime] = useState<number | null>(null)
  const [hoverPct, setHoverPct] = useState(0)
  const [isDragging, setIsDragging] = useState(false)
  const [volume, setVolume] = useState(muted ? 0 : 0.85)
  const [isMuted, setIsMuted] = useState(muted)
  const [isLooping, setIsLooping] = useState(loop)
  const [isFullscreen, setIsFullscreen] = useState(false)

  useEffect(() => {
    const v = videoRef.current
    if (!v) return
    v.volume = isMuted ? 0 : volume
    v.muted = isMuted
  }, [volume, isMuted])

  useEffect(() => {
    const onFsChange = () => {
      setIsFullscreen(document.fullscreenElement === containerRef.current)
    }
    document.addEventListener('fullscreenchange', onFsChange)
    return () => document.removeEventListener('fullscreenchange', onFsChange)
  }, [])

  // Intercept player shortcuts in capture phase while MiniShikiPlayer is mounted
  // so they control MiniShikiPlayer instead of the main ShikiPlayer above it.
  useEffect(() => {
    const onKeyDown = (e: KeyboardEvent) => {
      if (e.ctrlKey || e.metaKey || e.altKey) return
      const target = e.target as HTMLElement | null
      if (
        target &&
        (target.tagName === 'INPUT' ||
          target.tagName === 'TEXTAREA' ||
          target.tagName === 'SELECT' ||
          target.isContentEditable)
      ) {
        return
      }

      const v = videoRef.current
      if (!v) return

      const code = e.code
      const stop = () => {
        e.preventDefault()
        e.stopPropagation()
        e.stopImmediatePropagation()
      }

      if (code === 'Space' || code === 'KeyK') {
        stop()
        if (v.paused) v.play().catch(() => {})
        else v.pause()
      } else if (code === 'ArrowLeft' || code === 'KeyJ') {
        stop()
        const delta = code === 'KeyJ' ? -10 : -5
        const next = Math.max(0, v.currentTime + delta)
        v.currentTime = next
        setCurrentTime(next)
      } else if (code === 'ArrowRight' || code === 'KeyL') {
        stop()
        const delta = code === 'KeyL' ? 10 : 5
        const maxDur = Number.isFinite(v.duration) ? v.duration : 0
        const next = Math.min(maxDur, v.currentTime + delta)
        v.currentTime = next
        setCurrentTime(next)
      } else if (code === 'ArrowUp') {
        stop()
        setIsMuted(false)
        setVolume((prev) => Math.min(1, Number((prev + 0.05).toFixed(2))))
      } else if (code === 'ArrowDown') {
        stop()
        setVolume((prev) => {
          const next = Math.max(0, Number((prev - 0.05).toFixed(2)))
          if (next === 0) setIsMuted(true)
          return next
        })
      } else if (code === 'KeyM') {
        stop()
        setIsMuted((prev) => {
          const next = !prev
          if (!next && v.volume === 0) setVolume(0.75)
          return next
        })
      } else if (code === 'KeyF') {
        stop()
        const el = containerRef.current
        if (!el) return
        if (document.fullscreenElement === el) {
          document.exitFullscreen?.().catch(() => {})
        } else {
          el.requestFullscreen?.().catch(() => {})
        }
      } else if (code === 'KeyR') {
        stop()
        setIsLooping((prev) => !prev)
      } else if (code === 'Escape') {
        if (document.fullscreenElement === containerRef.current) {
          stop()
          document.exitFullscreen?.().catch(() => {})
        } else if (onClose) {
          stop()
          onClose()
        }
      }
    }

    window.addEventListener('keydown', onKeyDown, true)
    return () => window.removeEventListener('keydown', onKeyDown, true)
  }, [onClose])

  const seekByClientX = (clientX: number) => {
    const v = videoRef.current
    const el = timelineRef.current
    if (!v || !el || !duration) return
    const rect = el.getBoundingClientRect()
    const pct = Math.max(0, Math.min(1, (clientX - rect.left) / rect.width))
    v.currentTime = pct * duration
    setCurrentTime(pct * duration)
  }

  useEffect(() => {
    if (!isDragging) return
    const onMove = (e: MouseEvent) => seekByClientX(e.clientX)
    const onUp = () => setIsDragging(false)
    window.addEventListener('mousemove', onMove)
    window.addEventListener('mouseup', onUp)
    return () => {
      window.removeEventListener('mousemove', onMove)
      window.removeEventListener('mouseup', onUp)
    }
  })

  const togglePlay = () => {
    const v = videoRef.current
    if (!v) return
    if (v.paused) {
      v.play().catch(() => {})
    } else {
      v.pause()
    }
  }

  const seekRelative = (delta: number) => {
    const v = videoRef.current
    if (!v) return
    const next = Math.max(
      0,
      Math.min(duration || v.duration || 0, v.currentTime + delta)
    )
    v.currentTime = next
    setCurrentTime(next)
  }

  const toggleMute = () => {
    setIsMuted((prev) => {
      const next = !prev
      if (!next && volume === 0) setVolume(0.75)
      return next
    })
  }

  const toggleFullscreen = () => {
    const el = containerRef.current
    if (!el) return
    if (document.fullscreenElement === el) {
      document.exitFullscreen?.().catch(() => {})
    } else {
      el.requestFullscreen?.().catch(() => {})
    }
  }

  const playedPct = duration > 0 ? (currentTime / duration) * 100 : 0
  const bufferedPct = duration > 0 ? (bufferedEnd / duration) * 100 : 0

  return (
    <div
      ref={containerRef}
      className={`sp-root sp-mini ${compact ? 'sp-mini-compact' : ''} ${!isPlaying ? 'sp-paused' : ''}`}
    >
      <video
        ref={videoRef}
        src={src}
        autoPlay={autoPlay}
        loop={isLooping}
        muted={isMuted}
        playsInline
        className="sp-video"
        onClick={togglePlay}
        onDoubleClick={toggleFullscreen}
        onPlay={() => setIsPlaying(true)}
        onPause={() => setIsPlaying(false)}
        onWaiting={() => setIsBuffering(true)}
        onPlaying={() => {
          setIsPlaying(true)
          setIsBuffering(false)
        }}
        onCanPlay={() => setIsBuffering(false)}
        onTimeUpdate={(e) => {
          const v = e.currentTarget
          if (!isDragging) setCurrentTime(v.currentTime)
          if (Number.isFinite(v.duration) && v.duration > 0) {
            setDuration(v.duration)
          }
          if (v.buffered.length > 0) {
            setBufferedEnd(v.buffered.end(v.buffered.length - 1))
          }
        }}
        onLoadedMetadata={(e) => {
          const d = e.currentTarget.duration
          if (Number.isFinite(d) && d > 0) setDuration(d)
        }}
      />

      {isBuffering && (
        <div className="sp-center-overlay" style={{ pointerEvents: 'none' }}>
          <div className="sp-spinner" />
        </div>
      )}

      {(badge || title || onClose) && (
        <div className="sp-mini-top">
          <div className="sp-title-wrap">
            {badge && <span className="sp-ep-pill">{badge}</span>}
            {title && <span className="sp-title">{title}</span>}
          </div>
          {onClose && (
            <button
              type="button"
              className="sp-mini-close"
              onClick={onClose}
              title="Закрыть плеер"
              aria-label="Закрыть плеер"
            >
              <i className="ti ti-x" />
            </button>
          )}
        </div>
      )}

      <div className="sp-mini-bottom" onClick={(e) => e.stopPropagation()}>
        <div
          ref={timelineRef}
          className="sp-timeline"
          role="slider"
          aria-label="Позиция воспроизведения"
          aria-valuemin={0}
          aria-valuemax={Math.round(duration)}
          aria-valuenow={Math.round(currentTime)}
          tabIndex={0}
          onMouseDown={(e) => {
            setIsDragging(true)
            seekByClientX(e.clientX)
          }}
          onMouseMove={(e) => {
            if (!duration) return
            const rect = e.currentTarget.getBoundingClientRect()
            const pct = Math.max(
              0,
              Math.min(1, (e.clientX - rect.left) / rect.width)
            )
            setHoverPct(pct * 100)
            setHoverTime(pct * duration)
          }}
          onMouseLeave={() => setHoverTime(null)}
        >
          {hoverTime !== null && (
            <div className="sp-hover-time" style={{ left: `${hoverPct}%` }}>
              {formatTime(hoverTime)}
            </div>
          )}
          <div className="sp-track">
            <div className="sp-buffered" style={{ width: `${bufferedPct}%` }} />
            <div className="sp-progress" style={{ width: `${playedPct}%` }} />
            <div className="sp-thumb" style={{ left: `${playedPct}%` }} />
          </div>
        </div>

        <div className="sp-mini-row">
          <div className="sp-mini-left">
            <button
              type="button"
              className="sp-mini-btn"
              onClick={togglePlay}
              title={isPlaying ? 'Пауза' : 'Воспроизвести'}
              aria-label={isPlaying ? 'Пауза' : 'Воспроизвести'}
            >
              {isPlaying ? (
                <svg
                  viewBox="0 0 24 24"
                  width="18"
                  height="18"
                  fill="currentColor"
                >
                  <path d="M6 5h4v14H6V5zm8 0h4v14h-4V5z" />
                </svg>
              ) : (
                <svg
                  viewBox="0 0 24 24"
                  width="18"
                  height="18"
                  fill="currentColor"
                >
                  <path d="M7 5v14l12-7L7 5z" />
                </svg>
              )}
            </button>

            {!compact && (
              <>
                <button
                  type="button"
                  className="sp-mini-btn"
                  onClick={() => seekRelative(-10)}
                  title="Назад 10 сек"
                  aria-label="Назад 10 секунд"
                >
                  <i className="ti ti-rewind-backward-10" />
                </button>
                <button
                  type="button"
                  className="sp-mini-btn"
                  onClick={() => seekRelative(10)}
                  title="Вперёд 10 сек"
                  aria-label="Вперёд 10 секунд"
                >
                  <i className="ti ti-rewind-forward-10" />
                </button>
              </>
            )}

            <button
              type="button"
              className="sp-mini-btn"
              onClick={toggleMute}
              title={isMuted ? 'Включить звук' : 'Выключить звук'}
              aria-label={isMuted ? 'Включить звук' : 'Выключить звук'}
            >
              <i
                className={
                  isMuted || volume === 0
                    ? 'ti ti-volume-off'
                    : volume < 0.5
                      ? 'ti ti-volume-2'
                      : 'ti ti-volume'
                }
              />
            </button>

            {!compact && (
              <input
                type="range"
                min={0}
                max={1}
                step={0.05}
                value={isMuted ? 0 : volume}
                aria-label="Громкость"
                className="sp-mini-vol"
                onChange={(e) => {
                  const next = Number(e.target.value)
                  setVolume(next)
                  setIsMuted(next === 0)
                }}
              />
            )}

            <span className="sp-time">
              {formatTime(currentTime)} / {formatTime(duration)}
            </span>
          </div>

          <div className="sp-mini-right">
            {onDownload && (
              <button
                type="button"
                className="sp-mini-btn"
                onClick={onDownload}
                title="Скачать в менеджер загрузок"
                aria-label="Скачать файл"
              >
                <i className="ti ti-download" />
              </button>
            )}
            <button
              type="button"
              className={`sp-mini-btn ${isLooping ? 'sp-btn-active' : ''}`}
              onClick={() => setIsLooping((v) => !v)}
              title={isLooping ? 'Повтор включён' : 'Включить повтор'}
              aria-label="Повтор"
            >
              <i className="ti ti-repeat" />
            </button>

            <button
              type="button"
              className="sp-mini-btn"
              onClick={toggleFullscreen}
              title={isFullscreen ? 'Выйти из полного экрана' : 'На весь экран'}
              aria-label="На весь экран"
            >
              <i
                className={isFullscreen ? 'ti ti-minimize' : 'ti ti-maximize'}
              />
            </button>
          </div>
        </div>
      </div>
    </div>
  )
}
