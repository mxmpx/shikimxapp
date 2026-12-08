import React, { useEffect, useState } from 'react'

interface SafeImageProps {
  src?: string | null
  alt: string
  style?: React.CSSProperties
  className?: string
  fallbackIcon?: string
  fallbackIconSize?: number
  loading?: 'lazy' | 'eager'
}

/**
 * Renders an <img> only when src is a non-empty string, avoiding React's
 * `An empty string ("") was passed to the src attribute` warning, and falls
 * back to a clean placeholder on empty URL or network load error.
 */
export const SafeImage: React.FC<SafeImageProps> = ({
  src,
  alt,
  style,
  className,
  fallbackIcon = 'ti-photo',
  fallbackIconSize = 26,
  loading = 'lazy',
}) => {
  const cleanSrc = typeof src === 'string' ? src.trim() : ''
  const [failed, setFailed] = useState(false)

  useEffect(() => {
    setFailed(false)
  }, [cleanSrc])

  if (!cleanSrc || failed) {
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
      src={cleanSrc}
      alt={alt}
      loading={loading}
      decoding="async"
      className={className}
      style={style}
      onError={() => setFailed(true)}
    />
  )
}
