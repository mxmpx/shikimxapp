import React, { useState, useEffect, useMemo } from 'react'
import { CalendarEntry, CalendarDay } from '../types/anime'
import { fetchCalendar } from '../api/client'
import { AnimeCard } from '../components/AnimeCard'
import { pluralize } from '../utils/formatters'

interface CalendarViewProps {
  onOpenAnime: (id: number) => void
}

const DAY_NAMES = [
  'Понедельник',
  'Вторник',
  'Среда',
  'Четверг',
  'Пятница',
  'Суббота',
  'Воскресенье',
]

function resolveLocalSchedule(entry: CalendarEntry): CalendarEntry {
  if (!entry.next_episode_at) return entry
  const parsed = new Date(entry.next_episode_at)
  if (Number.isNaN(parsed.getTime())) return entry
  // JS getDay(): 0=Sun..6=Sat -> Python weekday(): 0=Mon..6=Sun
  const day_of_week = (parsed.getDay() + 6) % 7
  const hh = String(parsed.getHours()).padStart(2, '0')
  const mm = String(parsed.getMinutes()).padStart(2, '0')
  const dd = String(parsed.getDate()).padStart(2, '0')
  const mo = String(parsed.getMonth() + 1).padStart(2, '0')
  return {
    ...entry,
    day_of_week,
    day_name: DAY_NAMES[day_of_week] || entry.day_name,
    time_str: `${hh}:${mm}`,
    date_str: `${dd}.${mo}`,
  }
}

/** Backend returns a flat list of airing entries — group them by local weekday. */
function groupByDay(entries: CalendarEntry[]): CalendarDay[] {
  const buckets = new Map<number, CalendarEntry[]>()

  entries.forEach((rawEntry) => {
    const entry = resolveLocalSchedule(rawEntry)
    const day = typeof entry.day_of_week === 'number' ? entry.day_of_week : 7
    const list = buckets.get(day)
    if (list) {
      list.push(entry)
    } else {
      buckets.set(day, [entry])
    }
  })

  const days: CalendarDay[] = []

  for (let day = 0; day <= 7; day += 1) {
    const items = buckets.get(day)
    if (!items || items.length === 0) continue

    items.sort((a, b) =>
      (a.time_str || '99:99').localeCompare(b.time_str || '99:99')
    )

    days.push({
      day_of_week: day,
      day_name:
        day === 7 ? 'Скоро' : DAY_NAMES[day] || items[0].day_name || 'Скоро',
      date: items[0].date_str || '',
      items,
    })
  }

  return days
}

