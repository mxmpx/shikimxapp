import {
  AnimeDetail,
  AnimeCommunityData,
  AnicliStreamData,
  CatalogItem,
  UserProfile,
  MangaItem,
  ForumTopic,
  ClubItem,
  CollectionItem,
  CritiqueItem,
  ArticleItem,
  CalendarEntry,
  ContinueWatchingItem,
  ExploreFeed,
  RateItem,
  UserSearchItem,
  AppInfo,
} from '../types/anime'

async function fetchJsonOrThrow<T>(
  url: string,
  errorLabel: string,
  init?: RequestInit
): Promise<T> {
  const res = await fetch(url, init)
  if (!res.ok) {
    let detail = res.statusText || `HTTP ${res.status}`
    try {
      const errBody = await res.json()
      if (errBody && typeof errBody.error === 'string' && errBody.error) {
        detail = errBody.error
      }
    } catch {
      // ignore non-JSON error bodies
    }
    throw new Error(`${errorLabel}: ${detail}`)
  }
  return res.json() as Promise<T>
}

// ─── ANIME & STREAMS ───

const ANIME_CACHE_TTL_MS = 5 * 60 * 1000 // 5 minutes client-side memory cache
const _animeDetailsCache = new Map<number, { data: AnimeDetail; exp: number }>()
const _pendingAnimeFetches = new Map<
  number,
  { promise: Promise<AnimeDetail>; controller: AbortController; gen: number }
>()
const _animeFetchGen = new Map<number, number>()

export function prefetchAnimeDetails(id: number): void {
  if (!id || typeof id !== 'number') return
  const cached = _animeDetailsCache.get(id)
  if (cached && Date.now() < cached.exp) return
  if (_pendingAnimeFetches.has(id)) return

  fetchAnimeDetails(id).catch(() => {})
}

export async function fetchAnimeDetails(
  id: number,
  forceRefresh = false
): Promise<AnimeDetail> {
  const now = Date.now()
  if (!forceRefresh) {
    const cached = _animeDetailsCache.get(id)
    if (cached && now < cached.exp) {
      return cached.data
    }
    const pending = _pendingAnimeFetches.get(id)
    if (pending) {
      return pending.promise
    }
  } else {
    const existingPending = _pendingAnimeFetches.get(id)
    if (existingPending) {
      existingPending.controller.abort()
      _pendingAnimeFetches.delete(id)
    }
  }

  const nextGen = (_animeFetchGen.get(id) ?? 0) + 1
  _animeFetchGen.set(id, nextGen)
  const controller = new AbortController()

  const fetchPromise = (async () => {
    try {
      const res = await fetch(`/api/anime/${id}`, { signal: controller.signal })
      if (!res.ok) {
        throw new Error(`Ошибка загрузки аниме #${id}: ${res.statusText}`)
      }
      const data = await res.json()

      // Normalize screenshots
      if (Array.isArray(data.screenshots)) {
        data.screenshots = data.screenshots
          .map((shot: unknown) => {
            if (typeof shot === 'string') return shot
            if (shot && typeof shot === 'object') {
              const obj = shot as Record<string, unknown>
              return (
                obj.original_url ||
                obj.originalUrl ||
                obj.preview ||
                obj.x332Url ||
                ''
              )
            }
            return ''
          })
          .filter((url: string) => Boolean(url))
      } else {
        data.screenshots = []
      }

      const detail = data as AnimeDetail
      if ((_animeFetchGen.get(id) ?? 0) === nextGen) {
        _animeDetailsCache.set(id, {
          data: detail,
          exp: Date.now() + ANIME_CACHE_TTL_MS,
        })
      }
      return detail
    } finally {
      const currentPending = _pendingAnimeFetches.get(id)
      if (currentPending?.gen === nextGen) {
        _pendingAnimeFetches.delete(id)
      }
    }
  })()

  _pendingAnimeFetches.set(id, {
    promise: fetchPromise,
    controller,
    gen: nextGen,
  })
  return fetchPromise
}

export interface HlsSkipRange {
  start: number | null
  stop: number | null
}

export interface HlsQualitySource {
  label: string
  url: string
  type?: string
}

export interface DirectResolveResult {
  resolved: boolean
  sources: HlsQualitySource[]
}

const directResolveCache = new Map<string, DirectResolveResult>()

