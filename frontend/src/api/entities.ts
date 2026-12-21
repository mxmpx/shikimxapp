import { fetchJsonOrThrow } from './http'

export interface CharacterMediaRef {
  id: number
  name: string
  original_name?: string
  role?: string
  kind?: string
  score?: string
  image?: string
}

export interface CharacterSeyuRef {
  id: number
  name: string
  original_name?: string
  image?: string
  url?: string
}

export interface CharacterDetails {
  id: number
  name: string
  russian: string
  japanese?: string
  altname?: string
  synonyms?: string[]
  image?: string
  description?: string
  animes: CharacterMediaRef[]
  mangas: CharacterMediaRef[]
  seyu: CharacterSeyuRef[]
  shikimori_url?: string
}

export interface PersonVoiceRole {
  characters: {
    id: number
    name: string
    original_name?: string
    image?: string
  }[]
  animes: {
    id: number
    name: string
    original_name?: string
    kind?: string
    score?: string
    image?: string
  }[]
}

export interface PersonWorkItem {
  id: number
  media_type: 'anime' | 'manga'
  name: string
  original_name?: string
  kind?: string
  score?: string
  role?: string
  image?: string
}

export interface PersonDetails {
  id: number
  name: string
  russian: string
  japanese?: string
  job_title?: string
  birth_on?: string
  deceased_on?: string
  website?: string
  image?: string
  grouped_roles: { role: string; count: number }[]
  roles: PersonVoiceRole[]
  works: PersonWorkItem[]
  shikimori_url?: string
}

const CACHE_TTL_MS = 10 * 60 * 1000
const _charCache = new Map<number, { data: CharacterDetails; exp: number }>()
const _personCache = new Map<number, { data: PersonDetails; exp: number }>()

export function getCachedCharacterDetails(id: number): CharacterDetails | null {
  const cached = _charCache.get(id)
  if (cached && Date.now() < cached.exp) return cached.data
  return null
}

export function getCachedPersonDetails(id: number): PersonDetails | null {
  const cached = _personCache.get(id)
  if (cached && Date.now() < cached.exp) return cached.data
  return null
}

export async function fetchCharacterDetails(
  id: number,
  signal?: AbortSignal
): Promise<CharacterDetails> {
  const now = Date.now()
  const cached = _charCache.get(id)
  if (cached && now < cached.exp) return cached.data

  const data = await fetchJsonOrThrow<CharacterDetails>(
    `/api/character/${id}`,
    'Не удалось загрузить данные о персонаже',
    { signal }
  )
  _charCache.set(id, { data, exp: now + CACHE_TTL_MS })
  return data
}

export async function fetchPersonDetails(
  id: number,
  signal?: AbortSignal
): Promise<PersonDetails> {
  const now = Date.now()
  const cached = _personCache.get(id)
  if (cached && now < cached.exp) return cached.data

  const data = await fetchJsonOrThrow<PersonDetails>(
    `/api/person/${id}`,
    'Не удалось загрузить данные о персоне',
    { signal }
  )
  _personCache.set(id, { data, exp: now + CACHE_TTL_MS })
  return data
}

export interface UserDetails {
  id: number
  nickname: string
  name: string
  image?: string
  last_online_at?: string
  last_online?: string
  sex?: string
  age?: number | string
  website?: string
  common_info?: string[]
  completed_anime: number
  watching_anime: number
  planned_anime: number
  on_hold_anime: number
  dropped_anime: number
  total_anime: number
  completed_manga: number
  reading_manga: number
  planned_manga: number
  on_hold_manga: number
  dropped_manga: number
  total_manga: number
  about?: string
  about_html?: string
  shikimori_url?: string
}

export interface UserFavouritesPublic {
  animes: { id: number; name: string; original_name?: string; image?: string }[]
  mangas: { id: number; name: string; original_name?: string; image?: string }[]
  characters: {
    id: number
    name: string
    original_name?: string
    image?: string
  }[]
  people: { id: number; name: string; original_name?: string; image?: string }[]
}

export interface UserPublicRateItem {
  id: number
  status: string
  score: number
  episodes: number
  chapters: number
  target_id: number
  media_type: 'anime' | 'manga'
  name: string
  kind?: string
  image?: string
  total: number
}

export interface UserPublicHistoryItem {
  id: number
  created_at: string
  description: string
  target_id?: number | null
  target_type?: 'anime' | 'manga' | ''
  target_name?: string
  target_image?: string
}

export interface ClubMemberPreview {
  id: number
  nickname: string
  avatar?: string
}

export interface ClubImageItem {
  id: number
  original_url: string
  preview_url: string
}

export interface ClubDetails {
  id: number
  name: string
  image?: string
  topic_id?: number | null
  is_private: boolean
  is_censored?: boolean
  join_policy?: string
  comment_policy?: string
  members_count: number
  members: ClubMemberPreview[]
  animes_count?: number
  animes?: CharacterMediaRef[]
  mangas_count?: number
  mangas?: CharacterMediaRef[]
  characters_count?: number
  characters?: { id: number; name: string; image?: string }[]
  images_count?: number
  images?: ClubImageItem[]
  description?: string
  shikimori_url?: string
}

export interface ClubContent {
  animes: CharacterMediaRef[]
  mangas: CharacterMediaRef[]
  characters: { id: number; name: string; image?: string }[]
}

