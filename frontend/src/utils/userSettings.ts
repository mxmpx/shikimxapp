import {
  BackgroundSettings,
  applyBackgroundSettings,
  clearLocalBackgroundSettings,
  loadLocalBackgroundSettings,
  persistLocalBackgroundSettings,
  sanitizeBgColor,
  sanitizeBgImage,
  sanitizeBgImageDim,
} from './backgroundTheme'
import {
  getAutoFullscreenEnabled,
  getAutoMarkWatchedEnabled,
  getAutoNextEnabled,
  getAutoSkipEndingEnabled,
  getAutoSkipOpeningEnabled,
  getDefaultPlaybackSpeed,
  getDefaultVolume,
  getFillScreenEnabled,
  getPreferredQuality,
  getTvModeEnabled,
  savePreferredQuality,
  setAutoFullscreenEnabled,
  setAutoMarkWatchedEnabled,
  setAutoNextEnabled,
  setAutoSkipEndingEnabled,
  setAutoSkipOpeningEnabled,
  setDefaultPlaybackSpeed,
  setDefaultVolume,
  setFillScreenEnabled,
  setTvModeEnabled,
} from './playerPreferences'

export type AccentId =
  'indigo' | 'violet' | 'sky' | 'emerald' | 'amber' | 'rose'
export type CardDensity = 'compact' | 'comfortable' | 'large'
export type StartTabId =
  'profile' | 'catalog-anime' | 'rates' | 'calendar' | 'top100'

export interface AccentPreset {
  id: AccentId
  name: string
  accent: string
  rgb: string
  hover: string
  btnBg: string
  container: string
  onContainer: string
}

export const ACCENT_PRESETS: AccentPreset[] = [
  {
    id: 'indigo',
    name: 'Индиго',
    accent: '#818cf8',
    rgb: '129, 140, 248',
    hover: '#a5b4fc',
    btnBg: '#6366f1',
    container: 'rgba(129, 140, 248, 0.14)',
    onContainer: '#e0e7ff',
  },
  {
    id: 'violet',
    name: 'Аметист',
    accent: '#a78bfa',
    rgb: '167, 139, 250',
    hover: '#c4b5fd',
    btnBg: '#7c3aed',
    container: 'rgba(167, 139, 250, 0.14)',
    onContainer: '#ede9fe',
  },
  {
    id: 'sky',
    name: 'Небо',
    accent: '#38bdf8',
    rgb: '56, 189, 248',
    hover: '#7dd3fc',
    btnBg: '#0284c7',
    container: 'rgba(56, 189, 248, 0.14)',
    onContainer: '#e0f2fe',
  },
  {
    id: 'emerald',
    name: 'Изумруд',
    accent: '#34d399',
    rgb: '52, 211, 153',
    hover: '#6ee7b7',
    btnBg: '#059669',
    container: 'rgba(52, 211, 153, 0.14)',
    onContainer: '#d1fae5',
  },
  {
    id: 'amber',
    name: 'Янтарь',
    accent: '#fbbf24',
    rgb: '251, 191, 36',
    hover: '#fcd34d',
    btnBg: '#d97706',
    container: 'rgba(251, 191, 36, 0.14)',
    onContainer: '#fef3c7',
  },
  {
    id: 'rose',
    name: 'Сакура',
    accent: '#fb7185',
    rgb: '251, 113, 133',
    hover: '#fda4af',
    btnBg: '#e11d48',
    container: 'rgba(251, 113, 133, 0.14)',
    onContainer: '#ffe4e6',
  },
]

export interface AppearanceSettings {
  accent: AccentId
  cardDensity: CardDensity
  reducedMotion: boolean
}

export interface PlayerSettings {
  autoNext: boolean
  autoMarkWatched: boolean
  autoSkipOpening: boolean
  autoSkipEnding: boolean
  preferredQuality: string
  defaultSpeed: number
  defaultVolume: number
  tvMode: boolean
  fillScreen: boolean
  autoFullscreen: boolean
}

export interface InterfaceSettings {
  startTab: StartTabId
  episodeAlerts: boolean
  showContinueWatching: boolean
}

export interface AllUserSettings {
  background: BackgroundSettings
  appearance: AppearanceSettings
  player: PlayerSettings
  interface: InterfaceSettings
}

const APPEARANCE_KEY = 'shikimx_appearance_v1'
const INTERFACE_KEY = 'shikimx_interface_v1'
const CONTINUE_WATCHING_KEY = 'shikimx_continue_watching'
const SEEN_ALERTS_KEY = 'shikimx_seen_episode_alerts_v1'
const SETTINGS_CHANGED_EVENT = 'shikimx:settings-changed'

