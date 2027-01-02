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
import { AnimeCommentsSection } from './anime_modal/AnimeCommentsSection'
import { AnimeExternalLinksCard } from './anime_modal/AnimeExternalLinksCard'
import { AnimeListTracker } from './anime_modal/AnimeListTracker'
import { AnimePlayer } from './anime_modal/AnimePlayer'
import { AnimeInfoDetails } from './anime_modal/AnimeInfoDetails'
import { AnimeCharacters } from './anime_modal/AnimeCharacters'
import { AnimeEnrichBlocks } from './anime_modal/AnimeEnrichBlocks'
import { AnimeSidebarHeader } from './anime_modal/AnimeSidebarHeader'
import { AnimeThemesSection } from './anime_modal/AnimeThemesSection'
import { AnimeScreenshotsGallery } from './anime_modal/AnimeScreenshotsGallery'
import { normalizeReliableSrc } from './SafeImage'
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
    onSourceFailure,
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
        if (window.matchMedia('(max-width: 768px)').matches) {
          viewport
            .closest('.mx-player-host')
            ?.scrollIntoView({ block: 'start' })
        } else {
          viewport.scrollIntoView({ block: 'center' })
        }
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

  const dialogRef = useRef<HTMLDivElement>(null)
  React.useLayoutEffect(() => {
    const dialog = dialogRef.current
    if (mini || !dialog) return
    const previous = document.activeElement
    dialog.focus({ preventScroll: true })
    const trapTab = (event: KeyboardEvent) => {
      if (event.key !== 'Tab' || event.defaultPrevented) return
      const active = document.activeElement
      // A nested dialog or a portalled menu owns its keyboard navigation.
      if (
        !dialog.contains(active) ||
        active?.closest('[role="dialog"]') !== dialog
      )
        return
      const items = Array.from(
        dialog.querySelectorAll<HTMLElement>(
          'button, a[href], input, select, textarea, [tabindex], [contenteditable="true"], iframe, video[controls]'
        )
      ).filter(
        (el) =>
          el.tabIndex >= 0 &&
          !el.matches(':disabled') &&
          !el.closest('[inert], [aria-hidden="true"]') &&
          el.getClientRects().length &&
          getComputedStyle(el).visibility !== 'hidden'
      )
      const first = items[0]
      const last = items[items.length - 1]
      if (
        !first ||
        active === dialog ||
        (event.shiftKey ? active === first : active === last)
      ) {
        event.preventDefault()
        ;(event.shiftKey ? last : first)?.focus()
      }
    }
    dialog.addEventListener('keydown', trapTab)
    return () => {
      dialog.removeEventListener('keydown', trapTab)
      if (previous instanceof HTMLElement && previous.isConnected)
        previous.focus({ preventScroll: true })
    }
  }, [mini])

  const scrollRef = useRef<HTMLDivElement>(null)
  const backdropRef = useRef<HTMLDivElement>(null)

  const hasHeroBanner = Boolean(
    !mini && (artwork?.backdrop_image || artwork?.banner_image)
  )

  useEffect(() => {
    document.body.classList.toggle('has-hero-banner', hasHeroBanner)
    if (!hasHeroBanner) {
      document.body.classList.remove('hero-banner-scrolled')
    }
    if (backdropRef.current) backdropRef.current.style.opacity = '1'
    return () => {
      document.body.classList.remove('has-hero-banner', 'hero-banner-scrolled')
    }
  }, [hasHeroBanner, animeId])

  // Scroll handler for adaptive header and fixed hero fade
  const handleScroll = (e: React.UIEvent<HTMLDivElement>) => {
    const el = e.currentTarget
    const st = el.scrollTop
    if (hasHeroBanner) {
      document.body.classList.toggle('hero-banner-scrolled', st > 260)
      if (backdropRef.current) {
        const fade = Math.max(0, Math.min(1, 1 - (st - 60) / 340))
        backdropRef.current.style.opacity = String(fade)
      }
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
        ref={dialogRef}
        tabIndex={-1}
        className="modal-shell"
        role={mini ? 'region' : 'dialog'}
        aria-modal={!mini}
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
            top: 'calc(var(--header-height, 56px) + 14px)',
            left: 'max(var(--site-gutter, 32px), calc((100% - var(--site-max-width, 1400px)) / 2 + var(--site-gutter, 32px)))',
            width: 36,
            height: 36,
            borderRadius: 8,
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
          className={`modal-unified-scroll ${hasHeroBanner ? 'has-hero-backdrop' : 'has-floating-close'}`}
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
        ref={dialogRef}
        tabIndex={-1}
        className="modal-shell"
        role={mini ? 'region' : 'dialog'}
        aria-modal={!mini}
        aria-label="Ошибка загрузки аниме"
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
            style={{ fontSize: 48, color: 'var(--danger)', marginBottom: 12 }}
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
  const cachedPosterUrl = normalizeReliableSrc(anime.image || '')
  const galleryItems = [
    {
      id: 'poster',
      type: 'poster' as const,
      title: 'Обложка тайтла',
      url: cachedPosterUrl,
      thumb: cachedPosterUrl,
    },
    ...effectiveScreenshots.map((url, idx) => ({
      id: `screenshot-${idx}`,
      type: 'screenshot' as const,
      title: `Кадр ${idx + 1}`,
      url: normalizeReliableSrc(url),
      thumb: normalizeReliableSrc(
        url.replace(
          '/system/screenshots/original/',
          '/system/screenshots/x332/'
        )
      ),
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
      ref={dialogRef}
      tabIndex={-1}
      className={mini ? 'modal-shell mx-docked' : 'modal-shell'}
      role={mini ? 'region' : 'dialog'}
      aria-modal={!mini}
      aria-labelledby="anime-modal-title"
      style={{
        position: 'fixed',
        top: 0,
        left: 0,
        right: 0,
        bottom: 0,
        width: '100%',
        height: '100dvh',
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
          top: 'calc(var(--header-height, 56px) + 14px)',
          left: 'max(var(--site-gutter, 32px), calc((100% - var(--site-max-width, 1400px)) / 2 + var(--site-gutter, 32px)))',
          width: 36,
          height: 36,
          borderRadius: 8,
          background: 'rgba(17, 18, 23, 0.64)',
          backdropFilter: 'blur(12px)',
          border: '1px solid rgba(255, 255, 255, 0.12)',
          color: 'var(--text-secondary)',
          display: 'flex',
          alignItems: 'center',
          justifyContent: 'center',
          cursor: 'pointer',
          zIndex: 10,
          transition:
            'background-color 0.16s ease, border-color 0.16s ease, color 0.16s ease',
        }}
        onMouseEnter={(e) => {
          e.currentTarget.style.color = 'var(--text-primary)'
          e.currentTarget.style.background = 'rgba(255, 255, 255, 0.14)'
        }}
        onMouseLeave={(e) => {
          e.currentTarget.style.color = 'var(--text-secondary)'
          e.currentTarget.style.background = 'rgba(17, 18, 23, 0.64)'
        }}
      >
        <i className="ti ti-x" style={{ fontSize: 16 }} />
      </button>

      {/* ════════════ FIXED HERO BACKDROP (BEHIND SCROLL) ════════════ */}
      {(artwork?.backdrop_image || artwork?.banner_image) && (
        <div
          ref={backdropRef}
          className="mx-anime-hero-backdrop"
          aria-hidden="true"
        >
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
        </div>
      )}

      {/* ════════════ UNIFIED SCROLL CONTAINER (FULL AREA) ════════════ */}
      <div
        ref={scrollRef}
        onScroll={handleScroll}
        className={`modal-unified-scroll ${hasHeroBanner ? 'has-hero-backdrop' : 'has-floating-close'}`}
        style={{
          flex: 1,
          overflowY: 'auto',
          overflowX: 'hidden',
          position: 'relative',
          zIndex: 1,
        }}
      >
        {hasHeroBanner && artwork?.clearlogo && (
          <div className="mx-anime-hero-clearlogo-layer" aria-hidden="true">
            <img
              key={artwork.clearlogo}
              src={artwork.clearlogo}
              alt={title}
              className={`mx-anime-hero-clearlogo ${logoLoaded ? 'is-loaded' : ''}`}
              loading="eager"
              decoding="async"
              fetchPriority="high"
              referrerPolicy="no-referrer"
              onLoad={(e) => {
                const img = e.currentTarget
                const nw = img.naturalWidth || 0
                const nh = img.naturalHeight || 0
                if (nw <= 0 || nh <= 0) {
                  setLogoLoaded(true)
                  return
                }
                let ratio = nw / nh
                if (!img.dataset.trimmed) {
                  try {
                    const sampleScale = Math.min(1, 240 / Math.max(nw, nh))
                    const sw = Math.max(1, Math.round(nw * sampleScale))
                    const sh = Math.max(1, Math.round(nh * sampleScale))
                    const sc = document.createElement('canvas')
                    sc.width = sw
                    sc.height = sh
                    const sctx = sc.getContext('2d', {
                      willReadFrequently: true,
                    })
                    if (sctx) {
                      sctx.drawImage(img, 0, 0, sw, sh)
                      const data = sctx.getImageData(0, 0, sw, sh).data
                      let minX = sw
                      let minY = sh
                      let maxX = -1
                      let maxY = -1
                      for (let y = 0; y < sh; y++) {
                        for (let x = 0; x < sw; x++) {
                          if (data[(y * sw + x) * 4 + 3] > 20) {
                            if (x < minX) minX = x
                            if (x > maxX) maxX = x
                            if (y < minY) minY = y
                            if (y > maxY) maxY = y
                          }
                        }
                      }
                      if (maxX > minX && maxY > minY) {
                        const pad = 2
                        const sx = Math.max(
                          0,
                          Math.floor((minX - pad) / sampleScale)
                        )
                        const sy = Math.max(
                          0,
                          Math.floor((minY - pad) / sampleScale)
                        )
                        const ex = Math.min(
                          nw,
                          Math.ceil((maxX + 1 + pad) / sampleScale)
                        )
                        const ey = Math.min(
                          nh,
                          Math.ceil((maxY + 1 + pad) / sampleScale)
                        )
                        const tw = ex - sx
                        const th = ey - sy
                        if (
                          tw > 16 &&
                          th > 16 &&
                          (tw < nw * 0.9 || th < nh * 0.9)
                        ) {
                          const tc = document.createElement('canvas')
                          tc.width = tw
                          tc.height = th
                          const tctx = tc.getContext('2d')
                          if (tctx) {
                            tctx.drawImage(img, sx, sy, tw, th, 0, 0, tw, th)
                            img.dataset.trimmed = '1'
                            img.src = tc.toDataURL('image/png')
                            return
                          }
                        }
                        ratio = tw / th
                      }
                    }
                  } catch {
                    // Cross-origin fallback: use natural aspect ratio
                  }
                }
                const targetArea = 44000
                const parentHeight =
                  img.parentElement?.clientHeight || window.innerHeight * 0.68
                const safeMaxH = Math.min(
                  132,
                  Math.max(96, Math.floor(parentHeight - 300 - 56 - 16))
                )
                let w = Math.sqrt(targetArea * ratio)
                let h = w / ratio
                if (w > 420) {
                  w = 420
                  h = w / ratio
                } else if (w < 220) {
                  w = 220
                  h = w / ratio
                }
                if (h > safeMaxH) {
                  h = safeMaxH
                  w = h * ratio
                } else if (h < 80) {
                  h = 80
                  w = Math.min(440, h * ratio)
                }
                img.style.width = `${Math.round(w)}px`
                img.style.height = `${Math.round(h)}px`
                setLogoLoaded(true)
              }}
            />
          </div>
        )}
        <div className="modal-columns-layout mx-title-layout">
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
            <AnimeSidebarHeader
              animeId={animeId}
              title={title}
              image={anime.image}
              shikiScore={shikiScore}
              shikiUrl={shikiUrl}
              malUrl={malUrl}
              kpUrl={kpUrl}
              externalScores={externalScores}
              isUnreleased={isUnreleased}
              firstTrailerUrl={firstTrailer?.url}
              onOpenPosterLightbox={() => setLightbox(0)}
              onStartWatching={() => {
                setPlayerOpen(true)
                setIsPlaying(true)
                document
                  .querySelector<HTMLVideoElement>('#player-section .sp-video')
                  ?.play()
                  ?.catch(() => {})
                setFocusPlayer(true)
              }}
            />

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
            <AnimeExternalLinksCard
              animeName={anime.name}
              title={title}
              officialSite={officialSite}
              wikiUrl={wikiUrl}
              aniDbDirect={aniDbDirect}
              crDirect={crDirect}
              ytUrl={ytUrl}
            />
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
              <div
                style={{
                  display: 'flex',
                  flexWrap: 'wrap',
                  alignItems: 'center',
                  gap: '6px 12px',
                  marginTop: 6,
                }}
              >
                {origTitle && (
                  <span
                    style={{
                      color: 'var(--text-secondary)',
                      fontSize: 13.5,
                      fontWeight: 500,
                      lineHeight: 1.3,
                    }}
                  >
                    {origTitle}
                  </span>
                )}
                <div className="mx-compact-meta-row" style={{ marginTop: 0 }}>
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
            </div>

            {/* ── Video Player (ShikiPlayer HLS + all dubs/mirrors) ── */}
            {!isUnreleased && (
              <div {...playback} className="mx-player-host">
                {onMini && mini && (
                  <div className="mx-dock-tools">
                    <button
                      type="button"
                      className="mx-action"
                      onClick={() => onMini(false)}
                    >
                      Развернуть
                    </button>
                    <button
                      type="button"
                      className="mx-action"
                      onClick={onClose}
                      aria-label="Закрыть мини-плеер"
                    >
                      ×
                    </button>
                  </div>
                )}
                <AnimePlayer
                  animeId={animeId}
                  playerOpen={playerOpen}
                  setPlayerOpen={setPlayerOpen}
                  onEnterMini={onMini && !mini ? () => onMini(true) : undefined}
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
                  onSourceFailure={onSourceFailure}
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
