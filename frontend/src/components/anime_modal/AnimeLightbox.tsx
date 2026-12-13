import React, { useEffect, useRef } from 'react'
import { createPortal } from 'react-dom'

export interface LightboxGalleryItem {
  id: string
  type: 'poster' | 'screenshot'
  title: string
  url: string
  thumb: string
}

interface AnimeLightboxProps {
  index: number
  items: LightboxGalleryItem[]
  animeTitle: string
  onChangeIndex: (next: number) => void
  onClose: () => void
}

export function AnimeLightbox({
  index,
  items,
  animeTitle,
  onChangeIndex,
  onClose,
}: AnimeLightboxProps) {
  const touchStartRef = useRef<{ x: number; y: number } | null>(null)
  const activeThumbRef = useRef<HTMLButtonElement | null>(null)

  useEffect(() => {
    if (activeThumbRef.current) {
      activeThumbRef.current.scrollIntoView({
        behavior: 'smooth',
        inline: 'center',
        block: 'nearest',
      })
    }
  }, [index])

  const currentMedia = items[index] || items[0]
  if (!currentMedia) return null
  const isPoster = currentMedia.type === 'poster'

  return createPortal(
    <div
      className="lightbox-overlay"
      onClick={onClose}
      role="dialog"
      aria-modal="true"
      aria-label="Полноэкранный просмотр медиа"
      onTouchStart={(e) => {
        touchStartRef.current = {
          x: e.touches[0].clientX,
          y: e.touches[0].clientY,
        }
      }}
      onTouchEnd={(e) => {
        if (!touchStartRef.current) return
        const dx = e.changedTouches[0].clientX - touchStartRef.current.x
        const dy = e.changedTouches[0].clientY - touchStartRef.current.y
        touchStartRef.current = null
        if (dy > 70 && Math.abs(dx) < 60) {
          onClose()
          return
        }
        if (dx < -45 && index < items.length - 1) {
          onChangeIndex(index + 1)
        } else if (dx > 45 && index > 0) {
          onChangeIndex(index - 1)
        }
      }}
      style={{
        position: 'fixed',
        inset: 0,
        zIndex: 999999,
        background: 'rgba(5, 2, 10, 0.96)',
        WebkitBackdropFilter: 'blur(24px)',
        backdropFilter: 'blur(24px)',
        display: 'flex',
        flexDirection: 'column',
        alignItems: 'center',
        justifyContent: 'space-between',
        paddingTop: 'max(14px, env(safe-area-inset-top, 14px))',
        paddingBottom: 'max(14px, env(safe-area-inset-bottom, 14px))',
        paddingLeft: 'max(14px, env(safe-area-inset-left, 14px))',
        paddingRight: 'max(14px, env(safe-area-inset-right, 14px))',
        boxSizing: 'border-box',
        animation: 'fadeIn 0.2s ease',
        userSelect: 'none',
      }}
    >
      {/* Top Controls Bar */}
      <div
        onClick={(e) => e.stopPropagation()}
        className="lightbox-top-bar"
        style={{
          width: '100%',
          maxWidth: 1200,
          display: 'flex',
          alignItems: 'center',
          justifyContent: 'space-between',
          gap: 12,
          zIndex: 10,
          padding: '0 8px',
        }}
      >
        <div
          style={{
            display: 'flex',
            alignItems: 'center',
            gap: 10,
            minWidth: 0,
          }}
        >
          <span
            style={{
              color: '#fff',
              fontSize: 15,
              fontWeight: 600,
              letterSpacing: '-0.01em',
              whiteSpace: 'nowrap',
            }}
          >
            {currentMedia.title}
          </span>
          <span
            style={{
              color: 'var(--text-dim)',
              fontSize: 12.5,
              overflow: 'hidden',
              textOverflow: 'ellipsis',
              whiteSpace: 'nowrap',
            }}
          >
            {animeTitle}
          </span>
        </div>

        <div
          style={{
            display: 'flex',
            alignItems: 'center',
            gap: 8,
            flexShrink: 0,
          }}
        >
          <a
            href={currentMedia.url}
            target="_blank"
            rel="noreferrer"
            download
            title="Открыть оригинал"
            aria-label="Открыть оригинал в новой вкладке"
            style={{
              width: 42,
              height: 42,
              borderRadius: '50%',
              background: 'rgba(255,255,255,0.1)',
              WebkitBackdropFilter: 'blur(12px)',
              backdropFilter: 'blur(12px)',
              border: '1px solid rgba(255,255,255,0.2)',
              color: '#fff',
              fontSize: 16,
              display: 'flex',
              alignItems: 'center',
              justifyContent: 'center',
              textDecoration: 'none',
            }}
          >
            <i className="ti ti-external-link" />
          </a>

          <button
            type="button"
            onClick={onClose}
            aria-label="Закрыть полноэкранный просмотр"
            style={{
              width: 42,
              height: 42,
              borderRadius: '50%',
              background: 'rgba(255,255,255,0.1)',
              WebkitBackdropFilter: 'blur(12px)',
              backdropFilter: 'blur(12px)',
              border: '1px solid rgba(255,255,255,0.2)',
              color: '#fff',
              fontSize: 20,
              cursor: 'pointer',
              display: 'flex',
              alignItems: 'center',
              justifyContent: 'center',
            }}
          >
            <i className="ti ti-x" />
          </button>
        </div>
      </div>

      {/* Media Image Container */}
      <div
        style={{
          position: 'relative',
          flex: 1,
          width: '100%',
          display: 'flex',
          alignItems: 'center',
          justifyContent: 'center',
          minHeight: 0,
          padding: '8px 0',
        }}
      >
        <img
          key={currentMedia.url}
          src={currentMedia.url}
          alt={currentMedia.title}
          onClick={(e) => e.stopPropagation()}
          style={{
            maxWidth: 'min(96vw, 1200px)',
            maxHeight: 'calc(100dvh - 160px)',
            borderRadius: 14,
            objectFit: 'contain',
            boxShadow: '0 24px 70px rgba(0, 0, 0, 0.9)',
            display: 'block',
          }}
        />

        {index > 0 && (
          <button
            type="button"
            className="lightbox-nav-arrow"
            onClick={(e) => {
              e.stopPropagation()
              onChangeIndex(index - 1)
            }}
            aria-label="Предыдущий слайд"
            style={{
              position: 'absolute',
              left: 20,
              top: '50%',
              transform: 'translateY(-50%)',
              width: 48,
              height: 48,
              borderRadius: '50%',
              background: 'rgba(var(--accent-rgb), 0.25)',
              WebkitBackdropFilter: 'blur(12px)',
              backdropFilter: 'blur(12px)',
              border: '1px solid rgba(var(--accent-rgb), 0.45)',
              color: 'var(--accent)',
              fontSize: 24,
              cursor: 'pointer',
              display: 'flex',
              alignItems: 'center',
              justifyContent: 'center',
              zIndex: 10,
            }}
          >
            <i className="ti ti-chevron-left" />
          </button>
        )}

        {index < items.length - 1 && (
          <button
            type="button"
            className="lightbox-nav-arrow"
            onClick={(e) => {
              e.stopPropagation()
              onChangeIndex(index + 1)
            }}
            aria-label="Следующий слайд"
            style={{
              position: 'absolute',
              right: 20,
              top: '50%',
              transform: 'translateY(-50%)',
              width: 48,
              height: 48,
              borderRadius: '50%',
              background: 'rgba(var(--accent-rgb), 0.25)',
              WebkitBackdropFilter: 'blur(12px)',
              backdropFilter: 'blur(12px)',
              border: '1px solid rgba(var(--accent-rgb), 0.45)',
              color: 'var(--accent)',
              fontSize: 24,
              cursor: 'pointer',
              display: 'flex',
              alignItems: 'center',
              justifyContent: 'center',
              zIndex: 10,
            }}
          >
            <i className="ti ti-chevron-right" />
          </button>
        )}
      </div>

      {/* Bottom Controls: Pill + Thumbnail Switcher */}
      <div
        onClick={(e) => e.stopPropagation()}
        style={{
          display: 'flex',
          flexDirection: 'column',
          alignItems: 'center',
          gap: 8,
          zIndex: 10,
          width: '100%',
        }}
      >
        <div
          style={{
            padding: '4px 14px',
            borderRadius: 999,
            background: 'rgba(10, 11, 15, 0.8)',
            WebkitBackdropFilter: 'blur(14px)',
            backdropFilter: 'blur(14px)',
            border: '1px solid rgba(255,255,255,0.18)',
            color: 'rgba(255,255,255,0.85)',
            fontSize: 12,
            fontWeight: 600,
            display: 'flex',
            alignItems: 'center',
            gap: 6,
          }}
        >
          <span>
            {isPoster
              ? 'Обложка тайтла'
              : `Кадр ${index} из ${items.length - 1}`}
          </span>
          <span style={{ color: 'rgba(255,255,255,0.35)' }}>•</span>
          <span style={{ color: 'rgba(255,255,255,0.5)' }}>
            Всего {items.length}
          </span>
        </div>

        <div
          style={{
            display: 'flex',
            alignItems: 'center',
            gap: 8,
            padding: '6px 10px',
            borderRadius: 14,
            background: 'rgba(10, 11, 15, 0.8)',
            WebkitBackdropFilter: 'blur(16px)',
            backdropFilter: 'blur(16px)',
            border: '1px solid rgba(255,255,255,0.14)',
            maxWidth: 'min(92vw, 840px)',
            overflowX: 'auto',
            scrollbarWidth: 'none',
          }}
        >
          {items.map((item, idx) => {
            const isActive = index === idx
            return (
              <button
                key={item.id}
                ref={isActive ? activeThumbRef : null}
                type="button"
                onClick={() => onChangeIndex(idx)}
                title={item.title}
                aria-label={`Перейти к слайду: ${item.title}`}
                style={{
                  position: 'relative',
                  width: item.type === 'poster' ? 24 : 38,
                  height: 28,
                  flexShrink: 0,
                  borderRadius: 6,
                  overflow: 'hidden',
                  padding: 0,
                  cursor: 'pointer',
                  border: isActive
                    ? '2px solid var(--accent)'
                    : '1px solid rgba(255, 255, 255, 0.15)',
                  opacity: isActive ? 1 : 0.6,
                  transition: 'opacity 0.15s ease, border-color 0.15s ease',
                  background: 'var(--bg-page)',
                }}
              >
                <img
                  src={item.thumb}
                  alt={item.title}
                  loading="lazy"
                  decoding="async"
                  style={{
                    width: '100%',
                    height: '100%',
                    objectFit: 'cover',
                  }}
                />
              </button>
            )
          })}
        </div>
      </div>
    </div>,
    document.body
  )
}