export async function resolveDirectStream(
  embedUrl: string
): Promise<DirectResolveResult> {
  const key = embedUrl.trim()
  if (!key) return { resolved: false, sources: [] }
  const cached = directResolveCache.get(key)
  if (cached) return cached
  const res = await fetch(`/api/video/resolve?url=${encodeURIComponent(key)}`)
  if (!res.ok) {
    return { resolved: false, sources: [] }
  }
  const data: DirectResolveResult = await res.json()
  if (data.resolved) {
    directResolveCache.set(key, data)
  }
  return data
}

export interface HlsEpisode {
  id: string | number
  ordinal: number
  title?: string | null
  duration?: number | null
  opening?: HlsSkipRange | null
  ending?: HlsSkipRange | null
  sources: HlsQualitySource[]
}

export function buildEpisodeDownloadUrl(
  source: HlsQualitySource,
  animeTitle: string,
  episode: HlsEpisode
): string {
  const safeTitle = (animeTitle || 'Аниме').trim()
  const epNum = episode.ordinal ?? 1
  const quality = (source.label || 'HD').trim()
  const filename = `${safeTitle} - Серия ${epNum} [${quality}]`
  const params = new URLSearchParams({
    url: source.url,
    filename,
  })
  return `/api/video/download?${params.toString()}`
}

export type DownloadJobStage =
  | 'preparing'
  | 'downloading'
  | 'remuxing'
  | 'ready'
  | 'error'
  | 'cancelled'

export interface DownloadJobStatus {
  id: string
  filename: string
  stage: DownloadJobStage
  progress: number
  done_segments: number
  total_segments: number
  bytes_downloaded: number
  total_bytes: number
  file_size: number
  error: string | null
  ready: boolean
}

export async function startEpisodeDownloadJob(
  source: HlsQualitySource,
  animeTitle: string,
  episode: HlsEpisode
): Promise<DownloadJobStatus> {
  const safeTitle = (animeTitle || 'Аниме').trim()
  const epNum = episode.ordinal ?? 1
  const quality = (source.label || 'HD').trim()
  const filename = `${safeTitle} - Серия ${epNum} [${quality}]`

  return fetchJsonOrThrow<DownloadJobStatus>(
    '/api/video/download/start',
    'Не удалось запустить скачивание',
    {
      method: 'POST',
      headers: {
        'Content-Type': 'application/json',
        'X-Requested-With': 'XMLHttpRequest',
      },
      body: JSON.stringify({
        url: source.url,
        filename,
      }),
    }
  )
}

export async function fetchDownloadJobStatus(
  jobId: string
): Promise<DownloadJobStatus> {
  return fetchJsonOrThrow<DownloadJobStatus>(
    `/api/video/download/status/${encodeURIComponent(jobId)}`,
    'Ошибка статуса загрузки'
  )
}

export async function cancelDownloadJob(jobId: string): Promise<void> {
  await fetch(`/api/video/download/cancel/${encodeURIComponent(jobId)}`, {
    method: 'POST',
    headers: { 'X-Requested-With': 'XMLHttpRequest' },
  }).catch(() => {})
}

export function getDownloadJobFileUrl(jobId: string): string {
  return `/api/video/download/file/${encodeURIComponent(jobId)}`
}

export interface HlsStreamsData {
  found: boolean
  release_id?: number
  title?: string
  episodes: HlsEpisode[]
}

const hlsStreamsCache = new Map<number, HlsStreamsData>()

export async function fetchAnimeHlsStreams(
  id: number,
  title = '',
  english = '',
  year?: string | number,
  kind?: string,
  episodes?: number
): Promise<HlsStreamsData> {
  const cached = hlsStreamsCache.get(id)
  if (cached) return cached
  const params = new URLSearchParams()
  if (title) params.set('title', title)
  if (english) params.set('english', english)
  if (year) params.set('year', String(year))
  if (kind) params.set('kind', kind)
  if (episodes && episodes > 0) params.set('episodes', String(episodes))
  const qs = params.toString() ? `?${params.toString()}` : ''
  const res = await fetch(`/api/anime/${id}/hls${qs}`)
  if (!res.ok) {
    return { found: false, episodes: [] }
  }
  const data: HlsStreamsData = await res.json()
  hlsStreamsCache.set(id, data)
  return data
}

export interface ExternalScoresData {
  mal: number | null
  kp: number | null
  wa: number | null
  imdb: number | null
  external_links?: { kind: string; url: string }[]
}

const externalScoresCache = new Map<number, ExternalScoresData>()

