import { useEffect, useState } from 'react'
import { resolveDirectStream, type HlsQualitySource } from '../api/client'

// Bind each response to its embed. Until it resolves, neither the old video
// nor the third-party iframe should mount for the newly selected episode.
export function useStreamResolver(isAniLibriaCdn: boolean, iframeSrc: string) {
  const url = isAniLibriaCdn ? '' : iframeSrc
  const [result, setResult] = useState<{
    url: string
    sources: HlsQualitySource[]
  } | null>(null)
  useEffect(() => {
    if (!url) {
      setResult(null)
      return
    }
    const controller = new AbortController()
    const finish = (sources: HlsQualitySource[]) => {
      if (!controller.signal.aborted) setResult({ url, sources })
    }
    resolveDirectStream(url, controller.signal)
      .then((r) => finish(r.resolved ? r.sources : []))
      .catch(() => finish([]))
    return () => controller.abort()
  }, [url])
  const resolvedSources = url && result?.url === url ? result.sources : null
  return {
    resolvedSources,
    resolving: Boolean(url) && resolvedSources === null,
  }
}
