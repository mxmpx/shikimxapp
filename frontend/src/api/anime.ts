import {
  AnimeDetail,
  AnimeCommunityData,
  AnicliStreamData,
  MangaItem,
} from '../types/anime'
import { fetchJsonOrThrow } from './http'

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

export interface AnimeTooltipData {
  id: number
  title: string
  original_title: string
  description: string
  kind: string
  status: string
  rating: string
  year: number | string
  episodes: number
  episodes_aired: number
  chapters?: number
  volumes?: number
  score: number
  studios: string[]
  genres: string[]
  themes: string[]
  user_rate: {
    status: string
    score: number
    episodes: number
    chapters?: number
    volumes?: number
  } | null
}

const TOOLTIP_CACHE_TTL_MS = 10 * 60 * 1000
const _tooltipCache = new Map<string, { data: AnimeTooltipData; exp: number }>()
const _pendingTooltips = new Map<string, Promise<AnimeTooltipData>>()

export function getCachedAnimeTooltip(
  id: number,
  mediaType: 'anime' | 'manga' = 'anime'
): AnimeTooltipData | null {
  const cached = _tooltipCache.get(`${mediaType}:${id}`)
  if (cached && Date.now() < cached.exp) return cached.data
  return null
}

export function invalidateAnimeTooltipCache(
  id: number,
  mediaType: 'anime' | 'manga' = 'anime'
): void {
  _tooltipCache.delete(`${mediaType}:${id}`)
}

export async function fetchAnimeTooltip(
  id: number,
  mediaType: 'anime' | 'manga' = 'anime'
): Promise<AnimeTooltipData> {
  const key = `${mediaType}:${id}`
  const cached = getCachedAnimeTooltip(id, mediaType)
  if (cached) return cached

  const pending = _pendingTooltips.get(key)
  if (pending) return pending

  const endpoint =
    mediaType === 'manga'
      ? `/api/manga/${id}/tooltip`
      : `/api/anime/${id}/tooltip`

  const promise = fetchJsonOrThrow<AnimeTooltipData>(
    endpoint,
    'Не удалось загрузить превью'
  )
    .then((data) => {
      _tooltipCache.set(key, { data, exp: Date.now() + TOOLTIP_CACHE_TTL_MS })
      return data
    })
    .finally(() => {
      _pendingTooltips.delete(key)
    })

  _pendingTooltips.set(key, promise)
  return promise
}

export interface AnimeEpisodeMeta {
  number: number
  title: string
  aired: string
  filler: boolean
  recap: boolean
}

export interface AnimeEpisodesMetaResponse {
  anime_id: number
  episodes: Record<string, AnimeEpisodeMeta>
  filler_count: number
  recap_count: number
}

const EPISODES_META_CACHE_TTL_MS = 30 * 60 * 1000
const _episodesMetaCache = new Map<
  number,
  { data: AnimeEpisodesMetaResponse; exp: number }
>()
const _pendingEpisodesMeta = new Map<
  number,
  Promise<AnimeEpisodesMetaResponse>
>()

export async function fetchAnimeEpisodesMeta(
  animeId: number
): Promise<AnimeEpisodesMetaResponse> {
  const cached = _episodesMetaCache.get(animeId)
  if (cached && Date.now() < cached.exp) {
    return cached.data
  }
  const pending = _pendingEpisodesMeta.get(animeId)
  if (pending) return pending

  const promise = (async () => {
    try {
      const res = await fetch(`/api/anime/${animeId}/episodes_meta`)
      if (!res.ok) {
        return {
          anime_id: animeId,
          episodes: {},
          filler_count: 0,
          recap_count: 0,
        }
      }
      const data: AnimeEpisodesMetaResponse = await res.json()
      _episodesMetaCache.set(animeId, {
        data,
        exp: Date.now() + EPISODES_META_CACHE_TTL_MS,
      })
      return data
    } catch {
      return {
        anime_id: animeId,
        episodes: {},
        filler_count: 0,
        recap_count: 0,
      }
    } finally {
      _pendingEpisodesMeta.delete(animeId)
    }
  })()

  _pendingEpisodesMeta.set(animeId, promise)
  return promise
}

export interface AnimeThemeSong {
  type: 'opening' | 'ending' | 'insert'
  number: number
  title: string
  artist: string
  composer?: string
  episodes: string
  video_id: string
  youtube_url: string
  thumbnail: string
  duration: number
  view_count: number
  channel: string
  direct_video_url?: string
  direct_audio_url?: string
}

export interface AnimeThemesResponse {
  anime_id: number
  openings: AnimeThemeSong[]
  endings: AnimeThemeSong[]
  inserts?: AnimeThemeSong[]
  source: 'dataset' | 'mal' | 'anisongdb' | 'none'
}

