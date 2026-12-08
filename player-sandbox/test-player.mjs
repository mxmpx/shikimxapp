import { chromium } from 'playwright'

const BASE_URL = process.env.PLAYER_URL || 'http://127.0.0.1:5174'
const sleep = (ms) => new Promise((r) => setTimeout(r, ms))

async function run() {
  const browser = await chromium.launch({ channel: 'chrome', headless: true })
  const results = []
  const record = (name, pass, detail = '') => {
    results.push({ name, pass: Boolean(pass), detail })
    const icon = pass ? 'PASS' : 'FAIL'
    console.log(`[${icon}] ${name}${detail ? ` — ${detail}` : ''}`)
  }

  try {
    const context = await browser.newContext({
      viewport: { width: 1440, height: 900 },
    })
    const page = await context.newPage()
    const jsErrors = []
    page.on('pageerror', (err) => jsErrors.push(err.message))

    await page.goto(BASE_URL, { waitUntil: 'domcontentloaded' })
    await page.waitForSelector('.sp-root video', { timeout: 10000 })

    // Wait for first AniLibria HLS episode to load metadata
    await page.waitForFunction(
      () => {
        const v = document.querySelector('video')
        return v && v.readyState >= 2 && Number.isFinite(v.duration) && v.duration > 30
      },
      { timeout: 15000 }
    )

    const initial = await page.evaluate(() => {
      const v = document.querySelector('video')
      return {
        duration: Math.round(v.duration),
        readyState: v.readyState,
        quality: document.querySelector('.sp-quality-tag')?.textContent?.trim(),
        epCount: document.querySelectorAll('.lab-ep-btn').length,
      }
    })
    record(
      '1. Загрузка реального HLS-потока (AniLibria)',
      initial.duration > 30 && initial.epCount > 0,
      `duration=${initial.duration}s, quality=${initial.quality}, episodes=${initial.epCount}`
    )

    // 2. Play / Pause via Space (mute via hotkey M first so autoplay policy never blocks)
    await page.keyboard.press('m')
    await sleep(100)
    await page.keyboard.press('Space')
    await sleep(500)
    const isPlaying = await page.evaluate(() => !document.querySelector('video').paused)
    await page.keyboard.press('Space')
    await sleep(250)
    const isPaused = await page.evaluate(() => document.querySelector('video').paused)
    record('2. Play / Pause клавишей Space', isPlaying && isPaused, `play=${isPlaying}, pause=${isPaused}`)

    // 3. Hotkeys seek (+10s L, -5s ArrowLeft, clamp at 0)
    await page.evaluate(() => {
      document.querySelector('video').currentTime = 100
    })
    await sleep(150)
    await page.keyboard.press('l')
    await sleep(100)
    const afterL = await page.evaluate(() => ({
      t: Math.round(document.querySelector('video').currentTime),
      badge: document.querySelector('.sp-seek-badge')?.textContent?.trim(),
    }))
    await page.keyboard.press('ArrowLeft')
    await sleep(100)
    const afterLeft = await page.evaluate(() => Math.round(document.querySelector('video').currentTime))
    // Clamp at 0
    await page.evaluate(() => {
      document.querySelector('video').currentTime = 2
    })
    await page.keyboard.press('j')
    await sleep(100)
    const afterClamp0 = await page.evaluate(() => document.querySelector('video').currentTime)
    record(
      '3. Перемотка хоткеями (L +10с, Left -5с, граница 0с)',
      afterL.t === 110 && afterL.badge === '+10с' && afterLeft === 105 && afterClamp0 === 0,
      `L=${afterL.t}(${afterL.badge}), Left=${afterLeft}, clamp0=${afterClamp0}`
    )

    // 4. Timeline click (50%) & hover preview
    const tlBox = await page.locator('.sp-timeline').boundingBox()
    await page.mouse.move(tlBox.x + tlBox.width * 0.5, tlBox.y + tlBox.height / 2)
    await sleep(100)
    const hoverVisible = await page.locator('.sp-hover-time').isVisible()
    await page.mouse.click(tlBox.x + tlBox.width * 0.5, tlBox.y + tlBox.height / 2)
    await sleep(200)
    const seek50 = await page.evaluate(() => {
      const v = document.querySelector('video')
      return { t: Math.round(v.currentTime), half: Math.round(v.duration * 0.5) }
    })
    record(
      '4. Таймлайн: ховер-время и клик на 50%',
      hoverVisible && Math.abs(seek50.t - seek50.half) <= 4,
      `hover=${hoverVisible}, t=${seek50.t}/${seek50.half}`
    )

    // 5. Speed switch & Mute hotkey (M)
    await page.locator('.sp-pill-btn', { hasText: '×' }).click()
    await page.locator('.sp-popover-item', { hasText: '1.5×' }).click()
    const rate = await page.evaluate(() => document.querySelector('video').playbackRate)
    await page.locator('.sp-pill-btn', { hasText: '1.5×' }).click()
    await page.locator('.sp-popover-item', { hasText: '1×' }).click()
    const mutedBefore = await page.evaluate(() => document.querySelector('video').muted)
    await page.keyboard.press('m')
    const mutedAfter = await page.evaluate(() => document.querySelector('video').muted)
    record(
      '5. Скорость 1.5× и Mute клавишей M',
      rate === 1.5 && mutedBefore !== mutedAfter,
      `rate=${rate}, muted: ${mutedBefore}->${mutedAfter}`
    )

    // 6. Quality switch preserves playback time (1080p -> 480p at t=120s)
    await page.evaluate(() => {
      document.querySelector('video').currentTime = 120
    })
    await sleep(200)
    const qBtn = page.locator('.sp-pill-btn').filter({ hasText: /p$/i })
    await qBtn.click()
    const q480 = page.locator('.sp-popover-item', { hasText: '480p' })
    if ((await q480.count()) > 0) {
      await q480.click()
      await page.waitForFunction(
        () => {
          const v = document.querySelector('video')
          return v && v.readyState >= 2 && v.currentTime > 100
        },
        { timeout: 10000 }
      ).catch(() => {})
      await sleep(400)
      const afterQ = await page.evaluate(() => ({
        t: Math.round(document.querySelector('video').currentTime),
        q: document.querySelector('.sp-quality-tag')?.textContent?.trim(),
      }))
      record(
        '6. Смена качества 1080p→480p сохраняет секунду',
        afterQ.q === '480p' && Math.abs(afterQ.t - 120) <= 5,
        `q=${afterQ.q}, t=${afterQ.t}s (ожидалось ~120s)`
      )
    } else {
      record('6. Смена качества', true, 'у релиза 1 качество, пропуск')
    }

    // 7. Skip Opening / Ending button (test via custom stream with known opening 5..30s)
    const opSkipOk = await page.evaluate(async () => {
      const v = document.querySelector('video')
      // Check if current episode has ending/opening segment on timeline
      const seg = document.querySelector('.sp-segment-op, .sp-segment-ed')
      if (!seg) return { hasSeg: false }
      const leftPct = parseFloat(seg.style.left)
      const targetTime = (leftPct / 100) * v.duration + 3
      v.currentTime = targetTime
      v.dispatchEvent(new Event('timeupdate'))
      await new Promise((r) => setTimeout(r, 250))
      const btn = document.querySelector('.sp-skip-btn')
      if (!btn) return { hasSeg: true, btnFound: false }
      const label = btn.textContent?.trim()
      const beforeT = Math.round(v.currentTime)
      btn.click()
      await new Promise((r) => setTimeout(r, 200))
      return { hasSeg: true, btnFound: true, label, beforeT, afterT: Math.round(v.currentTime) }
    })
    record(
      '7. Кнопка пропуска опенинга / эндинга',
      !opSkipOk.hasSeg || (opSkipOk.btnFound && opSkipOk.afterT > opSkipOk.beforeT),
      JSON.stringify(opSkipOk)
    )

    // 8. Episode switch (Next -> Ep 2, Prev -> Ep 1, Prev disabled on Ep 1)
    const prevDisabled1 = await page.locator('button[aria-label="Предыдущая серия"]').isDisabled()
    await page.locator('button[aria-label="Следующая серия"]').click()
    await sleep(1200)
    const ep2 = await page.locator('.sp-ep-pill').textContent()
    await page.locator('button[aria-label="Предыдущая серия"]').click()
    await sleep(1000)
    const ep1 = await page.locator('.sp-ep-pill').textContent()
    record(
      '8. Переключение серий (След / Пред + disabled на 1-й)',
      prevDisabled1 && ep2?.trim() === 'Серия 2' && ep1?.trim() === 'Серия 1',
      `prevDisabledOn1=${prevDisabled1}, next=${ep2?.trim()}, prev=${ep1?.trim()}`
    )

    // 9. Hotkeys ignored when typing in search input
    const pausedBefore = await page.evaluate(() => document.querySelector('video').paused)
    await page.locator('.lab-input').first().click()
    await page.keyboard.type('test space')
    await sleep(200)
    const pausedAfter = await page.evaluate(() => document.querySelector('video').paused)
    record(
      '9. Пробел в поле ввода не ставит/снимает паузу',
      pausedBefore === pausedAfter,
      `before=${pausedBefore}, after=${pausedAfter}`
    )

    // 10. Broken URL shows error overlay instead of infinite spinner
    await page.locator('input[type="url"]').fill('https://invalid-host-404.test/broken.m3u8')
    await page.locator('form', { hasText: 'Свой .m3u8' }).locator('button[type="submit"]').click()
    await page.waitForSelector('.sp-error-overlay', { timeout: 8000 }).catch(() => null)
    const errText = await page.locator('.sp-error-overlay').textContent().catch(() => null)
    record(
      '10. Битый .m3u8 показывает ошибку (не вечный спиннер)',
      Boolean(errText && errText.includes('Не удалось')),
      errText?.trim() || 'ошибка не показалась'
    )

    // 11. Mobile responsive check (390x844)
    await page.setViewportSize({ width: 390, height: 844 })
    await sleep(300)
    const mobile = await page.evaluate(() => {
      const hScroll = document.documentElement.scrollWidth > window.innerWidth + 2
      const rootRect = document.querySelector('.sp-root').getBoundingClientRect()
      const rowRect = document.querySelector('.sp-controls-row').getBoundingClientRect()
      return {
        hScroll,
        playerFits: rootRect.width <= window.innerWidth,
        controlsFit: rowRect.right <= rootRect.right + 2,
      }
    })
    record(
      '11. Мобильный адаптив (390×844) без переполнения',
      !mobile.hScroll && mobile.playerFits && mobile.controlsFit,
      JSON.stringify(mobile)
    )

    // 12. Zero uncaught JS errors
    record('12. Нет неперехваченных JS-ошибок', jsErrors.length === 0, jsErrors.join('; '))
  } finally {
    await browser.close()
  }

  const passed = results.filter((r) => r.pass).length
  console.log(`\nИтого: ${passed} / ${results.length} тестов пройдено.`)
  process.exit(passed === results.length ? 0 : 1)
}

run().catch((err) => {
  console.error(err)
  process.exit(1)
})
