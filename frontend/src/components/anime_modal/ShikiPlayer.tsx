import { usePlayerExtras } from '../../hooks/usePlayerExtras'
import { useDocumentTitle } from '../../hooks/useDocumentTitle'
import { sourceResult } from '../../utils/sourceHealth'
import React, { useEffect, useRef, useState, useCallback } from 'react'
import Hls from 'hls.js'
import { AnimeThemeSong, HlsEpisode, HlsQualitySource } from '../../api/client'
import { getThemeYoutubeUrl } from '../../utils/themeMatch'
import { isEditableEventTarget } from '../../utils/keyboard'
import { useDownloadManager } from '../../context/DownloadManagerContext'
import { useToast } from '../../context/ToastContext'
import {
  Anime4KMode,
  PLAYBACK_SPEEDS,
  getAnime4KMode,
  setAnime4KMode,
  getAutoFullscreenEnabled,
  getAutoNextEnabled,
  getAutoSkipEndingEnabled,
  getAutoSkipOpeningEnabled,
  getDefaultPlaybackSpeed,
  getDefaultVolume,
  getEpisodeProgress,
  getFillScreenEnabled,
  getPreferredQuality,
  getTvModeEnabled,
  saveEpisodeProgress,
  savePreferredQuality,
  setAutoFullscreenEnabled,
  setAutoNextEnabled,
  setAutoSkipEndingEnabled,
  setAutoSkipOpeningEnabled,
  setFillScreenEnabled,
  setTvModeEnabled,
} from '../../utils/playerPreferences'
import { subscribeSettingsChanges } from '../../utils/userSettings'
import {
  PlayerControlsBar,
  PlayerOpenMenu,
  formatTime,
} from './PlayerControlsBar'
import { PlayerSettingsPanel, VideoZoomMode } from './PlayerSettingsPanel'
import { PlayerEpisodeItem, PlayerEpisodesDrawer } from './PlayerEpisodesDrawer'
import { useAnime4K } from '../../hooks/useAnime4K'

interface ShikiPlayerProps {
  nextStream?: string
  animeId?: number
  title: string
  poster?: string
  dubName?: string
  episodePreview?: string
  episodeTitle?: string
  animeOriginalName?: string
  sourceName?: string
  episode: HlsEpisode | null
  openingTheme?: AnimeThemeSong | null
  endingTheme?: AnimeThemeSong | null
  episodes?: PlayerEpisodeItem[]
  onSelectEpisode?: (ordinal: number) => void
  nextEpisodeTitle?: string | null
  hasPrev: boolean
  hasNext: boolean
  onPrev: () => void
  onNext: () => void
  autoPlay?: boolean
  onPlayingChange?: (playing: boolean) => void
  onAllSourcesFailed?: () => void
  onEpisodeWatched?: (episodeOrdinal: number) => void
}

