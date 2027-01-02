export interface GoogleIntegrationsStatus {
  enabled: boolean
  authenticated: boolean
  drive_connected: boolean
  calendar_connected: boolean
  sheets_connected?: boolean
  tasks_connected?: boolean
  last_drive_backup_at: string
}

export async function fetchGoogleIntegrationsStatus(): Promise<GoogleIntegrationsStatus> {
  const res = await fetch('/api/google/integrations/status', {
    credentials: 'same-origin',
  })
  if (!res.ok) {
    throw new Error('Не удалось получить статус интеграций Google')
  }
  return (await res.json()) as GoogleIntegrationsStatus
}

export async function backupToGoogleDrive(): Promise<{
  success?: boolean
  needs_connect?: boolean
  connect_url?: string
  last_drive_backup_at?: string
  counts?: {
    settings: number
    continue_watching: number
    rates: number
    favourites: number
  }
}> {
  const res = await fetch('/api/google/drive/backup', {
    method: 'POST',
    credentials: 'same-origin',
    headers: {
      'Content-Type': 'application/json',
      'X-Requested-With': 'XMLHttpRequest',
    },
    body: JSON.stringify({}),
  })
  const data = (await res.json().catch(() => ({}))) as {
    message?: string
    success?: boolean
    needs_connect?: boolean
    connect_url?: string
    last_drive_backup_at?: string
    counts?: {
      settings: number
      continue_watching: number
      rates: number
      favourites: number
    }
  }
  if (!res.ok) {
    throw new Error(data.message || 'Не удалось сохранить бэкап в Google Диск')
  }
  return data
}

export async function restoreFromGoogleDrive(): Promise<{
  success?: boolean
  needs_connect?: boolean
  connect_url?: string
  exported_at?: string
  counts?: {
    settings: number
    continue_watching: number
    rates: number
    favourites: number
  }
}> {
  const res = await fetch('/api/google/drive/restore', {
    method: 'POST',
    credentials: 'same-origin',
    headers: {
      'Content-Type': 'application/json',
      'X-Requested-With': 'XMLHttpRequest',
    },
    body: JSON.stringify({}),
  })
  const data = (await res.json().catch(() => ({}))) as {
    message?: string
    success?: boolean
    needs_connect?: boolean
    connect_url?: string
    exported_at?: string
    counts?: {
      settings: number
      continue_watching: number
      rates: number
      favourites: number
    }
  }
  if (!res.ok) {
    throw new Error(
      data.message || 'Не удалось восстановить бэкап из Google Диска'
    )
  }
  return data
}

export async function disconnectGoogleDrive(): Promise<void> {
  const res = await fetch('/api/google/drive/disconnect', {
    method: 'POST',
    credentials: 'same-origin',
    headers: {
      'Content-Type': 'application/json',
      'X-Requested-With': 'XMLHttpRequest',
    },
    body: JSON.stringify({}),
  })
  if (!res.ok) {
    throw new Error('Не удалось отключить Google')
  }
}

export async function addEpisodeToGoogleCalendar(params: {
  anime_id: number
  title: string
  next_episode_at?: string
  episode?: number
  recurring_weekly?: boolean
}): Promise<{
  success?: boolean
  needs_connect?: boolean
  connect_url?: string
  html_link?: string
  summary?: string
}> {
  const res = await fetch('/api/google/calendar/add_episode', {
    method: 'POST',
    credentials: 'same-origin',
    headers: {
      'Content-Type': 'application/json',
      'X-Requested-With': 'XMLHttpRequest',
    },
    body: JSON.stringify(params),
  })
  const data = (await res.json().catch(() => ({}))) as {
    message?: string
    success?: boolean
    needs_connect?: boolean
    connect_url?: string
    html_link?: string
    summary?: string
  }
  if (res.status === 401) {
    // Fallback for guests: open Google Calendar web template directly
    return {
      needs_connect: false,
      html_link: buildGoogleCalendarWebUrl(params),
    }
  }
  if (!res.ok) {
    throw new Error(
      data.message || 'Не удалось добавить событие в Google Календарь'
    )
  }
  return data
}

export async function exportListsToGoogleSheets(): Promise<{
  success?: boolean
  needs_connect?: boolean
  connect_url?: string
  spreadsheet_id?: string
  spreadsheet_url?: string
  anime_count?: number
  manga_count?: number
}> {
  const res = await fetch('/api/google/sheets/export', {
    method: 'POST',
    credentials: 'same-origin',
    headers: {
      'Content-Type': 'application/json',
      'X-Requested-With': 'XMLHttpRequest',
    },
    body: JSON.stringify({}),
  })
  const data = (await res.json().catch(() => ({}))) as {
    message?: string
    success?: boolean
    needs_connect?: boolean
    connect_url?: string
    spreadsheet_id?: string
    spreadsheet_url?: string
    anime_count?: number
    manga_count?: number
  }
  if (!res.ok) {
    throw new Error(
      data.message || 'Не удалось выгрузить список в Google Таблицы'
    )
  }
  return data
}

