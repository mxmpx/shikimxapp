import {
  ForumTopic,
  ClubItem,
  CollectionItem,
  CritiqueItem,
  ArticleItem,
  UserSearchItem,
} from '../types/anime'
import { fetchJsonOrThrow } from './http'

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