export interface ArtistSongResult {
  anime_id: number
  anime_name: string
  song_type: string
  title: string
  artist: string
  composer: string
  vintage: string
  direct_video_url: string
  direct_audio_url: string
}

export interface AnimeEnrichTag {
  name: string
  description: string
  rank: number
  spoiler: boolean
  category: string
}

export interface AnimeMangaAdaptation {
  series_id: number
  title: string
  start: string
  end: string
  status: string
  completed: boolean
  url: string
}

export interface AnimeVndbInfo {
  id: string
  title: string
  rating: number | null
  votecount: number
  length_hours: number | null
  released: string
  has_russian: boolean
  url: string
}

export interface WatchOrderStep {
  mal_id: number
  title: string
}

export interface WatchOrderPlan {
  name: string
  steps: WatchOrderStep[]
}

export interface AnimeWatchOrder {
  franchise: string
  orders: WatchOrderPlan[]
}

export interface AnimeScheduleStatus {
  status: string
  delayed: boolean
  delayed_text: string
  sub_time: string
  raw_time: string
}

export interface AnimeEnrichResponse {
  anime_id: number
  cross_ids: Record<string, number | string | null | undefined>
  banner_image: string
  backdrop_image: string
  clearlogo: string
  accent_color: string
  tags: AnimeEnrichTag[]
  manga_adaptation: AnimeMangaAdaptation | null
  vndb: AnimeVndbInfo | null
  watch_order: AnimeWatchOrder | null
  schedule: AnimeScheduleStatus | null
}

export interface AniZipEpisode {
  number: number
  title: string
  image: string
  overview: string
  runtime: number
  air_date: string
}

export interface AniSkipResponse {
  anime_id: number
  episode: number
  opening: { start: number; stop: number } | null
  ending: { start: number; stop: number } | null
  recap: { start: number; stop: number } | null
}

export interface SakugaClip {
  id: number
  file_url: string
  preview_url: string
  ext: string
  score: number
  tags: string[]
  post_url: string
}

export interface AnimeArtworkResponse {
  anime_id: number
  banner_image: string
  backdrop_image: string
  clearlogo: string
  accent_color: string
}

export type AnimeEnrichSection = 'manga' | 'tropes' | 'watch_order'

export interface AnimeEnrichSectionResponse {
  anime_id: number
  manga_adaptation?: AnimeMangaAdaptation | null
  vndb?: AnimeVndbInfo | null
  tags?: AnimeEnrichTag[]
  watch_order?: AnimeWatchOrder | null
}

const _artworkCache = new Map<
  number,
  { data: AnimeArtworkResponse; exp: number }
>()
const _pendingArtwork = new Map<number, Promise<AnimeArtworkResponse | null>>()

function preloadArtworkImage(url: string): void {
  if (!url || typeof window === 'undefined') return
  const img = new Image()
  img.referrerPolicy = 'no-referrer'
  img.decoding = 'async'
  img.src = url
}

export async function fetchAnimeArtwork(
  animeId: number
): Promise<AnimeArtworkResponse | null> {
  const cached = _artworkCache.get(animeId)
  if (cached && Date.now() < cached.exp) return cached.data
  const pending = _pendingArtwork.get(animeId)
  if (pending) return pending

  const promise = (async () => {
    try {
      const res = await fetch(`/api/anime/${animeId}/artwork`)
      if (!res.ok) return null
      const data: AnimeArtworkResponse = await res.json()
      const heroUrl = data.backdrop_image || data.banner_image
      if (heroUrl) preloadArtworkImage(heroUrl)
      if (data.clearlogo) preloadArtworkImage(data.clearlogo)
      _artworkCache.set(animeId, { data, exp: Date.now() + 60 * 60 * 1000 })
      return data
    } catch {
      return null
    } finally {
      _pendingArtwork.delete(animeId)
    }
  })()
  _pendingArtwork.set(animeId, promise)
  return promise
}

const _enrichSectionCache = new Map<
  string,
  { data: AnimeEnrichSectionResponse; exp: number }
>()
const _pendingEnrichSection = new Map<
  string,
  Promise<AnimeEnrichSectionResponse | null>
>()

