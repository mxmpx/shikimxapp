import { describe, it, expect, beforeEach } from 'vitest'
import {
  getEpisodeProgress,
  saveEpisodeProgress,
  restoreProgress,
} from '../utils/playerPreferences'
import { sourceResult, bestSource } from '../utils/sourceHealth'
import { recordWatch, historyEntries, weeklyTop } from '../utils/watchHistory'
const item = {
  id: 42,
  title: 'Тест',
  episode: 3,
  image: '',
  duration: 100,
  time: 64,
  updated_at: new Date().toISOString(),
}
describe('Просмотр', () => {
  beforeEach(() => localStorage.clear())
  it('сохраняет позицию до 95% включительно', () => {
    for (const [time, expected] of [
      [4, 0],
      [5, 5],
      [95, 95],
      [95.1, 0],
      [100, 0],
    ]) {
      saveEpisodeProgress(42, 3, time, 100)
      expect(getEpisodeProgress(42, 3)).toBe(expected)
    }
  })
  it('защищает свежую локальную позицию при синхронизации', () => {
    restoreProgress(item)
    expect(getEpisodeProgress(42, 3)).toBe(64)
    saveEpisodeProgress(42, 3, 84, 100)
    restoreProgress({ ...item, updated_at: '2020-01-01' })
    expect(getEpisodeProgress(42, 3)).toBe(84)
  })
  it('понижает приоритет проблемного зеркала', () => {
    sourceResult('A', false)
    expect(bestSource([{ player: 'A' }, { player: 'B' }])).toBe('B')
  })
  it('объединяет паузы и учитывает разные серии', () => {
    recordWatch(item, 30)
    recordWatch(item, 10)
    recordWatch({ ...item, episode: 4 }, 30)
    expect(historyEntries()).toHaveLength(2)
    expect(weeklyTop(historyEntries())[0].seconds).toBe(70)
  })
})
