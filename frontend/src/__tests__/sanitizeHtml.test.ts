import { describe, expect, it } from 'vitest'
import { sanitizeHtml } from '../utils/sanitizeHtml'

describe('sanitizeHtml', () => {
  it('returns empty string for empty or invalid input', () => {
    expect(sanitizeHtml('')).toBe('')
  })

  it('strips dangerous script, iframe, svg, and event handlers', () => {
    const dirty =
      '<p>Привет</p><script>alert(1)</script><iframe src="https://evil.test"></iframe><a href="javascript:alert(2)" onclick="evil()">link</a>'
    const clean = sanitizeHtml(dirty)
    expect(clean).toContain('<p>Привет</p>')
    expect(clean).not.toContain('<script')
    expect(clean).not.toContain('alert(1)')
    expect(clean).not.toContain('<iframe')
    expect(clean).not.toContain('javascript:')
    expect(clean).not.toContain('onclick')
  })

  it('preserves safe links and formatting tags', () => {
    const html =
      '<strong>Заголовок</strong> <a href="https://shikimori.one/animes/1">Shiki</a>'
    const clean = sanitizeHtml(html)
    expect(clean).toContain('<strong>Заголовок</strong>')
    expect(clean).toContain('href="https://shikimori.one/animes/1"')
  })
})
