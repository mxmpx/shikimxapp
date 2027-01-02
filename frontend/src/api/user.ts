import {
  AppInfo,
  ContinueWatchingItem,
  RateItem,
  UserProfile,
} from '../types/anime'
import { fetchJsonOrThrow } from './http'
import { invalidateDetailsCache } from './anime'

const LOCAL_STORAGE_CONTINUE_KEY = 'shikimx_continue_watching'

function getLocalContinueList(): ContinueWatchingItem[] {
  try {
    const raw = localStorage.getItem(LOCAL_STORAGE_CONTINUE_KEY)
    if (raw) {
      const parsed = JSON.parse(raw)
      return Array.isArray(parsed) ? parsed : []
    }
  } catch {}
  return []
}

function saveLocalContinueList(list: ContinueWatchingItem[]) {
  try {
    if (list.length === 0) {
      localStorage.removeItem(LOCAL_STORAGE_CONTINUE_KEY)
      return
    }
    localStorage.setItem(
      LOCAL_STORAGE_CONTINUE_KEY,
      JSON.stringify(list.slice(0, 30))
    )
  } catch {}
}

export function clearLocalContinueList(): void {
  try {
    localStorage.removeItem(LOCAL_STORAGE_CONTINUE_KEY)
  } catch {}
}

export async function fetchContinueWatching(
  isAuthenticated?: boolean
): Promise<ContinueWatchingItem[]> {
  try {
    const res = await fetch('/api/continue_watching')
    if (res.ok) {
      const data = await res.json()
      if (Array.isArray(data)) {
        if (isAuthenticated) return data
        // Guest cookies keep only id, title and ep. Preserve local timestamps and artwork.
        const local = getLocalContinueList()
        const ids = new Set(local.map((x) => Number(x.id)))
        return [
          ...local,
          ...data
            .filter((x) => x && x.ep && !ids.has(Number(x.id)))
            .map((x) => ({ ...x, episode: x.ep })),
        ].slice(0, 30)
      }
    }
  } catch (e) {
    console.error('Ошибка продолжения просмотра:', e)
  }
  return isAuthenticated ? [] : getLocalContinueList()
}

export async function saveContinueWatching(
  item: ContinueWatchingItem,
  isAuthenticated?: boolean
): Promise<boolean> {
  if (!isAuthenticated) {
    const current = getLocalContinueList().filter(
      (x) => String(x.id) !== String(item.id)
    )
    current.unshift(item)
    saveLocalContinueList(current)
  }

  try {
    const res = await fetch('/api/continue_watching', {
      method: 'POST',
      headers: {
        'Content-Type': 'application/json',
        'X-Requested-With': 'XMLHttpRequest',
      },
      body: JSON.stringify(item),
      keepalive: true,
    })
    return res.ok
  } catch {
    return !isAuthenticated
  }
}

export async function deleteContinueWatching(
  animeId: number,
  isAuthenticated?: boolean
): Promise<boolean> {
  const current = getLocalContinueList().filter(
    (x) => Number(x.id) !== Number(animeId)
  )
  saveLocalContinueList(current)

  try {
    const res = await fetch(`/api/continue_watching/${animeId}`, {
      method: 'DELETE',
      headers: { 'X-Requested-With': 'XMLHttpRequest' },
    })
    return res.ok
  } catch {
    return !isAuthenticated
  }
}

// ─── USER RATES, FAVOURITES, FRIENDS, HISTORY ───

let ratesRequest: Promise<RateItem[]> | undefined
export function fetchRates() {
  return (ratesRequest ??= loadRates().finally(() => {
    ratesRequest = undefined
  }))
}
async function loadRates(): Promise<RateItem[]> {
  const data = await fetchJsonOrThrow<RateItem[]>(
    '/api/tab/rates',
    'Ошибка загрузки списков'
  )
  return Array.isArray(data) ? data : []
}

export async function updateUserRate(
  targetId: number,
  status: string,
  episodes: number,
  score: number,
  text = '',
  targetType: 'Anime' | 'Manga' = 'Anime',
  chapters = 0,
  volumes = 0
): Promise<boolean> {
  try {
    const payload: Record<string, unknown> = {
      target_id: targetId,
      target_type: targetType,
      status,
      score,
      text,
    }
    if (targetType === 'Anime') {
      payload.episodes = episodes
    } else {
      payload.chapters = chapters
      payload.volumes = volumes
    }
    const res = await fetch('/api/rate', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify(payload),
    })
    if (res.ok) {
      invalidateDetailsCache(targetId, targetType)
    }
    return res.ok
  } catch (e) {
    console.error('Ошибка сохранения статуса:', e)
    return false
  }
}