export async function addAnimeToGoogleTasks(params: {
  anime_id: number
  title: string
  next_episode_at?: string
  episode?: number
}): Promise<{
  success?: boolean
  needs_connect?: boolean
  connect_url?: string
  task_id?: string
  title?: string
}> {
  const res = await fetch('/api/google/tasks/add', {
    method: 'POST',
    credentials: 'same-origin',
    headers: {
      'Content-Type': 'application/json',
      'X-Requested-With': 'XMLHttpRequest',
    },
    body: JSON.stringify(params),
  })
  const data = (await res.json().catch(() => ({}))) as {
    message?: string
    success?: boolean
    needs_connect?: boolean
    connect_url?: string
    task_id?: string
    title?: string
  }
  if (!res.ok) {
    throw new Error(
      data.message || 'Не удалось добавить задачу в Google Задачи'
    )
  }
  return data
}

export interface YoutubeTrailerResult {
  found: boolean
  configured?: boolean
  video_id?: string
  title?: string
  channel?: string
  thumbnail?: string
  embed_url?: string
  watch_url?: string
  reason?: string
}

export async function fetchYoutubeTrailer(
  animeId: number,
  title: string,
  originalName = ''
): Promise<YoutubeTrailerResult> {
  const qs = new URLSearchParams({ title, name: originalName })
  const res = await fetch(
    `/api/anime/${animeId}/youtube_trailer?${qs.toString()}`
  )
  if (!res.ok) {
    return { found: false, reason: `HTTP ${res.status}` }
  }
  return (await res.json()) as YoutubeTrailerResult
}

export async function translateWithGemini(
  text: string,
  targetLang = 'ru'
): Promise<{ translated: string; cached?: boolean; model?: string }> {
  const res = await fetch('/api/ai/translate', {
    method: 'POST',
    credentials: 'same-origin',
    headers: {
      'Content-Type': 'application/json',
      'X-Requested-With': 'XMLHttpRequest',
    },
    body: JSON.stringify({ text, target_lang: targetLang }),
  })
  const data = (await res.json().catch(() => ({}))) as {
    message?: string
    translated?: string
    error?: string
    cached?: boolean
    model?: string
  }
  if (!res.ok || !data.translated) {
    throw new Error(
      data.error || data.message || 'Не удалось перевести текст через Gemini'
    )
  }
  return {
    translated: data.translated,
    cached: data.cached,
    model: data.model,
  }
}

export interface AiRecommendationItem {
  title_ru: string
  title_en: string
  reason: string
  anime?: {
    id: number
    name: string
    russian: string
    image: string
    score?: string
    kind?: string
    episodes?: number
    status?: string
  } | null
}

export async function recommendWithGemini(
  prompt: string,
  limit = 6
): Promise<AiRecommendationItem[]> {
  const res = await fetch('/api/ai/recommend', {
    method: 'POST',
    credentials: 'same-origin',
    headers: {
      'Content-Type': 'application/json',
      'X-Requested-With': 'XMLHttpRequest',
    },
    body: JSON.stringify({ prompt, limit }),
  })
  const data = (await res.json().catch(() => ({}))) as {
    message?: string
    recommendations?: AiRecommendationItem[]
    error?: string
  }
  if (!res.ok) {
    throw new Error(
      data.error || data.message || 'Не удалось получить рекомендации от Gemini'
    )
  }
  return data.recommendations || []
}

export interface PageSpeedResult {
  url: string
  strategy: 'mobile' | 'desktop'
  checked_at: string
  cached: boolean
  scores: {
    performance: number | null
    accessibility: number | null
    best_practices: number | null
    seo: number | null
  }
  metrics: {
    fcp: string
    lcp: string
    cls: string
    tbt: string
    si: string
  }
}

export async function fetchPageSpeedInsights(
  strategy: 'mobile' | 'desktop' = 'mobile',
  refresh = false
): Promise<PageSpeedResult> {
  const qs = new URLSearchParams({ strategy })
  if (refresh) qs.set('refresh', '1')
  const res = await fetch(`/api/system/pagespeed?${qs.toString()}`)
  const data = (await res.json().catch(() => ({}))) as PageSpeedResult & {
    message?: string
  }
  if (!res.ok) {
    throw new Error(
      data.message || 'Не удалось выполнить аудит PageSpeed Insights'
    )
  }
  return data
}

export function buildGoogleCalendarWebUrl(params: {
  anime_id: number
  title: string
  next_episode_at?: string
  episode?: number
}): string {
  const start = params.next_episode_at
    ? new Date(params.next_episode_at)
    : new Date(Date.now() + 24 * 3600 * 1000)
  const validStart = Number.isNaN(start.getTime())
    ? new Date(Date.now() + 24 * 3600 * 1000)
    : start
  const end = new Date(validStart.getTime() + 30 * 60 * 1000)
  const fmt = (d: Date) =>
    d
      .toISOString()
      .replace(/[-:]/g, '')
      .replace(/\.\d{3}Z$/, 'Z')
  const ep = params.episode ? ` — ${params.episode} серия` : ''
  const q = new URLSearchParams({
    action: 'TEMPLATE',
    text: `🎬 ${params.title}${ep}`,
    dates: `${fmt(validStart)}/${fmt(end)}`,
    details: `Выход новой серии аниме «${params.title}».\nСмотреть в Shiki MX: https://shikimxapp.online/animes/${params.anime_id}`,
  })
  return `https://calendar.google.com/calendar/render?${q.toString()}`
}
