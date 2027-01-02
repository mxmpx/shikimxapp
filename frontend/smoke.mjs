import assert from 'node:assert/strict'
import { chromium } from 'playwright'
import { createServer } from 'vite'
const server = await createServer({
  mode: 'smoke',
  root: import.meta.dirname,
  server: { host: '127.0.0.1', port: 0 },
})
await server.listen()
let browser
try {
  browser = await chromium.launch({
    channel: process.env.MX_BROWSER || undefined,
  })
  for (const width of [1366, 390]) {
    const page = await browser.newPage({ viewport: { width, height: 850 } })
    page.setDefaultTimeout(6500)
    const errors = []
    page.on('pageerror', (e) => {
      errors.push(e.message)
      console.error(e.message)
    })
    page.on('console', (m) => {
      if (m.type() === 'error' && m.text().includes('Error:'))
        console.error(m.text().slice(0, 220))
    })
    const item = {
      id: 42,
      title: 'Тест',
      image: '',
      episode: 3,
      time: 321,
      duration: 1400,
      translation: 'AniLibria',
    }
    let saved
    await page.route('**/*', async (route) => {
      const req = route.request()
      const { origin, pathname } = new URL(req.url())
      if (origin !== new URL(server.resolvedUrls.local[0]).origin)
        return route.abort()
      if (pathname.startsWith('/static/')) return route.fulfill({ status: 204 })
      if (!pathname.startsWith('/api/')) return route.continue()
      if (pathname.endsWith('/members')) errors.push('unneeded members request')
      if (pathname === '/api/continue_watching' && req.method() === 'POST')
        saved = req.postDataJSON()
      const data = {
        '/api/profile': { authenticated: false },
        '/api/continue_watching': [{ ...item, ep: 3 }],
        '/api/anime/42': {
          id: 42,
          name: 'Test',
          russian: 'Тест',
          episodes: 12,
          genres: [],
          studios: [],
          roles: [],
          related: [],
          video: [],
          external_links: [],
          screenshots: [],
        },
        '/api/anime/42/hls': {
          found: true,
          torrents: [{ id: 1, episodes: '1–12' }],
          episodes: [
            {
              id: 2,
              ordinal: 2,
              sources: [{ label: '720p', type: 'mp4', url: '/demo.mp4' }],
            },
            {
              id: 3,
              ordinal: 3,
              sources: [
                { label: 'auto', type: 'mp4', url: '/unexpected.mp4' },
                { label: '1080p', type: 'mp4', url: '/broken.mp4' },
                { label: '720p', type: 'mp4', url: '/demo.mp4' },
              ],
            },
          ],
        },
        '/api/catalog': [],
        '/api/calendar': [],
      }
      return route.fulfill({ json: data[pathname] || {} })
    })
    await page.addInitScript((item) => {
      localStorage.setItem('shikimx_quality_pref_v1', '1080p')
      localStorage.setItem('shikimx_continue_watching', JSON.stringify([item]))
      const proto = HTMLMediaElement.prototype
      Object.defineProperty(proto, 'duration', {
        get() {
          return 1400
        },
      })
      Object.defineProperty(proto, 'src', {
        set(url) {
          if (url === '/unexpected.mp4' && !this.dataset.retried)
            throw Error('wrong initial quality')
          if (url === '/broken.mp4') {
            this.dataset.retried = 'true'
            queueMicrotask(() => this.dispatchEvent(new Event('error')))
            return
          }
          queueMicrotask(() => this.dispatchEvent(new Event('loadedmetadata')))
        },
      })
      proto.play = async function () {
        this.dispatchEvent(new Event('play'))
        this.dispatchEvent(new Event('playing'))
      }
    }, item)
    await page.goto(server.resolvedUrls.local[0])
    await page.getByRole('button', { name: 'Продолжить Тест' }).click()
    const video = page.locator('video.sp-video')
    await video.waitFor()
    if (width === 390) {
      for (const w of [320, 412, 768, width]) {
        await page.setViewportSize({ width: w, height: w === 889 ? 802 : w === 667 ? 375 : 924 })
        const geometry = await page.locator('#player-section').evaluate((player) => {
          const rect = (selector) => player.querySelector(selector).getBoundingClientRect()
          const screen = rect('.mx-viewport')
          const episode = rect('.mx-episode-picker [role=combobox]')
          const prev = rect('.mx-step-episode')
          const dub = rect('[aria-label^="Озвучка"]')
          const source = rect('[aria-label^="Источник"]')
          const actions = [...player.querySelectorAll('.mx-playback-actions button')]
          return (
            screen.width >= innerWidth - 1 &&
            screen.bottom <= episode.top &&
            Math.abs(prev.top - episode.top) < 1 &&
            episode.bottom <= dub.top &&
            Math.abs(dub.top - source.top) < 1 &&
            dub.right <= source.left &&
            actions.length === 3 &&
            actions.every((a) => a.offsetTop === actions[0].offsetTop && a.offsetHeight >= 44)
          )
        })
        assert.ok(geometry, `Mobile player controls at ${w}px`)
      }
    }
    assert(
      await page.evaluate(
        () => !!document.activeElement?.closest('.modal-shell')
      )
    )
    await page.keyboard.press('Shift+Tab')
    assert(
      await page.evaluate(
        () => !!document.activeElement?.closest('.modal-shell')
      )
    )
    await page.keyboard.press('Tab')
    assert(
      await page.evaluate(
        () => !!document.activeElement?.closest('.modal-shell')
      )
    )
    await page.waitForFunction(
      () => document.querySelector('video.sp-video')?.currentTime === 321
    )
    assert.equal(await video.getAttribute('data-retried'), 'true')
    if (width === 390) {
      const episode = page.getByRole('combobox', { name: /^Серия:/ })
      await episode.click()
      const dropdown = page.locator('.mx2-dropdown-menu').filter({
        has: page.getByRole('listbox', { name: 'Серия', exact: true }),
      })
      await dropdown.waitFor()
      const aligned = await dropdown.locator('.mx2-dropdown-search-wrap').evaluate((wrap) => {
        const input = wrap.querySelector('input')
        const field = input.getBoundingClientRect()
        const icon = wrap.querySelector('i').getBoundingClientRect()
        const textStart = field.left + parseFloat(getComputedStyle(input).paddingLeft)
        return Math.abs(icon.top + icon.height / 2 - field.top - field.height / 2) < 1 &&
          textStart - icon.right >= 6
      })
      assert.ok(aligned, 'Search icon must be centered and clear of the text')
      const overlap = await dropdown.evaluate((menu) => {
        const field = document.querySelector(
          '.player-dropdowns-bar [aria-label^="Озвучка"]'
        )
        const bounds = menu.getBoundingClientRect()
        const adjacent = field.getBoundingClientRect()
        const x = adjacent.left + adjacent.width / 2
        const y = adjacent.top + adjacent.height / 2
        return (
          y > bounds.top &&
          y < bounds.bottom &&
          menu.contains(document.elementFromPoint(x, y))
        )
      })
      assert(overlap, 'The episode menu must cover the dub selector')
      await page.keyboard.press('Escape')
      for (const name of [/^Озвучка/, /^Источник/]) {
        const picker = page.getByRole('combobox', { name })
        await picker.click()
        await page
          .getByRole('option', { selected: true })
          .click({ trial: true })
        await page.keyboard.press('Escape')
      }
    }
    await video.evaluate((v) => {
      v.currentTime = 378
      v.dispatchEvent(new Event('pause'))
    })
    await page.getByRole('button', { name: 'Мини-плеер', exact: true }).click()
    await page.locator('.mx-docked video.sp-video').waitFor()
    await page.keyboard.press('Control+k')
    await page
      .locator('.mx-cmd-item')
      .filter({ hasText: 'Каталог аниме' })
      .first()
      .click()
    await page.waitForURL('**/#catalog-anime')
    assert.equal(await video.evaluate((v) => v.currentTime), 378)
    const box = await video.boundingBox()
    assert(
      box && box.x >= -1 && box.x + box.width <= width + 1 && box.height > 80
    )
    await page.getByRole('button', { name: 'Развернуть', exact: true }).click()
    if (width === 390) {
      const fullWidth = await video.boundingBox()
      assert(
        fullWidth && Math.abs(fullWidth.x) <= 1 && fullWidth.width >= width - 2
      )
    }
    assert.equal(
      await page.getByRole('button', { name: /Таймер сна/ }).count(),
      0
    )
    const settings = page.getByRole('button', {
      name: 'Настройки плеера',
      exact: true,
    })
    await settings.click()
    await page.getByRole('button', { name: /Таймер сна/ }).click()
    await page.getByRole('button', { name: '15 мин', exact: true }).click()
    await settings.click()
    await page.getByRole('button', { name: /Таймер сна 15 мин/ }).click()
    assert.equal(
      await page
        .getByRole('button', { name: /15 мин/ })
        .getAttribute('aria-pressed'),
      'true'
    )
    assert.equal(saved?.episode, 3)
    assert.equal(saved?.time, 378)
    if (width === 390) {
      const steps = page.locator('.mx-step-episode')
      await steps.first().click()
      await page.getByRole('combobox', { name: 'Серия: Серия 2', exact: true }).waitFor()
      assert.ok(await steps.first().isDisabled())
      await steps.last().click()
      await page.getByRole('combobox', { name: 'Серия: Серия 3', exact: true }).waitFor()
    }
    if (width === 1366) {
      await page.addInitScript(() => localStorage.setItem('mx.sourceHealth',
        JSON.stringify({ Kodik: { score: -4, at: Date.now() }, Yummy_anime: { score: 4, at: Date.now() } })))
      await page.route('**/api/anime/42/anicli*', route => route.fulfill({ json: {
        episodes: { 3: { AniLibria: [
          { player: 'Yummy_anime', url: '/yummy' },
          { player: 'Kodik', url: '/kodik', quality: '720p' },
        ] } },
      } }))
      await page.route('**/api/anime/42/hls*', route => route.fulfill({ json: {
        found: true, episodes: [{ id: 3, ordinal: 3, sources: [{ label: '720p', type: 'mp4', url: '/demo.mp4' }] }],
      } }))
      await page.goto(server.resolvedUrls.local[0])
      await page.getByRole('button', { name: 'Продолжить Тест' }).click()
      const kodik = page.getByRole('combobox', { name: /Источник.*Kodik/ })
      await kodik.click({ timeout: 5000 })
      assert.doesNotMatch(await kodik.innerText(), /сбои/)
      await page.getByRole('option', { name: /AniLibria CDN/ }).click({ timeout: 5000 })
      await video.waitFor({ timeout: 5000 })
      await video.evaluate(el => el.dispatchEvent(new Event('error')))
      await kodik.waitFor({ timeout: 5000 })
      assert.doesNotMatch(await kodik.innerText(), /сбои/)
    }
    for (const path of ['forum', 'rates', 'catalog', 'top100']) {
      await page.goto(new URL(path, server.resolvedUrls.local[0]).href)
      const row = page.locator('.mx-scroll-tabs').first()
      await row.waitFor()
      const fits = await row.evaluate((el) => {
        const buttons = [...el.querySelectorAll('button')]
        return (
          buttons.length > 1 &&
          buttons.every((b) => b.scrollWidth <= b.clientWidth + 1) &&
          el.getBoundingClientRect().right <= innerWidth + 1
        )
      })
      assert.ok(fits, `${path} at ${width}px: overflowing tabs`)
      const last = row.locator('button').last()
      await last.focus()
      await last.scrollIntoViewIfNeeded()
      await last.click()
    }
    await page.route('**/api/profile', (route) =>
      route.fulfill({
        json: {
          id: 1,
          nickname: 'Test User',
          auth_provider: 'google',
          email: 'profile@example.org',
        },
      })
    )
    await page.setViewportSize({ width: Math.min(width, 924), height: 412 })
    await page.goto(server.resolvedUrls.local[0])
    const profile = page.getByRole('button', { name: 'Меню профиля пользователя' })
    if (width === 1366) {
      const name = profile.locator('.mx-profile-name')
      await name.waitFor()
      const fitsAt = 860 + Math.ceil((await name.locator('span').boundingBox()).width)
      for (const w of [1366, fitsAt - 1, fitsAt, 889, 768, 1366]) {
        await page.setViewportSize({ width: w, height: 412 })
        await name.waitFor({ state: w >= fitsAt ? 'visible' : 'hidden' })
        assert.ok(await profile.locator('img').isVisible())
        assert.equal(await profile.locator('i').evaluate(el => getComputedStyle(el).display !== 'none'), w >= fitsAt)
      }
      await page.setViewportSize({ width: 924, height: 412 })
    }
    await profile.click()
    const menu = page.locator('.mx-header-menu')
    await menu.getByText('profile@example.org').waitFor()
    assert.equal(await menu.getByText('Друзья', { exact: true }).count(), 0)
    const logout = menu.getByRole('button', { name: 'Выйти из аккаунта' })
    await logout.focus()
    await logout.scrollIntoViewIfNeeded()
    const bounds = await logout.boundingBox()
    assert.ok(bounds && bounds.y + bounds.height <= 412 - (width === 390 ? 58 : 0))
    await page.keyboard.press('Escape')
    assert.ok(await profile.evaluate((el) => el === document.activeElement))
    await profile.click()
    assert.equal(await menu.getByText('О сайте', { exact: true }).count(), 0)
    await menu.getByRole('button', { name: 'Мои списки' }).click()
    const main = page.getByRole('main')
    const animeList = main.getByRole('button', { name: 'Аниме', exact: true })
    const mangaList = main.getByRole('button', { name: 'Манга', exact: true })
    await animeList.click()
    const repeat = page.getByRole('button', { name: /Пересматриваю/ })
    await repeat.click()
    await mangaList.click()
    assert.equal(await page.getByRole('button', { name: /Читаю/ }).getAttribute('aria-pressed'), 'true')
    await animeList.click()
    assert.equal(await repeat.getAttribute('aria-pressed'), 'true')
    await mangaList.click()
    await page.reload()
    await page.getByRole('button', { name: 'Манга', exact: true, pressed: true }).waitFor()
    if (width === 390) {
      const fixture = {
        id: 42, name: 'One Piece', russian: 'Ван-Пис', kind: 'tv',
        episodes: 1180, genres: [], studios: [], related: [], videos: [],
        roles: [], screenshots: [], animes: [], mangas: [], seyu: [],
      }
      for (const [path, api, banner] of [
        ['animes', 'anime', true],
        ['animes', 'anime', false],
        ['mangas', 'manga', false],
        ['characters', 'character', false],
      ]) {
        await page.route(`**/api/${api}/42`, (route) => route.fulfill({ json: fixture }))
        await page.route('**/api/anime/42/artwork', (route) =>
          route.fulfill({ json: banner ? { backdrop_image: '/static/test.jpg' } : {} })
        )
        await page.goto(new URL(`/${path}/42`, server.resolvedUrls.local[0]).href)
        const modal = page.locator('.modal-shell').last()
        await modal.locator(banner ? '.has-hero-backdrop' : '.has-floating-close').waitFor()
        const title = modal.locator('.header-spacer, .mx-entity-title-row').first()
        await title.waitFor()
        for (const w of [320, 412, 540, 667, 768, 820, 889, 900]) {
          await page.setViewportSize({ width: w, height: 924 })
          const close = await modal.locator('.modal-close-floating, .mx-entity-close-floating').boundingBox()
          const box = await title.boundingBox()
          assert.ok(close && box && box.y >= close.y + close.height + 6, `${path} at ${w}px: close overlaps content`)
          if (path !== 'characters') {
            const poster = await modal.locator('.sidebar-poster-box').boundingBox()
            assert.ok(poster && poster.width <= 140 && poster.x + poster.width + 10 <= box.x,
              `${path} at ${w}px: poster must sit beside the title`)
            assert.ok(poster.y + poster.height > box.y && box.y + box.height > poster.y)
            if (w >= 540) {
              for (const selector of ['.mx-title-scores', '.mx-title-actions']) {
                const block = modal.locator(selector)
                const rect = await block.boundingBox()
                assert.ok(rect && rect.x >= poster.x + poster.width && rect.y < poster.y + poster.height,
                  `${path} at ${w}px: ${selector} must sit beside poster`)
                assert.ok(await block.evaluate(el => el.scrollWidth <= el.clientWidth + 1))
              }
            }
            const status = modal.locator('.modal-sidebar .mx2-dropdown').first()
            await status.waitFor()
            assert.ok(await status.evaluate((el) =>
              el.getBoundingClientRect().bottom <= el.parentElement.getBoundingClientRect().bottom + 1
            ), `${path} at ${w}px: status selector outside tracker`)
          }
          assert.ok(await page.locator('.app-header-inner').evaluate((el) => el.scrollWidth <= el.clientWidth + 1))
        }
      }
    }
    assert.deepEqual(errors, [])
    console.log('OK', width)
    await page.close()
  }
} finally {
  await browser?.close()
  await server.close()
}
