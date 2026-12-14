import { describe, expect, it } from 'vitest'
import {
  episodeMatchesRange,
  getThemeYoutubeUrl,
  matchThemeForEpisode,
} from '../utils/themeMatch'
import { AnimeThemeSong } from '../api/anime'

function makeSong(partial: Partial<AnimeThemeSong>): AnimeThemeSong {
  return {
    type: 'opening',
    number: 1,
    title: 'Test Song',
    artist: 'Test Artist',
    episodes: '',
    video_id: '',
    youtube_url: '',
    thumbnail: '',
    duration: 0,
    view_count: 0,
    channel: '',
    ...partial,
  }
}

describe('themeMatch', () => {
  it('matches ranges, single episodes, comma lists, and open-ended ranges', () => {
    expect(episodeMatchesRange('eps 15-26', 14)).toBe(false)
    expect(episodeMatchesRange('eps 15-26', 15)).toBe(true)
    expect(episodeMatchesRange('eps 15-26', 26)).toBe(true)
    expect(episodeMatchesRange('ep 1', 1)).toBe(true)
    expect(episodeMatchesRange('eps 1-14, 27', 27)).toBe(true)
    expect(episodeMatchesRange('eps 13-', 40)).toBe(true)
  })

  it('picks the exact matching theme for episode and falls back to single unranged theme', () => {
    const ops = [
      makeSong({ number: 1, title: 'Again', episodes: 'eps 1-14' }),
      makeSong({ number: 2, title: 'Hologram', episodes: 'eps 15-26' }),
    ]
    expect(matchThemeForEpisode(ops, 18)?.title).toBe('Hologram')
    expect(matchThemeForEpisode(ops, 30)).toBeNull()

    const single = [makeSong({ number: 1, title: 'Only OP', episodes: '' })]
    expect(matchThemeForEpisode(single, 7)?.title).toBe('Only OP')
  })

  it('builds safe YouTube watch or search URLs', () => {
    const withId = makeSong({ video_id: 'OIBODIPC_8Y' })
    expect(getThemeYoutubeUrl(withId)).toBe(
      'https://www.youtube.com/watch?v=OIBODIPC_8Y'
    )
    const noId = makeSong({ title: 'Hologram', artist: 'NICO' })
    expect(getThemeYoutubeUrl(noId, 'FMA')).toContain(
      'https://www.youtube.com/results?search_query='
    )
  })
})
