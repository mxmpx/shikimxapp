// Optional integration check against a running local Flask build, real providers only.
import assert from 'node:assert/strict'
import { chromium } from 'playwright'
const base = new URL(process.env.MX_BASE || 'http://127.0.0.1:5000')
assert(['localhost', '127.0.0.1'].includes(base.hostname))
const browser = await chromium.launch({
  channel: process.env.MX_BROWSER || undefined,
  args: ['--mute-audio'],
})
try {
  await Promise.all(
    [390, 1440].map(async (width) => {
      const page = await browser.newPage({
        viewport: { width, height: width === 390 ? 844 : 900 },
        hasTouch: width === 390,
        isMobile: width === 390,
      })
      page.setDefaultTimeout(30000)
      const errors = []
      page.on('pageerror', (e) => errors.push(e.message))
      const button = (name) => page.getByRole('button', { name })
      const video = page.locator('video.sp-video')
      const playing = async (from) => {
        await page.waitForFunction((from) => {
          const v = document.querySelector('video.sp-video')
          return (
            v &&
            !v.paused &&
            v.currentTime > from &&
            v.videoWidth > 0 &&
            v.getVideoPlaybackQuality().totalVideoFrames > 0
          )
        }, from)
        const sample = await video.evaluate((v) => ({
          time: v.currentTime,
          duration: v.duration,
          width: v.videoWidth,
          frames: v.getVideoPlaybackQuality().totalVideoFrames,
        }))
        console.log(width, sample)
        return sample
      }
      await page.goto(new URL('/animes/16498', base).href, {
        waitUntil: 'domcontentloaded',
      })
      await button(/Смотреть онлайн/).click()
      await playing(1)
      await video.hover()
      await button(/^Настройки плеера$/).click()
      await button(/^Качество /).click()
      await button(/^480p$/).click()
      await playing(3)
      await page.getByRole('combobox', { name: /^Серия: Серия 1$/ }).click()
      await page.getByRole('option', { name: /^Серия 2 / }).click()
      const second = await playing(6)
      await video.hover()
      await button(/^Пауза$/).click()
      const paused = await video.evaluate((v) => v.currentTime)
      await button(/^Мини-плеер$/).click()
      await page.locator('.mx-docked video.sp-video').waitFor()
      await button(/^Закрыть мини-плеер$/).click()
      const resume = button(/^Продолжить Атака титанов$/)
      await resume.filter({ hasText: /0:0[6-9]|0:[1-5][0-9]/ }).waitFor()
      await resume.click()
      await video.waitFor()
      await page.waitForFunction(
        () => document.querySelector('video.sp-video')?.readyState >= 2
      )
      console.log(
        width,
        'resume',
        await video.evaluate((v) => [v.currentTime, v.paused, v.duration])
      )
      const continued = await playing(Math.floor(paused))
      assert.equal(continued.duration, second.duration)
      assert(continued.time < paused + 5)
      assert.deepEqual(errors, [])
      console.log('PASS', width, 'episode 2, resumed', paused)
      await page.close()
    })
  )
} finally {
  await browser.close()
}
