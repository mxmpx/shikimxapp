const PROGRESS_KEY = 'shikimx_ep_progress_v1'
const DUB_PREF_KEY = 'shikimx_dub_pref_v1'
const QUALITY_PREF_KEY = 'shikimx_quality_pref_v1'
const AUTO_NEXT_KEY = 'shikimx_auto_next_v1'
const AUTO_MARK_KEY = 'shikimx_auto_mark_watched_v1'
const AUTO_SKIP_OP_KEY = 'shikimx_auto_skip_op_v1'
const AUTO_SKIP_ED_KEY = 'shikimx_auto_skip_ed_v1'
const DEFAULT_SPEED_KEY = 'shikimx_default_speed_v1'
const DEFAULT_VOLUME_KEY = 'shikimx_default_volume_v1'
const TV_MODE_KEY = 'shikimx_player_tv_mode_v1'
const FILL_SCREEN_KEY = 'shikimx_player_fill_screen_v1'
const AUTO_FULLSCREEN_KEY = 'shikimx_player_auto_fs_v1'
const ANIME4K_MODE_KEY = 'shikimx_player_anime4k_v1'
const MAX_PROGRESS_ENTRIES = 200

export type Anime4KMode = 'off' | 'mode-c' | 'mode-a' | 'mode-aa'

export function getAnime4KMode(): Anime4KMode {
  try {
    const raw = localStorage.getItem(ANIME4K_MODE_KEY)
    if (raw === 'mode-c' || raw === 'mode-a' || raw === 'mode-aa') {
      return raw
    }
  } catch {
    // ignore
  }
  return 'off'
}

export function setAnime4KMode(mode: Anime4KMode): void {
  try {
    localStorage.setItem(ANIME4K_MODE_KEY, mode)
  } catch {
    // ignore
  }
}

export const PLAYBACK_SPEEDS = [
  0.5, 0.75, 1, 1.25, 1.5, 1.75, 2, 2.25, 2.5,
] as const
const ALLOWED_SPEEDS = new Set<number>(PLAYBACK_SPEEDS)

interface ProgressEntry {
  time: number
  duration: number
  updatedAt: number
}

function readJson<T>(key: string, fallback: T): T {
  try {
    const raw = localStorage.getItem(key)
    if (!raw) return fallback
    return JSON.parse(raw) as T
  } catch {
    return fallback
  }
}

function writeJson(key: string, value: unknown): void {
  try {
    localStorage.setItem(key, JSON.stringify(value))
  } catch {
    // ignore quota errors
  }
}

export function getEpisodeProgress(
  animeId: number,
  episodeOrdinal: number
): number {
  if (!animeId || !episodeOrdinal) return 0
  const map = readJson<Record<string, ProgressEntry>>(PROGRESS_KEY, {})
  const entry = map[`${animeId}:${episodeOrdinal}`]
  if (!entry || !Number.isFinite(entry.time)) return 0
  // Do not resume if near the very start (< 5s) or already finished (> 95%)
  if (entry.time < 5) return 0
  if (entry.duration > 30 && entry.time / entry.duration > 0.95) return 0
  return Math.floor(entry.time)
}

export function saveEpisodeProgress(
  animeId: number,
  episodeOrdinal: number,
  currentTime: number,
  duration: number
): void {
  if (!animeId || !episodeOrdinal || !Number.isFinite(currentTime)) return
  const map = readJson<Record<string, ProgressEntry>>(PROGRESS_KEY, {})
  const key = `${animeId}:${episodeOrdinal}`

  if (currentTime < 5 || (duration > 30 && currentTime / duration > 0.95)) {
    if (key in map) {
      delete map[key]
      writeJson(PROGRESS_KEY, map)
    }
    return
  }

  map[key] = {
    time: Math.floor(currentTime),
    duration: Number.isFinite(duration) ? Math.floor(duration) : 0,
    updatedAt: Date.now(),
  }

  const keys = Object.keys(map)
  if (keys.length > MAX_PROGRESS_ENTRIES) {
    const sorted = keys.sort(
      (a, b) => (map[b]?.updatedAt || 0) - (map[a]?.updatedAt || 0)
    )
    const pruned: Record<string, ProgressEntry> = {}
    for (const k of sorted.slice(0, MAX_PROGRESS_ENTRIES)) {
      pruned[k] = map[k]
    }
    writeJson(PROGRESS_KEY, pruned)
    return
  }
  writeJson(PROGRESS_KEY, map)
}

export function getEpisodeProgressCount(): number {
  const map = readJson<Record<string, ProgressEntry>>(PROGRESS_KEY, {})
  return Object.keys(map).length
}

export function clearEpisodeProgress(): void {
  try {
    localStorage.removeItem(PROGRESS_KEY)
  } catch {
    // ignore
  }
}

export function getPreferredDub(animeId: number): string | null {
  if (!animeId) return null
  const map = readJson<Record<string, string>>(DUB_PREF_KEY, {})
  return map[String(animeId)] || null
}

export function savePreferredDub(animeId: number, dub: string): void {
  if (!animeId || !dub) return
  const map = readJson<Record<string, string>>(DUB_PREF_KEY, {})
  map[String(animeId)] = dub
  map['__last_global__'] = dub
  writeJson(DUB_PREF_KEY, map)
}