export const ShikiPlayer: React.FC<ShikiPlayerProps> = ({
  animeId,
  title,
  poster = '',
  dubName = '',
  episodePreview = '',
  episodeTitle = '',
  nextStream,
  animeOriginalName = '',
  sourceName = '',
  episode,
  openingTheme = null,
  endingTheme = null,
  episodes,
  onSelectEpisode,
  nextEpisodeTitle,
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
  const anime4kCanvasRef = useRef<HTMLCanvasElement>(null)
  const { showToast } = useToast()
  const hlsRef = useRef<Hls | null>(null)
  const hideTimerRef = useRef<number | null>(null)
  const seekFeedbackTimerRef = useRef<number | null>(null)
  const downloadTimerRef = useRef<number | null>(null)

  // Choose the saved quality before attaching the first media source.
  // Otherwise an initial 720p request consumes resume/autoplay for the actual stream.
  const preferredQualityIndex = () => {
    const preferred = getPreferredQuality()
    return Math.max(
      0,
      episode?.sources?.findIndex((s) => s.label === preferred) ?? 0
    )
  }
  const [qualityIdx, setQualityIdx] = useState(preferredQualityIndex)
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
  const [openMenu, setOpenMenu] = useState<PlayerOpenMenu>(null)
  const [isDownloading, setIsDownloading] = useState(false)
  const [autoNext, setAutoNext] = useState<boolean>(() => getAutoNextEnabled())
  const [autoSkipOpening, setAutoSkipOpening] = useState<boolean>(() =>
    getAutoSkipOpeningEnabled()
  )
  const [autoSkipEnding, setAutoSkipEnding] = useState<boolean>(() =>
    getAutoSkipEndingEnabled()
  )
  const [tvMode, setTvMode] = useState<boolean>(() => getTvModeEnabled())
  const [fillScreen, setFillScreen] = useState<boolean>(() =>
    getFillScreenEnabled()
  )
  const [videoZoom, setVideoZoom] = useState<VideoZoomMode>(() =>
    getFillScreenEnabled() ? 'cover' : '100'
  )
  const [anime4kMode, setAnime4kModeState] = useState<Anime4KMode>(() =>
    getAnime4KMode()
  )
  const handleAnime4KError = useCallback(
    (msg: string) => {
      setAnime4kModeState('off')
      setAnime4KMode('off')
      showToast(msg, 'info')
    },
    [showToast]
  )
  const { active: anime4kActive, supported: anime4kSupported } = useAnime4K({
    videoRef,
    canvasRef: anime4kCanvasRef,
    mode: anime4kMode,
    onFallbackError: handleAnime4KError,
  })
  const handleSelectAnime4K = useCallback(
    (next: Anime4KMode) => {
      setAnime4kModeState(next)
      setAnime4KMode(next)
      if (next !== 'off') {
        const label =
          next === 'mode-aa'
            ? 'Ультра (Mode A+A)'
            : next === 'mode-a'
              ? 'Качество (Mode A)'
              : 'Лёгкий (Mode C)'
        showToast(`Anime4K WebGPU: ${label}`, 'info')
      } else {
        showToast('Anime4K выключен', 'info')
      }
    },
    [showToast]
  )
  const [autoFullscreen, setAutoFullscreen] = useState<boolean>(() =>
    getAutoFullscreenEnabled()
  )
  const [theaterMode, setTheaterMode] = useState(false)
  const [dismissedOp, setDismissedOp] = useState(false)
  const [dismissedEd, setDismissedEd] = useState(false)
  const [nextCountdown, setNextCountdown] = useState<number | null>(null)
  const autoFsTriggeredRef = useRef(false)
  const { startDownload } = useDownloadManager()
  const [hoverTime, setHoverTime] = useState<{
    x: number
    time: number
  } | null>(null)
  const [seekBadge, setSeekBadge] = useState<string | null>(null)
  const [streamError, setStreamError] = useState<string | null>(null)

  const sources = episode?.sources || []
  const cancelNext = useCallback(() => setNextCountdown(null), [])
  const { sleep, setSleep } = usePlayerExtras(
    videoRef,
    nextStream,
    duration > 60 && currentTime >= duration - 60,
    cancelNext
  )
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
      setAutoSkipOpening(getAutoSkipOpeningEnabled())
      setAutoSkipEnding(getAutoSkipEndingEnabled())
      setTvMode(getTvModeEnabled())
      setFillScreen(getFillScreenEnabled())
      setAutoFullscreen(getAutoFullscreenEnabled())
    })
  }, [])

  useEffect(() => {
    setDismissedOp(false)
    setDismissedEd(false)
    autoFsTriggeredRef.current = false
  }, [episode?.id])

  useEffect(() => {
    setQualityIdx(preferredQualityIndex())
    resumeTimeRef.current = 0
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
    let networkRetries = 0,
      mediaRetries = 0
    const success = () => sourceResult(sourceName, true)
    video.addEventListener('playing', success, { once: true })

    const applyResume = () => {
      if (resumeAt > 0) {
        if (Number.isFinite(video.duration) && video.duration > 0) {
          video.currentTime = Math.min(
            resumeAt,
            Math.max(0, video.duration - 1)
          )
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
      if (animeId && episode?.ordinal && video.currentTime >= 5)
        saveEpisodeProgress(
          animeId,
          episode.ordinal,
          video.currentTime,
          video.duration
        )
      setStreamError(errText)
      setIsBuffering(false)
      onAllSourcesFailedRef.current?.()
    }

    if (isHls && Hls.isSupported()) {
      const hls = new Hls({
        enableWorker: true,
        lowLatencyMode: false,
        startFragPrefetch: true,
        maxBufferLength: 30,
        maxMaxBufferLength: 60,
        maxBufferSize: 60 * 1000 * 1000,
        backBufferLength: 30,
        maxBufferHole: 0.5,
        nudgeOffset: 0.2,
        nudgeMaxRetry: 8,
        highBufferWatchdogPeriod: 2,
        fragLoadingTimeOut: 12000,
        fragLoadingMaxRetry: 5,
        fragLoadingRetryDelay: 300,
        fragLoadingMaxRetryTimeout: 10000,
        manifestLoadingTimeOut: 12000,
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
        } else if (
          data.type === Hls.ErrorTypes.MEDIA_ERROR &&
          mediaRetries++ < 2
        ) {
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
        video.removeEventListener('playing', success)
        video.removeEventListener('loadedmetadata', onLoaded)
        video.removeEventListener('error', onErr)
      }
    }

    return () => {
      video.removeEventListener('playing', success)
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

  const seekToTime = useCallback((target: number) => {
    const v = videoRef.current
    if (!v) return
    const maxTime =
      Number.isFinite(v.duration) && v.duration > 0 ? v.duration : target
    const clamped = Math.max(0, Math.min(maxTime, target))

    let inBuffered = false
    for (let i = 0; i < v.buffered.length; i += 1) {
      if (clamped >= v.buffered.start(i) && clamped <= v.buffered.end(i)) {
        inBuffered = true
        break
      }
    }

    const hls = hlsRef.current
    if (hls && !inBuffered) {
      // Abort stale segment downloads immediately so the sought timestamp gets full bandwidth
      hls.stopLoad()
      v.currentTime = clamped
      hls.startLoad(clamped)
    } else {
      v.currentTime = clamped
    }
    setCurrentTime(clamped)
  }, [])

  const seekBy = useCallback(
    (delta: number) => {
      const v = videoRef.current
      if (!v || !Number.isFinite(v.duration)) return
      seekToTime(v.currentTime + delta)
      flashSeekBadge(delta > 0 ? `+${delta}с` : `${delta}с`)
      showControlsTemporarily()
    },
    [seekToTime, flashSeekBadge, showControlsTemporarily]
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

  const toggleTheaterMode = useCallback(() => {
    setTheaterMode((prev) => !prev)
  }, [])

  // Dynamic browser tab title with playback state & episode number
  const playerTabTitle = episode?.ordinal
    ? `${isPlaying ? '▶ ' : ''}Серия ${episode.ordinal} · ${title}`
    : title
  useDocumentTitle(playerTabTitle, 50)

  // Media Session API for mobile notification shade / lockscreen / OS media controls
  useEffect(() => {
    if (typeof navigator === 'undefined' || !('mediaSession' in navigator)) {
      return
    }
    const ms = navigator.mediaSession
    const toAbs = (src?: string | null): string => {
      const s = (src || '').trim()
      if (!s) return ''
      try {
        return new URL(s, window.location.origin).href
      } catch {
        return ''
      }
    }

    const artworkCandidates: MediaImage[] = []
    const epFrameAbs = toAbs(episode?.preview || episodePreview)
    const posterAbs = toAbs(poster)
    const fallbackIconAbs = toAbs('/static/icons/icon-512.png?v=2')

    if (epFrameAbs) {
      artworkCandidates.push({ src: epFrameAbs, sizes: '640x360' })
    }
    if (posterAbs && posterAbs !== epFrameAbs) {
      artworkCandidates.push({ src: posterAbs, sizes: '512x720' })
    }
    if (fallbackIconAbs) {
      artworkCandidates.push({
        src: fallbackIconAbs,
        sizes: '512x512',
        type: 'image/png',
      })
    }

    const epNum = episode?.ordinal
    const epName = (episode?.title || episodeTitle || '').trim()
    const mediaTitle = epNum
      ? epName
        ? `Серия ${epNum} — ${epName}`
        : `Серия ${epNum}`
      : title
    const artistParts = [title, dubName || sourceName].filter(Boolean)

    try {
      if (typeof MediaMetadata !== 'undefined') {
        ms.metadata = new MediaMetadata({
          title: mediaTitle,
          artist: artistParts.join(' · ') || 'Shiki MX App',
          album: 'Shiki MX App',
          artwork: artworkCandidates,
        })
      }
    } catch {
      // Ignore MediaMetadata errors on restricted browsers
    }
  }, [
    title,
    poster,
    dubName,
    sourceName,
    episode?.ordinal,
    episode?.title,
    episode?.preview,
    episodePreview,
    episodeTitle,
  ])

  useEffect(() => {
    if (typeof navigator === 'undefined' || !('mediaSession' in navigator)) {
      return
    }
    const ms = navigator.mediaSession
    ms.playbackState = isPlaying ? 'playing' : 'paused'
  }, [isPlaying])

  useEffect(() => {
    if (
      typeof navigator === 'undefined' ||
      !('mediaSession' in navigator) ||
      typeof navigator.mediaSession.setPositionState !== 'function'
    ) {
      return
    }
    if (!Number.isFinite(duration) || duration <= 0) return
    const pos = Math.max(
      0,
      Math.min(duration, Number.isFinite(currentTime) ? currentTime : 0)
    )
    try {
      navigator.mediaSession.setPositionState({
        duration,
        playbackRate: Number.isFinite(speed) && speed > 0 ? speed : 1,
        position: pos,
      })
    } catch {
      // Ignore invalid position state transitions
    }
  }, [duration, currentTime, speed])

  useEffect(() => {
    if (typeof navigator === 'undefined' || !('mediaSession' in navigator)) {
      return
    }
    const ms = navigator.mediaSession
    const safeSetHandler = (
      action: MediaSessionAction,
      handler: MediaSessionActionHandler | null
    ) => {
      try {
        ms.setActionHandler(action, handler)
      } catch {
        // Unsupported action on this browser
      }
    }

    safeSetHandler('play', () => {
      videoRef.current?.play().catch(() => {})
    })
    safeSetHandler('pause', () => {
      videoRef.current?.pause()
    })
    safeSetHandler('seekbackward', (details) => {
      seekBy(-(details?.seekOffset || 10))
    })
    safeSetHandler('seekforward', (details) => {
      seekBy(details?.seekOffset || 10)
    })
    safeSetHandler('seekto', (details) => {
      if (typeof details?.seekTime === 'number') {
        seekToTime(details.seekTime)
      }
    })
    safeSetHandler('previoustrack', hasPrev ? () => onPrev() : null)
    safeSetHandler('nexttrack', hasNext ? () => onNext() : null)

    return () => {
      const actions: MediaSessionAction[] = [
        'play',
        'pause',
        'seekbackward',
        'seekforward',
        'seekto',
        'previoustrack',
        'nexttrack',
      ]
      actions.forEach((a) => safeSetHandler(a, null))
      ms.playbackState = 'none'
      try {
        ms.metadata = null
      } catch {
        // ignore
      }
    }
  }, [hasPrev, hasNext, onPrev, onNext, seekBy, seekToTime])

  useEffect(() => {
    const active = theaterMode && !isFullscreen
    document.body.classList.toggle('sp-theater-active', active)
    return () => {
      document.body.classList.remove('sp-theater-active')
    }
  }, [theaterMode, isFullscreen])

  const stepSpeed = useCallback(
    (delta: number) => {
      setSpeed((curr) => {
        const idx = PLAYBACK_SPEEDS.indexOf(
          curr as (typeof PLAYBACK_SPEEDS)[number]
        )
        const base = idx === -1 ? PLAYBACK_SPEEDS.indexOf(1) : idx
        const nextIdx = Math.max(
          0,
          Math.min(PLAYBACK_SPEEDS.length - 1, base + delta)
        )
        const nextVal = PLAYBACK_SPEEDS[nextIdx]
        flashSeekBadge(`${nextVal}×`)
        return nextVal
      })
    },
    [flashSeekBadge]
  )

  useEffect(() => {
    const onKeyDown = (e: KeyboardEvent) => {
      if (e.ctrlKey || e.metaKey || e.altKey || isEditableEventTarget(e)) return

      // Yield keyboard shortcuts to MiniShikiPlayer (OP/ED or Sakuga) while it is open
      if (
        document.querySelector('.sp-root.sp-mini') &&
        document.fullscreenElement !== containerRef.current
      ) {
        return
      }

      const activeEl = document.activeElement as HTMLElement | null
      const inControls = Boolean(activeEl?.closest('.sp-controls-row'))

      if (e.key === 'Escape') {
        if (openMenu) {
          e.preventDefault()
          e.stopPropagation()
          e.stopImmediatePropagation()
          setOpenMenu(null)
          return
        }
        if (tvMode && inControls) {
          e.preventDefault()
          e.stopPropagation()
          e.stopImmediatePropagation()
          activeEl?.blur()
          return
        }
        if (theaterMode && !document.fullscreenElement) {
          e.preventDefault()
          e.stopPropagation()
          e.stopImmediatePropagation()
          setTheaterMode(false)
          return
        }
      }

      // When settings or episodes menu is open, let its own keyboard handler manage arrows/Enter
      if (openMenu) return

      /* ── Isolated TV / D-pad keyboard mode ── */
      if (tvMode) {
        const focusPlayBtn = () => {
          setControlsVisible(true)
          const btn =
            containerRef.current?.querySelector<HTMLElement>(
              '.sp-controls-row .sp-play-btn'
            ) ||
            containerRef.current?.querySelector<HTMLElement>(
              '.sp-controls-row button:not([disabled])'
            )
          btn?.focus()
        }

        if (e.key === 'ArrowDown') {
          e.preventDefault()
          if (!inControls) focusPlayBtn()
        } else if (e.key === 'ArrowUp') {
          e.preventDefault()
          if (inControls) {
            activeEl?.blur()
          } else {
            focusPlayBtn()
          }
        } else if (e.key === 'ArrowRight') {
          if (!inControls) {
            e.preventDefault()
            seekBy(10)
          }
        } else if (e.key === 'ArrowLeft') {
          if (!inControls) {
            e.preventDefault()
            seekBy(-10)
          }
        } else if (e.code === 'Space' || e.key === 'Enter') {
          if (!inControls) {
            e.preventDefault()
            togglePlay()
          }
        }
        return
      }

      /* ── Standard desktop pointer keyboard mode ── */
      if (e.code === 'Space') {
        e.preventDefault()
        e.stopPropagation()
        togglePlay()
      } else if (e.key === 'k' || e.key === 'K') {
        e.preventDefault()
        togglePlay()
      } else if (e.key === 'ArrowRight') {
        e.preventDefault()
        seekBy(10)
      } else if (e.key === 'ArrowLeft') {
        e.preventDefault()
        seekBy(-10)
      } else if (e.key === 'ArrowUp') {
        e.preventDefault()
        setVolume((v) => {
          const next = Math.min(1, Math.round((v + 0.05) * 100) / 100)
          flashSeekBadge(`Громкость ${Math.round(next * 100)}%`)
          return next
        })
        setMuted(false)
      } else if (e.key === 'ArrowDown') {
        e.preventDefault()
        setVolume((v) => {
          const next = Math.max(0, Math.round((v - 0.05) * 100) / 100)
          flashSeekBadge(`Громкость ${Math.round(next * 100)}%`)
          return next
        })
      } else if (e.key === 'l' || e.key === 'L') {
        seekBy(10)
      } else if (e.key === 'j' || e.key === 'J') {
        seekBy(-10)
      } else if (e.key === 'f' || e.key === 'F') {
        toggleFullscreen()
      } else if (e.key === 't' || e.key === 'T') {
        if (!document.fullscreenElement) toggleTheaterMode()
      } else if (e.key === 'p' || e.key === 'P') {
        void togglePiP()
      } else if (e.key === 'm' || e.key === 'M') {
        setMuted((m) => !m)
      } else if (e.key === '<' || (e.shiftKey && e.code === 'Comma')) {
        e.preventDefault()
        stepSpeed(-1)
      } else if (e.key === '>' || (e.shiftKey && e.code === 'Period')) {
        e.preventDefault()
        stepSpeed(1)
      }
    }
    window.addEventListener('keydown', onKeyDown, true)
    return () => window.removeEventListener('keydown', onKeyDown, true)
  }, [
    togglePlay,
    seekBy,
    toggleFullscreen,
    toggleTheaterMode,
    togglePiP,
    stepSpeed,
    flashSeekBadge,
    openMenu,
    theaterMode,
    tvMode,
  ])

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
    const ratio = Math.max(0, Math.min(1, (e.clientX - rect.left) / rect.width))
    seekToTime(ratio * duration)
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

  const playerControlsVisible =
    controlsVisible || !isPlaying || Boolean(openMenu)
  const showSkipOpening = inOpening && !dismissedOp
  const showSkipEnding = !showSkipOpening && inEnding && !dismissedEd

  const handleSelectVideoZoom = useCallback((nextZoom: VideoZoomMode) => {
    setVideoZoom(nextZoom)
    const nextFill = nextZoom === 'cover'
    setFillScreen(nextFill)
    setFillScreenEnabled(nextFill)
  }, [])

  const captureScreenshot = useCallback(() => {
    const v = videoRef.current
    if (!v || v.videoWidth === 0 || v.videoHeight === 0) {
      showToast('Дождитесь загрузки видео для скриншота', 'info')
      return
    }
    try {
      const canvas = document.createElement('canvas')
      canvas.width = v.videoWidth
      canvas.height = v.videoHeight
      const ctx = canvas.getContext('2d')
      if (!ctx) return
      ctx.drawImage(v, 0, 0, canvas.width, canvas.height)
      const dataUrl = canvas.toDataURL('image/png')
      const safeName = (title || `anime_${animeId || 0}`)
        .replace(/[^a-zA-Z0-9а-яА-ЯёЁ_-]+/g, '_')
        .slice(0, 48)
      const epNum = episode?.ordinal ?? 1
      const ts = formatTime(v.currentTime).replace(/:/g, '-')
      const link = document.createElement('a')
      link.href = dataUrl
      link.download = `${safeName}_ep${epNum}_${ts}.png`
      document.body.appendChild(link)
      link.click()
      document.body.removeChild(link)
      showToast('Скриншот кадра сохранён', 'success')
    } catch {
      showToast('Скриншот недоступен для этого видеоисточника', 'error')
    }
  }, [animeId, title, episode?.ordinal, showToast])

  const settingsPanelProps = {
    sleep,
    onSelectSleep: (value: number) => {
      cancelNext()
      setSleep(value)
    },
    sources,
    qualityIdx,
    onSelectQuality: handleQualitySwitch,
    speed,
    onSelectSpeed: setSpeed,
    fillScreen,
    onToggleFillScreen: () => {
      setFillScreen((prev) => {
        const next = !prev
        setFillScreenEnabled(next)
        setVideoZoom(next ? 'cover' : '100')
        return next
      })
    },
    videoZoom,
    onSelectVideoZoom: handleSelectVideoZoom,
    anime4kMode,
    anime4kSupported,
    onSelectAnime4K: handleSelectAnime4K,
    autoSkipOpening,
    onToggleAutoSkipOpening: () => {
      setAutoSkipOpening((prev) => {
        const next = !prev
        setAutoSkipOpeningEnabled(next)
        return next
      })
    },
    autoSkipEnding,
    onToggleAutoSkipEnding: () => {
      setAutoSkipEnding((prev) => {
        const next = !prev
        setAutoSkipEndingEnabled(next)
        return next
      })
    },
    autoNext,
    onToggleAutoNext: () => {
      setAutoNext((prev) => {
        const next = !prev
        setAutoNextEnabled(next)
        if (!next) setNextCountdown(null)
        return next
      })
    },
    autoFullscreen,
    onToggleAutoFullscreen: () => {
      setAutoFullscreen((prev) => {
        const next = !prev
        setAutoFullscreenEnabled(next)
        return next
      })
    },
    onToggleTvMode: () => {
      setTvMode((prev) => {
        const next = !prev
        setTvModeEnabled(next)
        return next
      })
    },
  }

  return (
    <div
      ref={containerRef}
      data-input={tvMode ? 'tv' : 'pointer'}
      className={`sp-root ${playerControlsVisible ? 'sp-controls-visible' : ''} ${tvMode ? 'sp-tv-mode' : ''} ${theaterMode && !isFullscreen ? 'sp-theater' : ''}`}
      onPointerMove={(event) => {
        if (event.pointerType !== 'touch') showControlsTemporarily()
      }}
      onMouseLeave={() => {
        if (isPlaying && !openMenu) setControlsVisible(false)
      }}
    >
      <video
        ref={videoRef}
        crossOrigin="anonymous"
        className={`sp-video ${fillScreen ? 'sp-video-fill' : ''}`}
        style={
          videoZoom === '110'
            ? { transform: 'scale(1.1)' }
            : videoZoom === '125'
              ? { transform: 'scale(1.25)' }
              : undefined
        }
        playsInline
        onClick={(event) => {
          if (
            (event.nativeEvent as PointerEvent).pointerType === 'touch' &&
            !playerControlsVisible
          ) {
            showControlsTemporarily()
            return
          }
          if (openMenu) {
            setOpenMenu(null)
            return
          }
          togglePlay()
        }}
        onDoubleClick={toggleFullscreen}
        onPlay={() => {
          setIsPlaying(true)
          onPlayingChange?.(true)
          showControlsTemporarily()
          if (
            autoFullscreen &&
            !autoFsTriggeredRef.current &&
            !document.fullscreenElement
          ) {
            autoFsTriggeredRef.current = true
            containerRef.current?.requestFullscreen?.().catch(() => {})
          }
        }}
        onPause={() => {
          setIsPlaying(false)
          onPlayingChange?.(false)
          setControlsVisible(true)
          const v = videoRef.current
          if (animeId && episode?.ordinal && v && v.currentTime > 5) {
            saveEpisodeProgress(
              animeId,
              episode.ordinal,
              v.currentTime,
              v.duration
            )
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
          if (sleep === -1) {
            setSleep(0)
            return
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
              saveEpisodeProgress(
                animeId,
                episode.ordinal,
                v.currentTime,
                v.duration
              )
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
      {anime4kMode !== 'off' && (
        <canvas
          ref={anime4kCanvasRef}
          aria-hidden="true"
          className={`sp-video ${fillScreen ? 'sp-video-fill' : ''}`}
          style={{
            position: 'absolute',
            inset: 0,
            pointerEvents: 'none',
            opacity: anime4kActive ? 1 : 0,
            transition: 'opacity 0.18s ease',
            ...(videoZoom === '110'
              ? { transform: 'scale(1.1)' }
              : videoZoom === '125'
                ? { transform: 'scale(1.25)' }
                : {}),
          }}
        />
      )}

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
        <div className="sp-top-badges">
          {anime4kActive && (
            <span className="sp-tv-badge" title="Улучшение Anime4K (WebGPU)">
              4K
            </span>
          )}
          {tvMode && <span className="sp-tv-badge">TV</span>}
          {sourceName && (
            <span className="sp-source-tag" title={`Источник: ${sourceName}`}>
              {sourceName}
            </span>
          )}
          {activeSource && (
            <span className="sp-quality-tag">{activeSource.label}</span>
          )}
          {theaterMode && !isFullscreen && (
            <button
              type="button"
              className="sp-theater-exit-btn"
              onClick={(e) => {
                e.stopPropagation()
                setTheaterMode(false)
              }}
              title="Выйти из режима кинотеатра (Esc)"
              aria-label="Выйти из режима кинотеатра"
            >
              ✕
            </button>
          )}
        </div>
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
        <div className="sp-autonext-card" onClick={(e) => e.stopPropagation()}>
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

      {(showSkipOpening || showSkipEnding) &&
        (playerControlsVisible ||
          currentTime -
            (showSkipOpening ? (op?.start ?? 0) : (ed?.start ?? 0)) <
            10) &&
        (() => {
          const currentTheme = showSkipOpening ? openingTheme : endingTheme
          return (
            <div className="sp-skip-stack" onClick={(e) => e.stopPropagation()}>
              {currentTheme && (
                <a
                  href={getThemeYoutubeUrl(
                    currentTheme,
                    animeOriginalName || title
                  )}
                  target="_blank"
                  rel="noopener noreferrer"
                  className="sp-skip-theme-card"
                  title={`${currentTheme.title}${currentTheme.artist ? ` — ${currentTheme.artist}` : ''} (открыть на YouTube)`}
                >
                  <span
                    className={`sp-skip-theme-tag ${currentTheme.type === 'opening' ? 'op' : 'ed'}`}
                  >
                    <i className="ti ti-music" />
                    <span>
                      {currentTheme.type === 'opening' ? 'OP' : 'ED'}{' '}
                      {currentTheme.number}
                    </span>
                  </span>
                  <span className="sp-skip-theme-meta">
                    <span className="sp-skip-theme-title">
                      {currentTheme.title}
                    </span>
                    {currentTheme.artist && (
                      <span className="sp-skip-theme-artist">
                        {currentTheme.artist}
                      </span>
                    )}
                  </span>
                  <i
                    className="ti ti-brand-youtube sp-skip-theme-yt"
                    aria-hidden="true"
                  />
                </a>
              )}
              <div className="sp-skip-group">
                <button
                  type="button"
                  className="sp-skip-btn"
                  aria-label={
                    showSkipOpening ? 'Пропустить опенинг' : 'Пропустить эндинг'
                  }
                  onClick={() => {
                    const v = videoRef.current
                    if (!v) return
                    const target = showSkipOpening ? op?.stop : ed?.stop
                    if (target != null) {
                      v.currentTime = Math.min(target, duration || target)
                    }
                  }}
                >
                  <span>
                    {showSkipOpening
                      ? 'Пропустить опенинг'
                      : 'Пропустить эндинг'}
                  </span>
                  <svg
                    viewBox="0 0 24 24"
                    width="16"
                    height="16"
                    fill="currentColor"
                  >
                    <path d="M5 5l9 7-9 7V5zm10 0h2v14h-2V5z" />
                  </svg>
                </button>
                <button
                  type="button"
                  className="sp-skip-dismiss"
                  onClick={() => {
                    if (showSkipOpening) setDismissedOp(true)
                    else setDismissedEd(true)
                  }}
                  title="Не пропускать"
                  aria-label="Не пропускать"
                >
                  <span>Не пропускать</span>
                  <i className="ti ti-x" aria-hidden="true" />
                </button>
              </div>
            </div>
          )
        })()}

      {openMenu === 'episodes' &&
        episodes &&
        episodes.length > 0 &&
        onSelectEpisode && (
          <PlayerEpisodesDrawer
            episodes={episodes}
            currentOrdinal={episode?.ordinal || 1}
            tvMode={tvMode}
            onSelectEpisode={onSelectEpisode}
            onClose={() => setOpenMenu(null)}
          />
        )}

      {openMenu === 'settings' && tvMode && (
        <PlayerSettingsPanel
          {...settingsPanelProps}
          tvMode={true}
          onClose={() => setOpenMenu(null)}
        />
      )}

      <PlayerControlsBar
        episode={episode}
        sources={sources}
        qualityIdx={qualityIdx}
        isPlaying={isPlaying}
        currentTime={currentTime}
        duration={duration}
        progressPct={progressPct}
        bufferedPct={bufferedPct}
        op={op}
        ed={ed}
        hoverTime={hoverTime}
        setHoverTime={setHoverTime}
        handleProgressSeek={handleProgressSeek}
        handleProgressHover={handleProgressHover}
        togglePlay={togglePlay}
        seekBy={seekBy}
        hasPrev={hasPrev}
        hasNext={hasNext}
        nextEpisodeTitle={nextEpisodeTitle}
        onPrev={onPrev}
        onNext={onNext}
        hasEpisodesList={Boolean(
          episodes && episodes.length > 1 && onSelectEpisode
        )}
        volume={volume}
        muted={muted}
        onToggleMute={() => setMuted((m) => !m)}
        onVolumeChange={(val) => {
          setVolume(val)
          if (val > 0 && muted) setMuted(false)
        }}
        openMenu={openMenu}
        setOpenMenu={setOpenMenu}
        isDownloading={isDownloading}
        triggerDownload={triggerDownload}
        onScreenshot={captureScreenshot}
        togglePiP={togglePiP}
        theaterMode={theaterMode}
        toggleTheaterMode={toggleTheaterMode}
        toggleFullscreen={toggleFullscreen}
        isFullscreen={isFullscreen}
        tvMode={tvMode}
        settingsPanelProps={settingsPanelProps}
      />
    </div>
  )
}
