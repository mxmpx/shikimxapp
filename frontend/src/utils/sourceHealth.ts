function isKodikSource(s: { player: string; url?: string }): boolean {
  return /kodik/i.test(s.player) || /kodik/i.test(s.url || '')
}

export function orderSourcesWithKodikFirst<
  T extends { player: string; url?: string },
>(items: T[]): T[] {
  return [
    ...items.filter(isKodikSource),
    ...items.filter((s) => !isKodikSource(s)),
  ]
}

// Never reuse another episode's failure or a stale device-wide score.
export function bestSource(
  items: { player: string; url?: string }[],
  failed: ReadonlySet<string> = new Set()
) {
  return (
    orderSourcesWithKodikFirst(items).find((s) => !failed.has(s.player))
      ?.player ?? ''
  )
}