export async function incrementUserRate(
  targetId: number,
  targetType: 'Anime' | 'Manga' = 'Anime',
  totalCount = 0
): Promise<boolean> {
  try {
    const res = await fetch('/api/rate/increment', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({
        target_id: targetId,
        target_type: targetType,
        total_count: totalCount || 0,
      }),
    })
    if (res.ok) {
      invalidateDetailsCache(targetId, targetType)
    }
    return res.ok
  } catch (e) {
    console.error('Ошибка инкремента прогресса:', e)
    return false
  }
}

export async function deleteUserRate(
  targetId: number,
  targetType: 'Anime' | 'Manga' = 'Anime',
  rateId?: number
): Promise<boolean> {
  try {
    const url = rateId ? `/api/rate/${rateId}` : '/api/rate'
    const res = await fetch(url, {
      method: 'DELETE',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({
        id: rateId,
        target_id: targetId,
        target_type: targetType,
      }),
    })
    if (res.ok) {
      invalidateDetailsCache(targetId, targetType)
    }
    return res.ok
  } catch (e) {
    console.error('Ошибка удаления из списка:', e)
    return false
  }
}

export async function fetchFavourites(): Promise<any> {
  return fetchJsonOrThrow('/api/tab/favourites', 'Ошибка загрузки избранного')
}

export async function fetchFriends(): Promise<{
  friends: any[]
  clubs: any[]
}> {
  return fetchJsonOrThrow('/api/tab/friends', 'Ошибка загрузки друзей')
}

export async function fetchHistory(): Promise<any[]> {
  const data = await fetchJsonOrThrow<any[]>(
    '/api/tab/history',
    'Ошибка загрузки истории'
  )
  return Array.isArray(data) ? data : []
}

export type UserProfileResult =
  | { status: 'authenticated'; profile: UserProfile }
  | { status: 'unauthorized' }
  | { status: 'error'; error: string }

export async function fetchUserProfileWithStatus(): Promise<UserProfileResult> {
  try {
    const res = await fetch('/api/profile')
    if (res.status === 401 || res.status === 403) {
      return { status: 'unauthorized' }
    }
    if (!res.ok) {
      return { status: 'error', error: `HTTP ${res.status}` }
    }
    const data = await res.json()
    if (data && data.authenticated === false) {
      return { status: 'unauthorized' }
    }
    if (data && data.nickname) {
      return {
        status: 'authenticated',
        profile: {
          id: data.id,
          nickname: data.nickname,
          auth_provider: data.auth_provider,
          email: data.email,
          avatar:
            data.avatar ||
            (data.image && (data.image.x160 || data.image.x80)) ||
            '/static/icons/icon-192.png?v=2',
          stats: data.stats,
        },
      }
    }
    return { status: 'unauthorized' }
  } catch (err: any) {
    return {
      status: 'error',
      error: err?.message || 'Ошибка сети при загрузке профиля',
    }
  }
}

export async function fetchUserProfile(): Promise<UserProfile | null> {
  const result = await fetchUserProfileWithStatus()
  return result.status === 'authenticated' ? result.profile : null
}

export async function fetchAboutInfo(): Promise<AppInfo> {
  try {
    const res = await fetch('/api/about')
    if (res.ok) return res.json()
  } catch (e) {
    console.error('Ошибка about:', e)
  }
  return {
    version: '1.0.0',
    app_name: 'Shiki MX App',
    description: '',
    features: [],
    stack: [],
  }
}

export async function fetchSettings(): Promise<any> {
  try {
    const res = await fetch('/api/settings')
    if (res.ok) return res.json()
  } catch (e) {
    console.error('Ошибка settings:', e)
  }
  return {}
}

export async function saveSettings(
  settings: Record<string, any>
): Promise<boolean> {
  try {
    const res = await fetch('/api/settings', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify(settings),
    })
    return res.ok
  } catch {
    return false
  }
}
