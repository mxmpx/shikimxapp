import React, { useEffect } from 'react'
import { HlsEpisode } from '../api/client'

interface UsePlayerMediaSessionParams {
  videoRef: React.RefObject<HTMLVideoElement | null>
  title: string
  poster?: string
  dubName?: string
  sourceName?: string
  episode: HlsEpisode | null
  episodePreview?: string
  episodeTitle?: string
  isPlaying: boolean
  duration: number
  currentTime: number
  speed: number
  hasPrev: boolean
  hasNext: boolean
  onPrev: () => void
  onNext: () => void
  seekBy: (delta: number) => void
  seekToTime: (target: number) => void
}

/**
 * Integrates ShikiPlayer with the Web Media Session API for mobile lockscreen,
 * OS media keys, notification shade artwork, and position bar scrubbing.
 */
export function usePlayerMediaSession({
  videoRef,
  title,
  poster = '',
  dubName = '',
  sourceName = '',
  episode,
  episodePreview = '',
  episodeTitle = '',
  isPlaying,
  duration,
  currentTime,
  speed,
  hasPrev,
  hasNext,
  onPrev,
  onNext,
  seekBy,
  seekToTime,
}: UsePlayerMediaSessionParams): void {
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
    navigator.mediaSession.playbackState = isPlaying ? 'playing' : 'paused'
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
  }, [videoRef, hasPrev, hasNext, onPrev, onNext, seekBy, seekToTime])
}
