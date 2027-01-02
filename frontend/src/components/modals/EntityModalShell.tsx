import React, { useEffect, useState } from 'react'
import { createPortal } from 'react-dom'
import { useToast } from '../../context/ToastContext'
import {
  AnimeLightbox,
  LightboxGalleryItem,
} from '../anime_modal/AnimeLightbox'
import { useEntityFooter } from './EntityModalHost'
import { useDocumentTitle } from '../../hooks/useDocumentTitle'

interface EntityModalShellProps {
  title: string
  subtitle?: string
  badge?: string
  backdropImage?: string
  shikimoriUrl?: string
  canGoBack: boolean
  onBack: () => void
  onClose: () => void
  loading?: boolean
  error?: string | null
  onRetry?: () => void
  sidebar?: React.ReactNode
  children: React.ReactNode
}

export function EntityModalShell({
  title,
  subtitle,
  badge,
  backdropImage,
  shikimoriUrl,
  canGoBack,
  onBack,
  onClose,
  loading = false,
  error = null,
  onRetry,
  sidebar,
  children,
}: EntityModalShellProps) {
  const footer = useEntityFooter()
  const { showToast } = useToast()
  const [lightboxItems, setLightboxItems] = useState<LightboxGalleryItem[]>([])
  const [lightboxIdx, setLightboxIdx] = useState<number | null>(null)

  // Sync document.title while modal is open (priority 40 above AnimeModal/MangaModal)
  useDocumentTitle(title && title !== 'Публикация' ? title : null, 40)

  // Lock body scroll and handle Escape (respecting lightbox first)
  useEffect(() => {
    const prevOverflow = document.body.style.overflow
    document.body.style.overflow = 'hidden'
    const onKeyDown = (e: KeyboardEvent) => {
      if (e.key === 'Escape') {
        if (lightboxIdx !== null) return
        e.preventDefault()
        e.stopPropagation()
        if (canGoBack) {
          onBack()
        } else {
          onClose()
        }
      }
    }
    window.addEventListener('keydown', onKeyDown, true)
    return () => {
      document.body.style.overflow = prevOverflow
      window.removeEventListener('keydown', onKeyDown, true)
    }
  }, [canGoBack, onBack, onClose, lightboxIdx])

  const handleShare = async () => {
    try {
      await navigator.clipboard.writeText(window.location.href)
      showToast('Ссылка скопирована в буфер обмена', 'success')
    } catch {
      showToast('Не удалось скопировать ссылку', 'error')
    }
  }

  // Allow clicking any poster card or article image to open AnimeLightbox fullscreen
  const handleContentClick = (e: React.MouseEvent<HTMLDivElement>) => {
    const target = e.target as HTMLElement | null
    if (!target) return
    const img = target.closest(
      '.mx-entity-poster-card img, .mx-rich-html img'
    ) as HTMLImageElement | null
    if (!img || !img.src || img.src.includes('missing_')) return
    e.preventDefault()
    setLightboxItems([
      {
        id: 'entity-img-0',
        type: 'poster',
        title: img.alt || title,
        url: img.src,
        thumb: img.src,
      },
    ])
    setLightboxIdx(0)
  }

  return createPortal(
    <>
      <div
        className="modal-shell mx-entity-shell"
        role="dialog"
        aria-modal="true"
        aria-label={title || 'Карточка'}
        onClick={handleContentClick}
      >
        {/* Atmospheric blurred backdrop (identical aesthetic to AnimeModal) */}
        {backdropImage && !backdropImage.includes('missing_') && (
          <div
            className="mx-entity-ambient"
            style={{ backgroundImage: `url("${backdropImage}")` }}
            aria-hidden="true"
          />
        )}

        {/* Floating close button (matching AnimeModal / MangaModal) */}
        <button
          type="button"
          className="modal-close-floating mx-entity-close-floating"
          onClick={onClose}
          aria-label="Закрыть"
          title="Закрыть (Esc)"
        >
          <i className="ti ti-x" />
        </button>

        {/* Unified scroll container (exact .modal-unified-scroll from modals.css) */}
        <div className="modal-unified-scroll has-floating-close">
          {loading ? (
            <div className="mx-entity-loading" aria-busy="true">
              <div className="mx-entity-spinner" />
              <span>Загрузка данных…</span>
            </div>
          ) : error ? (
            <div className="mx-entity-error">
              <i className="ti ti-alert-triangle" />
              <p>{error}</p>
              {onRetry && (
                <button
                  type="button"
                  className="mx-entity-retry-btn"
                  onClick={onRetry}
                >
                  Повторить
                </button>
              )}
            </div>
          ) : (
            <div className="modal-columns-layout">
              {sidebar && (
                <aside className="modal-sidebar mx-entity-sidebar">
                  {sidebar}
                </aside>
              )}

              <div className="mx-entity-main">
                {/* Inline hero header (aligned with AnimeModal) */}
                <header className="mx-entity-hero-header">
                  <div className="mx-entity-title-row">
                    <h1 className="mx-entity-h1">{title}</h1>
                    <div className="mx-entity-hero-actions">
                      <button
                        type="button"
                        className="mx-section-link"
                        onClick={handleShare}
                        title="Скопировать прямую ссылку"
                      >
                        <i className="ti ti-share" />
                        <span>Поделиться</span>
                      </button>
                      {shikimoriUrl && (
                        <a
                          href={shikimoriUrl}
                          target="_blank"
                          rel="noreferrer"
                          className="mx-section-link"
                          title="Открыть на Shikimori"
                        >
                          <span>Shikimori</span>
                          <i className="ti ti-external-link" />
                        </a>
                      )}
                    </div>
                  </div>
                  {(canGoBack || badge || subtitle) && (
                    <div className="mx-entity-hero-sub-row">
                      {canGoBack && (
                        <button
                          type="button"
                          className="mx-entity-back-btn"
                          onClick={onBack}
                          aria-label="Назад"
                        >
                          <i className="ti ti-arrow-left" />
                          <span>Назад</span>
                        </button>
                      )}
                      {badge && (
                        <span className="mx-compact-meta-pill is-accent">
                          {badge}
                        </span>
                      )}
                      {subtitle && (
                        <span className="mx-entity-hero-sub">{subtitle}</span>
                      )}
                    </div>
                  )}
                </header>

                {children}
              </div>
            </div>
          )}

          {/* Editorial AppFooter at bottom (same as AnimeModal & MangaModal) */}
          {footer && <div className="mx-entity-footer-wrap">{footer}</div>}
        </div>
      </div>

      {lightboxIdx !== null && lightboxItems.length > 0 && (
        <AnimeLightbox
          index={lightboxIdx}
          items={lightboxItems}
          animeTitle={title}
          onChangeIndex={setLightboxIdx}
          onClose={() => setLightboxIdx(null)}
        />
      )}
    </>,
    document.body
  )
}
