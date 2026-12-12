const PROGRESS_KEY = 'shikimx_ep_progress_v1'
const DUB_PREF_KEY = 'shikimx_dub_pref_v1'
const QUALITY_PREF_KEY = 'shikimx_quality_pref_v1'
const AUTO_NEXT_KEY = 'shikimx_auto_next_v1'
const AUTO_MARK_KEY = 'shikimx_auto_mark_watched_v1'
const MAX_PROGRESS_ENTRIES = 200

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

  if (currentTime < 5 || (duration > 30 && currentTime / duration > 0.96)) {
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

export function getPreferredQuality(): string | null {
  try {
    return localStorage.getItem(QUALITY_PREF_KEY) || null
  } catch {
    return null
  }
}

export function savePreferredQuality(label: string): void {
  if (!label) return
  try {
    localStorage.setItem(QUALITY_PREF_KEY, label)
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
