import React, { useEffect, useState } from 'react'

interface SafeImageProps {
  src?: string | null
  fallbackSrc?: string | null
  alt: string
  style?: React.CSSProperties
  className?: string
  fallbackIcon?: string
  fallbackIconSize?: number
  loading?: 'lazy' | 'eager'
}

const isMissingPlaceholder = (u: string) =>
  !u || /missing_(?:original|preview|avatar|x\d+)/i.test(u)

const SHIKIMORI_HOST_RE =
  /^https?:\/\/(?:[a-z0-9-]+\.)*shikimori\.(?:io|one|me)\//i

/**
 * Route unstable Shikimori CDN URLs through our server-side disk cache &
 * multi-source fallback proxy (/cache/img), so images load reliably even when
 * Shikimori CDN drops connections or rate-limits the user's browser.
 */
export function normalizeReliableSrc(raw: string): string {
  if (
    !raw ||
    raw.startsWith('/cache/img') ||
    raw.startsWith('data:') ||
    raw.startsWith('blob:')
  ) {
    return raw
  }
  if (SHIKIMORI_HOST_RE.test(raw)) {
    return `/cache/img?url=${encodeURIComponent(raw)}`
  }
  return raw
}

/**
 * Renders an <img> only when src is a non-empty string, avoiding React's
 * `An empty string ("") was passed to the src attribute` warning. Automatically
 * proxies Shikimori images through `/cache/img` (with disk cache + multi-source
 * fallback), retries once on transient errors, and falls back to `fallbackSrc`
 * or a clean placeholder icon.
 */
export const SafeImage: React.FC<SafeImageProps> = ({
  src,
  fallbackSrc,
  alt,
  style,
  className,
  fallbackIcon = 'ti-photo',
  fallbackIconSize = 26,
  loading = 'lazy',
}) => {
  const rawSrc = typeof src === 'string' ? src.trim() : ''
  const cleanSrc = isMissingPlaceholder(rawSrc)
    ? ''
    : normalizeReliableSrc(rawSrc)
  const cleanFallback =
    typeof fallbackSrc === 'string' ? fallbackSrc.trim() : ''

  const [stage, setStage] = useState<
    'primary' | 'retry' | 'fallback' | 'failed'
  >(() => (!cleanSrc ? (cleanFallback ? 'fallback' : 'failed') : 'primary'))

  useEffect(() => {
    setStage(!cleanSrc ? (cleanFallback ? 'fallback' : 'failed') : 'primary')
  }, [cleanSrc, cleanFallback])

  useEffect(() => {
    if (stage !== 'retry') return
    const timer = window.setTimeout(() => {
      // Trigger a single fresh attempt after brief backoff
      setStage((prev) => (prev === 'retry' ? 'primary' : prev))
    }, 650)
    return () => window.clearTimeout(timer)
  }, [stage])

  const [retriedPrimary, setRetriedPrimary] = useState(false)
  useEffect(() => {
    setRetriedPrimary(false)
  }, [cleanSrc, cleanFallback])

  const activeSrc =
    stage === 'primary' ? cleanSrc : stage === 'fallback' ? cleanFallback : ''

  if (stage === 'retry') {
    return (
      <div
        role="img"
        aria-label={alt || 'Загрузка изображения'}
        className={className}
        style={{
          ...style,
          display: 'flex',
          alignItems: 'center',
          justifyContent: 'center',
          background:
            'linear-gradient(145deg, rgba(255,255,255,0.04) 0%, rgba(255,255,255,0.015) 100%)',
          color: 'var(--text-dim, rgba(255,255,255,0.3))',
        }}
      />
    )
  }

  if (!activeSrc || stage === 'failed') {
    return (
      <div
        role="img"
        aria-label={alt || 'Изображение недоступно'}
        className={className}
        style={{
          ...style,
          display: 'flex',
          alignItems: 'center',
          justifyContent: 'center',
          background:
            'linear-gradient(145deg, rgba(255,255,255,0.04) 0%, rgba(255,255,255,0.015) 100%)',
          color: 'var(--text-dim, rgba(255,255,255,0.3))',
        }}
      >
        <i
          className={`ti ${fallbackIcon}`}
          aria-hidden="true"
          style={{ fontSize: fallbackIconSize, opacity: 0.65 }}
        />
      </div>
    )
  }

  return (
    <img
      src={activeSrc}
      alt={alt}
      loading={loading}
      decoding="async"
      className={className}
      style={style}
      onError={() => {
        if (stage === 'primary') {
          if (cleanFallback && cleanFallback !== cleanSrc) {
            setStage('fallback')
          } else if (!retriedPrimary) {
            setRetriedPrimary(true)
            setStage('retry')
          } else {
            setStage('failed')
          }
        } else {
          setStage('failed')
        }
      }}
    />
  )
}
