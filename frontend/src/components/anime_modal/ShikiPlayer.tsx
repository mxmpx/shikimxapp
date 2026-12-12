import React, { useEffect, useRef, useState, useCallback } from 'react'
import Hls from 'hls.js'
import { HlsEpisode, HlsQualitySource } from '../../api/client'
import { useDownloadManager } from '../../context/DownloadManagerContext'
import {
  getAutoNextEnabled,
  getAutoSkipEndingEnabled,
  getAutoSkipOpeningEnabled,
  getDefaultPlaybackSpeed,
  getDefaultVolume,
  getEpisodeProgress,
  getPreferredQuality,
  saveEpisodeProgress,
  savePreferredQuality,
  setAutoNextEnabled,
} from '../../utils/playerPreferences'
import { subscribeSettingsChanges } from '../../utils/userSettings'

interface ShikiPlayerProps {
  animeId?: number
  title: string
  episode: HlsEpisode | null
  hasPrev: boolean
  hasNext: boolean
  onPrev: () => void
  onNext: () => void
  autoPlay?: boolean
  onPlayingChange?: (playing: boolean) => void
  onAllSourcesFailed?: () => void
  onEpisodeWatched?: (episodeOrdinal: number) => void
}

function formatTime(sec: number): string {
  if (!Number.isFinite(sec) || sec < 0) return '0:00'
  const total = Math.floor(sec)
  const h = Math.floor(total / 3600)
  const m = Math.floor((total % 3600) / 60)
  const s = total % 60
  const pad = (n: number) => String(n).padStart(2, '0')
  return h > 0 ? `${h}:${pad(m)}:${pad(s)}` : `${m}:${pad(s)}`
}

const SPEEDS = [0.5, 0.75, 1, 1.25, 1.5, 2]

