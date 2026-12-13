import { beforeEach, describe, expect, it } from 'vitest'
import {
  clearEpisodeProgress,
  clearPreferredDubs,
  getAutoFullscreenEnabled,
  getAutoMarkWatchedEnabled,
  getAutoNextEnabled,
  getAutoSkipEndingEnabled,
  getAutoSkipOpeningEnabled,
  getDefaultPlaybackSpeed,
  getDefaultVolume,
  getEpisodeProgress,
  getEpisodeProgressCount,
  getFillScreenEnabled,
  getPreferredDub,
  getPreferredDubCount,
  getPreferredQuality,
  getTvModeEnabled,
  saveEpisodeProgress,
  savePreferredDub,
} from '../utils/playerPreferences'
import {
  applyAppearanceSettings,
  hydrateSettingsFromServer,
  loadAllUserSettings,
  resetAllUserSettings,
  saveAppearanceSettings,
  savePlayerSettings,
} from '../utils/userSettings'

describe('userSettings & playerPreferences', () => {
  beforeEach(() => {
    localStorage.clear()
    document.documentElement.removeAttribute('data-reduced-motion')
    document.documentElement.style.removeProperty('--accent')
  })

  it('persists and applies appearance tokens and reduced motion', () => {
    saveAppearanceSettings({
      accent: 'emerald',
      cardDensity: 'compact',
      reducedMotion: true,
    })
    applyAppearanceSettings(loadAllUserSettings().appearance)
    expect(document.documentElement.style.getPropertyValue('--accent')).toBe(
      '#34d399'
    )
    expect(document.documentElement.style.getPropertyValue('--card-min')).toBe(
      '126px'
    )
    expect(document.documentElement.getAttribute('data-reduced-motion')).toBe(
      'true'
    )
  })

  it('stores episode progress and preferred dubs with accurate counts', () => {
    saveEpisodeProgress(101, 3, 420, 1440)
    expect(getEpisodeProgress(101, 3)).toBe(420)
    expect(getEpisodeProgressCount()).toBe(1)
    clearEpisodeProgress()
    expect(getEpisodeProgressCount()).toBe(0)

    savePreferredDub(101, 'AniLibria')
    expect(getPreferredDub(101)).toBe('AniLibria')
    expect(getPreferredDubCount()).toBe(1)
    clearPreferredDubs()
    expect(getPreferredDubCount()).toBe(0)
  })

  it('hydrates from server payload and resets cleanly to defaults', () => {
    hydrateSettingsFromServer({
      appearance: {
        accent: 'rose',
        card_density: 'large',
        reduced_motion: true,
      },
      player: {
        auto_next: false,
        auto_mark_watched: false,
        auto_skip_opening: true,
        auto_skip_ending: true,
        preferred_quality: '720p',
        default_speed: 1.75,
        default_volume: 0.5,
        tv_mode: true,
        fill_screen: true,
        auto_fullscreen: true,
      },
      interface: {
        start_tab: 'calendar',
        episode_alerts: false,
        show_continue_watching: false,
      },
    })

    expect(getAutoNextEnabled()).toBe(false)
    expect(getAutoMarkWatchedEnabled()).toBe(false)
    expect(getAutoSkipOpeningEnabled()).toBe(true)
    expect(getAutoSkipEndingEnabled()).toBe(true)
    expect(getPreferredQuality()).toBe('720p')
    expect(getDefaultPlaybackSpeed()).toBe(1.75)
    expect(getDefaultVolume()).toBe(0.5)
    expect(getTvModeEnabled()).toBe(true)
    expect(getFillScreenEnabled()).toBe(true)
    expect(getAutoFullscreenEnabled()).toBe(true)

    savePlayerSettings({
      autoNext: true,
      autoMarkWatched: true,
      autoSkipOpening: false,
      autoSkipEnding: false,
      preferredQuality: '',
      defaultSpeed: 1,
      defaultVolume: 0.9,
      tvMode: false,
      fillScreen: false,
      autoFullscreen: false,
    })
    const reset = resetAllUserSettings()
    expect(reset.appearance.accent).toBe('indigo')
    expect(reset.interface.startTab).toBe('profile')
    expect(reset.player.autoNext).toBe(true)
    expect(reset.player.tvMode).toBe(false)
  })
})
