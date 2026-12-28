import { useAnimeDetails } from '../hooks/useAnimeDetails'
import { useDocumentTitle } from '../hooks/useDocumentTitle'
import { useAnimeRating } from '../hooks/useAnimeRating'
import { usePlaybackProgress } from '../hooks/usePlaybackProgress'
import React, { useState, useEffect, useRef, useCallback } from 'react'
import { fetchAnimeFallbackScreenshots } from '../api/anime'
import { AnimeLightbox } from './anime_modal/AnimeLightbox'
import { ContinueWatchingItem } from '../types/anime'
import { useEntityModal } from '../context/ModalStackContext'
import { isUnreleasedAnime, useAnimeStreams } from '../hooks/useAnimeStreams'

import { isEditableEventTarget } from '../utils/keyboard'
import { useToast } from '../context/ToastContext'
import {
  ShikimoriIcon,
  KinopoiskIcon,
  MalIcon,
  ExternalSiteIcon,
} from './AnimeModalIcons'
import { AnimeCommentsSection } from './anime_modal/AnimeCommentsSection'
import { AnimeListTracker } from './anime_modal/AnimeListTracker'
import { AnimePlayer } from './anime_modal/AnimePlayer'
import { AnimeInfoDetails } from './anime_modal/AnimeInfoDetails'
import { AnimeCharacters } from './anime_modal/AnimeCharacters'
import { AnimeEnrichBlocks } from './anime_modal/AnimeEnrichBlocks'
import { AnimeThemesSection } from './anime_modal/AnimeThemesSection'
import { AnimeScreenshotsGallery } from './anime_modal/AnimeScreenshotsGallery'
import { AnimeRelatedTimeline } from './anime_modal/AnimeRelatedTimeline'
import { formatKind, formatRating, formatStatus } from '../utils/formatters'

type AnimeDetailTab =
  'overview' | 'characters' | 'screenshots' | 'related' | 'more'

interface AnimeModalProps {
  mini?: boolean
  onMini?: (v: boolean) => void
  authorized?: boolean
  resume?: ContinueWatchingItem
  animeId: number
  onClose: () => void
  footer?: React.ReactNode
}

