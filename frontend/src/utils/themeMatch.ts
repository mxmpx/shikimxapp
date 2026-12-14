import { AnimeThemeSong } from '../api/anime'

const VALID_YT_ID_RE = /^[A-Za-z0-9_-]{6,20}$/

/**
 * Checks whether an episode number matches a MAL/dataset episodes string
 * such as "eps 15-26", "ep 1", "eps 1-14, 27", "eps 13-".
 */
export function episodeMatchesRange(
  episodesText: string | undefined | null,
  episodeNumber: number
): boolean {
  if (!episodesText || !Number.isFinite(episodeNumber) || episodeNumber <= 0) {
    return false
  }
  const cleaned = episodesText
    .toLowerCase()
    .replace(/^eps?\.?\s*/i, '')
    .trim()
  if (!cleaned) return false

  const parts = cleaned.split(',')
  for (const rawPart of parts) {
    const part = rawPart.trim()
    if (!part) continue

    const dashIdx = part.indexOf('-')
    if (dashIdx !== -1) {
      const startStr = part.slice(0, dashIdx).trim()
      const endStr = part.slice(dashIdx + 1).trim()
      const start = Number.parseInt(startStr, 10)
      if (!Number.isFinite(start)) continue
      if (!endStr) {
        if (episodeNumber >= start) return true
      } else {
        const end = Number.parseInt(endStr, 10)
        if (
          Number.isFinite(end) &&
          episodeNumber >= start &&
          episodeNumber <= end
        ) {
          return true
        }
      }
    } else {
      const single = Number.parseInt(part, 10)
      if (Number.isFinite(single) && single === episodeNumber) {
        return true
      }
    }
  }
  return false
}

/**
 * Finds the best matching OP or ED for a given episode ordinal.
 * Priority: exact range match -> single un-ranged theme -> null.
 */
export function matchThemeForEpisode(
  themes: AnimeThemeSong[],
  episodeNumber: number
): AnimeThemeSong | null {
  if (!themes || themes.length === 0) return null

  const exact = themes.find((t) =>
    episodeMatchesRange(t.episodes, episodeNumber)
  )
  if (exact) return exact

  if (themes.length === 1 && !themes[0].episodes) {
    return themes[0]
  }

  return null
}

export function getThemeYoutubeUrl(
  song: AnimeThemeSong,
  animeName = ''
): string {
  if (song.video_id && VALID_YT_ID_RE.test(song.video_id)) {
    return `https://www.youtube.com/watch?v=${song.video_id}`
  }
  const q = [song.title, song.artist, animeName].filter(Boolean).join(' ')
  return `https://www.youtube.com/results?search_query=${encodeURIComponent(q)}`
}
