import { recordWatch } from '../utils/watchHistory'
import { useCallback, useEffect, useRef, type SyntheticEvent } from 'react'
import type { AnimeDetail, ContinueWatchingItem } from '../types/anime'
import { saveContinueWatching } from '../api/user'
import { saveEpisodeProgress } from '../utils/playerPreferences'

let pending = Promise.resolve()
export function usePlaybackProgress(
  anime: AnimeDetail | null,
  episode: number,
  dub: string,
  authorized: boolean
) {
  const latest = useRef<ContinueWatchingItem | null>(null)
  const sent = useRef(0)
  const elapsed = useRef(0)
  const last = useRef(0)
  const flush = useCallback(() => {
    const item = latest.current
    if (!item) return
    latest.current = null
    sent.current = Date.now()
    saveEpisodeProgress(
      item.id,
      item.episode,
      item.time || 0,
      item.duration || 0
    )
    recordWatch({ ...item, time: position.current }, elapsed.current)
    elapsed.current = 0
    pending = pending
      .then(async () => {
        if (await saveContinueWatching(item, authorized))
          window.dispatchEvent(new Event('mx-progress'))
      })
      .catch(() => {})
  }, [authorized])
  const position = useRef(0)
  useEffect(() => {
    window.addEventListener('pagehide', flush)
    return () => {
      window.removeEventListener('pagehide', flush)
      flush()
      sent.current = 0
      last.current = 0
    }
  }, [anime?.id, episode, flush])
  function record(e: SyntheticEvent) {
    const v = e.target
    if (
      !anime ||
      !(v instanceof HTMLVideoElement) ||
      !v.matches('.sp-video') ||
      !Number.isFinite(v.duration) ||
      !v.duration ||
      v.currentTime < 1
    )
      return
    const now = performance.now()
    if (last.current && now - last.current < 2000)
      elapsed.current += (now - last.current) / 1000
    last.current = v.paused ? 0 : now
    position.current = Math.floor(v.currentTime)
    latest.current = {
      id: anime.id,
      title: anime.russian || anime.name,
      image: anime.image,
      episode,
      total_episodes: anime.episodes,
      translation: dub,
      time:
        v.currentTime < 5 || v.currentTime / v.duration > 0.95
          ? 0
          : Math.floor(v.currentTime),
      duration: Math.floor(v.duration),
      updated_at: new Date().toISOString(),
    }
    if (e.type !== 'timeupdate' || Date.now() - sent.current >= 30000) {
      flush()
    }
  }
  function recordEmbed(e: SyntheticEvent) {
    if (!anime || !(e.target instanceof HTMLIFrameElement)) return
    const item = {
      id: anime.id,
      title: anime.russian || anime.name,
      image: anime.image,
      episode,
      translation: dub,
      total_episodes: anime.episodes,
      updated_at: new Date().toISOString(),
    }
    pending = pending
      .then(async () => {
        if (await saveContinueWatching(item, authorized))
          window.dispatchEvent(new Event('mx-progress'))
      })
      .catch(() => {})
  }
  return {
    onLoadCapture: recordEmbed,
    onTimeUpdateCapture: record,
    onPauseCapture: record,
    onEndedCapture: record,
  }
}