const _userCache = new Map<number, { data: UserDetails; exp: number }>()
const _clubDetailsCache = new Map<number, { data: ClubDetails; exp: number }>()

export async function fetchUserDetails(
  id: number,
  signal?: AbortSignal
): Promise<UserDetails> {
  const now = Date.now()
  const cached = _userCache.get(id)
  if (cached && now < cached.exp) return cached.data

  const data = await fetchJsonOrThrow<UserDetails>(
    `/api/user_info/${id}`,
    'Не удалось загрузить профиль пользователя',
    { signal }
  )
  _userCache.set(id, { data, exp: now + CACHE_TTL_MS })
  return data
}

export async function fetchUserFavouritesPublic(
  id: number,
  signal?: AbortSignal
): Promise<UserFavouritesPublic> {
  return fetchJsonOrThrow<UserFavouritesPublic>(
    `/api/user_info/${id}/favourites`,
    'Не удалось загрузить избранное пользователя',
    { signal }
  )
}

export async function fetchUserRatesPublic(
  id: number,
  type: 'anime' | 'manga',
  status = '',
  signal?: AbortSignal
): Promise<UserPublicRateItem[]> {
  const params = new URLSearchParams({ type })
  if (status) params.set('status', status)
  const data = await fetchJsonOrThrow<UserPublicRateItem[]>(
    `/api/user_info/${id}/rates?${params.toString()}`,
    'Не удалось загрузить список пользователя',
    { signal }
  )
  return Array.isArray(data) ? data : []
}

export async function fetchUserHistoryPublic(
  id: number,
  signal?: AbortSignal
): Promise<UserPublicHistoryItem[]> {
  const data = await fetchJsonOrThrow<UserPublicHistoryItem[]>(
    `/api/user_info/${id}/history`,
    'Не удалось загрузить историю пользователя',
    { signal }
  )
  return Array.isArray(data) ? data : []
}

export async function fetchClubModalDetails(
  id: number,
  signal?: AbortSignal
): Promise<ClubDetails> {
  const now = Date.now()
  const cached = _clubDetailsCache.get(id)
  if (cached && now < cached.exp) return cached.data

  const data = await fetchJsonOrThrow<ClubDetails>(
    `/api/club/${id}`,
    'Не удалось загрузить данные клуба',
    { signal }
  )
  _clubDetailsCache.set(id, { data, exp: now + CACHE_TTL_MS })
  return data
}

export async function fetchClubContent(
  id: number,
  signal?: AbortSignal
): Promise<ClubContent> {
  return fetchJsonOrThrow<ClubContent>(
    `/api/club/${id}/content`,
    'Не удалось загрузить материалы клуба',
    { signal }
  )
}

export interface TopicUserRef {
  id: number
  nickname: string
  avatar?: string
}

export interface TopicLinkedStatItem {
  name: string | number
  value: number
}

export interface TopicLinkedRef {
  id: number
  media_type: 'anime' | 'manga' | ''
  name: string
  original_name?: string
  kind?: string
  status?: string
  aired_on?: string
  episodes?: number
  chapters?: number
  score?: string
  image?: string
  scores_stats?: TopicLinkedStatItem[]
  statuses_stats?: TopicLinkedStatItem[]
}

export interface RelatedTopicItem {
  id: number
  title: string
  comments_count: number
  created_at: string
}

export interface TopicDetails {
  id: number
  title: string
  original_title?: string
  body_html: string
  cover_image?: string
  created_at: string
  comments_count: number
  type?: string
  forum_name: string
  forum_permalink?: string
  related_topics?: RelatedTopicItem[]
  user?: TopicUserRef | null
  linked?: TopicLinkedRef | null
  shikimori_url?: string
}

export interface TopicCommentItem {
  id: number
  body_html: string
  created_at: string
  is_offtopic?: boolean
  user?: TopicUserRef | null
}

const _topicCache = new Map<number, { data: TopicDetails; exp: number }>()

export async function fetchTopicDetails(
  id: number,
  signal?: AbortSignal
): Promise<TopicDetails> {
  const now = Date.now()
  const cached = _topicCache.get(id)
  if (cached && now < cached.exp) return cached.data

  const data = await fetchJsonOrThrow<TopicDetails>(
    `/api/topic/${id}`,
    'Не удалось загрузить публикацию',
    { signal }
  )
  _topicCache.set(id, { data, exp: now + CACHE_TTL_MS })
  return data
}

export async function fetchTopicComments(
  id: number,
  page = 1,
  limit = 20,
  signal?: AbortSignal,
  desc: 0 | 1 = 1
): Promise<TopicCommentItem[]> {
  const data = await fetchJsonOrThrow<TopicCommentItem[]>(
    `/api/topic/${id}/comments?page=${page}&limit=${limit}&desc=${desc}`,
    'Не удалось загрузить комментарии',
    { signal }
  )
  return Array.isArray(data) ? data : []
}

export async function postTopicComment(
  id: number,
  body: string
): Promise<TopicCommentItem> {
  return fetchJsonOrThrow<TopicCommentItem>(
    `/api/topic/${id}/comments`,
    'Не удалось отправить комментарий',
    {
      method: 'POST',
      headers: {
        'Content-Type': 'application/json',
        'X-Requested-With': 'XMLHttpRequest',
      },
      body: JSON.stringify({ body }),
    }
  )
}
