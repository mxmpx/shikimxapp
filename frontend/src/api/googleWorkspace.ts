export interface GoogleIntegrationsStatus {
  enabled: boolean
  authenticated: boolean
  drive_connected: boolean
  calendar_connected: boolean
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