const VALID_ACCENTS = new Set<AccentId>(ACCENT_PRESETS.map((p) => p.id))
const VALID_DENSITIES = new Set<CardDensity>([
  'compact',
  'comfortable',
  'large',
])
const VALID_START_TABS = new Set<StartTabId>([
  'profile',
  'catalog-anime',
  'rates',
  'calendar',
  'top100',
])

export const DEFAULT_APPEARANCE: AppearanceSettings = {
  accent: 'indigo',
  cardDensity: 'comfortable',
  reducedMotion: false,
}

export const DEFAULT_PLAYER: PlayerSettings = {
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
}

export const DEFAULT_INTERFACE: InterfaceSettings = {
  startTab: 'profile',
  episodeAlerts: true,
  showContinueWatching: true,
}

export function sanitizeAppearance(raw: unknown): AppearanceSettings {
  if (!raw || typeof raw !== 'object') return { ...DEFAULT_APPEARANCE }
  const obj = raw as Record<string, unknown>
  const accent =
    typeof obj.accent === 'string' && VALID_ACCENTS.has(obj.accent as AccentId)
      ? (obj.accent as AccentId)
      : 'indigo'
  const rawDensity = obj.cardDensity ?? obj.card_density
  const cardDensity =
    typeof rawDensity === 'string' &&
    VALID_DENSITIES.has(rawDensity as CardDensity)
      ? (rawDensity as CardDensity)
      : 'comfortable'
  const reducedMotion = Boolean(
    obj.reducedMotion ?? obj.reduced_motion ?? false
  )
  return { accent, cardDensity, reducedMotion }
}

export function sanitizeInterface(raw: unknown): InterfaceSettings {
  if (!raw || typeof raw !== 'object') return { ...DEFAULT_INTERFACE }
  const obj = raw as Record<string, unknown>
  const rawTab = obj.startTab ?? obj.start_tab
  const startTab =
    typeof rawTab === 'string' && VALID_START_TABS.has(rawTab as StartTabId)
      ? (rawTab as StartTabId)
      : 'profile'
  const episodeAlerts =
    (obj.episodeAlerts ?? obj.episode_alerts) === undefined
      ? true
      : Boolean(obj.episodeAlerts ?? obj.episode_alerts)
  const showContinueWatching =
    (obj.showContinueWatching ?? obj.show_continue_watching) === undefined
      ? true
      : Boolean(obj.showContinueWatching ?? obj.show_continue_watching)
  return { startTab, episodeAlerts, showContinueWatching }
}

export function loadAppearanceSettings(): AppearanceSettings {
  try {
    const raw = localStorage.getItem(APPEARANCE_KEY)
    if (!raw) return { ...DEFAULT_APPEARANCE }
    return sanitizeAppearance(JSON.parse(raw))
  } catch {
    return { ...DEFAULT_APPEARANCE }
  }
}

export function saveAppearanceSettings(settings: AppearanceSettings): void {
  try {
    localStorage.setItem(APPEARANCE_KEY, JSON.stringify(settings))
  } catch {
    // ignore
  }
  applyAppearanceSettings(settings)
  notifySettingsChanged()
}

export function applyAppearanceSettings(settings: AppearanceSettings): void {
  if (typeof document === 'undefined') return
  const root = document.documentElement
  const preset =
    ACCENT_PRESETS.find((p) => p.id === settings.accent) || ACCENT_PRESETS[0]

  root.style.setProperty('--accent', preset.accent)
  root.style.setProperty('--accent-rgb', preset.rgb)
  root.style.setProperty('--accent-hover', preset.hover)
  root.style.setProperty('--accent-btn-bg', preset.btnBg)
  root.style.setProperty('--primary-container', preset.container)
  root.style.setProperty('--on-primary-container', preset.onContainer)

  if (settings.cardDensity === 'compact') {
    root.style.setProperty('--card-min', '126px')
    root.style.setProperty('--card-min-width', '145px')
    root.style.setProperty('--card-gap', '10px')
  } else if (settings.cardDensity === 'large') {
    root.style.setProperty('--card-min', '185px')
    root.style.setProperty('--card-min-width', '225px')
    root.style.setProperty('--card-gap', '18px')
  } else {
    root.style.setProperty('--card-min', '140px')
    root.style.setProperty('--card-min-width', '180px')
    root.style.setProperty('--card-gap', '14px')
  }

  if (settings.reducedMotion) {
    root.setAttribute('data-reduced-motion', 'true')
  } else {
    root.removeAttribute('data-reduced-motion')
  }
}

export function loadInterfaceSettings(): InterfaceSettings {
  try {
    const raw = localStorage.getItem(INTERFACE_KEY)
    if (!raw) return { ...DEFAULT_INTERFACE }
    return sanitizeInterface(JSON.parse(raw))
  } catch {
    return { ...DEFAULT_INTERFACE }
  }
}