export async function fetchExternalScores(
  id: number
): Promise<ExternalScoresData> {
  const cached = externalScoresCache.get(id)
  if (cached) return cached
  const res = await fetch(`/api/anime/${id}/external_scores`)
  if (!res.ok) {
    return { mal: null, kp: null, wa: null, imdb: null }
  }
  const data: ExternalScoresData = await res.json()
  externalScoresCache.set(id, data)
  return data
}

export async function fetchAnimeCommunity(
  id: number
): Promise<AnimeCommunityData> {
  const res = await fetch(`/api/anime/${id}/members`)
  if (!res.ok) {
    return {
      is_authorized: false,
      friends: [],
      community_watchers: [],
      favorites: [],
      total_favorites: 0,
    }
  }
  return res.json()
}

export async function fetchAnimeStreams(
  id: number,
  title = ''
): Promise<AnicliStreamData> {
  const query = title ? `?title=${encodeURIComponent(title)}` : ''
  const res = await fetch(`/api/anime/${id}/anicli${query}`)
  if (!res.ok) {
    throw new Error(`Не удалось найти видеопотоки: ${res.statusText}`)
  }
  return res.json()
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
    limit: '24',
    order: finalOrder,
  })
  if (p.genre) params.set('genre', p.genre)
  if (finalSeason) params.set('season', finalSeason)
  if (p.kind) params.set('kind', p.kind)
  if (p.status) params.set('status', p.status)
  if (p.score) params.set('score', p.score)
  if (p.search) params.set('search', p.search)

  const res = await fetch(`/api/catalog?${params.toString()}`)
  if (!res.ok) {
    throw new Error(`Ошибка загрузки каталога (${res.status})`)
  }
  const data = await res.json()
  return Array.isArray(data) ? data : data.animes || []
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
  const controller = new AbortController()
  const timer = setTimeout(() => controller.abort(), 15000)
  try {
    const params = new URLSearchParams({ type, limit: String(limit) })
    const data = await fetchJsonOrThrow<CatalogItem[]>(
      `/api/top100?${params.toString()}`,
      'Ошибка загрузки Топ-100',
      { signal: controller.signal }
    )
    return Array.isArray(data) ? data : []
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
    limit: '24',
    order,
  })
  if (status) params.set('status', status)
  if (query) params.set('search', query)
  const data = await fetchJsonOrThrow<MangaItem[]>(
    `/api/manga/catalog?${params.toString()}`,
    'Ошибка загрузки каталога манги'
  )
  return Array.isArray(data) ? data : []
}

export async function fetchRanobeCatalog(
  page = 1,
  status = '',
  order = 'ranked',
  query = ''
): Promise<MangaItem[]> {
  const params = new URLSearchParams({
    page: String(page),
    limit: '24',
    order,
  })
  if (status) params.set('status', status)
  if (query) params.set('search', query)
  const data = await fetchJsonOrThrow<MangaItem[]>(
    `/api/ranobe/catalog?${params.toString()}`,
    'Ошибка загрузки каталога ранобэ'
  )
  return Array.isArray(data) ? data : []
}

// ─── COMMUNITY TABS (Forum, Clubs, Collections, Critiques, Articles, Users) ───

export async function fetchForumTopics(
  forum = 'all',
  page = 1,
  limit = 30,
  signal?: AbortSignal
): Promise<ForumTopic[]> {
  const params = new URLSearchParams()
  if (forum && forum !== 'all') params.set('forum', forum)
  if (page > 1) params.set('page', String(page))
  if (limit) params.set('limit', String(limit))
  const qs = params.toString() ? `?${params.toString()}` : ''
  const data = await fetchJsonOrThrow<ForumTopic[]>(
    `/api/forum/topics${qs}`,
    'Ошибка загрузки тем форума',
    { signal }
  )
  return Array.isArray(data) ? data : []
}

export async function fetchPopularClubs(
  search = '',
  page = 1,
  limit = 30
): Promise<ClubItem[]> {
  const params = new URLSearchParams()
  if (search) params.set('search', search)
  if (page > 1) params.set('page', String(page))
  if (limit) params.set('limit', String(limit))
  const qs = params.toString() ? `?${params.toString()}` : ''
  const data = await fetchJsonOrThrow<ClubItem[]>(
    `/api/clubs/popular${qs}`,
    'Ошибка загрузки клубов'
  )
  return Array.isArray(data) ? data : []
}

