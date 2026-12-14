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

/**
 * Renders an <img> only when src is a non-empty string, avoiding React's
 * `An empty string ("") was passed to the src attribute` warning, and falls
 * back to an optional alternate URL (e.g. AniList/MAL poster) or a clean placeholder.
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
  const cleanSrc = typeof src === 'string' ? src.trim() : ''
  const cleanFallback =
    typeof fallbackSrc === 'string' ? fallbackSrc.trim() : ''
  const [stage, setStage] = useState<'primary' | 'fallback' | 'failed'>(() =>
    isMissingPlaceholder(cleanSrc)
      ? cleanFallback
        ? 'fallback'
        : 'failed'
      : 'primary'
  )

  useEffect(() => {
    setStage(
      isMissingPlaceholder(cleanSrc)
        ? cleanFallback
          ? 'fallback'
          : 'failed'
        : 'primary'
    )
  }, [cleanSrc, cleanFallback])

  const activeSrc =
    stage === 'primary' ? cleanSrc : stage === 'fallback' ? cleanFallback : ''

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
        if (
          stage === 'primary' &&
          cleanFallback &&
          cleanFallback !== cleanSrc
        ) {
          setStage('fallback')
        } else {
          setStage('failed')
        }
      }}
    />
  )
}