export function getLastGlobalDub(): string | null {
  const map = readJson<Record<string, string>>(DUB_PREF_KEY, {})
  return map['__last_global__'] || null
}

export function getPreferredDubCount(): number {
  const map = readJson<Record<string, string>>(DUB_PREF_KEY, {})
  return Object.keys(map).filter((k) => k !== '__last_global__').length
}

export function clearPreferredDubs(): void {
  try {
    localStorage.removeItem(DUB_PREF_KEY)
  } catch {
    // ignore
  }
}

export function getPreferredQuality(): string | null {
  try {
    return localStorage.getItem(QUALITY_PREF_KEY) || null
  } catch {
    return null
  }
}

export function savePreferredQuality(label: string): void {
  try {
    if (!label) {
      localStorage.removeItem(QUALITY_PREF_KEY)
    } else {
      localStorage.setItem(QUALITY_PREF_KEY, label)
    }
  } catch {
    // ignore
  }
}

export function getAutoNextEnabled(): boolean {
  try {
    const raw = localStorage.getItem(AUTO_NEXT_KEY)
    return raw === null ? true : raw === '1'
  } catch {
    return true
  }
}

export function setAutoNextEnabled(enabled: boolean): void {
  try {
    localStorage.setItem(AUTO_NEXT_KEY, enabled ? '1' : '0')
  } catch {
    // ignore
  }
}

export function getAutoMarkWatchedEnabled(): boolean {
  try {
    const raw = localStorage.getItem(AUTO_MARK_KEY)
    return raw === null ? true : raw === '1'
  } catch {
    return true
  }
}

export function setAutoMarkWatchedEnabled(enabled: boolean): void {
  try {
    localStorage.setItem(AUTO_MARK_KEY, enabled ? '1' : '0')
  } catch {
    // ignore
  }
}

export function getAutoSkipOpeningEnabled(): boolean {
  try {
    return localStorage.getItem(AUTO_SKIP_OP_KEY) === '1'
  } catch {
    return false
  }
}

export function setAutoSkipOpeningEnabled(enabled: boolean): void {
  try {
    localStorage.setItem(AUTO_SKIP_OP_KEY, enabled ? '1' : '0')
  } catch {
    // ignore
  }
}

export function getAutoSkipEndingEnabled(): boolean {
  try {
    return localStorage.getItem(AUTO_SKIP_ED_KEY) === '1'
  } catch {
    return false
  }
}

export function setAutoSkipEndingEnabled(enabled: boolean): void {
  try {
    localStorage.setItem(AUTO_SKIP_ED_KEY, enabled ? '1' : '0')
  } catch {
    // ignore
  }
}

export function getDefaultPlaybackSpeed(): number {
  try {
    const raw = Number(localStorage.getItem(DEFAULT_SPEED_KEY))
    return ALLOWED_SPEEDS.has(raw) ? raw : 1
  } catch {
    return 1
  }
}

export function setDefaultPlaybackSpeed(speed: number): void {
  if (!ALLOWED_SPEEDS.has(speed)) return
  try {
    localStorage.setItem(DEFAULT_SPEED_KEY, String(speed))
  } catch {
    // ignore
  }
}

export function getDefaultVolume(): number {
  try {
    const raw = localStorage.getItem(DEFAULT_VOLUME_KEY)
    if (raw === null) return 0.9
    const val = Number(raw)
    if (!Number.isFinite(val)) return 0.9
    return Math.max(0, Math.min(1, Math.round(val * 100) / 100))
  } catch {
    return 0.9
  }
}

export function setDefaultVolume(volume: number): void {
  if (!Number.isFinite(volume)) return
  const clamped = Math.max(0, Math.min(1, Math.round(volume * 100) / 100))
  try {
    localStorage.setItem(DEFAULT_VOLUME_KEY, String(clamped))
  } catch {
    // ignore
  }
}

export function getTvModeEnabled(): boolean {
  try {
    return localStorage.getItem(TV_MODE_KEY) === '1'
  } catch {
    return false
  }
}

export function setTvModeEnabled(enabled: boolean): void {
  try {
    localStorage.setItem(TV_MODE_KEY, enabled ? '1' : '0')
  } catch {
    // ignore
  }
}

export function getFillScreenEnabled(): boolean {
  try {
    return localStorage.getItem(FILL_SCREEN_KEY) === '1'
  } catch {
    return false
  }
}

export function setFillScreenEnabled(enabled: boolean): void {
  try {
    localStorage.setItem(FILL_SCREEN_KEY, enabled ? '1' : '0')
  } catch {
    // ignore
  }
}

export function getAutoFullscreenEnabled(): boolean {
  try {
    return localStorage.getItem(AUTO_FULLSCREEN_KEY) === '1'
  } catch {
    return false
  }
}

export function setAutoFullscreenEnabled(enabled: boolean): void {
  try {
    localStorage.setItem(AUTO_FULLSCREEN_KEY, enabled ? '1' : '0')
  } catch {
    // ignore
  }
}

export function restoreProgress(
  item: import('../types/anime').ContinueWatchingItem
) {
  if (item.time == null) return
  const local = readJson<Record<string, ProgressEntry>>(PROGRESS_KEY, {})[
    `${item.id}:${item.episode}`
  ]
  if (local && local.updatedAt > Date.parse(item.updated_at || '')) return
  saveEpisodeProgress(item.id, item.episode, item.time, item.duration || 0)
}