export const ShikiPlayer: React.FC<ShikiPlayerProps> = ({
  animeId,
  title,
  episode,
  hasPrev,
  hasNext,
  onPrev,
  onNext,
  autoPlay = false,
  onPlayingChange,
  onAllSourcesFailed,
  onEpisodeWatched,
}) => {
  const containerRef = useRef<HTMLDivElement>(null)
  const videoRef = useRef<HTMLVideoElement>(null)
  const hlsRef = useRef<Hls | null>(null)
  const hideTimerRef = useRef<number | null>(null)
  const seekFeedbackTimerRef = useRef<number | null>(null)
  const downloadTimerRef = useRef<number | null>(null)

  const [qualityIdx, setQualityIdx] = useState(0)
  const [isPlaying, setIsPlaying] = useState(false)
  const [isBuffering, setIsBuffering] = useState(false)
  const [currentTime, setCurrentTime] = useState(0)
  const [duration, setDuration] = useState(0)
  const [bufferedEnd, setBufferedEnd] = useState(0)
  const [volume, setVolume] = useState(() => getDefaultVolume())
  const [muted, setMuted] = useState(false)
  const [speed, setSpeed] = useState(() => getDefaultPlaybackSpeed())
  const [controlsVisible, setControlsVisible] = useState(true)
  const [isFullscreen, setIsFullscreen] = useState(false)
  const [openMenu, setOpenMenu] = useState<
    'quality' | 'speed' | 'download' | null
  >(null)
  const [isDownloading, setIsDownloading] = useState(false)
  const [autoNext, setAutoNext] = useState<boolean>(() => getAutoNextEnabled())
  const [nextCountdown, setNextCountdown] = useState<number | null>(null)
  const { startDownload } = useDownloadManager()
  const [hoverTime, setHoverTime] = useState<{ x: number; time: number } | null>(
    null
  )
  const [seekBadge, setSeekBadge] = useState<string | null>(null)
  const [streamError, setStreamError] = useState<string | null>(null)

  const sources = episode?.sources || []
  const activeSource = sources[qualityIdx] || sources[0] || null

  const resumeTimeRef = useRef<number>(0)
  const autoPlayRef = useRef<boolean>(autoPlay)
  autoPlayRef.current = autoPlay
  const shouldAutoplayRef = useRef<boolean>(autoPlay)
  const failedUrlsRef = useRef<Set<string>>(new Set())
  const onAllSourcesFailedRef = useRef(onAllSourcesFailed)
  onAllSourcesFailedRef.current = onAllSourcesFailed
  const onEpisodeWatchedRef = useRef(onEpisodeWatched)
  onEpisodeWatchedRef.current = onEpisodeWatched
  const onNextRef = useRef(onNext)
  onNextRef.current = onNext
  const watchedNotifiedRef = useRef(false)
  const lastSavedSecRef = useRef(0)
  const autoSkippedOpRef = useRef(false)
  const autoSkippedEdRef = useRef(false)

  useEffect(() => {
    return subscribeSettingsChanges(() => {
      setAutoNext(getAutoNextEnabled())
    })
  }, [])

  useEffect(() => {
    const prefQ = getPreferredQuality()
    const epSources = episode?.sources || []
    const matchedIdx = prefQ
      ? epSources.findIndex((s) => s.label === prefQ)
      : -1
    setQualityIdx(matchedIdx >= 0 ? matchedIdx : 0)
    setCurrentTime(0)
    setDuration(0)
    setBufferedEnd(0)
    setStreamError(null)
    setOpenMenu(null)
    setIsDownloading(false)
    setNextCountdown(null)
    watchedNotifiedRef.current = false
    lastSavedSecRef.current = 0
    autoSkippedOpRef.current = false
    autoSkippedEdRef.current = false
    failedUrlsRef.current.clear()
    if (animeId && episode?.ordinal) {
      const savedSec = getEpisodeProgress(animeId, episode.ordinal)
      if (savedSec > 0) {
        resumeTimeRef.current = savedSec
      }
    }
    if (downloadTimerRef.current) {
      window.clearTimeout(downloadTimerRef.current)
      downloadTimerRef.current = null
    }
    shouldAutoplayRef.current = autoPlayRef.current
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [episode?.id])

  // Save current playback position on unmount / episode change
  useEffect(() => {
    const currentAnimeId = animeId
    const currentEpOrdinal = episode?.ordinal
    return () => {
      const v = videoRef.current
      if (currentAnimeId && currentEpOrdinal && v && v.currentTime > 5) {
        saveEpisodeProgress(
          currentAnimeId,
          currentEpOrdinal,
          v.currentTime,
          v.duration
        )
      }
    }
  }, [animeId, episode?.ordinal])

  // Auto-Next 5s countdown tick
  useEffect(() => {
    if (nextCountdown === null) return
    if (nextCountdown <= 0) {
      setNextCountdown(null)
      onNextRef.current()
      return
    }
    const t = window.setTimeout(() => {
      setNextCountdown((c) => (c !== null ? c - 1 : null))
    }, 1000)
    return () => window.clearTimeout(t)
  }, [nextCountdown])

  useEffect(() => {
    return () => {
      if (downloadTimerRef.current) {
        window.clearTimeout(downloadTimerRef.current)
      }
    }
  }, [])

  useEffect(() => {
    const video = videoRef.current
    if (!video || !activeSource?.url) return

    setStreamError(null)
    setIsBuffering(true)

    if (hlsRef.current) {
      hlsRef.current.destroy()
      hlsRef.current = null
    }

    const url = activeSource.url
    const isHls =
      activeSource.type === 'm3u8' ||
      /\.m3u8(\?|&|$|%3F)/i.test(url) ||
      decodeURIComponent(url).toLowerCase().includes('.m3u8')
    const resumeAt = resumeTimeRef.current
    const autoplay = shouldAutoplayRef.current
    resumeTimeRef.current = 0
    shouldAutoplayRef.current = false
    let networkRetries = 0

    const applyResume = () => {
      if (resumeAt > 0) {
        if (Number.isFinite(video.duration) && video.duration > 0) {
          video.currentTime = Math.min(resumeAt, Math.max(0, video.duration - 1))
        } else {
          video.currentTime = resumeAt
        }
      }
      video.playbackRate = speed
      if (autoplay) {
        video.play().catch(() => {})
      }
    }

    const handleFatalStreamFailure = (errText: string) => {
      failedUrlsRef.current.add(url)
      const nextIdx = sources.findIndex(
        (s) => s?.url && !failedUrlsRef.current.has(s.url)
      )
      if (nextIdx !== -1) {
        resumeTimeRef.current = video.currentTime || resumeAt
        shouldAutoplayRef.current = !video.paused || autoplay
        setQualityIdx(nextIdx)
        return
      }
      setStreamError(errText)
      setIsBuffering(false)
      onAllSourcesFailedRef.current?.()
    }

    if (isHls && Hls.isSupported()) {
      const hls = new Hls({
        enableWorker: true,
        lowLatencyMode: false,
        startFragPrefetch: true,
        maxBufferLength: 120,
        maxMaxBufferLength: 300,
        maxBufferSize: 150 * 1000 * 1000,
        backBufferLength: 90,
        maxBufferHole: 1.0,
        nudgeOffset: 0.25,
        nudgeMaxRetry: 10,
        highBufferWatchdogPeriod: 2,
        fragLoadingTimeOut: 25000,
        fragLoadingMaxRetry: 6,
        fragLoadingRetryDelay: 500,
        fragLoadingMaxRetryTimeout: 15000,
        manifestLoadingTimeOut: 15000,
        manifestLoadingMaxRetry: 3,
        startPosition: resumeAt > 0 ? resumeAt : -1,
      })
      hlsRef.current = hls
      hls.loadSource(url)
      hls.attachMedia(video)
      hls.on(Hls.Events.MANIFEST_PARSED, () => {
        setIsBuffering(false)
        applyResume()
      })
      hls.on(Hls.Events.ERROR, (_, data) => {
        if (!data.fatal) {
          // Gently nudge past micro-gaps on segment boundaries (common on Kodik/solodcdn)
          if (
            data.details === Hls.ErrorDetails.BUFFER_STALLED_ERROR &&
            !video.paused &&
            video.buffered.length > 0
          ) {
            const ct = video.currentTime
            for (let i = 0; i < video.buffered.length; i += 1) {
              const start = video.buffered.start(i)
              const end = video.buffered.end(i)
              if (start > ct && start - ct < 1.5 && end > start + 0.5) {
                video.currentTime = start + 0.05
                break
              }
            }
          }
          return
        }
        if (
          data.type === Hls.ErrorTypes.NETWORK_ERROR &&
          data.details !== Hls.ErrorDetails.MANIFEST_LOAD_ERROR &&
          networkRetries < 4
        ) {
          networkRetries += 1
          window.setTimeout(() => {
            if (hlsRef.current === hls) hls.startLoad()
          }, networkRetries * 400)
        } else if (data.type === Hls.ErrorTypes.MEDIA_ERROR) {
          hls.recoverMediaError()
        } else {
          hls.destroy()
          hlsRef.current = null
          handleFatalStreamFailure(
            `Не удалось загрузить видеопоток (${data.details})`
          )
        }
      })
    } else {
      video.src = url
      const onLoaded = () => {
        setIsBuffering(false)
        applyResume()
      }
      const onErr = () => {
        handleFatalStreamFailure('Не удалось загрузить видеопоток')
      }
      video.addEventListener('loadedmetadata', onLoaded, { once: true })
      video.addEventListener('error', onErr, { once: true })
      return () => {
        video.removeEventListener('loadedmetadata', onLoaded)
        video.removeEventListener('error', onErr)
      }
    }

    return () => {
      if (hlsRef.current) {
        hlsRef.current.destroy()
        hlsRef.current = null
      }
    }
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [activeSource?.url])

  useEffect(() => {
    const v = videoRef.current
    if (!v) return
    v.volume = volume
    v.muted = muted
  }, [volume, muted])

  useEffect(() => {
    const v = videoRef.current
    if (v) v.playbackRate = speed
  }, [speed])

  useEffect(() => {
    const onFsChange = () => {
      setIsFullscreen(Boolean(document.fullscreenElement))
    }
    document.addEventListener('fullscreenchange', onFsChange)
    return () => document.removeEventListener('fullscreenchange', onFsChange)
  }, [])

  const showControlsTemporarily = useCallback(() => {
    setControlsVisible(true)
    if (hideTimerRef.current) window.clearTimeout(hideTimerRef.current)
    hideTimerRef.current = window.setTimeout(() => {
      if (videoRef.current && !videoRef.current.paused && !openMenu) {
        setControlsVisible(false)
      }
    }, 2600)
  }, [openMenu])

  const flashSeekBadge = useCallback((text: string) => {
    setSeekBadge(text)
    if (seekFeedbackTimerRef.current)
      window.clearTimeout(seekFeedbackTimerRef.current)
    seekFeedbackTimerRef.current = window.setTimeout(
      () => setSeekBadge(null),
      650
    )
  }, [])

  const togglePlay = useCallback(() => {
    const v = videoRef.current
    if (!v) return
    if (v.paused) {
      v.play().catch(() => {})
    } else {
      v.pause()
    }
    showControlsTemporarily()
  }, [showControlsTemporarily])

  const seekBy = useCallback(
    (delta: number) => {
      const v = videoRef.current
      if (!v || !Number.isFinite(v.duration)) return
      v.currentTime = Math.max(0, Math.min(v.duration, v.currentTime + delta))
      flashSeekBadge(delta > 0 ? `+${delta}с` : `${delta}с`)
      showControlsTemporarily()
    },
    [flashSeekBadge, showControlsTemporarily]
  )

  const toggleFullscreen = useCallback(() => {
    const el = containerRef.current
    if (!el) return
    if (!document.fullscreenElement) {
      el.requestFullscreen?.().catch(() => {})
    } else {
      document.exitFullscreen?.().catch(() => {})
    }
  }, [])

  const togglePiP = useCallback(async () => {
    const v = videoRef.current
    if (!v) return
    try {
      if (document.pictureInPictureElement) {
        await document.exitPictureInPicture()
      } else if (document.pictureInPictureEnabled) {
        await v.requestPictureInPicture()
      }
    } catch {
      // ignore PiP errors
    }
  }, [])

  useEffect(() => {
    const onKeyDown = (e: KeyboardEvent) => {
      const tag = (e.target as HTMLElement)?.tagName
      if (tag === 'INPUT' || tag === 'TEXTAREA' || tag === 'SELECT') return
      if (e.code === 'Space' || e.key === 'k' || e.key === 'K') {
        e.preventDefault()
        togglePlay()
      } else if (e.key === 'ArrowRight') {
        e.preventDefault()
        seekBy(5)
      } else if (e.key === 'ArrowLeft') {
        e.preventDefault()
        seekBy(-5)
      } else if (e.key === 'l' || e.key === 'L') {
        seekBy(10)
      } else if (e.key === 'j' || e.key === 'J') {
        seekBy(-10)
      } else if (e.key === 'f' || e.key === 'F') {
        toggleFullscreen()
      } else if (e.key === 'm' || e.key === 'M') {
        setMuted((m) => !m)
      }
    }
    window.addEventListener('keydown', onKeyDown)
    return () => window.removeEventListener('keydown', onKeyDown)
  }, [togglePlay, seekBy, toggleFullscreen])

  const triggerDownload = useCallback(
    (source: HlsQualitySource) => {
      if (!episode || !source?.url || isDownloading) return
      void startDownload(source, title, episode)

      setOpenMenu(null)
      setIsDownloading(true)
      if (downloadTimerRef.current) {
        window.clearTimeout(downloadTimerRef.current)
      }
      downloadTimerRef.current = window.setTimeout(() => {
        setIsDownloading(false)
        downloadTimerRef.current = null
      }, 2000)
    },
    [episode, title, isDownloading, startDownload]
  )

  const handleQualitySwitch = (idx: number) => {
    if (idx === qualityIdx) {
      setOpenMenu(null)
      return
    }
    const v = videoRef.current
    if (v) {
      resumeTimeRef.current = v.currentTime
      shouldAutoplayRef.current = !v.paused
    }
    const chosen = sources[idx]
    if (chosen?.label) {
      savePreferredQuality(chosen.label)
    }
    setQualityIdx(idx)
    setOpenMenu(null)
  }

  const handleProgressSeek = (e: React.MouseEvent<HTMLDivElement>) => {
    const v = videoRef.current
    if (!v || !duration) return
    const rect = e.currentTarget.getBoundingClientRect()
    const ratio = Math.max(
      0,
      Math.min(1, (e.clientX - rect.left) / rect.width)
    )
    v.currentTime = ratio * duration
    setCurrentTime(v.currentTime)
  }

  const handleProgressHover = (e: React.MouseEvent<HTMLDivElement>) => {
    if (!duration) return
    const rect = e.currentTarget.getBoundingClientRect()
    const x = Math.max(0, Math.min(rect.width, e.clientX - rect.left))
    setHoverTime({ x, time: (x / rect.width) * duration })
  }

  const op = episode?.opening
  const ed = episode?.ending
  const inOpening =
    op?.start != null &&
    op?.stop != null &&
    currentTime >= op.start &&
    currentTime < op.stop - 1
  const inEnding =
    ed?.start != null &&
    ed?.stop != null &&
    currentTime >= ed.start &&
    currentTime < ed.stop - 1

  // Auto-skip opening / ending if enabled in user settings (once per episode)
  useEffect(() => {
    const v = videoRef.current
    if (!v || !isPlaying) return
    if (
      inOpening &&
      op?.stop != null &&
      !autoSkippedOpRef.current &&
      getAutoSkipOpeningEnabled()
    ) {
      autoSkippedOpRef.current = true
      v.currentTime = op.stop
      setCurrentTime(op.stop)
      setSeekBadge('Автопропуск опенинга')
      if (seekFeedbackTimerRef.current) {
        window.clearTimeout(seekFeedbackTimerRef.current)
      }
      seekFeedbackTimerRef.current = window.setTimeout(
        () => setSeekBadge(null),
        1200
      )
    } else if (
      inEnding &&
      ed?.stop != null &&
      !autoSkippedEdRef.current &&
      getAutoSkipEndingEnabled()
    ) {
      autoSkippedEdRef.current = true
      v.currentTime = ed.stop
      setCurrentTime(ed.stop)
      setSeekBadge('Автопропуск эндинга')
      if (seekFeedbackTimerRef.current) {
        window.clearTimeout(seekFeedbackTimerRef.current)
      }
      seekFeedbackTimerRef.current = window.setTimeout(
        () => setSeekBadge(null),
        1200
      )
    }
  }, [inOpening, inEnding, op?.stop, ed?.stop, isPlaying])

  const progressPct = duration > 0 ? (currentTime / duration) * 100 : 0
  const bufferedPct = duration > 0 ? (bufferedEnd / duration) * 100 : 0

  return (
    <div
      ref={containerRef}
      className={`sp-root ${controlsVisible || !isPlaying ? 'sp-controls-visible' : ''}`}
      onMouseMove={showControlsTemporarily}
      onMouseLeave={() => {
        if (isPlaying && !openMenu) setControlsVisible(false)
      }}
    >
      <video
        ref={videoRef}
        className="sp-video"
        playsInline
        onClick={togglePlay}
        onDoubleClick={toggleFullscreen}
        onPlay={() => {
          setIsPlaying(true)
          onPlayingChange?.(true)
          showControlsTemporarily()
        }}
        onPause={() => {
          setIsPlaying(false)
          onPlayingChange?.(false)
          setControlsVisible(true)
          const v = videoRef.current
          if (animeId && episode?.ordinal && v && v.currentTime > 5) {
            saveEpisodeProgress(animeId, episode.ordinal, v.currentTime, v.duration)
            lastSavedSecRef.current = v.currentTime
          }
        }}
        onEnded={() => {
          if (animeId && episode?.ordinal) {
            const v = videoRef.current
            saveEpisodeProgress(animeId, episode.ordinal, 0, v?.duration || 0)
            if (!watchedNotifiedRef.current) {
              watchedNotifiedRef.current = true
              onEpisodeWatchedRef.current?.(episode.ordinal)
            }
          }
          if (hasNext && autoNext) {
            setNextCountdown(5)
          }
        }}
        onWaiting={() => setIsBuffering(true)}
        onPlaying={() => setIsBuffering(false)}
        onCanPlay={() => setIsBuffering(false)}
        onTimeUpdate={(e) => {
          const v = e.currentTarget
          setCurrentTime(v.currentTime)
          if (Number.isFinite(v.duration) && v.duration > 0) {
            setDuration((prev) => (prev === v.duration ? prev : v.duration))
            // Auto-mark episode watched on Shikimori at >= 85%
            if (
              !watchedNotifiedRef.current &&
              episode?.ordinal &&
              v.duration > 60 &&
              v.currentTime / v.duration >= 0.85
            ) {
              watchedNotifiedRef.current = true
              onEpisodeWatchedRef.current?.(episode.ordinal)
            }
            // Persist exact playback second every ~5s
            if (
              animeId &&
              episode?.ordinal &&
              Math.abs(v.currentTime - lastSavedSecRef.current) >= 5
            ) {
              lastSavedSecRef.current = v.currentTime
              saveEpisodeProgress(animeId, episode.ordinal, v.currentTime, v.duration)
            }
          }
          if (v.buffered.length > 0) {
            setBufferedEnd(v.buffered.end(v.buffered.length - 1))
          }
        }}
        onDurationChange={(e) => {
          const d = e.currentTarget.duration
          if (Number.isFinite(d) && d > 0) setDuration(d)
        }}
        onLoadedMetadata={(e) => {
          const d = e.currentTarget.duration
          if (Number.isFinite(d) && d > 0) setDuration(d)
        }}
      />

      <div className="sp-top-bar">
        <div className="sp-title-wrap">
          <span className="sp-ep-pill">
            {episode ? `Серия ${episode.ordinal}` : 'Плеер'}
          </span>
          <span className="sp-title">
            {title}
            {episode?.title ? ` — ${episode.title}` : ''}
          </span>
        </div>
        {activeSource && (
          <span className="sp-quality-tag">{activeSource.label}</span>
        )}
      </div>

      {isBuffering && !streamError && (
        <div className="sp-center-indicator">
          <div className="sp-spinner" />
        </div>
      )}

      {!isPlaying && !isBuffering && !streamError && (
        <button
          type="button"
          className="sp-center-play"
          onClick={togglePlay}
          aria-label="Воспроизвести"
        >
          <svg viewBox="0 0 24 24" width="32" height="32" fill="currentColor">
            <path d="M8 5.14v14l11-7-11-7z" />
          </svg>
        </button>
      )}

      {seekBadge && <div className="sp-seek-badge">{seekBadge}</div>}

      {streamError && (
        <div className="sp-error-overlay">
          <div>{streamError}</div>
        </div>
      )}

      {nextCountdown !== null && hasNext && (
        <div
          className="sp-autonext-card"
          onClick={(e) => e.stopPropagation()}
        >
          <span className="sp-autonext-label">
            Следующая серия через {nextCountdown}…
          </span>
          <div className="sp-autonext-actions">
            <button
              type="button"
              className="sp-autonext-go"
              onClick={() => {
                setNextCountdown(null)
                onNext()
              }}
            >
              Смотреть
            </button>
            <button
              type="button"
              className="sp-autonext-cancel"
              onClick={() => setNextCountdown(null)}
            >
              Отмена
            </button>
          </div>
        </div>
      )}

      {(inOpening || inEnding) && (
        <button
          type="button"
          className="sp-skip-btn"
          onClick={() => {
            const v = videoRef.current
            if (!v) return
            const target = inOpening ? op?.stop : ed?.stop
            if (target != null) {
              v.currentTime = Math.min(target, duration || target)
            }
          }}
        >
          <span>{inOpening ? 'Пропустить опенинг' : 'Пропустить эндинг'}</span>
          <svg viewBox="0 0 24 24" width="16" height="16" fill="currentColor">
            <path d="M5 5l9 7-9 7V5zm10 0h2v14h-2V5z" />
          </svg>
        </button>
      )}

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
                onClick={() => setMuted((m) => !m)}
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
                onChange={(e) => {
                  const val = Number(e.target.value)
                  setVolume(val)
                  if (val > 0 && muted) setMuted(false)
                }}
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
                onClick={() => {
                  const next = !autoNext
                  setAutoNext(next)
                  setAutoNextEnabled(next)
                  if (!next) setNextCountdown(null)
                }}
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
                        setSpeed(s)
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
    </div>
  )
}
