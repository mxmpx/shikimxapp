import { fetchJsonOrThrow } from './http'

export interface MangaBridgeStatus {
  available: boolean
  sources_count: number
  engine: string
  jar_exists?: boolean
  java_found?: boolean
}

export interface MangaSourceInfo {
  name: string
  title: string
  locale: string
  contentType: string
  nsfw: boolean
}

export interface MangaSearchHit {
  id: number
  title: string
  altTitle?: string
  url: string
  publicUrl?: string
  coverUrl?: string
  source: string
  sourceTitle: string
  locale: string
}

export interface MangaChapterItem {
  id: number
  title?: string
  name?: string
  number: number
  volume: number
  url: string
  scanlator?: string | null
  uploadDate?: number
  branch?: string | null
}

export interface MangaPageItem {
  index: number
  id?: number
  url: string
  preview?: string | null
  source: string
}

export async function fetchMangaReaderStatus(): Promise<MangaBridgeStatus> {
  return fetchJsonOrThrow<MangaBridgeStatus>(
    '/api/manga_reader/status',
    'Не удалось проверить статус читалки'
  )
}

export async function fetchMangaSources(
  lang = '',
  nsfw = false
): Promise<{ sources: MangaSourceInfo[]; total: number }> {
  const qs = new URLSearchParams()
  if (lang) qs.set('lang', lang)
  if (nsfw) qs.set('nsfw', 'true')
  return fetchJsonOrThrow<{ sources: MangaSourceInfo[]; total: number }>(
    `/api/manga_reader/sources?${qs.toString()}`,
    'Не удалось загрузить список источников манги'
  )
}

export async function searchMangaInSources(
  query: string,
  options?: { alt?: string; source?: string; lang?: string; limit?: number }
): Promise<{ results: MangaSearchHit[]; errors?: string[] }> {
  const qs = new URLSearchParams({ q: query })
  if (options?.alt) qs.set('alt', options.alt)
  if (options?.source) qs.set('source', options.source)
  if (options?.lang) qs.set('lang', options.lang)
  if (options?.limit) qs.set('limit', String(options.limit))
  return fetchJsonOrThrow<{ results: MangaSearchHit[]; errors?: string[] }>(
    `/api/manga_reader/search?${qs.toString()}`,
    'Ошибка поиска манги в источниках'
  )
}

export async function fetchMangaChapters(
  source: string,
  url: string,
  title = ''
): Promise<{ chapters: MangaChapterItem[] }> {
  const qs = new URLSearchParams({ source, url })
  if (title) qs.set('title', title)
  return fetchJsonOrThrow<{ chapters: MangaChapterItem[] }>(
    `/api/manga_reader/chapters?${qs.toString()}`,
    'Не удалось загрузить список глав'
  )
}

export async function fetchMangaPages(
  source: string,
  url: string
): Promise<{ pages: MangaPageItem[] }> {
  const qs = new URLSearchParams({ source, url })
  return fetchJsonOrThrow<{ pages: MangaPageItem[] }>(
    `/api/manga_reader/pages?${qs.toString()}`,
    'Не удалось загрузить страницы главы'
  )
}

export function buildMangaPageImageUrl(source: string, url: string): string {
  const qs = new URLSearchParams({ source, url })
  return `/api/manga_reader/image?${qs.toString()}`
}
