import type { ContinueWatchingItem } from '../types/anime'
import { readLocal, storeLocal } from './device'
export type Entry = ContinueWatchingItem & {
  seconds: number
  days?: Record<string, number>
}
const key = 'mx.watch.log'
export function historyEntries() {
  return readLocal<Entry[]>(key, [])
}
export function clearHistory() {
  storeLocal(key, [])
}
export function recordWatch(item: ContinueWatchingItem, seconds: number) {
  const entries = historyEntries()
  const different = (x: Entry) => x.id !== item.id || x.episode !== item.episode
  const old = entries.find((x) => !different(x))
  const day = new Date().toISOString().slice(0, 10)
  const days = { ...old?.days }
  days[day] = (days[day] || 0) + seconds
  for (const d of Object.keys(days))
    if (Date.parse(d) < Date.parse(day) - 6 * 86400000) delete days[d]
  storeLocal(
    key,
    [
      { ...item, days, seconds: (old?.seconds || 0) + seconds },
      ...entries.filter(different),
    ].slice(0, 200)
  )
}
export function weeklyTop(entries: Entry[], now = Date.now()) {
  const titles = new Map<number, Entry>()
  for (const e of entries) {
    const cutoff =
      Date.parse(new Date(now).toISOString().slice(0, 10)) - 6 * 86400000
    const seconds = Object.entries(e.days || {}).reduce(
      (n, [d, t]) => (Date.parse(d) >= cutoff ? n + t : n),
      0
    )
    if (!seconds) continue
    const old = titles.get(e.id)
    titles.set(e.id, { ...e, seconds: (old?.seconds || 0) + seconds })
  }
  return [...titles.values()].sort((a, b) => b.seconds - a.seconds).slice(0, 8)
}