export async function fetchAnimeEnrichSection(
  animeId: number,
  section: AnimeEnrichSection,
  animeName = '',
  source = ''
): Promise<AnimeEnrichSectionResponse | null> {
  const key = `${animeId}:${section}`
  const cached = _enrichSectionCache.get(key)
  if (cached && Date.now() < cached.exp) return cached.data
  const pending = _pendingEnrichSection.get(key)
  if (pending) return pending

  const params = new URLSearchParams({ section })
  if (animeName) params.set('name', animeName)
  if (source) params.set('source', source)

  const promise = (async () => {
    try {
      const res = await fetch(
        `/api/anime/${animeId}/enrich?${params.toString()}`
      )
      if (!res.ok) return null
      const data: AnimeEnrichSectionResponse = await res.json()
      _enrichSectionCache.set(key, { data, exp: Date.now() + 30 * 60 * 1000 })
      return data
    } catch {
      return null
    } finally {
      _pendingEnrichSection.delete(key)
    }
  })()
  _pendingEnrichSection.set(key, promise)
  return promise
}

const _enrichCache = new Map<
  number,
  { data: AnimeEnrichResponse; exp: number }
>()
const _pendingEnrich = new Map<number, Promise<AnimeEnrichResponse | null>>()

export async function fetchAnimeEnrich(
  animeId: number,
  animeName = '',
  source = ''
): Promise<AnimeEnrichResponse | null> {
  const cached = _enrichCache.get(animeId)
  if (cached && Date.now() < cached.exp) return cached.data
  const pending = _pendingEnrich.get(animeId)
  if (pending) return pending

  const params = new URLSearchParams()
  if (animeName) params.set('name', animeName)
  if (source) params.set('source', source)
  const qs = params.toString() ? `?${params.toString()}` : ''

  const promise = (async () => {
    try {
      const res = await fetch(`/api/anime/${animeId}/enrich${qs}`)
      if (!res.ok) return null
      const data: AnimeEnrichResponse = await res.json()
      _enrichCache.set(animeId, { data, exp: Date.now() + 30 * 60 * 1000 })
      return data
    } catch {
      return null
    } finally {
      _pendingEnrich.delete(animeId)
    }
  })()
  _pendingEnrich.set(animeId, promise)
  return promise
}

const _episodesRichCache = new Map<
  number,
  { data: Record<string, AniZipEpisode>; exp: number }
>()

export async function fetchAnimeEpisodesRich(
  animeId: number
): Promise<Record<string, AniZipEpisode>> {
  const cached = _episodesRichCache.get(animeId)
  if (cached && Date.now() < cached.exp) return cached.data
  try {
    const res = await fetch(`/api/anime/${animeId}/episodes_rich`)
    if (!res.ok) return {}
    const payload = await res.json()
    const eps = (payload?.episodes || {}) as Record<string, AniZipEpisode>
    _episodesRichCache.set(animeId, {
      data: eps,
      exp: Date.now() + 30 * 60 * 1000,
    })
    return eps
  } catch {
    return {}
  }
}

const _skipTimesCache = new Map<string, AniSkipResponse>()

export async function fetchAnimeSkipTimes(
  animeId: number,
  episode: number
): Promise<AniSkipResponse | null> {
  const key = `${animeId}:${episode}`
  const cached = _skipTimesCache.get(key)
  if (cached) return cached
  try {
    const res = await fetch(`/api/anime/${animeId}/skip_times/${episode}`)
    if (!res.ok) return null
    const data: AniSkipResponse = await res.json()
    _skipTimesCache.set(key, data)
    return data
  } catch {
    return null
  }
}

const _sakugaCache = new Map<number, { data: SakugaClip[]; exp: number }>()

export async function fetchAnimeSakuga(
  animeId: number,
  animeName = ''
): Promise<SakugaClip[]> {
  const cached = _sakugaCache.get(animeId)
  if (cached && Date.now() < cached.exp) return cached.data
  const qs = animeName ? `?name=${encodeURIComponent(animeName)}` : ''
  try {
    const res = await fetch(`/api/anime/${animeId}/sakuga${qs}`)
    if (!res.ok) return []
    const payload = await res.json()
    const clips = (payload?.clips || []) as SakugaClip[]
    _sakugaCache.set(animeId, { data: clips, exp: Date.now() + 30 * 60 * 1000 })
    return clips
  } catch {
    return []
  }
}

export async function searchMusicByArtist(
  artist: string
): Promise<ArtistSongResult[]> {
  const q = artist.trim()
  if (q.length < 2) return []
  try {
    const res = await fetch(`/api/music/search?artist=${encodeURIComponent(q)}`)
    if (!res.ok) return []
    const payload = await res.json()
    return (payload?.songs || []) as ArtistSongResult[]
  } catch {
    return []
  }
}

const THEMES_CACHE_TTL_MS = 30 * 60 * 1000
const _themesCache = new Map<
  number,
  { data: AnimeThemesResponse; exp: number }
>()
const _pendingThemes = new Map<number, Promise<AnimeThemesResponse>>()

