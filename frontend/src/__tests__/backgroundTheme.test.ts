import { beforeEach, describe, expect, it } from 'vitest'
import {
  applyBackgroundSettings,
  clearLocalBackgroundSettings,
  loadLocalBackgroundSettings,
  persistLocalBackgroundSettings,
  sanitizeBgColor,
  sanitizeBgImage,
  sanitizeBgImageDim,
} from '../utils/backgroundTheme'

describe('backgroundTheme', () => {
  beforeEach(() => {
    localStorage.clear()
    document.body.style.backgroundColor = ''
    document.body.style.backgroundImage = ''
    document.documentElement.style.removeProperty('--bg-page')
  })

  it('sanitizes colors and rejects CSS injection', () => {
    expect(sanitizeBgColor('#0a0b0f')).toBe('#0a0b0f')
    expect(sanitizeBgColor('rgb(10, 20, 30)')).toBe('rgb(10, 20, 30)')
    expect(sanitizeBgColor('red; background-image: url(x)')).toBe('')
    expect(sanitizeBgColor('expression(alert(1))')).toBe('')
  })

  it('sanitizes wallpaper URLs and blocks unsafe schemes or CSS escapes', () => {
    expect(sanitizeBgImage('https://example.com/bg.jpg')).toBe(
      'https://example.com/bg.jpg'
    )
    expect(sanitizeBgImage('javascript:alert(1)')).toBe('')
    expect(
      sanitizeBgImage('https://example.com/a.jpg");body{display:none}')
    ).toBe('')
  })

  it('clamps wallpaper dim level to 0..85', () => {
    expect(sanitizeBgImageDim(-10)).toBe(0)
    expect(sanitizeBgImageDim(50)).toBe(50)
    expect(sanitizeBgImageDim(120)).toBe(85)
    expect(sanitizeBgImageDim('invalid')).toBe(45)
  })

  it('persists, applies, and clears background settings', () => {
    const settings = {
      mode: 'color' as const,
      color: '#121318',
      image: '',
      imageDim: 45,
    }
    persistLocalBackgroundSettings(settings)
    applyBackgroundSettings(settings)

    expect(loadLocalBackgroundSettings().color).toBe('#121318')
    expect(document.documentElement.style.getPropertyValue('--bg-page')).toBe(
      '#121318'
    )

    clearLocalBackgroundSettings()
    expect(loadLocalBackgroundSettings().color).toBe('')
  })
})
