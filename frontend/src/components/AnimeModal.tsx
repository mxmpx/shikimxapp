import React, { useState, useEffect, useRef } from 'react'
import { createPortal } from 'react-dom'
import {
  AnimeDetail,
  AnimeCommunityData,
  AnicliStreamData,
} from '../types/anime'
import {
  fetchAnimeDetails,
  fetchAnimeCommunity,
  fetchAnimeStreams,
  fetchExternalScores,
  ExternalScoresData,
  updateUserRate,
  deleteUserRate,
  saveContinueWatching,
} from '../api/client'
import { MxSelectOption, MxSelectGroup } from './MxSelect'
import {
  ShikimoriIcon,
  WorldArtIcon,
  KinopoiskIcon,
  MalIcon,
  StarIcon,
  ExternalSiteIcon,
} from './AnimeModalIcons'
import { AnimeCommunitySection } from './anime_modal/AnimeCommunitySection'
import { AnimeListTracker } from './anime_modal/AnimeListTracker'
import { AnimePlayer } from './anime_modal/AnimePlayer'
import { AnimeInfoDetails } from './anime_modal/AnimeInfoDetails'
import { AnimeCharacters } from './anime_modal/AnimeCharacters'
import { AnimeScreenshotsGallery } from './anime_modal/AnimeScreenshotsGallery'
import { AnimeRelatedTimeline } from './anime_modal/AnimeRelatedTimeline'

// Only season/serial embed URLs can play arbitrary episodes via ?episode=N.
// Single-episode URLs like kodikplayer.com/seria/<id>/... are hardcoded to one episode
// and must never be reused as a fallback for another episode (e.g. ep 1180 showing ep 1).
function isMultiEpisodeStreamUrl(url?: string): boolean {
  if (!url) return false
  const lower = url.toLowerCase()
  if (lower.includes('/seria/')) return false
  return (
    lower.includes('/season/') ||
    lower.includes('/serial/') ||
    lower.includes('yummyani.me')
  )
}

function getDubsForEpisode(
  episodes: Record<
    string,
    Record<string, { player: string; url: string; quality?: string; source?: string }[]>
  > | undefined,
  epNum: number
): Record<
  string,
  { player: string; url: string; quality?: string; source?: string }[]
> {
  if (!episodes) return {}
  const epKey = String(epNum)
  if (episodes[epKey]) {
    return episodes[epKey]
  }
  // Exact episode is not in fetched map: only offer dubs that have a multi-episode (season/serial) player
  const fallback: Record<
    string,
    { player: string; url: string; quality?: string; source?: string }[]
  > = {}
  const firstKey = Object.keys(episodes)[0]
  const sample = firstKey ? episodes[firstKey] : undefined
  if (!sample) return fallback
  for (const [dub, sources] of Object.entries(sample)) {
    const multiSources = (sources || []).filter((s) =>
      isMultiEpisodeStreamUrl(s.url)
    )
    if (multiSources.length > 0) {
      fallback[dub] = multiSources
    }
  }
  return fallback
}

interface AnimeModalProps {
  animeId: number
  onClose: () => void
}