export async function fetchCollections(
  search = '',
  page = 1,
  limit = 60
): Promise<CollectionItem[]> {
  const params = new URLSearchParams()
  if (search) params.set('search', search)
  if (page > 1) params.set('page', String(page))
  if (limit) params.set('limit', String(limit))
  const qs = params.toString() ? `?${params.toString()}` : ''
  const data = await fetchJsonOrThrow<CollectionItem[]>(
    `/api/collections/catalog${qs}`,
    'Ошибка загрузки коллекций'
  )
  return Array.isArray(data) ? data : []
}

export async function fetchCritiques(
  page = 1,
  limit = 30
): Promise<CritiqueItem[]> {
  const params = new URLSearchParams()
  if (page > 1) params.set('page', String(page))
  if (limit) params.set('limit', String(limit))
  const qs = params.toString() ? `?${params.toString()}` : ''
  const data = await fetchJsonOrThrow<CritiqueItem[]>(
    `/api/critiques/catalog${qs}`,
    'Ошибка загрузки рецензий'
  )
  return Array.isArray(data) ? data : []
}

export async function fetchArticles(
  page = 1,
  limit = 30
): Promise<ArticleItem[]> {
  const params = new URLSearchParams()
  if (page > 1) params.set('page', String(page))
  if (limit) params.set('limit', String(limit))
  const qs = params.toString() ? `?${params.toString()}` : ''
  const data = await fetchJsonOrThrow<ArticleItem[]>(
    `/api/articles/catalog${qs}`,
    'Ошибка загрузки статей'
  )
  return Array.isArray(data) ? data : []
}

export async function fetchUsersSearch(
  search = '',
  page = 1,
  limit = 30,
  signal?: AbortSignal
): Promise<UserSearchItem[]> {
  const query = search.trim()
  const params = new URLSearchParams({
    page: String(page),
    limit: String(limit),
  })
  if (query) params.set('search', query)
  const data = await fetchJsonOrThrow<UserSearchItem[]>(
    `/api/users/search?${params.toString()}`,
    'Ошибка загрузки пользователей',
    { signal }
  )
  return Array.isArray(data) ? data : []
}

// ─── MISC (Calendar, Recommendations, Continue Watching) ───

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
  const data = await fetchJsonOrThrow<CatalogItem[]>(
    `/api/recommendations${qs}`,
    'Ошибка загрузки рекомендаций'
  )
  return Array.isArray(data) ? data : []
}

export async function fetchContinueWatching(
  isAuthenticated?: boolean
): Promise<ContinueWatchingItem[]> {
  try {
    const res = await fetch('/api/continue_watching')
    if (res.ok) {
      const data = await res.json()
      if (Array.isArray(data)) {
        if (isAuthenticated) {
          // Authenticated user: trust server exclusively and sync/clear guest local cache
          saveLocalContinueList(data)
          return data
        }
        if (data.length > 0) {
          saveLocalContinueList(data)
          return data
        }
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
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify(item),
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
    })
    return res.ok
  } catch {
    return !isAuthenticated
  }
}

// ─── USER RATES, FAVOURITES, FRIENDS, HISTORY ───

export function invalidateDetailsCache(
  targetId: number,
  targetType: 'Anime' | 'Manga' = 'Anime'
): void {
  if (targetType === 'Anime') {
    _animeFetchGen.set(targetId, (_animeFetchGen.get(targetId) ?? 0) + 1)
    const pending = _pendingAnimeFetches.get(targetId)
    if (pending) {
      pending.controller.abort()
      _pendingAnimeFetches.delete(targetId)
    }
    _animeDetailsCache.delete(targetId)
  } else {
    _mangaFetchGen.set(targetId, (_mangaFetchGen.get(targetId) ?? 0) + 1)
    const pending = _pendingMangaFetches.get(targetId)
    if (pending) {
      pending.controller.abort()
      _pendingMangaFetches.delete(targetId)
    }
    _mangaDetailsCache.delete(targetId)
  }
}

