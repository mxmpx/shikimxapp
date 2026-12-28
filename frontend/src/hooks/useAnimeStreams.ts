import { bestSource, sourceScore } from '../utils/sourceHealth'
import { useCallback, useEffect, useMemo, useRef, useState } from 'react'
import { AnimeDetail, AnicliStreamData } from '../types/anime'
import {
  AniLibertyTorrent,
  AnimeEpisodeMeta,
  fetchAnimeEpisodesMeta,
  fetchAnimeHlsStreams,
  fetchAnimeStreams,
  HlsEpisode,
} from '../api/client'
import { MxSelectGroup, MxSelectOption } from '../components/MxSelect'
import {
  getLastGlobalDub,
  getPreferredDub,
  savePreferredDub,
} from '../utils/playerPreferences'

export function isUnreleasedAnime(anime?: AnimeDetail | null): boolean {
  if (!anime) return false
  const st = String(anime.status || '')
    .trim()
    .toLowerCase()
  if (
    st === 'анонс' ||
    st === 'anons' ||
    st === 'not_yet_aired' ||
    st === 'not_yet_released'
  ) {
    return true
  }
  const airedEps = Number(anime.episodes_aired || 0)
  if (airedEps <= 0 && anime.aired_on) {
    const parsed = Date.parse(String(anime.aired_on))
    if (!Number.isNaN(parsed) && parsed > Date.now() + 86400_000) {
      return true
    }
  }
  return false
}

