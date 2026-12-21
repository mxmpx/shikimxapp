import {
  CatalogItem,
  MangaItem,
  CalendarEntry,
  ExploreFeed,
} from '../types/anime'
import { fetchJsonOrThrow } from './http'

const CATALOG_CACHE_TTL_MS = 5 * 60 * 1000
const _catalogCache = new Map<string, { data: unknown; exp: number }>()

function getCatalogCache<T>(key: string): T | null {
  const hit = _catalogCache.get(key)
  if (hit && Date.now() < hit.exp) return hit.data as T
  return null
}

function setCatalogCache(key: string, data: unknown): void {
  if (_catalogCache.size > 150) _catalogCache.clear()
  _catalogCache.set(key, { data, exp: Date.now() + CATALOG_CACHE_TTL_MS })
}

export async function searchAnime(
  query: string,
  signal?: AbortSignal
): Promise<CatalogItem[]> {
  if (!query.trim()) return []
  const res = await fetch(`/api/search?q=${encodeURIComponent(query)}`, {
    signal,
  })
  if (!res.ok) return []
  const data = await res.json()
  return Array.isArray(data) ? data : data.animes || []
}

export interface FetchCatalogParams {
  signal?: AbortSignal
  page?: number
  genre?: string
  season?: string
  kind?: string
  status?: string
  score?: string
  order?: string
  search?: string
}

const KNOWN_ORDER_VALUES = new Set([
  'popularity',
  'ranked',
  'aired_on',
  'name',
  'id',
  'random',
  'status',
  'episodes',
])

export async function fetchCatalog(
  pageOrParams: number | FetchCatalogParams = 1,
  genre = '',
  season = '',
  kind = '',
  status = '',
  score = '',
  order = 'popularity'
): Promise<CatalogItem[]> {
  const p: FetchCatalogParams =
    typeof pageOrParams === 'object' && pageOrParams !== null
      ? pageOrParams
      : {
          page: pageOrParams,
          genre,
          season,
          kind,
          status,
          score,
          order,
        }

  const page = p.page || 1
  let finalOrder = p.order || 'popularity'
  let finalSeason = p.season || ''

  // If order was accidentally passed in the season position (e.g. fetchCatalog(page, genre, 'popularity'))
  if (finalSeason && KNOWN_ORDER_VALUES.has(finalSeason)) {
    finalOrder = finalSeason
    finalSeason = ''
  }

  const params = new URLSearchParams({
    page: String(page),
    limit: '48',
    order: finalOrder,
  })
  if (p.genre) params.set('genre', p.genre)
  if (finalSeason) params.set('season', finalSeason)
  if (p.kind) params.set('kind', p.kind)
  if (p.status) params.set('status', p.status)
  if (p.score) params.set('score', p.score)
  if (p.search) params.set('search', p.search)

  const url = `/api/catalog?${params.toString()}`
  const cached = getCatalogCache<CatalogItem[]>(url)
  if (cached) return cached

  const res = await fetch(url, { signal: p.signal })
  if (!res.ok) {
    throw new Error(`Ошибка загрузки каталога (${res.status})`)
  }
  const data = await res.json()
  const list = Array.isArray(data) ? data : data.animes || []
  setCatalogCache(url, list)
  return list
}

let _cachedExplore: { data: ExploreFeed; exp: number } | null = null
let _pendingExplore: Promise<ExploreFeed> | null = null

export async function fetchExplore(forceRefresh = false): Promise<ExploreFeed> {
  const now = Date.now()
  if (!forceRefresh && _cachedExplore && now < _cachedExplore.exp) {
    return _cachedExplore.data
  }
  if (!forceRefresh && _pendingExplore) {
    return _pendingExplore
  }

  const promise = (async () => {
    try {
      const data = await fetchJsonOrThrow<Record<string, unknown>>(
        '/api/tab/explore',
        'Ошибка загрузки главной ленты'
      )
      if (data && typeof data === 'object') {
        const feed: ExploreFeed = {
          on_screens: Array.isArray(data.on_screens) ? data.on_screens : [],
          anime_updates: Array.isArray(data.anime_updates)
            ? data.anime_updates
            : [],
          content: Array.isArray(data.content) ? data.content : [],
          hot: Array.isArray(data.hot) ? data.hot : [],
          latest: Array.isArray(data.latest) ? data.latest : [],
          other: Array.isArray(data.other) ? data.other : [],
        }
        _cachedExplore = { data: feed, exp: Date.now() + 5 * 60 * 1000 }
        return feed
      }
      throw new Error('Некорректный ответ ленты')
    } finally {
      _pendingExplore = null
    }
  })()

  _pendingExplore = promise
  return promise
}

