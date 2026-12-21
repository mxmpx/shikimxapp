import { useEffect, useState, type RefObject } from 'react'
import { useDevice } from '../utils/device'
export function usePlayerExtras(
  video: RefObject<HTMLVideoElement | null>,
  next: string | undefined,
  nearEnd: boolean,
  cancelNext: () => void
) {
  const [sleep, setSleep] = useState(0)
  const { prefetch } = useDevice()
  useEffect(() => {
    if (sleep <= 0) return
    const timer = window.setTimeout(() => {
      video.current?.pause()
      setSleep(0)
      cancelNext()
    }, sleep * 60000)
    return () => window.clearTimeout(timer)
  }, [sleep, video, cancelNext])
  useEffect(() => {
    if (
      !prefetch ||
      !nearEnd ||
      !next ||
      sleep === -1 ||
      (navigator as Navigator & { connection?: { saveData: boolean } })
        .connection?.saveData
    )
      return
    const controller = new AbortController()
    fetch(next, {
      signal: controller.signal,
      headers: /m3u8/i.test(next) ? {} : { Range: 'bytes=0-131071' },
    })
      .then(async (res) => {
        if (
          res.status === 206 ||
          /mpegurl/i.test(res.headers.get('content-type') || '')
        )
          await res.arrayBuffer()
        else await res.body?.cancel()
      })
      .catch(() => {})
    return () => controller.abort()
  }, [nearEnd, next, prefetch, sleep])
  return { sleep, setSleep }
}