export function saveInterfaceSettings(settings: InterfaceSettings): void {
  try {
    localStorage.setItem(INTERFACE_KEY, JSON.stringify(settings))
  } catch {
    // ignore
  }
  notifySettingsChanged()
}

export function loadPlayerSettings(): PlayerSettings {
  return {
    autoNext: getAutoNextEnabled(),
    autoMarkWatched: getAutoMarkWatchedEnabled(),
    autoSkipOpening: getAutoSkipOpeningEnabled(),
    autoSkipEnding: getAutoSkipEndingEnabled(),
    preferredQuality: getPreferredQuality() || '',
    defaultSpeed: getDefaultPlaybackSpeed(),
    defaultVolume: getDefaultVolume(),
    tvMode: getTvModeEnabled(),
    fillScreen: getFillScreenEnabled(),
    autoFullscreen: getAutoFullscreenEnabled(),
  }
}

export function savePlayerSettings(settings: PlayerSettings): void {
  setAutoNextEnabled(settings.autoNext)
  setAutoMarkWatchedEnabled(settings.autoMarkWatched)
  setAutoSkipOpeningEnabled(settings.autoSkipOpening)
  setAutoSkipEndingEnabled(settings.autoSkipEnding)
  savePreferredQuality(settings.preferredQuality)
  setDefaultPlaybackSpeed(settings.defaultSpeed)
  setDefaultVolume(settings.defaultVolume)
  setTvModeEnabled(settings.tvMode)
  setFillScreenEnabled(settings.fillScreen)
  setAutoFullscreenEnabled(settings.autoFullscreen)
  notifySettingsChanged()
}

export function loadAllUserSettings(): AllUserSettings {
  return {
    background: loadLocalBackgroundSettings(),
    appearance: loadAppearanceSettings(),
    player: loadPlayerSettings(),
    interface: loadInterfaceSettings(),
  }
}

export function applyAllLocalSettingsOnBoot(): AllUserSettings {
  const all = loadAllUserSettings()
  applyBackgroundSettings(all.background)
  applyAppearanceSettings(all.appearance)
  return all
}

export function serializeSettingsForServer(
  all: AllUserSettings
): Record<string, unknown> {
  return {
    background: {
      mode: all.background.mode,
      color: sanitizeBgColor(all.background.color),
      image: sanitizeBgImage(all.background.image),
      image_dim: sanitizeBgImageDim(all.background.imageDim),
    },
    appearance: {
      accent: all.appearance.accent,
      card_density: all.appearance.cardDensity,
      reduced_motion: all.appearance.reducedMotion,
    },
    player: {
      auto_next: all.player.autoNext,
      auto_mark_watched: all.player.autoMarkWatched,
      auto_skip_opening: all.player.autoSkipOpening,
      auto_skip_ending: all.player.autoSkipEnding,
      preferred_quality: all.player.preferredQuality,
      default_speed: all.player.defaultSpeed,
      default_volume: all.player.defaultVolume,
      tv_mode: all.player.tvMode,
      fill_screen: all.player.fillScreen,
      auto_fullscreen: all.player.autoFullscreen,
    },
    interface: {
      start_tab: all.interface.startTab,
      episode_alerts: all.interface.episodeAlerts,
      show_continue_watching: all.interface.showContinueWatching,
    },
  }
}