export async function fetchRandomAnime(): Promise<CatalogItem | null> {
  try {
    const res = await fetch('/api/random')
    if (res.ok) return res.json()
  } catch (e) {
    console.error('Ошибка случайного аниме:', e)
  }
  return null
}

// ─── DATABASE TABS (Top 100, Manga, Ranobe) ───

export type Top100Type = 'anime' | 'movie' | 'ongoing' | 'manga'

export async function fetchTop100(
  type: Top100Type = 'anime',
  limit = 100
): Promise<CatalogItem[]> {
  const params = new URLSearchParams({ type, limit: String(limit) })
  const url = `/api/top100?${params.toString()}`
  const cached = getCatalogCache<CatalogItem[]>(url)
  if (cached) return cached

  const controller = new AbortController()
  const timer = setTimeout(() => controller.abort(), 15000)
  try {
    const data = await fetchJsonOrThrow<CatalogItem[]>(
      url,
      'Ошибка загрузки Топ-100',
      { signal: controller.signal }
    )
    const list = Array.isArray(data) ? data : []
    setCatalogCache(url, list)
    return list
  } finally {
    clearTimeout(timer)
  }
}

export async function fetchMangaCatalog(
  page = 1,
  status = '',
  order = 'ranked',
  query = ''
): Promise<MangaItem[]> {
  const params = new URLSearchParams({
    page: String(page),
    limit: '48',
    order,
  })
  if (status) params.set('status', status)
  if (query) params.set('search', query)
  const url = `/api/manga/catalog?${params.toString()}`
  const cached = getCatalogCache<MangaItem[]>(url)
  if (cached) return cached

  const data = await fetchJsonOrThrow<MangaItem[]>(
    url,
    'Ошибка загрузки каталога манги'
  )
  const list = Array.isArray(data) ? data : []
  setCatalogCache(url, list)
  return list
}

export async function fetchRanobeCatalog(
  page = 1,
  status = '',
  order = 'ranked',
  query = ''
): Promise<MangaItem[]> {
  const params = new URLSearchParams({
    page: String(page),
    limit: '48',
    order,
  })
  if (status) params.set('status', status)
  if (query) params.set('search', query)
  const url = `/api/ranobe/catalog?${params.toString()}`
  const cached = getCatalogCache<MangaItem[]>(url)
  if (cached) return cached

  const data = await fetchJsonOrThrow<MangaItem[]>(
    url,
    'Ошибка загрузки каталога ранобэ'
  )
  const list = Array.isArray(data) ? data : []
  setCatalogCache(url, list)
  return list
}

// ─── COMMUNITY TABS (Forum, Clubs, Collections, Critiques, Articles, Users) ───

let _cachedCalendar: { data: CalendarEntry[]; exp: number } | null = null
let _pendingCalendar: Promise<CalendarEntry[]> | null = null

export async function fetchCalendar(
  forceRefresh = false
): Promise<CalendarEntry[]> {
  const now = Date.now()
  if (!forceRefresh && _cachedCalendar && now < _cachedCalendar.exp) {
    return _cachedCalendar.data
  }
  if (!forceRefresh && _pendingCalendar) {
    return _pendingCalendar
  }

  const promise = (async () => {
    try {
      const res = await fetch('/api/calendar')
      if (res.ok) {
        const data = await res.json()
        let items: CalendarEntry[] = []
        if (Array.isArray(data)) items = data
        else if (data && Array.isArray(data.items)) items = data.items
        else if (data && Array.isArray(data.days)) {
          items = data.days.flatMap((d: any) => d.items || [])
        }
        _cachedCalendar = { data: items, exp: Date.now() + 5 * 60 * 1000 }
        return items
      }
      throw new Error(`Ошибка загрузки календаря (${res.status})`)
    } catch (e: any) {
      console.error('Ошибка календаря:', e)
      throw e
    } finally {
      _pendingCalendar = null
    }
  })()

  _pendingCalendar = promise
  return promise
}

export async function fetchRecommendations(
  page = 1,
  limit = 36
): Promise<CatalogItem[]> {
  const params = new URLSearchParams()
  if (page > 1) params.set('page', String(page))
  if (limit) params.set('limit', String(limit))
  const qs = params.toString() ? `?${params.toString()}` : ''
  const url = `/api/recommendations${qs}`
  const cached = getCatalogCache<CatalogItem[]>(url)
  if (cached) return cached

  const data = await fetchJsonOrThrow<CatalogItem[]>(
    url,
    'Ошибка загрузки рекомендаций'
  )
  const list = Array.isArray(data) ? data : []
  setCatalogCache(url, list)
  return list
}
