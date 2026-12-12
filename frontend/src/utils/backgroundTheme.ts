export type BackgroundMode = 'color' | 'image'

export interface BackgroundSettings {
  mode: BackgroundMode
  color: string
  image: string
  imageDim?: number
}

const BG_MODE_KEY = 'shikimx_bg_mode'
const BG_COLOR_KEY = 'shikimx_bg_color'
const BG_IMAGE_KEY = 'shikimx_bg_image'
const BG_IMAGE_DIM_KEY = 'shikimx_bg_image_dim'

const SAFE_COLOR_RE =
  /^(?:#[0-9a-fA-F]{3,8}|rgba?\(\s*\d{1,3}\s*,\s*\d{1,3}\s*,\s*\d{1,3}(?:\s*,\s*(?:0|1|0?\.\d+))?\s*\))$/

export function sanitizeBgColor(value: unknown): string {
  if (typeof value !== 'string') return ''
  const trimmed = value.trim()
  return SAFE_COLOR_RE.test(trimmed) ? trimmed : ''
}

// Only safe http(s) URLs without CSS-breaking characters may be injected into CSS url(...)
export function sanitizeBgImage(value: unknown): string {
  if (typeof value !== 'string') return ''
  const trimmed = value.trim()
  if (!trimmed || trimmed.length > 1024) return ''
  if (/[\s"'()\\;<>\r\n]/.test(trimmed)) return ''
  try {
    const parsed = new URL(trimmed)
    if (parsed.protocol !== 'http:' && parsed.protocol !== 'https:') return ''
    return parsed.href
  } catch {
    return ''
  }
}

export function sanitizeBgImageDim(value: unknown): number {
  const num = Number(value)
  if (!Number.isFinite(num)) return 45
  return Math.max(0, Math.min(85, Math.round(num)))
}

export function loadLocalBackgroundSettings(): BackgroundSettings {
  const rawMode = localStorage.getItem(BG_MODE_KEY)
  const mode: BackgroundMode = rawMode === 'image' ? 'image' : 'color'
  const rawDim = localStorage.getItem(BG_IMAGE_DIM_KEY)
  return {
    mode,
    color: sanitizeBgColor(localStorage.getItem(BG_COLOR_KEY)),
    image: sanitizeBgImage(localStorage.getItem(BG_IMAGE_KEY)),
    imageDim: rawDim !== null ? sanitizeBgImageDim(rawDim) : 45,
  }
}

export function persistLocalBackgroundSettings(
  settings: BackgroundSettings
): void {
  const safeColor = sanitizeBgColor(settings.color)
  const safeImage = sanitizeBgImage(settings.image)
  const safeDim = sanitizeBgImageDim(settings.imageDim)
  if (settings.mode === 'color' && !safeColor && !safeImage) {
    clearLocalBackgroundSettings()
    return
  }
  localStorage.setItem(BG_MODE_KEY, settings.mode)
  if (safeColor) localStorage.setItem(BG_COLOR_KEY, safeColor)
  else localStorage.removeItem(BG_COLOR_KEY)
  if (safeImage) localStorage.setItem(BG_IMAGE_KEY, safeImage)
  else localStorage.removeItem(BG_IMAGE_KEY)
  localStorage.setItem(BG_IMAGE_DIM_KEY, String(safeDim))
}

export function clearLocalBackgroundSettings(): void {
  localStorage.removeItem(BG_MODE_KEY)
  localStorage.removeItem(BG_COLOR_KEY)
  localStorage.removeItem(BG_IMAGE_KEY)
  localStorage.removeItem(BG_IMAGE_DIM_KEY)
}

export function applyBackgroundSettings(settings: BackgroundSettings): void {
  if (typeof document === 'undefined') return
  const root = document.documentElement
  if (settings.mode === 'color') {
    const safeColor = sanitizeBgColor(settings.color)
    if (safeColor) {
      root.style.setProperty('--bg-page', safeColor)
      document.body.style.backgroundColor = safeColor
      document.body.style.backgroundImage = 'none'
    } else {
      root.style.removeProperty('--bg-page')
      document.body.style.backgroundColor = ''
      document.body.style.backgroundImage = ''
    }
  } else {
    root.style.removeProperty('--bg-page')
    const safeImg = sanitizeBgImage(settings.image)
    if (safeImg) {
      const dim = sanitizeBgImageDim(settings.imageDim) / 100
      const overlay =
        dim > 0
          ? `linear-gradient(rgba(8, 9, 14, ${dim.toFixed(2)}), rgba(8, 9, 14, ${dim.toFixed(2)})), `
          : ''
      document.body.style.backgroundColor = ''
      document.body.style.backgroundImage = `${overlay}url("${safeImg}")`
      document.body.style.backgroundSize = 'cover'
      document.body.style.backgroundAttachment = 'fixed'
      document.body.style.backgroundPosition = 'center'
      document.body.style.backgroundRepeat = 'no-repeat'
    } else {
      document.body.style.backgroundImage = ''
    }
  }
}