export async function fetchRates(): Promise<RateItem[]> {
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
          avatar:
            data.avatar ||
            (data.image && (data.image.x160 || data.image.x80)) ||
            '',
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

// ─── DETAILS & MODALS (Manga, Club, Character, User, About, Settings) ───

const MANGA_CACHE_TTL_MS = 5 * 60 * 1000 // 5 minutes client cache
const _mangaDetailsCache = new Map<number, { data: MangaItem; exp: number }>()
const _pendingMangaFetches = new Map<
  number,
  { promise: Promise<MangaItem>; controller: AbortController; gen: number }
>()
const _mangaFetchGen = new Map<number, number>()

export function prefetchMangaDetails(id: number): void {
  if (!id || typeof id !== 'number') return
  const cached = _mangaDetailsCache.get(id)
  if (cached && Date.now() < cached.exp) return
  if (_pendingMangaFetches.has(id)) return

  fetchMangaDetails(id).catch(() => {})
}

export async function fetchMangaDetails(
  id: number,
  forceRefresh = false
): Promise<MangaItem> {
  const now = Date.now()
  if (!forceRefresh) {
    const cached = _mangaDetailsCache.get(id)
    if (cached && now < cached.exp) {
      return cached.data
    }
    const pending = _pendingMangaFetches.get(id)
    if (pending) {
      return pending.promise
    }
  } else {
    const existingPending = _pendingMangaFetches.get(id)
    if (existingPending) {
      existingPending.controller.abort()
      _pendingMangaFetches.delete(id)
    }
  }

  const nextGen = (_mangaFetchGen.get(id) ?? 0) + 1
  _mangaFetchGen.set(id, nextGen)
  const controller = new AbortController()

  const promise = (async () => {
    try {
      const res = await fetch(`/api/manga/${id}`, { signal: controller.signal })
      if (!res.ok) throw new Error(`Ошибка загрузки манги #${id}`)
      const data = await res.json()
      if ((_mangaFetchGen.get(id) ?? 0) === nextGen) {
        _mangaDetailsCache.set(id, {
          data,
          exp: Date.now() + MANGA_CACHE_TTL_MS,
        })
      }
      return data
    } finally {
      const currentPending = _pendingMangaFetches.get(id)
      if (currentPending?.gen === nextGen) {
        _pendingMangaFetches.delete(id)
      }
    }
  })()

  _pendingMangaFetches.set(id, { promise, controller, gen: nextGen })
  return promise
}

const _characterCache = new Map<number, { data: any; exp: number }>()
const _pendingCharFetches = new Map<
  number,
  { promise: Promise<any>; controller: AbortController; gen: number }
>()
const _charFetchGen = new Map<number, number>()

export async function fetchCharacterDetails(
  id: number,
  forceRefresh = false
): Promise<any> {
  const now = Date.now()
  if (!forceRefresh) {
    const cached = _characterCache.get(id)
    if (cached && now < cached.exp) return cached.data
    const pending = _pendingCharFetches.get(id)
    if (pending) return pending.promise
  } else {
    const existingPending = _pendingCharFetches.get(id)
    if (existingPending) {
      existingPending.controller.abort()
      _pendingCharFetches.delete(id)
    }
  }

  const nextGen = (_charFetchGen.get(id) ?? 0) + 1
  _charFetchGen.set(id, nextGen)
  const controller = new AbortController()

  const promise = (async () => {
    try {
      const res = await fetch(`/api/character/${id}`, {
        signal: controller.signal,
      })
      if (!res.ok) throw new Error(`Ошибка загрузки персонажа #${id}`)
      const data = await res.json()
      if ((_charFetchGen.get(id) ?? 0) === nextGen) {
        _characterCache.set(id, { data, exp: Date.now() + 10 * 60 * 1000 })
      }
      return data
    } finally {
      const currentPending = _pendingCharFetches.get(id)
      if (currentPending?.gen === nextGen) {
        _pendingCharFetches.delete(id)
      }
    }
  })()

  _pendingCharFetches.set(id, { promise, controller, gen: nextGen })
  return promise
}

const _clubCache = new Map<number, { data: any; exp: number }>()

export async function fetchClubDetails(id: number): Promise<any> {
  const now = Date.now()
  const cached = _clubCache.get(id)
  if (cached && now < cached.exp) return cached.data

  const res = await fetch(`/api/club/${id}`)
  if (!res.ok) throw new Error(`Ошибка загрузки клуба #${id}`)
  const data = await res.json()
  _clubCache.set(id, { data, exp: now + 10 * 60 * 1000 })
  return data
}

export async function fetchUserDetails(
  idOrName: string | number
): Promise<any> {
  const res = await fetch(`/api/friend/${idOrName}`)
  if (!res.ok) throw new Error(`Ошибка загрузки пользователя #${idOrName}`)
  return res.json()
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