export async function fetchAnimeThemes(
  animeId: number,
  animeName = ''
): Promise<AnimeThemesResponse> {
  const cached = _themesCache.get(animeId)
  if (cached && Date.now() < cached.exp) {
    return cached.data
  }
  const pending = _pendingThemes.get(animeId)
  if (pending) return pending

  const qs = animeName ? `?name=${encodeURIComponent(animeName)}` : ''
  const promise = (async () => {
    try {
      const res = await fetch(`/api/anime/${animeId}/themes${qs}`)
      if (!res.ok) {
        return {
          anime_id: animeId,
          openings: [],
          endings: [],
          source: 'none' as const,
        }
      }
      const data: AnimeThemesResponse = await res.json()
      _themesCache.set(animeId, {
        data,
        exp: Date.now() + THEMES_CACHE_TTL_MS,
      })
      return data
    } catch {
      return {
        anime_id: animeId,
        openings: [],
        endings: [],
        source: 'none' as const,
      }
    } finally {
      _pendingThemes.delete(animeId)
    }
  })()

  _pendingThemes.set(animeId, promise)
  return promise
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
  embedUrl: string,
  signal?: AbortSignal
): Promise<DirectResolveResult> {
  const key = embedUrl.trim()
  if (!key) return { resolved: false, sources: [] }
  const cached = directResolveCache.get(key)
  if (cached) return cached
  const res = await fetch(`/api/video/resolve?url=${encodeURIComponent(key)}`, {
    signal,
  })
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
  preview?: string | null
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
  'preparing' | 'downloading' | 'remuxing' | 'ready' | 'error' | 'cancelled'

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

export interface AniLibertyTorrent {
  id?: number
  hash: string
  label: string
  episodes: string
  quality: string
  type: string
  codec: string
  is_hardsub: boolean
  size: number
  seeders: number
  leechers: number
  magnet: string
  torrent_url: string
}

export interface HlsStreamsData {
  found: boolean
  release_id?: number
  title?: string
  episodes: HlsEpisode[]
  torrents?: AniLibertyTorrent[]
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
  id: number,
  signal?: AbortSignal
): Promise<ExternalScoresData> {
  const cached = externalScoresCache.get(id)
  if (cached) return cached
  const res = await fetch(`/api/anime/${id}/external_scores`, { signal })
  if (!res.ok) {
    return { mal: null, kp: null, wa: null, imdb: null }
  }
  const data: ExternalScoresData = await res.json()
  externalScoresCache.set(id, data)
  return data
}

export interface AnimeCommentItem {
  id: number
  body_html: string
  created_at: string
  is_offtopic?: boolean
  user?: {
    id: number
    nickname: string
    avatar?: string
  } | null
}

export interface AnimeCommentsResponse {
  topic_id: number | null
  comments: AnimeCommentItem[]
}

export async function fetchAnimeComments(
  animeId: number,
  page = 1,
  limit = 15,
  desc = true
): Promise<AnimeCommentsResponse> {
  try {
    const res = await fetch(
      `/api/anime/${animeId}/comments?page=${page}&limit=${limit}&desc=${desc ? '1' : '0'}`
    )
    if (!res.ok) return { topic_id: null, comments: [] }
    return (await res.json()) as AnimeCommentsResponse
  } catch {
    return { topic_id: null, comments: [] }
  }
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

const _fallbackScreenshotsCache = new Map<
  number,
  { screenshots: string[]; sources: string[]; exp: number }
>()

export async function fetchAnimeFallbackScreenshots(
  animeId: number,
  limit = 12
): Promise<{ screenshots: string[]; sources: string[] }> {
  const now = Date.now()
  const cached = _fallbackScreenshotsCache.get(animeId)
  if (cached && now < cached.exp) {
    return {
      screenshots: cached.screenshots.slice(0, limit),
      sources: cached.sources,
    }
  }
  try {
    const res = await fetch(
      `/api/anime/${animeId}/screenshots_fallback?limit=${encodeURIComponent(String(limit))}`
    )
    if (!res.ok) return { screenshots: [], sources: [] }
    const data = await res.json()
    const screenshots = Array.isArray(data?.screenshots)
      ? data.screenshots.filter(
          (u: unknown): u is string => typeof u === 'string' && Boolean(u)
        )
      : []
    const sources = Array.isArray(data?.sources)
      ? data.sources.filter((s: unknown): s is string => typeof s === 'string')
      : []
    _fallbackScreenshotsCache.set(animeId, {
      screenshots,
      sources,
      exp: now + (screenshots.length > 0 ? 30 * 60 * 1000 : 5 * 60 * 1000),
    })
    return { screenshots, sources }
  } catch {
    return { screenshots: [], sources: [] }
  }
}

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
