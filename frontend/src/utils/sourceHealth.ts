import { readLocal, storeLocal } from './device'
type Health = { score: number; at: number }
const key = 'mx.sourceHealth'
function scores() {
  return readLocal<Record<string, Health>>(key, {})
}
export function sourceScore(name: string) {
  const data = scores()[name]
  return data && Date.now() - data.at < 86400000 ? data.score : 0
}
export function sourceResult(name: string, success: boolean) {
  if (!name) return
  storeLocal(key, {
    ...scores(),
    [name]: {
      at: Date.now(),
      score: Math.max(-4, Math.min(4, sourceScore(name) + (success ? 1 : -2))),
    },
  })
}
export function bestSource(items: { player: string; url?: string }[]) {
  const kodik = items.find(
    (s) => /kodik/i.test(s.player) || /kodik/i.test(s.url || '')
  )
  const hasAniLibriaCdn = items.some((s) => s.player === 'AniLibria CDN')
  if (kodik && hasAniLibriaCdn && sourceScore(kodik.player) >= 0) {
    return kodik.player
  }
  return [...items].sort(
    (a, b) => sourceScore(b.player) - sourceScore(a.player)
  )[0].player
}
