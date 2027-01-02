import React, { useState } from 'react'
import { createPortal } from 'react-dom'
import { useToast } from '../../context/ToastContext'
import {
  YoutubeTrailerResult,
  fetchYoutubeTrailer,
} from '../../api/googleWorkspace'
import { ShikimoriIcon, KinopoiskIcon, MalIcon } from '../AnimeModalIcons'
import { normalizeReliableSrc } from '../SafeImage'

interface AnimeSidebarHeaderProps {
  animeId: number
  title: string
  image?: string
  shikiScore: string
  shikiUrl: string
  malUrl?: string
  kpUrl?: string
  externalScores?: {
    mal?: number | null
    kp?: number | null
  } | null
  isUnreleased: boolean
  firstTrailerUrl?: string
  onOpenPosterLightbox: () => void
  onStartWatching: () => void
}

export const AnimeSidebarHeader: React.FC<AnimeSidebarHeaderProps> = ({
  animeId,
  title,
  image,
  shikiScore,
  shikiUrl,
  malUrl,
  kpUrl,
  externalScores,
  isUnreleased,
  firstTrailerUrl,
  onOpenPosterLightbox,
  onStartWatching,
}) => {
  const { showToast } = useToast()
  const [ytTrailer, setYtTrailer] = useState<YoutubeTrailerResult | null>(null)
  const [ytLoading, setYtLoading] = useState(false)
  const [ytModalOpen, setYtModalOpen] = useState(false)

  const handleFindYoutubeTrailer = async () => {
    if (ytLoading) return
    if (ytTrailer?.found && ytTrailer.embed_url) {
      setYtModalOpen(true)
      return
    }
    setYtLoading(true)
    try {
      const res = await fetchYoutubeTrailer(animeId, title)
      setYtTrailer(res)
      if (res.found && res.embed_url) {
        setYtModalOpen(true)
      } else {
        showToast(
          res.reason || 'Официальный трейлер на YouTube не найден',
          'info'
        )
      }
    } catch {
      showToast('Не удалось найти трейлер на YouTube', 'error')
    } finally {
      setYtLoading(false)
    }
  }

  const combinedScore =
    shikiScore && shikiScore !== '—'
      ? shikiScore
      : externalScores?.mal
        ? externalScores.mal.toFixed(2)
        : '—'

  return (
    <div
      className="sidebar-header-row"
      style={{ display: 'flex', flexDirection: 'column', gap: 14 }}
    >
      {/* Poster with Zoom Trigger */}
      <div
        className="sidebar-poster-box reveal-on-scroll stagger-1"
        onClick={onOpenPosterLightbox}
        role="button"
        tabIndex={0}
        onKeyDown={(e) => {
          if (e.key === 'Enter' || e.key === ' ') {
            e.preventDefault()
            onOpenPosterLightbox()
          }
        }}
        title="Нажмите, чтобы открыть обложку на весь экран"
        style={{
          position: 'relative',
          borderRadius: 18,
          overflow: 'hidden',
          aspectRatio: '2/3',
          background: 'var(--card-bg)',
          border: '1px solid var(--card-border)',
          boxShadow: '0 8px 30px rgba(0,0,0,0.35)',
          cursor: 'zoom-in',
        }}
      >
        <img
          className="sidebar-poster-img"
          onLoad={(e) => {
            const img = e.currentTarget
            try {
              const c = document.createElement('canvas')
              c.width = c.height = 8
              const ctx = c.getContext('2d')
              if (!ctx) return
              ctx.drawImage(img, 0, 0, 8, 8)
              const data = ctx.getImageData(0, 0, 8, 8).data
              let best = 0,
                rgb: number[] = []
              for (let i = 0; i < data.length; i += 4) {
                const color = Array.from(data.slice(i, i + 3))
                const score = Math.max(...color) - Math.min(...color)
                if (score > best) {
                  best = score
                  rgb = color.map((x) => Math.round(85 + x * 0.65))
                }
              }
              const shell = img.closest<HTMLElement>('.modal-shell')
              if (shell && best > 24) {
                shell.style.setProperty('--accent-rgb', rgb.join(','))
                shell.style.setProperty(
                  '--accent',
                  'rgb(' + rgb.join(',') + ')'
                )
              }
            } catch {
              /* Cross-origin images retain the configured theme. */
            }
          }}
          src={
            !image || /missing_(?:original|preview)/i.test(image)
              ? `/api/poster_fallback/anime/${animeId}`
              : normalizeReliableSrc(image)
          }
          alt={title}
          loading="eager"
          decoding="async"
          fetchPriority="high"
          onError={(e) => {
            const fb = `/api/poster_fallback/anime/${animeId}`
            if (!e.currentTarget.dataset.fbTried) {
              e.currentTarget.dataset.fbTried = '1'
              e.currentTarget.src = fb
            }
          }}
          style={{
            width: '100%',
            height: '100%',
            objectFit: 'cover',
            display: 'block',
          }}
        />
        <div
          className="poster-zoom-btn"
          aria-hidden="true"
          style={{
            position: 'absolute',
            top: 10,
            right: 10,
            zIndex: 3,
            width: 32,
            height: 32,
            borderRadius: '50%',
            background: 'rgba(10, 11, 15, 0.82)',
            backdropFilter: 'blur(14px)',
            WebkitBackdropFilter: 'blur(14px)',
            border: '1px solid rgba(255, 255, 255, 0.22)',
            color: '#fff',
            display: 'flex',
            alignItems: 'center',
            justifyContent: 'center',
            boxShadow: '0 4px 16px rgba(0,0,0,0.4)',
          }}
        >
          <i
            className="ti ti-arrows-maximize"
            style={{ fontSize: 14, color: 'var(--accent)' }}
          />
        </div>
      </div>

      {/* External Scores Badges */}
      <div
        className="mx-title-scores reveal-on-scroll stagger-2"
        style={{
          display: 'flex',
          alignItems: 'center',
          flexWrap: 'wrap',
          gap: 7,
          padding: '2px 0',
        }}
      >
        {/* Combined Shikimori + MyAnimeList Badge (single shared score) */}
        <div
          className="reveal-pop stagger-1 mx-score-links"
          style={{
            flex: 1,
            height: 36,
            boxSizing: 'border-box',
            display: 'flex',
            alignItems: 'center',
            justifyContent: 'center',
            gap: 6,
            padding: '0 10px',
            borderRadius: 8,
            background: '#ffffff',
            color: '#111217',
            boxShadow: '0 2px 8px rgba(0,0,0,0.28)',
            transition: 'transform 0.15s ease',
          }}
          onMouseEnter={(e) =>
            (e.currentTarget.style.transform = 'translateY(-1px)')
          }
          onMouseLeave={(e) => (e.currentTarget.style.transform = 'none')}
        >
          <button
            type="button"
            title={`Открыть на Shikimori (${combinedScore})`}
            onClick={() =>
              window.open(shikiUrl, '_blank', 'noopener,noreferrer')
            }
            style={{
              display: 'inline-flex',
              alignItems: 'center',
              padding: 0,
              background: 'none',
              border: 'none',
              cursor: 'pointer',
            }}
          >
            <ShikimoriIcon size={16} color="#111217" />
          </button>
          <span
            aria-hidden="true"
            style={{
              width: 1,
              height: 12,
              background: 'rgba(17, 24, 39, 0.18)',
            }}
          />
          <button
            type="button"
            title={`Открыть на MyAnimeList (${combinedScore})`}
            onClick={() =>
              malUrl && window.open(malUrl, '_blank', 'noopener,noreferrer')
            }
            style={{
              display: 'inline-flex',
              alignItems: 'center',
              padding: '2px 5px',
              borderRadius: 4,
              background: '#2e51a2',
              border: 'none',
              cursor: 'pointer',
            }}
          >
            <MalIcon width={22} height={10} color="#ffffff" />
          </button>
          <button
            type="button"
            title={`Shikimori / MyAnimeList: ${combinedScore}`}
            onClick={() =>
              window.open(shikiUrl, '_blank', 'noopener,noreferrer')
            }
            style={{
              padding: 0,
              background: 'none',
              border: 'none',
              color: '#111217',
              fontSize: 13,
              fontWeight: 700,
              fontVariantNumeric: 'tabular-nums',
              cursor: 'pointer',
            }}
          >
            {combinedScore}
          </button>
        </div>

        {/* КиноПоиск Badge */}
        <div
          className="reveal-pop stagger-3"
          title={
            externalScores?.kp
              ? `КиноПоиск: ${externalScores.kp.toFixed(1)}`
              : 'Найти на КиноПоиск'
          }
          onClick={() =>
            kpUrl && window.open(kpUrl, '_blank', 'noopener,noreferrer')
          }
          style={{
            flex: 1,
            height: 36,
            boxSizing: 'border-box',
            display: 'flex',
            alignItems: 'center',
            justifyContent: 'center',
            gap: 6,
            padding: '0 10px',
            borderRadius: 8,
            background: '#0d0d0d',
            border: '1px solid rgba(255, 102, 0, 0.3)',
            cursor: 'pointer',
            boxShadow: '0 2px 8px rgba(0,0,0,0.3)',
            transition: 'transform 0.15s ease',
          }}
          onMouseEnter={(e) =>
            (e.currentTarget.style.transform = 'translateY(-1px)')
          }
          onMouseLeave={(e) => (e.currentTarget.style.transform = 'none')}
        >
          <KinopoiskIcon size={16} />
          <span
            style={{
              fontWeight: 600,
              fontSize: externalScores?.kp ? 13 : 12,
              color: '#ff7a00',
              fontVariantNumeric: 'tabular-nums',
            }}
          >
            {externalScores?.kp ? externalScores.kp.toFixed(1) : 'КП'}
          </span>
        </div>
      </div>

      {/* Watch Action Buttons */}
      <div
        className="mx-title-actions sidebar-actions-col reveal-on-scroll stagger-3"
        style={{ display: 'flex', flexDirection: 'column', gap: 8 }}
      >
        {isUnreleased ? (
          <div
            style={{
              width: '100%',
              padding: '11px 14px',
              borderRadius: 10,
              border: '1px solid var(--card-border)',
              background: 'rgba(255, 255, 255, 0.04)',
              color: 'var(--text-muted)',
              fontWeight: 600,
              fontSize: 12.5,
              display: 'flex',
              alignItems: 'center',
              justifyContent: 'center',
              gap: 8,
            }}
          >
            <i
              className="ti ti-calendar-event"
              style={{ fontSize: 16, color: 'var(--accent)' }}
            />
            <span>Анонс · ещё не вышло</span>
          </div>
        ) : (
          <button
            onClick={onStartWatching}
            style={{
              width: '100%',
              padding: '12px 14px',
              borderRadius: 10,
              border: 'none',
              fontWeight: 600,
              fontSize: 13,
              cursor: 'pointer',
              background: 'var(--accent)',
              color: '#fff',
              display: 'flex',
              alignItems: 'center',
              justifyContent: 'center',
              gap: 8,
              transition: 'opacity 0.15s ease',
            }}
            onMouseEnter={(e) => (e.currentTarget.style.opacity = '0.9')}
            onMouseLeave={(e) => (e.currentTarget.style.opacity = '1')}
          >
            <i className="ti ti-player-play-filled" style={{ fontSize: 16 }} />
            <span>Смотреть онлайн</span>
          </button>
        )}

        {firstTrailerUrl ? (
          <a
            href={firstTrailerUrl}
            target="_blank"
            rel="noopener noreferrer"
            style={{
              width: '100%',
              padding: '11px 14px',
              borderRadius: 12,
              fontWeight: 600,
              fontSize: 12.5,
              cursor: 'pointer',
              background: 'rgba(255, 255, 255, 0.05)',
              border: '1px solid var(--input-border)',
              color: 'var(--text-primary)',
              display: 'flex',
              alignItems: 'center',
              justifyContent: 'center',
              gap: 8,
              textDecoration: 'none',
              boxSizing: 'border-box',
              transition:
                'background-color 0.16s ease, border-color 0.16s ease, color 0.16s ease, opacity 0.16s ease',
            }}
          >
            <i
              className="ti ti-movie"
              style={{ fontSize: 16, color: 'var(--accent)' }}
            />
            <span>Смотреть трейлер</span>
          </a>
        ) : (
          <button
            type="button"
            disabled={ytLoading}
            onClick={handleFindYoutubeTrailer}
            style={{
              width: '100%',
              padding: '11px 14px',
              borderRadius: 12,
              fontWeight: 600,
              fontSize: 12.5,
              cursor: ytLoading ? 'wait' : 'pointer',
              background: 'rgba(255, 255, 255, 0.05)',
              border: '1px solid var(--input-border)',
              color: 'var(--text-primary)',
              display: 'flex',
              alignItems: 'center',
              justifyContent: 'center',
              gap: 8,
              boxSizing: 'border-box',
              opacity: ytLoading ? 0.7 : 1,
            }}
          >
            <i
              className={`ti ${ytLoading ? 'ti-loader animate-spin' : 'ti-brand-youtube'}`}
              style={{ fontSize: 16, color: 'var(--danger)' }}
            />
            <span>{ytLoading ? 'Поиск трейлера…' : 'Трейлер на YouTube'}</span>
          </button>
        )}

        {ytModalOpen &&
          ytTrailer?.found &&
          ytTrailer.embed_url &&
          createPortal(
            <div
              role="dialog"
              aria-modal="true"
              aria-label={ytTrailer.title || 'Трейлер на YouTube'}
              onClick={(e) => {
                if (e.target === e.currentTarget) setYtModalOpen(false)
              }}
              style={{
                position: 'fixed',
                inset: 0,
                zIndex: 1200,
                background: 'rgba(6, 8, 14, 0.82)',
                backdropFilter: 'blur(10px)',
                display: 'flex',
                alignItems: 'center',
                justifyContent: 'center',
                padding: 16,
              }}
            >
              <div
                style={{
                  width: '100%',
                  maxWidth: 880,
                  background: 'var(--modal-bg)',
                  border: '1px solid var(--card-border)',
                  borderRadius: 16,
                  overflow: 'hidden',
                  boxShadow: '0 24px 64px rgba(0,0,0,0.7)',
                }}
              >
                <div
                  style={{
                    display: 'flex',
                    alignItems: 'center',
                    justifyContent: 'space-between',
                    gap: 12,
                    padding: '12px 16px',
                    borderBottom: '1px solid var(--border-sub)',
                  }}
                >
                  <div
                    style={{
                      fontSize: 13.5,
                      fontWeight: 600,
                      color: 'var(--text-primary)',
                      overflow: 'hidden',
                      textOverflow: 'ellipsis',
                      whiteSpace: 'nowrap',
                    }}
                  >
                    {ytTrailer.title}
                  </div>
                  <button
                    type="button"
                    aria-label="Закрыть трейлер"
                    onClick={() => setYtModalOpen(false)}
                    style={{
                      width: 32,
                      height: 32,
                      borderRadius: 8,
                      border: '1px solid var(--border-subtle)',
                      background: 'rgba(255,255,255,0.05)',
                      color: 'var(--text-muted)',
                      cursor: 'pointer',
                    }}
                  >
                    <i className="ti ti-x" />
                  </button>
                </div>
                <div style={{ position: 'relative', aspectRatio: '16/9' }}>
                  <iframe
                    src={ytTrailer.embed_url}
                    title={ytTrailer.title || 'YouTube трейлер'}
                    allow="accelerometer; autoplay; clipboard-write; encrypted-media; gyroscope; picture-in-picture"
                    allowFullScreen
                    style={{
                      position: 'absolute',
                      inset: 0,
                      width: '100%',
                      height: '100%',
                      border: 0,
                    }}
                  />
                </div>
              </div>
            </div>,
            document.body
          )}

        <div
          style={{
            display: 'flex',
            alignItems: 'center',
            justifyContent: 'center',
            padding: '2px 0',
          }}
        >
          <button
            type="button"
            aria-label="Поделиться ссылкой"
            title="Поделиться ссылкой"
            onClick={async () => {
              const shareUrl = `${window.location.origin}/animes/${animeId}`
              try {
                if (navigator.share) {
                  await navigator.share({ title, url: shareUrl })
                  return
                }
              } catch {
                // fallback to clipboard
              }
              try {
                await navigator.clipboard.writeText(shareUrl)
                showToast('Ссылка на аниме скопирована', 'success')
              } catch {
                showToast('Не удалось скопировать ссылку', 'error')
              }
            }}
            style={{
              background: 'none',
              border: 'none',
              padding: '8px 12px',
              minHeight: 38,
              display: 'inline-flex',
              alignItems: 'center',
              gap: 5,
              fontSize: 12.5,
              color: 'var(--text-dim)',
              cursor: 'pointer',
              transition: 'color 0.2s ease',
            }}
          >
            <i className="ti ti-share-3" style={{ fontSize: 13 }} />
            <span>Поделиться ссылкой</span>
          </button>
        </div>
      </div>
    </div>
  )
}