export function hydrateSettingsFromServer(
  raw: Record<string, unknown> | null | undefined
): AllUserSettings | null {
  if (!raw || typeof raw !== 'object') return null

  const current = loadAllUserSettings()
  let changed = false

  const bg = raw.background as Record<string, unknown> | undefined
  if (bg && typeof bg === 'object') {
    const mode = bg.mode === 'image' ? 'image' : 'color'
    const color = sanitizeBgColor(bg.color)
    const image = sanitizeBgImage(bg.image)
    const imageDim =
      bg.image_dim !== undefined
        ? sanitizeBgImageDim(bg.image_dim)
        : (current.background.imageDim ?? 45)
    if (color || image || mode === 'image') {
      current.background = { mode, color, image, imageDim }
      applyBackgroundSettings(current.background)
      persistLocalBackgroundSettings(current.background)
      changed = true
    }
  }

  if (raw.appearance && typeof raw.appearance === 'object') {
    current.appearance = sanitizeAppearance(raw.appearance)
    try {
      localStorage.setItem(APPEARANCE_KEY, JSON.stringify(current.appearance))
    } catch {
      // ignore
    }
    applyAppearanceSettings(current.appearance)
    changed = true
  }

  if (raw.player && typeof raw.player === 'object') {
    const p = raw.player as Record<string, unknown>
    const nextPlayer: PlayerSettings = {
      autoNext:
        p.auto_next !== undefined
          ? Boolean(p.auto_next)
          : current.player.autoNext,
      autoMarkWatched:
        p.auto_mark_watched !== undefined
          ? Boolean(p.auto_mark_watched)
          : current.player.autoMarkWatched,
      autoSkipOpening:
        p.auto_skip_opening !== undefined
          ? Boolean(p.auto_skip_opening)
          : current.player.autoSkipOpening,
      autoSkipEnding:
        p.auto_skip_ending !== undefined
          ? Boolean(p.auto_skip_ending)
          : current.player.autoSkipEnding,
      preferredQuality:
        typeof p.preferred_quality === 'string'
          ? p.preferred_quality
          : current.player.preferredQuality,
      defaultSpeed:
        typeof p.default_speed === 'number'
          ? p.default_speed
          : current.player.defaultSpeed,
      defaultVolume:
        typeof p.default_volume === 'number'
          ? p.default_volume
          : current.player.defaultVolume,
      tvMode:
        p.tv_mode !== undefined ? Boolean(p.tv_mode) : current.player.tvMode,
      fillScreen:
        p.fill_screen !== undefined
          ? Boolean(p.fill_screen)
          : current.player.fillScreen,
      autoFullscreen:
        p.auto_fullscreen !== undefined
          ? Boolean(p.auto_fullscreen)
          : current.player.autoFullscreen,
    }
    current.player = nextPlayer
    setAutoNextEnabled(nextPlayer.autoNext)
    setAutoMarkWatchedEnabled(nextPlayer.autoMarkWatched)
    setAutoSkipOpeningEnabled(nextPlayer.autoSkipOpening)
    setAutoSkipEndingEnabled(nextPlayer.autoSkipEnding)
    savePreferredQuality(nextPlayer.preferredQuality)
    setDefaultPlaybackSpeed(nextPlayer.defaultSpeed)
    setDefaultVolume(nextPlayer.defaultVolume)
    setTvModeEnabled(nextPlayer.tvMode)
    setFillScreenEnabled(nextPlayer.fillScreen)
    setAutoFullscreenEnabled(nextPlayer.autoFullscreen)
    changed = true
  }

  if (raw.interface && typeof raw.interface === 'object') {
    current.interface = sanitizeInterface(raw.interface)
    try {
      localStorage.setItem(INTERFACE_KEY, JSON.stringify(current.interface))
    } catch {
      // ignore
    }
    changed = true
  }

  if (changed) notifySettingsChanged()
  return current
}

export function resetAllUserSettings(): AllUserSettings {
  clearLocalBackgroundSettings()
  const resetBg: BackgroundSettings = {
    mode: 'color',
    color: '',
    image: '',
    imageDim: 45,
  }
  applyBackgroundSettings(resetBg)

  const resetAppearance = { ...DEFAULT_APPEARANCE }
  saveAppearanceSettings(resetAppearance)

  const resetPlayer = { ...DEFAULT_PLAYER }
  savePlayerSettings(resetPlayer)

  const resetInterface = { ...DEFAULT_INTERFACE }
  saveInterfaceSettings(resetInterface)

  return {
    background: resetBg,
    appearance: resetAppearance,
    player: resetPlayer,
    interface: resetInterface,
  }
}

export function getLocalContinueWatchingCount(): number {
  try {
    const raw = localStorage.getItem(CONTINUE_WATCHING_KEY)
    if (!raw) return 0
    const parsed = JSON.parse(raw)
    return Array.isArray(parsed) ? parsed.length : 0
  } catch {
    return 0
  }
}

export function clearLocalContinueWatching(): void {
  try {
    localStorage.removeItem(CONTINUE_WATCHING_KEY)
  } catch {
    // ignore
  }
  notifySettingsChanged()
}

export function getSeenAlertsCount(): number {
  try {
    const raw = localStorage.getItem(SEEN_ALERTS_KEY)
    if (!raw) return 0
    const parsed = JSON.parse(raw)
    return Array.isArray(parsed) ? parsed.length : 0
  } catch {
    return 0
  }
}

export function clearSeenAlerts(): void {
  try {
    localStorage.removeItem(SEEN_ALERTS_KEY)
  } catch {
    // ignore
  }
  notifySettingsChanged()
}

export function notifySettingsChanged(): void {
  if (typeof window !== 'undefined') {
    window.dispatchEvent(new CustomEvent(SETTINGS_CHANGED_EVENT))
  }
}

export function subscribeSettingsChanges(callback: () => void): () => void {
  if (typeof window === 'undefined') return () => {}
  window.addEventListener(SETTINGS_CHANGED_EVENT, callback)
  return () => window.removeEventListener(SETTINGS_CHANGED_EVENT, callback)
}