export function CalendarView({ onOpenAnime }: CalendarViewProps) {
  const [entries, setEntries] = useState<CalendarEntry[]>([])
  const [loading, setLoading] = useState(true)
  const [error, setError] = useState<string | null>(null)
  const [selectedDay, setSelectedDay] = useState<string>('all')

  useEffect(() => {
    fetchCalendar()
      .then((data) => setEntries(Array.isArray(data) ? data : []))
      .catch((err) =>
        setError(err?.message || 'Не удалось загрузить календарь')
      )
      .finally(() => setLoading(false))
  }, [])

  const days = useMemo(() => groupByDay(entries), [entries])
  const visibleDays = useMemo(
    () =>
      selectedDay === 'all'
        ? days
        : days.filter((d) => d.day_name === selectedDay),
    [days, selectedDay]
  )

  return (
    <div className="page-container">
      <div
        style={{
          display: 'flex',
          alignItems: 'center',
          gap: 12,
          marginBottom: 24,
        }}
      >
        <div
          style={{
            width: 40,
            height: 40,
            borderRadius: 10,
            background: 'var(--surface-card, #17181f)',
            border: '1px solid rgba(255, 255, 255, 0.08)',
            display: 'flex',
            alignItems: 'center',
            justifyContent: 'center',
            color: 'var(--text-secondary)',
            fontSize: 19,
          }}
        >
          <i className="ti ti-calendar" />
        </div>
        <div>
          <h2
            style={{
              fontSize: 20,
              fontWeight: 600,
              color: 'var(--text-primary)',
              margin: 0,
              letterSpacing: 0,
            }}
          >
            Календарь релизов онгоингов
          </h2>
          <div style={{ fontSize: 13, color: 'var(--text-dim)', marginTop: 2 }}>
            Расписание выхода новых серий аниме текущего сезона по дням недели
          </div>
        </div>
      </div>

      {loading ? (
        <div
          style={{
            display: 'flex',
            alignItems: 'center',
            justifyContent: 'center',
            height: 300,
            color: 'var(--text-dim)',
          }}
        >
          <i
            className="ti ti-loader animate-spin"
            style={{ fontSize: 24, marginRight: 12, color: 'var(--accent)' }}
          />
          <span>Загрузка расписания онгоингов...</span>
        </div>
      ) : error ? (
        <div
          style={{
            textAlign: 'center',
            padding: '60px 0',
            color: 'var(--text-dim)',
          }}
        >
          <i
            className="ti ti-alert-triangle"
            style={{
              fontSize: 36,
              opacity: 0.35,
              marginBottom: 12,
              display: 'block',
            }}
          />
          <div>{error}</div>
        </div>
      ) : days.length === 0 ? (
        <div
          style={{
            textAlign: 'center',
            padding: '60px 0',
            color: 'var(--text-dim)',
          }}
        >
          <i
            className="ti ti-calendar-off"
            style={{
              fontSize: 36,
              opacity: 0.35,
              marginBottom: 12,
              display: 'block',
            }}
          />
          <div>Расписание на текущую неделю пока пусто</div>
        </div>
      ) : (
        <div style={{ display: 'flex', flexDirection: 'column', gap: 24 }}>
          {days.length > 1 && (
            <div
              className="mx-calendar-day-pills"
              role="tablist"
              aria-label="Выбор дня недели"
            >
              <button
                type="button"
                role="tab"
                aria-selected={selectedDay === 'all'}
                className={`mx-detail-tab ${selectedDay === 'all' ? 'active' : ''}`}
                onClick={() => setSelectedDay('all')}
              >
                Все дни
              </button>
              {days.map((d) => (
                <button
                  key={d.day_name}
                  type="button"
                  role="tab"
                  aria-selected={selectedDay === d.day_name}
                  className={`mx-detail-tab ${selectedDay === d.day_name ? 'active' : ''}`}
                  onClick={() => setSelectedDay(d.day_name)}
                >
                  <span>{d.day_name}</span>
                  <span className="mx-detail-tab-count">{d.items.length}</span>
                </button>
              ))}
            </div>
          )}

          {visibleDays.map((day) => (
            <section key={day.day_name}>
              <div
                style={{
                  display: 'flex',
                  alignItems: 'center',
                  gap: 12,
                  marginBottom: 16,
                  paddingBottom: 8,
                  borderBottom: '1px solid rgba(255, 255, 255, 0.08)',
                }}
              >
                <div
                  style={{
                    width: 6,
                    height: 6,
                    borderRadius: '50%',
                    background: 'var(--accent)',
                  }}
                />
                <h3
                  style={{
                    fontSize: 17,
                    fontWeight: 600,
                    color: 'var(--text-primary)',
                    margin: 0,
                  }}
                >
                  {day.day_name}
                </h3>
                {day.date && (
                  <span
                    style={{
                      fontSize: 12,
                      color: 'var(--text-dim)',
                      fontWeight: 500,
                    }}
                  >
                    {day.date}
                  </span>
                )}
                <span
                  style={{
                    padding: '2px 7px',
                    borderRadius: 6,
                    background: 'rgba(255, 255, 255, 0.05)',
                    border: '1px solid rgba(255, 255, 255, 0.08)',
                    fontSize: 12,
                    color: 'var(--text-muted)',
                    fontWeight: 500,
                    fontFamily: 'ui-monospace, SFMono-Regular, monospace',
                    fontVariantNumeric: 'tabular-nums',
                  }}
                >
                  {pluralize(day.items.length, 'релиз', 'релиза', 'релизов')}
                </span>
              </div>

              <div className="responsive-card-grid">
                {day.items.map((entry) => (
                  <AnimeCard
                    key={entry.id}
                    anime={entry}
                    onSelect={onOpenAnime}
                    scheduleBadge={
                      entry.next_episode || entry.time_str ? (
                        <>
                          {entry.time_str && (
                            <span style={{ color: 'var(--accent)' }}>
                              {entry.time_str}
                            </span>
                          )}
                          {entry.next_episode && (
                            <span>· {entry.next_episode} сер.</span>
                          )}
                        </>
                      ) : undefined
                    }
                  />
                ))}
              </div>
            </section>
          ))}
        </div>
      )}
    </div>
  )
}
