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
export function bestSource(items: { player: string }[]) {
  return [...items].sort(
    (a, b) => sourceScore(b.player) - sourceScore(a.player)
  )[0].player
}