export function AnimeModal({
  mini = false,
  onMini,
  authorized = false,
  resume,
  animeId,
  onClose,
  footer,
}: AnimeModalProps) {
  const { openAnime, openManga } = useEntityModal()
  const { showToast } = useToast()
  const details = useAnimeDetails(animeId, resume)
  const {
    anime,
    externalScores,
    artwork,
    backdropLoaded,
    setBackdropLoaded,
    logoLoaded,
    setLogoLoaded,
    loading,
    error,
    userStatus,
    setUserStatus,
    userEpisode,
    setUserEpisode,
    userRating,
    setUserRating,
    hoverRating,
    setHoverRating,
    userNote,
    setUserNote,
    savedSuccess,
  } = details
  // Player & streams state (extracted into useAnimeStreams hook)
  const {
    playerOpen,
    setPlayerOpen,
    hlsEpisodes,
    hlsTorrents,
    loadingStream,
    selectedEpisode,

    selectedDub,
    selectedSource,
    setSelectedSource,
    isPlaying,
    setIsPlaying,
    totalEpisodes,
    activeHlsEpisode,
    activeEpisodeMeta,
    episodeOptions,
    dubGroups,
    sourceOptions,
    iframeSrc,
    handleDubChange,
    handleEpisodeChange,
  } = useAnimeStreams(animeId, anime, userEpisode, resume)
  const playback = usePlaybackProgress(
    anime,
    selectedEpisode,
    selectedDub,
    authorized
  )
  const [focusPlayer, setFocusPlayer] = useState(Boolean(resume))
  useEffect(() => {
    if (mini) {
      setFocusPlayer(true)
      return
    }
    if (!focusPlayer || loading || !playerOpen) return
    const frame = requestAnimationFrame(() => {
      const viewport = document.querySelector<HTMLElement>(
        '#player-section .mx-viewport'
      )
      if (viewport) {
        viewport.scrollIntoView({ block: 'center' })
        if (selectedSource || !loadingStream) setFocusPlayer(false)
      }
    })
    return () => cancelAnimationFrame(frame)
  }, [mini, focusPlayer, loading, playerOpen, selectedSource, loadingStream])

  // UI state
  const [lightbox, setLightbox] = useState<number | null>(null)
  const [activeTab, setActiveTab] = useState<AnimeDetailTab>('overview')

  useDocumentTitle(anime ? anime.russian || anime.name : null, 30)
  const [fallbackScreenshots, setFallbackScreenshots] = useState<
    string[] | null
  >(null)
  const [fallbackShotsLoading, setFallbackShotsLoading] = useState(false)
  const [fallbackShotsTried, setFallbackShotsTried] = useState(false)

  useEffect(() => {
    setFallbackScreenshots(null)
    setFallbackShotsLoading(false)
    setFallbackShotsTried(false)
  }, [animeId])

  const loadFallbackScreenshots = useCallback(async () => {
    if (fallbackShotsTried || fallbackShotsLoading) return
    setFallbackShotsTried(true)
    setFallbackShotsLoading(true)
    try {
      const res = await fetchAnimeFallbackScreenshots(animeId, 12)
      if (res.screenshots.length > 0) {
        setFallbackScreenshots(res.screenshots)
      }
    } finally {
      setFallbackShotsLoading(false)
    }
  }, [animeId, fallbackShotsTried, fallbackShotsLoading])

  useEffect(() => {
    if (
      activeTab === 'screenshots' &&
      (!anime?.screenshots || anime.screenshots.length === 0) &&
      !fallbackShotsTried
    ) {
      void loadFallbackScreenshots()
    }
  }, [
    activeTab,
    anime?.screenshots,
    fallbackShotsTried,
    loadFallbackScreenshots,
  ])

  const scrollRef = useRef<HTMLDivElement>(null)
  const topVignetteRef = useRef<HTMLDivElement>(null)
  const bottomVignetteRef = useRef<HTMLDivElement>(null)

  // Vignette scroll handler
  const handleScroll = (e: React.UIEvent<HTMLDivElement>) => {
    const el = e.currentTarget
    const isTop = el.scrollTop > 8
    const canBottom = el.scrollHeight - el.scrollTop - el.clientHeight > 14

    if (topVignetteRef.current) {
      topVignetteRef.current.style.opacity = isTop ? '1' : '0'
    }
    if (bottomVignetteRef.current) {
      bottomVignetteRef.current.style.opacity = canBottom ? '1' : '0'
    }
  }

  // Keyboard navigation (Esc to close)
  useEffect(() => {
    const handleKeyDown = (e: KeyboardEvent) => {
      if (mini || isEditableEventTarget(e)) return
      if (e.key === 'Escape') {
        if (lightbox !== null) {
          setLightbox(null)
        } else {
          onClose()
        }
      }
    }
    window.addEventListener('keydown', handleKeyDown)
    return () => window.removeEventListener('keydown', handleKeyDown)
  }, [lightbox, onClose, mini])

  // Scroll reveal observer
  useEffect(() => {
    if (loading || !anime) return
    const scrollContainer = scrollRef.current
    const targets = scrollContainer?.querySelectorAll(
      '.reveal-on-scroll, .reveal-item, .reveal-pop, .reveal-slide-left, .reveal-bar'
    )
    if (!targets) return

    const observer = new IntersectionObserver(
      (entries) => {
        entries.forEach((entry) => {
          if (entry.isIntersecting) {
            entry.target.classList.add('is-revealed')
            observer.unobserve(entry.target)
          }
        })
      },
      {
        root: scrollContainer,
        threshold: 0.02,
      }
    )

    const timer = setTimeout(() => {
      targets.forEach((el) => {
        if (!el.classList.contains('is-revealed')) {
          observer.observe(el)
        }
      })
    }, 40)

    return () => {
      clearTimeout(timer)
      observer.disconnect()
    }
  }, [loading, anime, playerOpen, activeTab])

  const { handleSaveRate, handleDeleteRate, handleEpisodeWatched } =
    useAnimeRating(animeId, totalEpisodes, authorized, details)
  if (loading) {
    return (
      <div
        className="modal-shell"
        role="dialog"
        aria-modal="true"
        aria-label="Загрузка аниме"
        style={{
          position: 'fixed',
          top: 'var(--header-height, 56px)',
          left: 0,
          right: 0,
          bottom: 0,
          width: '100%',
          height: 'calc(100dvh - var(--header-height, 56px))',
          zIndex: 1000,
          background: 'var(--modal-bg)',
          backdropFilter: 'blur(28px)',
          display: 'flex',
          flexDirection: 'column',
          overflow: 'hidden',
        }}
      >
        {/* Floating Close Button */}
        <button
          onClick={onClose}
          className="modal-close-floating"
          aria-label="Закрыть"
          style={{
            position: 'absolute',
            top: 14,
            right: 20,
            width: 44,
            height: 44,
            borderRadius: '50%',
            background: 'var(--subtle-bg)',
            border: '1px solid var(--border-subtle)',
            color: 'var(--text-muted)',
            display: 'flex',
            alignItems: 'center',
            justifyContent: 'center',
            cursor: 'pointer',
            zIndex: 10,
          }}
        >
          <i className="ti ti-x" style={{ fontSize: 18 }} />
        </button>

        {/* Unified Scroll Skeleton */}
        <div
          className="modal-unified-scroll"
          style={{
            flex: 1,
            overflowY: 'auto',
            overflowX: 'hidden',
          }}
        >
          <div className="modal-columns-layout">
            {/* Left Column Skeleton */}
            <div
              className="modal-sidebar"
              style={{
                width: 'var(--anime-sidebar-width, 330px)',
                flexShrink: 0,
                display: 'flex',
                flexDirection: 'column',
                gap: 16,
              }}
            >
              <div
                className="mx-skeleton"
                style={{
                  borderRadius: 18,
                  aspectRatio: '2/3',
                  width: '100%',
                }}
              />
              <div
                className="mx-skeleton"
                style={{
                  height: 44,
                  borderRadius: 12,
                  width: '100%',
                }}
              />
              <div
                className="mx-skeleton"
                style={{
                  height: 140,
                  borderRadius: 16,
                  width: '100%',
                }}
              />
              <div
                className="mx-skeleton"
                style={{
                  height: 180,
                  borderRadius: 16,
                  width: '100%',
                }}
              />
            </div>

            {/* Right Column Skeleton */}
            <div
              className="modal-main-content"
              style={{
                flex: 1,
                minWidth: 0,
                display: 'flex',
                flexDirection: 'column',
                gap: 22,
              }}
            >
              {/* Header Title Skeleton */}
              <div>
                <div
                  className="mx-skeleton"
                  style={{
                    height: 36,
                    width: '55%',
                    borderRadius: 10,
                    marginBottom: 8,
                  }}
                />
                <div
                  className="mx-skeleton"
                  style={{
                    height: 18,
                    width: '30%',
                    borderRadius: 6,
                  }}
                />
              </div>

              {/* Player Box Skeleton */}
              <div
                className="mx-skeleton"
                style={{
                  borderRadius: 20,
                  aspectRatio: '16/9',
                  maxHeight: 440,
                  width: '100%',
                }}
              />

              {/* Info Details Skeleton */}
              <div
                className="mx-skeleton"
                style={{
                  borderRadius: 16,
                  height: 220,
                  width: '100%',
                }}
              />

              {/* Characters / Screenshots Skeleton */}
              <div
                className="mx-skeleton"
                style={{
                  borderRadius: 16,
                  height: 180,
                  width: '100%',
                }}
              />
            </div>
          </div>
        </div>
      </div>
    )
  }

  if (error || !anime) {
    return (
      <div
        className="modal-shell"
        style={{
          position: 'fixed',
          top: 'var(--header-height, 56px)',
          left: 0,
          right: 0,
          bottom: 0,
          width: '100%',
          height: 'calc(100dvh - var(--header-height, 56px))',
          zIndex: 1000,
          background: 'var(--modal-bg)',
          backdropFilter: 'blur(28px)',
          display: 'flex',
          alignItems: 'center',
          justifyContent: 'center',
        }}
      >
        <div style={{ textAlign: 'center', maxWidth: 400, padding: 24 }}>
          <i
            className="ti ti-alert-triangle"
            style={{ fontSize: 48, color: '#ef4444', marginBottom: 12 }}
          />
          <h2 style={{ fontSize: 18, color: '#fff', marginBottom: 8 }}>
            Не удалось загрузить аниме
          </h2>
          <p
            style={{
              color: 'var(--text-muted)',
              fontSize: 13,
              marginBottom: 16,
            }}
          >
            {error || 'Аниме не найдено'}
          </p>
          <button
            onClick={onClose}
            style={{
              padding: '10px 20px',
              borderRadius: 8,
              background: 'var(--accent-btn-bg)',
              color: '#fff',
              border: 'none',
              cursor: 'pointer',
              fontWeight: 600,
            }}
          >
            Вернуться назад
          </button>
        </div>
      </div>
    )
  }

  // Derive title presentation
  const title = anime.russian || anime.name
  const origTitle = (() => {
    const rawJa = Array.isArray(anime.japanese)
      ? anime.japanese.filter(Boolean).join(' • ')
      : typeof anime.japanese === 'string' && anime.japanese.trim()
        ? anime.japanese.trim()
        : ''
    const rawEn = Array.isArray(anime.english)
      ? anime.english.filter(Boolean).join(' • ')
      : typeof anime.english === 'string' && anime.english.trim()
        ? anime.english.trim()
        : ''
    const parts = [rawJa, rawEn || anime.name].filter(Boolean)
    return parts.length > 0 ? parts.join(' • ') : anime.name
  })()

  const effectiveScreenshots =
    fallbackScreenshots && fallbackScreenshots.length > 0
      ? fallbackScreenshots
      : anime.screenshots || []

  // Fullscreen Gallery for Lightbox
  const galleryItems = [
    {
      id: 'poster',
      type: 'poster' as const,
      title: 'Обложка тайтла',
      url: anime.image,
      thumb: anime.image,
    },
    ...effectiveScreenshots.map((url, idx) => ({
      id: `screenshot-${idx}`,
      type: 'screenshot' as const,
      title: `Кадр ${idx + 1}`,
      url,
      thumb: url,
    })),
  ]

  const isUnreleased = isUnreleasedAnime(anime)
  const shikiScore = anime.score ? Number(anime.score).toFixed(2) : '—'
  const firstTrailer = (anime.video || []).find((v) => v && v.url)

  // Direct External Links
  const extLinks = anime.external_links || []
  const shikiUrl = (
    anime.shikimori_url || `https://shikimori.io/animes/${anime.id}`
  ).replace('shikimori.one', 'shikimori.io')
  const kpDirect = extLinks.find((l) => l.kind === 'kinopoisk')?.url
  const kpUrl =
    kpDirect ||
    `https://www.kinopoisk.ru/index.php?kp_query=${encodeURIComponent(title)}`
  const malDirect = extLinks.find((l) => l.kind === 'myanimelist')?.url
  const malUrl = malDirect || `https://myanimelist.net/anime/${anime.id}`
  const crDirect = extLinks.find((l) => l.kind === 'crunchyroll')?.url
  const officialSite = extLinks.find((l) => l.kind === 'official_site')?.url
  const hasHostname = (url: string, targetHost: string): boolean => {
    try {
      const host = new URL(url).hostname.toLowerCase()
      return host === targetHost || host.endsWith(`.${targetHost}`)
    } catch {
      return false
    }
  }
  const ruWiki = extLinks.find(
    (l) => l.kind === 'wikipedia' && hasHostname(l.url, 'ru.wikipedia.org')
  )?.url
  const enWiki = extLinks.find(
    (l) => l.kind === 'wikipedia' && hasHostname(l.url, 'en.wikipedia.org')
  )?.url
  const wikiUrl =
    ruWiki || enWiki || extLinks.find((l) => l.kind === 'wikipedia')?.url
  const aniDbDirect = extLinks.find((l) => l.kind === 'anime_db')?.url
  const ytUrl = `https://www.youtube.com/results?search_query=${encodeURIComponent(title + ' трейлер')}`

  return (
    <div
      className={mini ? 'modal-shell mx-docked' : 'modal-shell'}
      role={mini ? 'region' : 'dialog'}
      aria-modal={!mini}
      aria-labelledby="anime-modal-title"
      style={{
        position: 'fixed',
        top: 'var(--header-height, 56px)',
        left: 0,
        right: 0,
        bottom: 0,
        width: '100%',
        height: 'calc(100dvh - var(--header-height, 56px))',
        zIndex: 1000,
        background: 'var(--modal-bg)',
        backdropFilter: 'blur(28px)',
        display: 'flex',
        flexDirection: 'column',
        overflow: 'hidden',
      }}
    >
      {/* Floating Close Button */}
      <button
        onClick={onClose}
        className="modal-close-floating"
        aria-label="Закрыть модальное окно аниме"
        title="Закрыть (Esc)"
        style={{
          position: 'absolute',
          top: 14,
          right: 20,
          width: 44,
          height: 44,
          borderRadius: '50%',
          background: 'var(--subtle-bg)',
          border: '1px solid var(--border-subtle)',
          color: 'var(--text-muted)',
          display: 'flex',
          alignItems: 'center',
          justifyContent: 'center',
          cursor: 'pointer',
          zIndex: 10,
          transition:
            'background-color 0.16s ease, border-color 0.16s ease, color 0.16s ease, opacity 0.16s ease',
        }}
        onMouseEnter={(e) => {
          e.currentTarget.style.color = 'var(--text-primary)'
          e.currentTarget.style.background = 'var(--subtle-hover-bg)'
          e.currentTarget.style.opacity = '0.92'
        }}
        onMouseLeave={(e) => {
          e.currentTarget.style.color = 'var(--text-muted)'
          e.currentTarget.style.background = 'var(--subtle-bg)'
          e.currentTarget.style.transform = 'none'
        }}
      >
        <i className="ti ti-x" style={{ fontSize: 18 }} />
      </button>

      {/* Top scroll vignette */}
      <div
        ref={topVignetteRef}
        style={{
          position: 'absolute',
          top: 0,
          left: 0,
          right: 0,
          height: 36,
          background:
            'linear-gradient(to bottom, var(--modal-bg) 0%, transparent 100%)',
          pointerEvents: 'none',
          zIndex: 5,
          opacity: 0,
          transition: 'opacity 0.2s ease',
        }}
      />

      {/* ════════════ UNIFIED SCROLL CONTAINER (FULL AREA) ════════════ */}
      <div
        ref={scrollRef}
        onScroll={handleScroll}
        className="modal-unified-scroll"
        style={{
          flex: 1,
          overflowY: 'auto',
          overflowX: 'hidden',
        }}
      >
        {(artwork?.backdrop_image || artwork?.banner_image) && (
          <div className="mx-anime-hero-backdrop" aria-hidden="true">
            <img
              src={artwork.backdrop_image || artwork.banner_image}
              alt=""
              className={`mx-anime-hero-backdrop-img ${backdropLoaded ? 'is-loaded' : ''}`}
              loading="eager"
              decoding="async"
              fetchPriority="high"
              referrerPolicy="no-referrer"
              onLoad={() => setBackdropLoaded(true)}
            />
            <div className="mx-anime-hero-backdrop-fade" />
            {artwork.clearlogo && (
              <img
                src={artwork.clearlogo}
                alt={title}
                className={`mx-anime-hero-clearlogo ${logoLoaded ? 'is-loaded' : ''}`}
                loading="eager"
                decoding="async"
                fetchPriority="high"
                referrerPolicy="no-referrer"
                onLoad={() => setLogoLoaded(true)}
              />
            )}
          </div>
        )}
        <div className="modal-columns-layout">
          {/* ════════════ LEFT COLUMN (COMPACT SIDEBAR) ════════════ */}
          <div
            className="modal-sidebar"
            style={{
              width: 'var(--anime-sidebar-width, 310px)',
              flexShrink: 0,
              display: 'flex',
              flexDirection: 'column',
              gap: 12,
            }}
          >
            <div
              className="sidebar-header-row"
              style={{ display: 'flex', flexDirection: 'column', gap: 14 }}
            >
              {/* Poster with Zoom Trigger */}
              <div
                className="sidebar-poster-box reveal-on-scroll stagger-1"
                onClick={() => setLightbox(0)}
                role="button"
                tabIndex={0}
                onKeyDown={(e) => {
                  if (e.key === 'Enter' || e.key === ' ') {
                    e.preventDefault()
                    setLightbox(0)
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
                    !anime.image ||
                    /missing_(?:original|preview)/i.test(anime.image)
                      ? `/api/poster_fallback/anime/${anime.id}`
                      : anime.image
                  }
                  alt={title}
                  loading="eager"
                  decoding="async"
                  fetchPriority="high"
                  onError={(e) => {
                    const fb = `/api/poster_fallback/anime/${anime.id}`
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
                    background: 'rgba(10, 5, 20, 0.78)',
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
                className="reveal-on-scroll stagger-2"
                style={{
                  display: 'flex',
                  alignItems: 'center',
                  flexWrap: 'wrap',
                  gap: 7,
                  padding: '2px 0',
                }}
              >
                {/* Combined Shikimori + MyAnimeList Badge (single shared score) */}
                {(() => {
                  const combinedScore =
                    shikiScore && shikiScore !== '—'
                      ? shikiScore
                      : externalScores?.mal
                        ? externalScores.mal.toFixed(2)
                        : '—'
                  return (
                    <div
                      className="reveal-pop stagger-1"
                      style={{
                        flex: 1.6,
                        display: 'flex',
                        alignItems: 'center',
                        justifyContent: 'center',
                        gap: 6,
                        padding: '5px 10px',
                        borderRadius: 8,
                        background: '#ffffff',
                        color: '#111827',
                        boxShadow: '0 2px 8px rgba(0,0,0,0.28)',
                        transition: 'transform 0.15s ease',
                      }}
                      onMouseEnter={(e) =>
                        (e.currentTarget.style.transform = 'translateY(-1px)')
                      }
                      onMouseLeave={(e) =>
                        (e.currentTarget.style.transform = 'none')
                      }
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
                        <ShikimoriIcon size={16} color="#111827" />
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
                          malUrl &&
                          window.open(malUrl, '_blank', 'noopener,noreferrer')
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
                          color: '#111827',
                          fontSize: 13,
                          fontWeight: 700,
                          fontVariantNumeric: 'tabular-nums',
                          cursor: 'pointer',
                        }}
                      >
                        {combinedScore}
                      </button>
                    </div>
                  )
                })()}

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
                    display: 'flex',
                    alignItems: 'center',
                    justifyContent: 'center',
                    gap: 5,
                    padding: '5px 8px',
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
                  onMouseLeave={(e) =>
                    (e.currentTarget.style.transform = 'none')
                  }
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
                className="sidebar-actions-col reveal-on-scroll stagger-3"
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
                    onClick={() => {
                      setPlayerOpen(true)
                      setIsPlaying(true)
                      document
                        .querySelector<HTMLVideoElement>(
                          '#player-section .sp-video'
                        )
                        ?.play()
                        ?.catch(() => {})
                      setFocusPlayer(true)
                    }}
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
                    onMouseEnter={(e) =>
                      (e.currentTarget.style.opacity = '0.9')
                    }
                    onMouseLeave={(e) => (e.currentTarget.style.opacity = '1')}
                  >
                    <i
                      className="ti ti-player-play-filled"
                      style={{ fontSize: 16 }}
                    />
                    <span>Смотреть онлайн</span>
                  </button>
                )}

                {firstTrailer && (
                  <a
                    href={firstTrailer.url}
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

            {/* ── My List Tracker Subcomponent (Compact by default) ── */}
            <AnimeListTracker
              userStatus={userStatus}
              setUserStatus={setUserStatus}
              userEpisode={userEpisode}
              setUserEpisode={setUserEpisode}
              totalEpisodes={totalEpisodes}
              userRating={userRating}
              setUserRating={setUserRating}
              hoverRating={hoverRating}
              setHoverRating={setHoverRating}
              userNote={userNote}
              setUserNote={setUserNote}
              savedSuccess={savedSuccess}
              onSaveRate={handleSaveRate}
              onDeleteRate={handleDeleteRate}
            />

            {/* ── Compact External Links (НА ДРУГИХ САЙТАХ) ── */}
            <div
              className="reveal-on-scroll"
              style={{
                background: 'var(--card-bg)',
                border: '1px solid var(--card-border)',
                borderRadius: 16,
                padding: '12px 14px',
                display: 'flex',
                flexDirection: 'column',
                gap: 8,
              }}
            >
              <div
                style={{
                  color: '#9ca3af',
                  fontWeight: 600,
                  fontSize: 11.5,
                  letterSpacing: '0.04em',
                }}
              >
                НА ДРУГИХ САЙТАХ
              </div>
              <div className="mx-ext-links-chips">
                {(() => {
                  const seen = new Set<string>()
                  return [
                    officialSite
                      ? {
                          id: 'official',
                          name: 'Оф. сайт',
                          url: officialSite,
                        }
                      : null,
                    wikiUrl
                      ? { id: 'wiki', name: 'Википедия', url: wikiUrl }
                      : null,
                    aniDbDirect
                      ? { id: 'anidb', name: 'AniDB', url: aniDbDirect }
                      : null,
                    {
                      id: 'cr',
                      name: 'Crunchyroll',
                      url:
                        crDirect ||
                        `https://www.crunchyroll.com/search?q=${encodeURIComponent(anime.name || title)}`,
                    },
                    { id: 'yt', name: 'YouTube', url: ytUrl },
                  ].filter(
                    (
                      link
                    ): link is { id: string; name: string; url: string } => {
                      if (!link || !link.url) return false
                      const key = `${link.id}:${link.url}`
                      if (seen.has(key)) return false
                      seen.add(key)
                      return true
                    }
                  )
                })().map((link) => (
                  <a
                    key={link.id}
                    href={link.url}
                    target="_blank"
                    rel="noreferrer"
                    className="mx-ext-link-chip"
                  >
                    <ExternalSiteIcon name={link.name} />
                    <span>{link.name}</span>
                  </a>
                ))}
              </div>
            </div>
          </div>

          {/* ════════════ RIGHT COLUMN (MAIN CONTENT AREA) ════════════ */}
          <div
            className="modal-main-content"
            style={{
              flex: 1,
              minWidth: 0,
              display: 'flex',
              flexDirection: 'column',
              gap: 16,
            }}
          >
            {/* ── Title Header + Compact Meta Strip ── */}
            <div className="header-spacer reveal-on-scroll stagger-1">
              <h1
                id="anime-modal-title"
                className="title-main"
                style={{
                  fontWeight: 600,
                  fontSize: 'clamp(20px, 3.6vw, 30px)',
                  lineHeight: 1.16,
                  margin: 0,
                }}
              >
                {title}
              </h1>
              {origTitle && (
                <div
                  style={{
                    color: 'var(--text-secondary)',
                    fontSize: 13.5,
                    marginTop: 4,
                    fontWeight: 500,
                  }}
                >
                  {origTitle}
                </div>
              )}
              <div className="mx-compact-meta-row">
                {anime.kind && (
                  <span className="mx-compact-meta-pill">
                    {formatKind(anime.kind)}
                  </span>
                )}
                {anime.status && (
                  <span className="mx-compact-meta-pill">
                    {formatStatus(anime.status)}
                  </span>
                )}
                {totalEpisodes > 0 && (
                  <span className="mx-compact-meta-pill">
                    {anime.episodes_aired &&
                    anime.episodes_aired < totalEpisodes
                      ? `${anime.episodes_aired}/${totalEpisodes} эп.`
                      : `${totalEpisodes} эп.`}
                  </span>
                )}
                {anime.aired_on && (
                  <span className="mx-compact-meta-pill">
                    {String(anime.aired_on).slice(0, 4)}
                  </span>
                )}
                {anime.rating && (
                  <span className="mx-compact-meta-pill">
                    {formatRating(anime.rating)}
                  </span>
                )}
                {anime.studios && anime.studios.length > 0 && (
                  <span className="mx-compact-meta-pill is-accent">
                    {anime.studios[0]}
                  </span>
                )}
              </div>
            </div>

            {/* ── Video Player (ShikiPlayer HLS + all dubs/mirrors) ── */}
            {!isUnreleased && (
              <div {...playback} className="mx-player-host">
                {onMini && playerOpen && (
                  <div className="mx-dock-tools">
                    <button className="mx-action" onClick={() => onMini(!mini)}>
                      {mini ? 'Развернуть' : 'Мини-плеер'}
                    </button>
                    {mini && (
                      <button
                        className="mx-action"
                        onClick={onClose}
                        aria-label="Закрыть мини-плеер"
                      >
                        ×
                      </button>
                    )}
                  </div>
                )}
                <AnimePlayer
                  animeId={animeId}
                  playerOpen={playerOpen}
                  setPlayerOpen={setPlayerOpen}
                  selectedEpisode={selectedEpisode}
                  onEpisodeChange={(ep) => {
                    handleEpisodeChange(ep)
                    setFocusPlayer(true)
                  }}
                  totalEpisodes={totalEpisodes}
                  episodesAired={anime?.episodes_aired}
                  nextEpisodeAt={anime?.next_episode_at}
                  episodeOptions={episodeOptions}
                  selectedDub={selectedDub}
                  onDubChange={handleDubChange}
                  dubGroups={dubGroups}
                  selectedSource={selectedSource}
                  setSelectedSource={setSelectedSource}
                  sourceOptions={sourceOptions}
                  activeHlsEpisode={activeHlsEpisode}
                  activeEpisodeMeta={activeEpisodeMeta}
                  hlsEpisodes={hlsEpisodes}
                  hlsTorrents={hlsTorrents}
                  iframeSrc={iframeSrc}
                  loadingStream={loadingStream}
                  isPlaying={isPlaying}
                  setIsPlaying={setIsPlaying}
                  animeTitle={title}
                  animePoster={anime.image}
                  animeOriginalName={
                    Number(anime.id) === Number(animeId) ? anime.name || '' : ''
                  }
                  shikiUrl={shikiUrl}
                  onEpisodeWatched={handleEpisodeWatched}
                />
              </div>
            )}

            {/* ── Section Tabs (Compact Navigation) ── */}
            <div
              className="mx-detail-tabs"
              role="tablist"
              aria-label="Разделы карточки аниме"
            >
              {(
                [
                  { id: 'overview', label: 'Обзор', icon: 'ti-info-circle' },
                  anime.characters && anime.characters.length > 0
                    ? {
                        id: 'characters',
                        label: 'Персонажи',
                        icon: 'ti-users',
                        count: anime.characters.length,
                      }
                    : null,
                  {
                    id: 'screenshots',
                    label: 'Кадры',
                    icon: 'ti-photo',
                    count:
                      effectiveScreenshots.length > 0
                        ? effectiveScreenshots.length
                        : undefined,
                  },
                  anime.related && anime.related.length > 0
                    ? {
                        id: 'related',
                        label: 'Связанное',
                        icon: 'ti-git-fork',
                        count: anime.related.length,
                      }
                    : null,
                  { id: 'more', label: 'Прочее', icon: 'ti-sparkles' },
                ] as ({
                  id: AnimeDetailTab
                  label: string
                  icon: string
                  count?: number
                } | null)[]
              )
                .filter(
                  (
                    t
                  ): t is {
                    id: AnimeDetailTab
                    label: string
                    icon: string
                    count?: number
                  } => Boolean(t)
                )
                .map((tab) => (
                  <button
                    key={tab.id}
                    type="button"
                    role="tab"
                    aria-selected={activeTab === tab.id}
                    className={`mx-detail-tab ${activeTab === tab.id ? 'active' : ''}`}
                    onClick={() => setActiveTab(tab.id)}
                  >
                    <i className={`ti ${tab.icon}`} />
                    <span>{tab.label}</span>
                    {tab.count !== undefined && (
                      <span className="mx-detail-tab-count">{tab.count}</span>
                    )}
                  </button>
                ))}
            </div>

            {/* ── Active Tab Content ── */}
            {activeTab === 'overview' && (
              <div
                className="mx-detail-tab-panel"
                style={{ display: 'flex', flexDirection: 'column', gap: 16 }}
              >
                <AnimeInfoDetails anime={anime} />
                <AnimeCommentsSection
                  animeId={animeId}
                  isAuthorized={Boolean(authorized)}
                />
              </div>
            )}

            {activeTab === 'characters' && (
              <div className="mx-detail-tab-panel">
                <AnimeCharacters characters={anime.characters} />
              </div>
            )}

            {activeTab === 'screenshots' && (
              <div className="mx-detail-tab-panel">
                <AnimeScreenshotsGallery
                  screenshots={effectiveScreenshots}
                  loading={fallbackShotsLoading}
                  fallbackActive={Boolean(fallbackScreenshots?.length)}
                  onScreenshotsBroken={() => {
                    void loadFallbackScreenshots()
                  }}
                  onOpenLightbox={setLightbox}
                />
              </div>
            )}

            {activeTab === 'related' && (
              <div className="mx-detail-tab-panel">
                <AnimeRelatedTimeline
                  related={anime.related}
                  onOpenAnime={openAnime}
                  onOpenManga={openManga}
                />
              </div>
            )}

            {activeTab === 'more' && (
              <div
                className="mx-detail-tab-panel"
                style={{ display: 'flex', flexDirection: 'column', gap: 14 }}
              >
                <AnimeThemesSection
                  animeId={animeId}
                  animeName={
                    Number(anime.id) === Number(animeId) ? anime.name || '' : ''
                  }
                  onOpenAnime={openAnime}
                />
                <AnimeEnrichBlocks
                  animeId={animeId}
                  animeName={
                    Number(anime.id) === Number(animeId) ? anime.name || '' : ''
                  }
                  animeKind={anime.kind || ''}
                  animeSource={anime.source || ''}
                  related={anime.related}
                  onOpenAnime={openAnime}
                  onOpenManga={openManga}
                />
              </div>
            )}
          </div>
        </div>
        {footer}
      </div>

      {/* Bottom scroll vignette */}
      <div
        ref={bottomVignetteRef}
        style={{
          position: 'absolute',
          bottom: 0,
          left: 0,
          right: 0,
          height: 36,
          background:
            'linear-gradient(to top, var(--modal-bg) 0%, transparent 100%)',
          pointerEvents: 'none',
          zIndex: 5,
          opacity: 0,
          transition: 'opacity 0.2s ease',
        }}
      />

      {/* ── Fullscreen Lightbox Modal (Poster / Screenshots) ── */}
      {lightbox !== null && (
        <AnimeLightbox
          index={lightbox}
          items={galleryItems}
          animeTitle={title}
          onChangeIndex={setLightbox}
          onClose={() => setLightbox(null)}
        />
      )}
    </div>
  )
}