export function AnimeModal({ animeId, onClose }: AnimeModalProps) {
  const [anime, setAnime] = useState<AnimeDetail | null>(null)
  const [community, setCommunity] = useState<AnimeCommunityData | null>(null)
  const [externalScores, setExternalScores] =
    useState<ExternalScoresData | null>(null)
  const [loading, setLoading] = useState(true)
  const [error, setError] = useState<string | null>(null)

  // Player state
  const [playerOpen, setPlayerOpen] = useState(true)
  const [activePlayerType, setActivePlayerType] = useState<'anicli' | 'kodik'>(
    'anicli'
  )
  const [streamData, setStreamData] = useState<AnicliStreamData | null>(null)
  const [loadingStream, setLoadingStream] = useState(false)
  const [selectedEpisode, setSelectedEpisode] = useState(1)
  const [selectedDub, setSelectedDub] = useState('')
  const [selectedSource, setSelectedSource] = useState('')
  const [isPlaying, setIsPlaying] = useState(false)
  const [miniPlayerActive, setMiniPlayerActive] = useState(false)

  // User Rate state
  const [userStatus, setUserStatus] = useState('planned')
  const [userEpisode, setUserEpisode] = useState(0)
  const [userRating, setUserRating] = useState(0)
  const [hoverRating, setHoverRating] = useState(0)
  const [userNote, setUserNote] = useState('')
  const [savedSuccess, setSavedSuccess] = useState(false)

  // UI state
  const [lightbox, setLightbox] = useState<number | null>(null)

  const scrollRef = useRef<HTMLDivElement>(null)
  const topVignetteRef = useRef<HTMLDivElement>(null)
  const bottomVignetteRef = useRef<HTMLDivElement>(null)
  const touchStartRef = useRef<{ x: number; y: number } | null>(null)
  const activeThumbRef = useRef<HTMLButtonElement | null>(null)

  useEffect(() => {
    if (lightbox !== null && activeThumbRef.current) {
      activeThumbRef.current.scrollIntoView({
        behavior: 'smooth',
        block: 'nearest',
        inline: 'center',
      })
    }
  }, [lightbox])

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
  }, [lightbox, onClose])

  // Load Anime Data
  useEffect(() => {
    let isMounted = true
    setLoading(true)
    setError(null)

    fetchAnimeDetails(animeId)
      .then((data) => {
        if (!isMounted) return
        setAnime(data)
        if (data.user_rate) {
          setUserStatus(data.user_rate.status || 'planned')
          setUserEpisode(data.user_rate.episodes || 0)
          setUserRating(data.user_rate.score || 0)
          setUserNote(data.user_rate.text || '')
          setSelectedEpisode(Math.max(1, data.user_rate.episodes || 1))
        }
        setLoading(false)

        // Load external ratings (MAL, Kinopoisk, World-Art) asynchronously
        setExternalScores(null)
        fetchExternalScores(animeId)
          .then((scoresData) => {
            if (!isMounted) return
            setExternalScores(scoresData)
            if (
              scoresData.external_links &&
              scoresData.external_links.length > 0
            ) {
              setAnime((prev) =>
                prev && (!prev.external_links || prev.external_links.length === 0)
                  ? { ...prev, external_links: scoresData.external_links }
                  : prev
              )
            }
          })
          .catch(() => {})

        // Load community members & real Shikimori avatars
        fetchAnimeCommunity(animeId)
          .then((cData) => {
            if (!isMounted) return
            setCommunity(cData)
          })
          .catch(() => {})

        // Load stream sources for this anime
        setLoadingStream(true)
        fetchAnimeStreams(animeId, data.russian || data.name)
          .then((sData) => {
            if (!isMounted) return
            setStreamData(sData)
            const availableEpKeys = sData.episodes
              ? Object.keys(sData.episodes)
              : []
            const userEpKey = String(
              data.user_rate?.episodes
                ? Math.max(1, data.user_rate.episodes)
                : 1
            )
            let targetEpKey = userEpKey
            if (
              !sData.episodes?.[targetEpKey] &&
              !sData.episodes?.['1'] &&
              availableEpKeys.length > 0
            ) {
              const sortedKeys = availableEpKeys
                .map(Number)
                .filter((n) => !isNaN(n))
                .sort((a, b) => a - b)
              targetEpKey = String(sortedKeys[0] ?? availableEpKeys[0])
              setSelectedEpisode(Number(targetEpKey))
            }
            const epDubs =
              sData.episodes?.[targetEpKey] ||
              sData.episodes?.['1'] ||
              (availableEpKeys.length > 0
                ? sData.episodes?.[availableEpKeys[0]]
                : undefined)
            if (epDubs) {
              const dubNames = Object.keys(epDubs)
              if (dubNames.length > 0) {
                const firstDub = dubNames[0]
                setSelectedDub(firstDub)
                const sources = epDubs[firstDub] || []
                if (sources.length > 0) {
                  setSelectedSource(sources[0].player)
                }
              }
            }
          })
          .catch((err) =>
            console.log('Стримы не найдены или загружаются:', err)
          )
          .finally(() => {
            if (isMounted) setLoadingStream(false)
          })
      })
      .catch((err) => {
        if (isMounted) {
          setError(err.message)
          setLoading(false)
        }
      })

    return () => {
      isMounted = false
    }
  }, [animeId])

  // Auto-sync dub and player source when streamData or selectedEpisode updates
  // Uses exact episode dubs when available, or only multi-episode (season/serial) dubs otherwise
  useEffect(() => {
    if (!streamData?.episodes) return
    const epDubs = getDubsForEpisode(streamData.episodes, selectedEpisode)
    const dubNames = Object.keys(epDubs)
    if (dubNames.length === 0) {
      if (selectedDub) setSelectedDub('')
      if (selectedSource) setSelectedSource('')
      return
    }
    if (!selectedDub || !epDubs[selectedDub]) {
      const firstDub = dubNames[0]
      setSelectedDub(firstDub)
      const sources = epDubs[firstDub] || []
      if (sources.length > 0) {
        setSelectedSource(sources[0].player)
      }
    } else {
      const sources = epDubs[selectedDub] || []
      if (
        sources.length > 0 &&
        (!selectedSource || !sources.some((s) => s.player === selectedSource))
      ) {
        setSelectedSource(sources[0].player)
      }
    }
  }, [streamData, selectedEpisode, selectedDub, selectedSource])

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
  }, [loading, anime, playerOpen])

  // Save / Delete User Rate Handlers
  const handleSaveRate = async () => {
    try {
      const ok = await updateUserRate(
        animeId,
        userStatus,
        userEpisode,
        userRating,
        userNote,
        'Anime'
      )
      if (ok) {
        setSavedSuccess(true)
        setTimeout(() => setSavedSuccess(false), 3000)
      }
    } catch (err) {
      console.error('Ошибка сохранения:', err)
    }
  }

  const handleDeleteRate = async () => {
    try {
      const ok = await deleteUserRate(animeId, 'Anime', anime?.user_rate?.id)
      if (ok) {
        setUserStatus('planned')
        setUserEpisode(0)
        setUserRating(0)
        setUserNote('')
        setAnime((prev) => (prev ? { ...prev, user_rate: null } : prev))
      }
    } catch (err) {
      console.error('Ошибка удаления из списка:', err)
    }
  }

  // Persist "continue watching" progress
  useEffect(() => {
    if (!anime || !isPlaying) return
    const payload = {
      id: anime.id,
      title: anime.russian || anime.name,
      image: anime.image,
      episode: selectedEpisode,
      total_episodes: anime.episodes || 0,
      translation: selectedDub || selectedSource || '',
      updated_at: new Date().toISOString(),
    }
    saveContinueWatching(payload).catch(() => {})
  }, [anime, isPlaying, selectedEpisode, selectedDub, selectedSource])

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
        {/* Floating Close Button Placeholder */}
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

  const totalEpisodes =
    anime.episodes || anime.episodes_aired || streamData?.total_episodes || 12

  // Multi-aggregator player options
  const episodeOptions: MxSelectOption[] = Array.from(
    { length: totalEpisodes },
    (_, i) => i + 1
  ).map((ep) => {
    const epStr = String(ep)
    const hasStream = Boolean(streamData?.episodes?.[epStr])
    return {
      value: ep,
      label: `Серия ${ep}`,
      sublabel:
        ep === userEpisode
          ? 'Текущая по списку'
          : hasStream
            ? 'Доступна для просмотра'
            : undefined,
      badge:
        ep <= userEpisode
          ? '✓ Просмотрено'
          : hasStream
            ? '● Онлайн'
            : undefined,
      badgeColor: ep <= userEpisode ? ('green' as const) : ('accent' as const),
    }
  })

  const currentEpDubs = getDubsForEpisode(streamData?.episodes, selectedEpisode)
  const dubList = Object.keys(currentEpDubs)

  const dubGroups: MxSelectGroup[] =
    dubList.length > 0
      ? [
          {
            label: 'Озвучка / Субтитры',
            options: dubList.map((d) => ({
              value: d,
              label: d,
              sublabel: currentEpDubs[d]
                ? `${currentEpDubs[d].length} ист.`
                : undefined,
            })),
          },
        ]
      : []

  const currentSources =
    currentEpDubs[selectedDub] ||
    (dubList.length > 0 ? currentEpDubs[dubList[0]] : []) ||
    []
  const sourceOptions: MxSelectOption[] = currentSources.map((s) => ({
    value: s.player,
    label: s.player,
    sublabel: s.quality || undefined,
    badge: s.quality || undefined,
    badgeColor: 'accent' as const,
  }))

  const handleDubChange = (newDub: string | number) => {
    const dubStr = String(newDub)
    setSelectedDub(dubStr)
    const sources = currentEpDubs[dubStr] || []
    if (sources.length > 0) {
      const hasSource = sources.some((s) => s.player === selectedSource)
      setSelectedSource(hasSource ? selectedSource : sources[0].player)
    }
  }

  const handleEpisodeChange = (newEp: string | number) => {
    const epNum = Number(newEp)
    setSelectedEpisode(epNum)
    setIsPlaying(true)
    if (streamData?.episodes) {
      const epDubs = getDubsForEpisode(streamData.episodes, epNum)
      const dubNames = Object.keys(epDubs)
      if (dubNames.length > 0) {
        const targetDub = epDubs[selectedDub] ? selectedDub : dubNames[0]
        setSelectedDub(targetDub)
        const srcs = epDubs[targetDub] || []
        if (srcs.length > 0) {
          const hasSource = srcs.some((s) => s.player === selectedSource)
          setSelectedSource(hasSource ? selectedSource : srcs[0].player)
        }
      } else {
        setSelectedDub('')
        setSelectedSource('')
      }
    }
  }

  // Active stream iframe URL
  const activeStreamSource =
    currentSources.find((s) => s.player === selectedSource) || currentSources[0]

  const rawIframeSrc = activeStreamSource?.url || ''

  // Normalization for AnimeGo CDN and embed players voice priority
  const iframeSrc = (() => {
    if (!rawIframeSrc) return ''
    if (rawIframeSrc.includes('cdn-iframe')) {
      let fixed = rawIframeSrc
        .replace(/\/AnilibriaTV\//gi, '/AniLibria/')
        .replace(/([?&]dubbing=)AnilibriaTV/gi, '$1AniLibria')
      if (selectedDub) {
        const dubParam = selectedDub.toLowerCase().includes('anilibria')
          ? 'AniLibria'
          : selectedDub
        fixed = fixed
          .replace(
            /\/cdn-iframe\/([^/]+)\/[^/]+\//,
            `/cdn-iframe/$1/${encodeURIComponent(dubParam)}/`
          )
          .replace(/([?&]dubbing=)[^&]+/, `$1${encodeURIComponent(dubParam)}`)
        if (!fixed.includes('dubbing=')) {
          fixed +=
            (fixed.includes('?') ? '&' : '?') +
            `dubbing=${encodeURIComponent(dubParam)}`
        }
      }
      return fixed
    }
    // Keep episode query parameter synced only for multi-episode (season/serial) embeds
    if (isMultiEpisodeStreamUrl(rawIframeSrc)) {
      if (/[?&]episode=\d+/i.test(rawIframeSrc)) {
        return rawIframeSrc.replace(
          /([?&]episode=)\d+/i,
          `$1${selectedEpisode}`
        )
      }
      return (
        rawIframeSrc +
        (rawIframeSrc.includes('?') ? '&' : '?') +
        `episode=${selectedEpisode}`
      )
    }
    return rawIframeSrc
  })()

  // Fullscreen Gallery for Lightbox
  const galleryItems = [
    {
      id: 'poster',
      type: 'poster' as const,
      title: 'Обложка тайтла',
      url: anime.image,
      thumb: anime.image,
    },
    ...(anime.screenshots || []).map((url, idx) => ({
      id: `screenshot-${idx}`,
      type: 'screenshot' as const,
      title: `Кадр ${idx + 1}`,
      url,
      thumb: url,
    })),
  ]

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
  const waDirect = extLinks.find((l) => l.kind === 'world_art')?.url
  const waUrl =
    waDirect ||
    `https://yandex.ru/search/?text=${encodeURIComponent(`site:world-art.ru ${title}`)}`
  const crDirect = extLinks.find((l) => l.kind === 'crunchyroll')?.url
  const officialSite = extLinks.find((l) => l.kind === 'official_site')?.url
  const ruWiki = extLinks.find(
    (l) => l.kind === 'wikipedia' && l.url.includes('ru.wikipedia.org')
  )?.url
  const enWiki = extLinks.find(
    (l) => l.kind === 'wikipedia' && l.url.includes('en.wikipedia.org')
  )?.url
  const wikiUrl =
    ruWiki || enWiki || extLinks.find((l) => l.kind === 'wikipedia')?.url
  const aniDbDirect = extLinks.find((l) => l.kind === 'anime_db')?.url
  const ytUrl = `https://www.youtube.com/results?search_query=${encodeURIComponent(title + ' трейлер')}`

  return (
    <div
      className="modal-shell"
      role="dialog"
      aria-modal="true"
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
          transition: 'all 0.18s ease',
        }}
        onMouseEnter={(e) => {
          e.currentTarget.style.color = 'var(--text-primary)'
          e.currentTarget.style.background = 'var(--subtle-hover-bg)'
          e.currentTarget.style.transform = 'scale(1.05)'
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
        <div className="modal-columns-layout">
          {/* ════════════ LEFT COLUMN (330px SIDEBAR) ════════════ */}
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
                  src={anime.image}
                  alt={title}
                  loading="eager"
                  decoding="async"
                  fetchPriority="high"
                  style={{
                    width: '100%',
                    height: '100%',
                    objectFit: 'cover',
                    display: 'block',
                  }}
                />
                <div
                  style={{
                    position: 'absolute',
                    inset: 0,
                    background:
                      'linear-gradient(to top, rgba(0,0,0,0.88) 0%, rgba(0,0,0,0.2) 45%, transparent 70%)',
                    pointerEvents: 'none',
                  }}
                />
                <div
                  className="poster-zoom-btn"
                  style={{
                    position: 'absolute',
                    top: 10,
                    right: 10,
                    zIndex: 3,
                    padding: '6px 11px',
                    borderRadius: 999,
                    background: 'rgba(10, 5, 20, 0.78)',
                    backdropFilter: 'blur(14px)',
                    WebkitBackdropFilter: 'blur(14px)',
                    border: '1px solid rgba(255, 255, 255, 0.22)',
                    color: '#fff',
                    fontSize: 11,
                    fontWeight: 600,
                    display: 'flex',
                    alignItems: 'center',
                    gap: 6,
                    boxShadow: '0 4px 16px rgba(0,0,0,0.4)',
                  }}
                >
                  <i
                    className="ti ti-arrows-maximize"
                    style={{ fontSize: 13, color: 'var(--accent)' }}
                  />
                  <span>На весь экран</span>
                </div>
                {/* Score badge at poster bottom */}
                <div
                  className="poster-score-badge"
                  onClick={(e) => e.stopPropagation()}
                  style={{
                    position: 'absolute',
                    bottom: 10,
                    left: 10,
                    right: 10,
                    borderRadius: 12,
                    padding: '8px 12px',
                    background: 'rgba(10, 5, 20, 0.88)',
                    backdropFilter: 'blur(16px)',
                    border: '1px solid rgba(255, 215, 0, 0.4)',
                    display: 'flex',
                    alignItems: 'center',
                    justifyContent: 'space-between',
                    gap: 6,
                    whiteSpace: 'nowrap',
                    overflow: 'hidden',
                    boxShadow: '0 4px 16px rgba(0,0,0,0.4)',
                    cursor: 'default',
                  }}
                >
                  <div
                    style={{
                      display: 'flex',
                      alignItems: 'center',
                      gap: 5,
                      flexShrink: 0,
                    }}
                  >
                    <StarIcon filled={true} size={16} />
                    <span
                      style={{
                        color: '#ffd700',
                        fontWeight: 800,
                        fontSize: 16,
                        lineHeight: 1,
                      }}
                    >
                      {shikiScore}
                    </span>
                    <span
                      style={{ color: 'rgba(255,255,255,0.45)', fontSize: 12 }}
                    >
                      / 10
                    </span>
                  </div>
                  <div
                    className="poster-score-source"
                    style={{
                      color: 'rgba(255,255,255,0.55)',
                      fontSize: 12,
                      fontWeight: 500,
                      flexShrink: 0,
                    }}
                  >
                    Shikimori
                  </div>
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
                {/* Shikimori Badge */}
                <div
                  className="reveal-pop stagger-1"
                  title={`Shikimori: ${shikiScore}`}
                  onClick={() => window.open(shikiUrl, '_blank')}
                  style={{
                    flex: 1.05,
                    display: 'flex',
                    alignItems: 'center',
                    justifyContent: 'center',
                    gap: 5,
                    padding: '5px 6px',
                    borderRadius: 8,
                    background: '#ffffff',
                    color: '#111827',
                    fontSize: 13,
                    fontWeight: 800,
                    cursor: 'pointer',
                    boxShadow: '0 2px 8px rgba(0,0,0,0.25)',
                    transition: 'transform 0.15s ease',
                  }}
                  onMouseEnter={(e) =>
                    (e.currentTarget.style.transform = 'translateY(-1px)')
                  }
                  onMouseLeave={(e) =>
                    (e.currentTarget.style.transform = 'none')
                  }
                >
                  <ShikimoriIcon size={16} color="#111827" />
                  <span>{shikiScore}</span>
                </div>

                {/* World Art Badge */}
                <div
                  className="reveal-pop stagger-2"
                  title={
                    externalScores?.wa
                      ? `World Art: ${externalScores.wa.toFixed(1)}`
                      : 'World Art'
                  }
                  onClick={() => waUrl && window.open(waUrl, '_blank')}
                  style={{
                    display: 'flex',
                    alignItems: 'center',
                    justifyContent: 'center',
                    gap: 5,
                    padding: '6px 10px',
                    borderRadius: 8,
                    background: '#851414',
                    color: '#ffffff',
                    fontSize: 13,
                    fontWeight: 800,
                    fontVariantNumeric: 'tabular-nums',
                    cursor: 'pointer',
                    boxShadow: '0 2px 8px rgba(133, 20, 20, 0.4)',
                    transition: 'transform 0.15s ease',
                  }}
                  onMouseEnter={(e) =>
                    (e.currentTarget.style.transform = 'translateY(-1px)')
                  }
                  onMouseLeave={(e) =>
                    (e.currentTarget.style.transform = 'none')
                  }
                >
                  <WorldArtIcon width={26} height={14} color="#ffffff" />
                  {externalScores?.wa ? (
                    <span>{externalScores.wa.toFixed(1)}</span>
                  ) : null}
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
                    flex: 1.05,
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
                      fontWeight: 800,
                      fontSize: externalScores?.kp ? 13 : 12,
                      color: '#ff7a00',
                      fontVariantNumeric: 'tabular-nums',
                    }}
                  >
                    {externalScores?.kp ? externalScores.kp.toFixed(1) : 'КП'}
                  </span>
                </div>

                {/* MyAnimeList Badge */}
                <div
                  className="reveal-pop stagger-4"
                  title={
                    externalScores?.mal
                      ? `MyAnimeList: ${externalScores.mal.toFixed(2)}`
                      : 'Открыть на MyAnimeList'
                  }
                  onClick={() =>
                    malUrl &&
                    window.open(malUrl, '_blank', 'noopener,noreferrer')
                  }
                  style={{
                    flex: 1.15,
                    display: 'flex',
                    alignItems: 'center',
                    justifyContent: 'center',
                    gap: 5,
                    padding: '5px 8px',
                    borderRadius: 8,
                    background: '#2e51a2',
                    color: '#ffffff',
                    fontSize: 13,
                    fontWeight: 800,
                    fontVariantNumeric: 'tabular-nums',
                    cursor: 'pointer',
                    boxShadow: '0 2px 8px rgba(46, 81, 162, 0.4)',
                    transition: 'transform 0.15s ease',
                  }}
                  onMouseEnter={(e) =>
                    (e.currentTarget.style.transform = 'translateY(-1px)')
                  }
                  onMouseLeave={(e) =>
                    (e.currentTarget.style.transform = 'none')
                  }
                >
                  <MalIcon width={26} height={12} color="#ffffff" />
                  {externalScores?.mal ? (
                    <span>{externalScores.mal.toFixed(2)}</span>
                  ) : null}
                </div>
              </div>

              {/* Watch Action Buttons */}
              <div
                className="sidebar-actions-col reveal-on-scroll stagger-3"
                style={{ display: 'flex', flexDirection: 'column', gap: 8 }}
              >
                <button
                  onClick={() => {
                    setPlayerOpen(true)
                    setIsPlaying(true)
                    document
                      .getElementById('player-section')
                      ?.scrollIntoView({ behavior: 'smooth', block: 'start' })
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
                  onMouseEnter={(e) => (e.currentTarget.style.opacity = '0.9')}
                  onMouseLeave={(e) => (e.currentTarget.style.opacity = '1')}
                >
                  <i
                    className="ti ti-player-play-filled"
                    style={{ fontSize: 16 }}
                  />
                  <span>Смотреть онлайн</span>
                </button>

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
                      transition: 'all 0.2s ease',
                    }}
                  >
                    <i
                      className="ti ti-movie"
                      style={{ fontSize: 16, color: 'var(--accent)' }}
                    />
                    <span>Смотреть трейлер</span>
                  </a>
                )}

                {anime.shikimori_url && (
                  <a
                    href={anime.shikimori_url}
                    target="_blank"
                    rel="noreferrer"
                    style={{
                      display: 'flex',
                      alignItems: 'center',
                      justifyContent: 'center',
                      gap: 6,
                      padding: '6px 0',
                      fontSize: 12,
                      color: 'var(--text-dim)',
                      textDecoration: 'none',
                      transition: 'color 0.2s ease',
                    }}
                  >
                    <i
                      className="ti ti-arrow-up-right"
                      style={{ fontSize: 13 }}
                    />
                    <span>Открыть на Shikimori</span>
                  </a>
                )}
              </div>
            </div>

            {/* ── My List Tracker Subcomponent ── */}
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

            {/* ── Friends & Community Avatars Subcomponent ── */}
            <div className="cv-auto-section">
              <AnimeCommunitySection community={community} />
            </div>

            {/* ── External Links (НА ДРУГИХ САЙТАХ) ── */}
            <div
              className="reveal-on-scroll"
              style={{
                background: 'var(--card-bg)',
                border: '1px solid var(--card-border)',
                borderRadius: 16,
                padding: '16px 14px',
                display: 'flex',
                flexDirection: 'column',
                gap: 10,
              }}
            >
              <div
                style={{
                  color: '#9ca3af',
                  fontWeight: 800,
                  fontSize: 12.5,
                  textTransform: 'uppercase',
                  letterSpacing: '0.04em',
                  marginBottom: 4,
                }}
              >
                НА ДРУГИХ САЙТАХ
              </div>
              <div style={{ display: 'flex', flexDirection: 'column', gap: 6 }}>
                {[
                  { id: 'shiki', name: 'Shikimori', url: shikiUrl },
                  { id: 'kp', name: 'КиноПоиск', url: kpUrl },
                  { id: 'mal', name: 'MyAnimeList', url: malUrl },
                  { id: 'wa', name: 'World Art', url: waUrl },
                  officialSite
                    ? {
                        id: 'official',
                        name: 'Официальный сайт',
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
                ]
                  .filter(
                    (link): link is { id: string; name: string; url: string } =>
                      Boolean(link && link.url)
                  )
                  .map((link) => (
                    <a
                      key={link.id}
                      href={link.url}
                      target="_blank"
                      rel="noreferrer"
                      className="reveal-item"
                      style={{
                        display: 'flex',
                        alignItems: 'center',
                        gap: 10,
                        padding: '5px 4px',
                        borderRadius: 8,
                        color: 'var(--text-primary)',
                        textDecoration: 'none',
                        fontSize: 12.5,
                        fontWeight: 600,
                        transition: 'all 0.15s ease',
                      }}
                      onMouseEnter={(e) => {
                        e.currentTarget.style.color = 'var(--accent)'
                        e.currentTarget.style.background =
                          'rgba(255,255,255,0.04)'
                      }}
                      onMouseLeave={(e) => {
                        e.currentTarget.style.color = 'var(--text-primary)'
                        e.currentTarget.style.background = 'transparent'
                      }}
                    >
                      <ExternalSiteIcon name={link.name} />
                      <span style={{ flex: 1 }}>{link.name}</span>
                      <i
                        className="ti ti-arrow-up-right"
                        style={{
                          fontSize: 11,
                          color: 'var(--text-dim)',
                          opacity: 0.6,
                        }}
                      />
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
              gap: 22,
            }}
          >
            {/* ── Title Header ── */}
            <div className="header-spacer reveal-on-scroll stagger-1">
              <h1
                id="anime-modal-title"
                className="title-main"
                style={{
                  fontWeight: 800,
                  fontSize: 'clamp(20px, 3.8vw, 32px)',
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
                    fontSize: 14,
                    marginTop: 4,
                    fontWeight: 500,
                  }}
                >
                  {origTitle}
                </div>
              )}
            </div>

            {/* ── Video Player & Streaming Subcomponent ── */}
            <AnimePlayer
              playerOpen={playerOpen}
              setPlayerOpen={setPlayerOpen}
              activePlayerType={activePlayerType}
              setActivePlayerType={setActivePlayerType}
              selectedEpisode={selectedEpisode}
              onEpisodeChange={handleEpisodeChange}
              totalEpisodes={totalEpisodes}
              episodeOptions={episodeOptions}
              selectedDub={selectedDub}
              onDubChange={handleDubChange}
              dubGroups={dubGroups}
              selectedSource={selectedSource}
              setSelectedSource={setSelectedSource}
              sourceOptions={sourceOptions}
              isPlaying={isPlaying}
              setIsPlaying={setIsPlaying}
              miniPlayerActive={miniPlayerActive}
              setMiniPlayerActive={setMiniPlayerActive}
              iframeSrc={iframeSrc}
              loadingStream={loadingStream}
              streamData={streamData}
              animeImage={anime.image}
              shikiUrl={shikiUrl}
            />

            {/* ── Specifications & Description Subcomponent ── */}
            <AnimeInfoDetails anime={anime} />

            {/* ── Characters & Seiyuu Subcomponent ── */}
            <div className="cv-auto-section">
              <AnimeCharacters characters={anime.characters} />
            </div>

            {/* ── Screenshots Gallery Subcomponent ── */}
            <div className="cv-auto-section">
              <AnimeScreenshotsGallery
                screenshots={anime.screenshots}
                onOpenLightbox={setLightbox}
              />
            </div>

            {/* ── Related / Franchise Timeline Subcomponent ── */}
            <div className="cv-auto-section">
              <AnimeRelatedTimeline related={anime.related} />
            </div>
          </div>
        </div>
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
      {lightbox !== null &&
        createPortal(
          (() => {
            const currentMedia = galleryItems[lightbox] || galleryItems[0]
            const isPoster = currentMedia.type === 'poster'

            return (
              <div
                className="lightbox-overlay"
                onClick={() => setLightbox(null)}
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
                  const dx =
                    e.changedTouches[0].clientX - touchStartRef.current.x
                  const dy =
                    e.changedTouches[0].clientY - touchStartRef.current.y
                  touchStartRef.current = null
                  // Swipe down to dismiss
                  if (dy > 70 && Math.abs(dx) < 60) {
                    setLightbox(null)
                    return
                  }
                  // Swipe left -> next
                  if (dx < -45 && lightbox < galleryItems.length - 1) {
                    setLightbox(lightbox + 1)
                  } else if (dx > 45 && lightbox > 0) {
                    setLightbox(lightbox - 1)
                  }
                }}
                style={{
                  position: 'fixed',
                  inset: 0,
                  zIndex: 999999,
                  background: 'rgba(5, 2, 10, 0.96)',
                  backdropFilter: 'blur(24px)',
                  WebkitBackdropFilter: 'blur(24px)',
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
                        fontWeight: 700,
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
                      {title}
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
                      onClick={() => setLightbox(null)}
                      aria-label="Закрыть полноэкранный просмотр"
                      style={{
                        width: 42,
                        height: 42,
                        borderRadius: '50%',
                        background: 'rgba(255,255,255,0.1)',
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

                {/* Media Image Container with flex center */}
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
                      boxShadow: isPoster
                        ? '0 0 100px rgba(var(--accent-rgb), 0.3), 0 30px 80px rgba(0,0,0,0.95)'
                        : '0 0 90px rgba(var(--accent-rgb), 0.2), 0 30px 70px rgba(0,0,0,0.9)',
                      transition: 'all 0.25s cubic-bezier(0.16, 1, 0.3, 1)',
                      display: 'block',
                    }}
                  />

                  {/* Prev button (desktop / large screens) */}
                  {lightbox > 0 && (
                    <button
                      type="button"
                      className="lightbox-nav-arrow"
                      onClick={(e) => {
                        e.stopPropagation()
                        setLightbox(lightbox - 1)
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

                  {/* Next button (desktop / large screens) */}
                  {lightbox < galleryItems.length - 1 && (
                    <button
                      type="button"
                      className="lightbox-nav-arrow"
                      onClick={(e) => {
                        e.stopPropagation()
                        setLightbox(lightbox + 1)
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
                      background: 'rgba(10, 5, 20, 0.75)',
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
                        : `Кадр ${lightbox} из ${galleryItems.length - 1}`}
                    </span>
                    <span style={{ color: 'rgba(255,255,255,0.35)' }}>•</span>
                    <span style={{ color: 'rgba(255,255,255,0.5)' }}>
                      Всего {galleryItems.length}
                    </span>
                  </div>

                  {/* Quick thumbnail switcher */}
                  <div
                    style={{
                      display: 'flex',
                      alignItems: 'center',
                      gap: 8,
                      padding: '5px 10px',
                      borderRadius: 14,
                      background: 'rgba(10, 5, 20, 0.75)',
                      backdropFilter: 'blur(16px)',
                      border: '1px solid rgba(255,255,255,0.14)',
                      maxWidth: 'min(92vw, 840px)',
                      overflowX: 'auto',
                      scrollbarWidth: 'none',
                      WebkitOverflowScrolling: 'touch',
                    }}
                  >
                    {galleryItems.map((item, idx) => {
                      const isActive = lightbox === idx
                      return (
                        <button
                          key={item.id}
                          ref={isActive ? activeThumbRef : null}
                          type="button"
                          onClick={() => setLightbox(idx)}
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
                            transition:
                              'opacity 0.15s ease, border-color 0.15s ease',
                            background: 'var(--bg-page)',
                            boxShadow: isActive
                              ? '0 2px 8px rgba(0, 0, 0, 0.5)'
                              : 'none',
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
              </div>
            )
          })(),
          document.body
        )}
    </div>
  )
}