export function isMultiEpisodeStreamUrl(url?: string): boolean {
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
  episodes:
    | Record<
        string,
        Record<
          string,
          { player: string; url: string; quality?: string; source?: string }[]
        >
      >
    | undefined,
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

function pickPreferredDub(animeId: number, dubNames: string[]): string {
  if (dubNames.length === 0) return ''
  const perAnime = getPreferredDub(animeId)
  if (perAnime && dubNames.includes(perAnime)) return perAnime
  const lastGlobal = getLastGlobalDub()
  if (lastGlobal && dubNames.includes(lastGlobal)) return lastGlobal
  const priority = [
    'AniLibria',
    'StudioBand',
    'Dream Cast',
    'AniDUB',
    'Субтитры',
  ]
  for (const p of priority) {
    const match = dubNames.find((d) =>
      d.toLowerCase().includes(p.toLowerCase())
    )
    if (match) return match
  }
  return dubNames[0]
}

function isKodikSource(s: { player: string; url?: string }): boolean {
  return /kodik/i.test(s.player) || /kodik/i.test(s.url || '')
}

function orderSourcesWithKodikFirst<T extends { player: string; url?: string }>(
  items: T[]
): T[] {
  const hasKodik = items.some(isKodikSource)
  const hasAniLibriaCdn = items.some((s) => s.player === 'AniLibria CDN')
  if (!hasKodik || !hasAniLibriaCdn) return items
  return [
    ...items.filter(isKodikSource),
    ...items.filter((s) => !isKodikSource(s)),
  ]
}

export function useAnimeStreams(
  animeId: number,
  anime: AnimeDetail | null,
  userEpisode: number,
  resume?: import('../types/anime').ContinueWatchingItem
) {
  const [playerOpen, setPlayerOpen] = useState(true)
  const [hlsEpisodes, setHlsEpisodes] = useState<HlsEpisode[]>([])
  const [hlsTorrents, setHlsTorrents] = useState<AniLibertyTorrent[]>([])
  const [episodesMeta, setEpisodesMeta] = useState<
    Record<string, AnimeEpisodeMeta>
  >({})
  const [streamData, setStreamData] = useState<AnicliStreamData | null>(null)
  const [loadingStream, setLoadingStream] = useState(false)
  const [selectedEpisode, setSelectedEpisode] = useState(resume?.episode || 1)
  const [selectedDub, setSelectedDub] = useState('')
  const [selectedSource, setSelectedSourceState] = useState('')
  const manualSourceRef = useRef(false)
  const [isPlaying, setIsPlaying] = useState(!!resume)

  const setSelectedSource = useCallback((source: string) => {
    manualSourceRef.current = true
    setSelectedSourceState(source)
  }, [])

  // Reset and fetch streams whenever anime data arrives for animeId
  useEffect(() => {
    if (!anime || Number(anime.id) !== Number(animeId)) return
    let isMounted = true

    if (isUnreleasedAnime(anime)) {
      setLoadingStream(false)
      setHlsEpisodes([])
      setHlsTorrents([])
      setStreamData(null)
      setSelectedDub('')
      manualSourceRef.current = false
      setSelectedSourceState('')
      setIsPlaying(false)
      return () => {
        isMounted = false
      }
    }

    const initialEp =
      resume?.episode || Math.max(1, anime.user_rate?.episodes || 1)
    setSelectedEpisode(initialEp)
    setSelectedDub(resume?.translation || '')
    manualSourceRef.current = false
    setSelectedSourceState('')
    setLoadingStream(true)
    setHlsEpisodes([])
    setHlsTorrents([])
    setStreamData(null)

    let pending = 2
    const doneOne = () => {
      pending -= 1
      if (pending <= 0 && isMounted) setLoadingStream(false)
    }

    fetchAnimeHlsStreams(
      animeId,
      anime.russian || '',
      anime.name || '',
      anime.aired_on ? String(anime.aired_on).slice(0, 4) : '',
      anime.kind || '',
      anime.episodes || anime.episodes_aired || 0
    )
      .then((hlsData) => {
        if (!isMounted) return
        const eps = hlsData.episodes || []
        setHlsEpisodes(eps)
        setHlsTorrents(hlsData.torrents || [])
        if (eps.length > 0 && !resume) {
          setLoadingStream(false)
          const hasUserEp = eps.some((e) => e.ordinal === initialEp)
          setSelectedEpisode(hasUserEp ? initialEp : eps[0].ordinal)
        }
      })
      .catch(() => {})
      .finally(doneOne)

    fetchAnimeStreams(animeId, anime.russian || anime.name)
      .then((sData) => {
        if (!isMounted) return
        setStreamData(sData)
      })
      .catch(() => {})
      .finally(doneOne)

    return () => {
      isMounted = false
    }
  }, [animeId, anime?.id, resume])

  // Sync dub and source with user's remembered preference
  useEffect(() => {
    const hlsEp = hlsEpisodes.find((e) => e.ordinal === selectedEpisode) || null
    const baseDubs = getDubsForEpisode(streamData?.episodes, selectedEpisode)
    const mergedDubs: Record<
      string,
      { player: string; url: string; quality?: string; source?: string }[]
    > = {}
    if (hlsEp) {
      mergedDubs['AniLibria'] = orderSourcesWithKodikFirst([
        {
          player: 'AniLibria CDN',
          url: hlsEp.sources[0]?.url || '',
          quality: hlsEp.sources[0]?.label || '1080p',
          source: 'anilibria_hls',
        },
        ...(baseDubs['AniLibria'] || []),
      ])
    }
    for (const [dub, srcs] of Object.entries(baseDubs)) {
      if (dub === 'AniLibria' && hlsEp) continue
      mergedDubs[dub] = orderSourcesWithKodikFirst(srcs)
    }
    const dubNames = Object.keys(mergedDubs)
    if (dubNames.length === 0) return

    if (loadingStream && resume?.translation && !mergedDubs[resume.translation])
      return
    if (!selectedDub || !mergedDubs[selectedDub]) {
      const chosenDub = pickPreferredDub(animeId, dubNames)
      setSelectedDub(chosenDub)
      if (mergedDubs[chosenDub]?.length > 0) {
        setSelectedSourceState(bestSource(mergedDubs[chosenDub]))
      }
    } else {
      const srcs = mergedDubs[selectedDub] || []
      if (srcs.length > 0) {
        const currentMissing =
          !selectedSource || !srcs.some((s) => s.player === selectedSource)
        const kodikArrivedAfterHls =
          !manualSourceRef.current &&
          selectedSource === 'AniLibria CDN' &&
          srcs.some((s) => isKodikSource(s) && sourceScore(s.player) >= 0)
        if (currentMissing || kodikArrivedAfterHls) {
          setSelectedSourceState(bestSource(srcs))
        }
      }
    }
  }, [
    animeId,
    hlsEpisodes,
    streamData,
    selectedEpisode,
    selectedDub,
    selectedSource,
    loadingStream,
    resume,
  ])

  // Fetch episode titles, air dates, and filler/recap flags asynchronously (non-blocking)
  useEffect(() => {
    if (!animeId) return
    let active = true
    setEpisodesMeta({})
    fetchAnimeEpisodesMeta(animeId)
      .then((res) => {
        if (active && res && res.episodes) {
          setEpisodesMeta(res.episodes)
        }
      })
      .catch(() => {})
    return () => {
      active = false
    }
  }, [animeId])

  const totalEpisodes =
    anime?.episodes ||
    anime?.episodes_aired ||
    streamData?.total_episodes ||
    hlsEpisodes.length ||
    12

  const hlsByOrdinal = useMemo(
    () => new Map(hlsEpisodes.map((e) => [e.ordinal, e])),
    [hlsEpisodes]
  )
  const activeHlsEpisode = hlsByOrdinal.get(selectedEpisode) || null
  const activeEpisodeMeta = episodesMeta[String(selectedEpisode)] || null

  const episodeOptions: MxSelectOption[] = useMemo(
    () =>
      Array.from({ length: totalEpisodes }, (_, i) => i + 1).map((ep) => {
        const hlsEp = hlsByOrdinal.get(ep)
        const meta = episodesMeta[String(ep)]
        const hasStream = Boolean(hlsEp || streamData?.episodes?.[String(ep)])
        const epTitle = (hlsEp?.title || meta?.title || '').trim()
        const epDate = meta?.aired
          ? (() => {
              const parsed = Date.parse(meta.aired)
              return Number.isNaN(parsed)
                ? ''
                : new Date(parsed).toLocaleDateString('ru-RU', {
                    day: 'numeric',
                    month: 'short',
                    year: 'numeric',
                  })
            })()
          : ''
        const subParts: string[] = []
        if (ep === userEpisode) subParts.push('Текущая по списку')
        if (epTitle) subParts.push(epTitle)
        if (epDate) subParts.push(epDate)
        const sublabel =
          subParts.length > 0
            ? subParts.join(' · ')
            : hasStream
              ? 'Доступна для просмотра'
              : undefined

        const secondaryBadge = meta?.filler
          ? 'Филлер'
          : meta?.recap
            ? 'Рекап'
            : undefined
        const secondaryBadgeColor = meta?.filler
          ? ('amber' as const)
          : meta?.recap
            ? ('violet' as const)
            : undefined

        return {
          value: ep,
          label: `Серия ${ep}`,
          sublabel,
          badge:
            ep <= userEpisode
              ? '✓ Просмотрено'
              : hlsEp
                ? '● HLS'
                : hasStream
                  ? '● Онлайн'
                  : undefined,
          badgeColor:
            ep <= userEpisode ? ('green' as const) : ('accent' as const),
          secondaryBadge,
          secondaryBadgeColor,
        }
      }),
    [totalEpisodes, hlsByOrdinal, episodesMeta, streamData, userEpisode]
  )

  const currentEpDubs = useMemo(() => {
    const baseEpDubs = getDubsForEpisode(streamData?.episodes, selectedEpisode)
    const map: Record<
      string,
      { player: string; url: string; quality?: string; source?: string }[]
    > = {}
    if (activeHlsEpisode) {
      map['AniLibria'] = orderSourcesWithKodikFirst([
        {
          player: 'AniLibria CDN',
          url: activeHlsEpisode.sources[0]?.url || '',
          quality: activeHlsEpisode.sources[0]?.label || '1080p',
          source: 'anilibria_hls',
        },
        ...(baseEpDubs['AniLibria'] || []),
      ])
    }
    for (const [dub, srcs] of Object.entries(baseEpDubs)) {
      if (dub === 'AniLibria' && activeHlsEpisode) continue
      map[dub] = orderSourcesWithKodikFirst(srcs)
    }
    return map
  }, [streamData, selectedEpisode, activeHlsEpisode])

  const dubList = Object.keys(currentEpDubs)
  const dubGroups: MxSelectGroup[] = useMemo(
    () =>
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
                badge:
                  d === 'AniLibria' && activeHlsEpisode ? 'HLS' : undefined,
                badgeColor: 'accent' as const,
              })),
            },
          ]
        : [],
    [dubList, currentEpDubs, activeHlsEpisode]
  )

  const currentSources =
    currentEpDubs[selectedDub] ||
    (dubList.length > 0 ? currentEpDubs[dubList[0]] : []) ||
    []

  const sourceOptions: MxSelectOption[] = useMemo(
    () =>
      currentSources.map((s) => ({
        value: s.player,
        label:
          s.player +
          (sourceScore(s.player) < 0
            ? ' · сбои'
            : sourceScore(s.player) > 0
              ? ' · работает'
              : ''),
        sublabel: s.quality || undefined,
        badge: s.quality || undefined,
        badgeColor: 'accent' as const,
      })),
    [currentSources]
  )

  const handleDubChange = (newDub: string | number) => {
    const dubStr = String(newDub)
    setSelectedDub(dubStr)
    savePreferredDub(animeId, dubStr)
    manualSourceRef.current = false
    const sources = currentEpDubs[dubStr] || []
    if (sources.length > 0) {
      const hasSource = sources.some((s) => s.player === selectedSource)
      setSelectedSourceState(hasSource ? selectedSource : bestSource(sources))
    }
  }

  const handleEpisodeChange = (newEp: string | number) => {
    setSelectedEpisode(Number(newEp))
    setIsPlaying(true)
  }

  const activeStreamSource =
    currentSources.find((s) => s.player === selectedSource) || currentSources[0]
  const rawIframeSrc =
    activeStreamSource?.player === 'AniLibria CDN'
      ? ''
      : activeStreamSource?.url || ''

  const iframeSrc = useMemo(() => {
    if (!rawIframeSrc) return ''
    let url = rawIframeSrc
    if (url.includes('cdn-iframe')) {
      url = url
        .replace(/\/AnilibriaTV\//gi, '/AniLibria/')
        .replace(/([?&]dubbing=)AnilibriaTV/gi, '$1AniLibria')
      return url
    }
    if (isMultiEpisodeStreamUrl(url)) {
      if (/[?&]episode=\d+/i.test(url)) {
        url = url.replace(/([?&]episode=)\d+/i, `$1${selectedEpisode}`)
      } else {
        url += (url.includes('?') ? '&' : '?') + `episode=${selectedEpisode}`
      }
    }
    if (/kodik/i.test(url) && !/hide_selectors=/i.test(url)) {
      url += (url.includes('?') ? '&' : '?') + 'hide_selectors=true'
    }
    return url
  }, [rawIframeSrc, selectedEpisode])

  return {
    playerOpen,
    setPlayerOpen,
    hlsEpisodes,
    hlsTorrents,
    loadingStream,
    selectedEpisode,
    setSelectedEpisode,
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
  }
}
