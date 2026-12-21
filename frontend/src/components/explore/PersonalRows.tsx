import { historyEntries, weeklyTop } from '../../utils/watchHistory'
import { useEffect, useState } from 'react'
import { useEntityModal } from '../../context/ModalStackContext'
import { fetchCalendar, fetchRates } from '../../api/client'
import { readLocal, type Bookmark } from '../../utils/device'
import type { RateItem, CatalogItem, CalendarEntry } from '../../types/anime'

export function recommend(items: CatalogItem[], rates: RateItem[]) {
  const weights = new Map<string, number>()
  const seen = new Set<number>()
  for (const r of rates) {
    if (r.target_type !== 'Anime') continue
    seen.add(Number(r.target_id))
    if (!r.score) continue
    for (const genre of r.target_data?.genres || [])
      weights.set(genre, (weights.get(genre) || 0) + r.score - 6)
  }
  const rank = (a: CatalogItem) =>
    (a.genres || []).reduce((n, g) => n + (weights.get(g) || 0), 0)
  return items
    .filter((a) => !seen.has(Number(a.id)))
    .sort((a, b) => rank(b) - rank(a))
}
export function PersonalRows({
  userId,
  enabled,
  items,
}: {
  userId?: number
  enabled: string[]
  items: CatalogItem[]
}) {
  const [calendar, setCalendar] = useState<CalendarEntry[]>([])
  const [rates, setRates] = useState<RateItem[]>([])

  const [, refresh] = useState(0)
  const { openAnime, openManga } = useEntityModal()
  useEffect(() => {
    let active = true
    const changed = () => refresh((x) => x + 1)
    window.addEventListener('mx.watch.log', changed)
    window.addEventListener('mx.read', changed)
    window.addEventListener('mx.later', changed)
    if (enabled.includes('Сегодня') || enabled.includes('Новые серии'))
      fetchCalendar()
        .then((v) => active && setCalendar(v))
        .catch(() => {})
    if (
      userId &&
      (enabled.includes('Новые серии') || enabled.includes('Рекомендации'))
    )
      fetchRates()
        .then((v) => active && setRates(v))
        .catch(() => {})
    return () => {
      active = false
      window.removeEventListener('mx.watch.log', changed)
      window.removeEventListener('mx.read', changed)
      window.removeEventListener('mx.later', changed)
    }
  }, [userId, enabled.join('|')])
  const today = new Date().toDateString()
  const rows: Record<string, Bookmark[]> = {
    'Топ недели на устройстве': weeklyTop(historyEntries()),
    Отложено: readLocal('mx.later', []),
    'Продолжить чтение': readLocal('mx.read', []),
    Сегодня: calendar
      .filter((x) => new Date(x.next_episode_at || '').toDateString() === today)
      .map((x) => ({
        id: x.id,
        title:
          (x.russian || x.name) +
          ' · ' +
          new Date(x.next_episode_at!).toLocaleTimeString('ru', {
            hour: '2-digit',
            minute: '2-digit',
          }),
      })),
    Рекомендации: recommend(items, rates)
      .slice(0, 10)
      .map((x) => ({ id: x.id, title: x.russian || x.name })),
    'Новые серии': rates.flatMap((r) => {
      if (
        r.target_type !== 'Anime' ||
        !['watching', 'rewatching'].includes(r.status)
      )
        return []
      const c = calendar.find((x) => Number(x.id) === Number(r.target_id))
      const n = Math.max(
        c?.episodes_aired || 0,
        r.target_data?.episodes_aired || 0
      )
      return n > r.episodes
        ? [
            {
              id: r.target_id,
              title:
                (r.target_data?.russian ||
                  r.target_data?.name ||
                  c?.name ||
                  r.target_id) +
                ' · ' +
                n +
                ' сер.',
            },
          ]
        : []
    }),
  }
  return (
    <>
      {enabled.map((name, i) =>
        rows[name]?.length ? (
          <section className="mx-row" style={{ order: i }} key={name}>
            <h2>{name}</h2>
            <div>
              {rows[name].map((x) => (
                <button
                  className="mx-action"
                  key={x.id}
                  onClick={() =>
                    name === 'Продолжить чтение'
                      ? openManga(x.id)
                      : openAnime(x.id)
                  }
                >
                  {x.title}
                </button>
              ))}
            </div>
          </section>
        ) : null
      )}
    </>
  )
}
