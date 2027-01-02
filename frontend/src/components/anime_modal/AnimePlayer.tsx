import { useStreamResolver } from '../../hooks/useStreamResolver'
import { useDocumentTitle } from '../../hooks/useDocumentTitle'
import { sourceResult, sourceScore } from '../../utils/sourceHealth'
import React, {
  Suspense,
  lazy,
  useCallback,
  useEffect,
  useRef,
  useState,
} from 'react'
import { MxSelect, MxSelectOption, MxSelectGroup } from '../MxSelect'
import {
  AniLibertyTorrent,
  AniSkipResponse,
  AniZipEpisode,
  AnimeEpisodeMeta,
  AnimeThemeSong,
  fetchAnimeEpisodesRich,
  fetchAnimeSkipTimes,
  fetchAnimeThemes,
  HlsEpisode,
} from '../../api/client'
import { matchThemeForEpisode } from '../../utils/themeMatch'
import { useDownloadManager } from '../../context/DownloadManagerContext'
import { useToast } from '../../context/ToastContext'

const ShikiPlayer = lazy(() =>
  import('./ShikiPlayer').then((m) => ({ default: m.ShikiPlayer }))
)

interface AnimePlayerProps {
  animeId: number
  playerOpen: boolean
  setPlayerOpen: (open: boolean) => void
  selectedEpisode: number
  onEpisodeChange: (ep: string | number) => void
  episodeOptions: MxSelectOption[]
  selectedDub: string
  onDubChange: (dub: string | number) => void
  dubGroups: MxSelectGroup[]
  selectedSource: string
  setSelectedSource: (source: string) => void
  sourceOptions: MxSelectOption[]
  activeHlsEpisode: HlsEpisode | null
  activeEpisodeMeta?: AnimeEpisodeMeta | null
  hlsEpisodes: HlsEpisode[]
  hlsTorrents?: AniLibertyTorrent[]
  iframeSrc: string
  loadingStream: boolean
  isPlaying: boolean
  setIsPlaying: (playing: boolean) => void
  totalEpisodes: number
  episodesAired?: number
  nextEpisodeAt?: string | null
  animeTitle: string
  animePoster?: string
  animeOriginalName?: string
  shikiUrl: string
  onEpisodeWatched?: (episodeOrdinal: number) => void
  onEnterMini?: () => void
}

export function AnimePlayer({
  animeId,
  playerOpen,
  setPlayerOpen,
  selectedEpisode,
  onEpisodeChange,
  episodeOptions,
  selectedDub,
  onDubChange,
  dubGroups,
  selectedSource,
  setSelectedSource,
  sourceOptions,
  activeHlsEpisode,
  activeEpisodeMeta = null,
  hlsEpisodes,
  hlsTorrents = [],
  iframeSrc,
  loadingStream,
  isPlaying,
  setIsPlaying,
  totalEpisodes,
  episodesAired,
  nextEpisodeAt,
  animeTitle,
  animePoster = '',
  animeOriginalName = '',
  shikiUrl,
  onEpisodeWatched,
  onEnterMini,
}: AnimePlayerProps) {
  const isAniLibriaCdn =
    selectedSource === 'AniLibria CDN' && Boolean(activeHlsEpisode)
  useDocumentTitle(
    playerOpen && animeTitle
      ? `Серия ${selectedEpisode} · ${animeTitle}`
      : null,
    45
  )
  const { resolvedSources, resolving } = useStreamResolver(
    isAniLibriaCdn,
    iframeSrc
  )
  const [batchOpen, setBatchOpen] = useState(false)
  const [torrentsOpen, setTorrentsOpen] = useState(false)
  const [batchFrom, setBatchFrom] = useState(1)
  const [batchTo, setBatchTo] = useState(1)
  const [openings, setOpenings] = useState<AnimeThemeSong[]>([])
  const [endings, setEndings] = useState<AnimeThemeSong[]>([])
  const [richEpisodes, setRichEpisodes] = useState<
    Record<string, AniZipEpisode>
  >({})
  const [aniSkip, setAniSkip] = useState<AniSkipResponse | null>(null)
  const failedSourcesRef = useRef<Set<string>>(new Set())

  useEffect(() => {
    setOpenings([])
    setEndings([])
    setRichEpisodes({})
    if (!animeId || !playerOpen) return
    let active = true
    if (animeOriginalName) {
      fetchAnimeThemes(animeId, animeOriginalName)
        .then((res) => {
          if (!active) return
          setOpenings(res.openings || [])
          setEndings(res.endings || [])
        })
        .catch(() => {})
    }
    fetchAnimeEpisodesRich(animeId)
      .then((eps) => {
        if (active) setRichEpisodes(eps)
      })
      .catch(() => {})
    return () => {
      active = false
    }
  }, [animeId, animeOriginalName, playerOpen])

  // Universal AniSkip OP/ED timestamps fallback when AniLibria doesn't supply them
  useEffect(() => {
    if (!animeId || !selectedEpisode || !playerOpen) return
    if (activeHlsEpisode?.opening && activeHlsEpisode?.ending) {
      setAniSkip(null)
      return
    }
    let active = true
    fetchAnimeSkipTimes(animeId, selectedEpisode)
      .then((res) => {
        if (active) setAniSkip(res)
      })
      .catch(() => {})
    return () => {
      active = false
    }
  }, [
    animeId,
    selectedEpisode,
    playerOpen,
    activeHlsEpisode?.opening,
    activeHlsEpisode?.ending,
  ])

  const activeOpeningTheme = matchThemeForEpisode(openings, selectedEpisode)
  const activeEndingTheme = matchThemeForEpisode(endings, selectedEpisode)
  const { enqueueBatchDownload } = useDownloadManager()
  const { showToast } = useToast()

  useEffect(() => {
    if (hlsEpisodes.length > 0) {
      setBatchFrom(hlsEpisodes[0].ordinal)
      setBatchTo(hlsEpisodes[hlsEpisodes.length - 1].ordinal)
    }
  }, [hlsEpisodes])

  useEffect(() => {
    failedSourcesRef.current.clear()
  }, [selectedEpisode, selectedDub, animeTitle])

  const tryNextWorkingSource = useCallback(
    (failedSource: string) => {
      if (!failedSource) return false
      sourceResult(failedSource, false)
      failedSourcesRef.current.add(failedSource)
      const nextOpt = [...sourceOptions]
        .sort(
          (a, b) => sourceScore(String(b.value)) - sourceScore(String(a.value))
        )
        .find((opt) => {
          const val = String(opt.value)
          return val !== failedSource && !failedSourcesRef.current.has(val)
        })
      if (nextOpt) {
        const nextVal = String(nextOpt.value)
        setIsPlaying(true)
        setSelectedSource(nextVal)
        showToast(
          `Источник «${failedSource}» недоступен — переключено на «${nextVal}»`,
          'info'
        )
        return true
      }
      return false
    },
    [sourceOptions, setSelectedSource, showToast, setIsPlaying]
  )

  const currentEpisodeTitle = (
    activeHlsEpisode?.title ||
    activeEpisodeMeta?.title ||
    ''
  ).trim()

  const currentEpisodeAired = activeEpisodeMeta?.aired
    ? (() => {
        const parsed = Date.parse(activeEpisodeMeta.aired)
        return Number.isNaN(parsed)
          ? ''
          : new Date(parsed).toLocaleDateString('ru-RU', {
              day: 'numeric',
              month: 'short',
              year: 'numeric',
            })
      })()
    : ''

  const mergedOpening = activeHlsEpisode?.opening || aniSkip?.opening || null
  const mergedEnding = activeHlsEpisode?.ending || aniSkip?.ending || null

  const effectiveEpisode: HlsEpisode | null = isAniLibriaCdn
    ? activeHlsEpisode
      ? {
          ...activeHlsEpisode,
          title: currentEpisodeTitle || null,
          opening: mergedOpening,
          ending: mergedEnding,
        }
      : null
    : resolvedSources && resolvedSources.length > 0
      ? {
          id: `resolved-${selectedEpisode}-${selectedDub}-${selectedSource}`,
          ordinal: selectedEpisode,
          title: currentEpisodeTitle || null,
          duration:
            activeHlsEpisode?.duration ||
            (richEpisodes[String(selectedEpisode)]?.runtime
              ? richEpisodes[String(selectedEpisode)].runtime * 60
              : null),
          opening: mergedOpening,
          ending: mergedEnding,
          sources: resolvedSources,
        }
      : null

  const hlsIdx = activeHlsEpisode
    ? hlsEpisodes.findIndex((ep) => ep.id === activeHlsEpisode.id)
    : -1

  const previous =
    hlsIdx > 0 ? hlsEpisodes[hlsIdx - 1].ordinal : selectedEpisode - 1
  const next =
    hlsIdx >= 0 && hlsIdx < hlsEpisodes.length - 1
      ? hlsEpisodes[hlsIdx + 1].ordinal
      : selectedEpisode + 1
  const canGoBack = hlsIdx > 0 || (hlsIdx === -1 && selectedEpisode > 1)
  const canGoForward =
    (hlsIdx >= 0 && hlsIdx < hlsEpisodes.length - 1) ||
    selectedEpisode < totalEpisodes

  return (
    <div
      id="player-section"
      className="reveal-on-scroll stagger-2"
      style={{
        background: 'var(--card-bg)',
        border: '1px solid var(--card-border)',
        borderRadius: 20,
        position: 'relative',
        zIndex: 25,
        boxShadow: '0 8px 32px rgba(0, 0, 0, 0.35)',
        overflow: 'visible',
      }}
    >
      {/* Accordion Header */}
      <div
        className="mx-playback-heading"
        style={{
          width: '100%',
          background: playerOpen ? 'rgba(var(--accent-rgb), 0.08)' : 'none',
          borderBottom: playerOpen ? '1px solid var(--card-border)' : 'none',
          borderRadius: playerOpen ? '20px 20px 0 0' : '20px',
          display: 'flex',
          alignItems: 'center',
          justifyContent: 'space-between',
          gap: 12,
          paddingRight: 20,
          boxSizing: 'border-box',
          transition: 'background-color 0.18s ease',
        }}
      >
        <button
          type="button"
          onClick={() => setPlayerOpen(!playerOpen)}
          aria-expanded={playerOpen}
          style={{
            flex: 1,
            minWidth: 0,
            padding: '16px 0 16px 20px',
            background: 'none',
            border: 'none',
            color: 'var(--text-primary)',
            display: 'flex',
            alignItems: 'center',
            gap: 12,
            flexWrap: 'wrap',
            textAlign: 'left',
            cursor: 'pointer',
          }}
        >
          <div
            style={{
              width: 32,
              height: 32,
              borderRadius: 8,
              background: 'var(--accent-btn-bg)',
              display: 'flex',
              alignItems: 'center',
              justifyContent: 'center',
              flexShrink: 0,
            }}
          >
            <i
              className="ti ti-player-play-filled"
              style={{ color: '#fff', fontSize: 14 }}
            />
          </div>
          <span
            className="mx-playback-label"
            style={{
              fontWeight: 600,
              fontSize: 14,
            }}
          >
            Онлайн просмотр
          </span>
          <span className="mx-playback-title">
            {playerOpen ? animeTitle : 'Онлайн просмотр'}
          </span>

          {playerOpen && currentEpisodeAired && (
            <span
              className="mx-episode-meta-date"
              title={`Дата выхода серии: ${currentEpisodeAired}`}
              style={{
                fontSize: 12,
                color: 'var(--text-dim)',
                display: 'inline-flex',
                alignItems: 'center',
                gap: 5,
              }}
            >
              <i className="ti ti-calendar" style={{ fontSize: 13 }} />
              <span>{currentEpisodeAired}</span>
            </span>
          )}

          {!playerOpen && (
            <div
              style={{
                display: 'flex',
                alignItems: 'center',
                gap: 6,
                fontSize: 12,
                color: 'var(--text-muted)',
                padding: '4px 10px',
                borderRadius: 8,
                background: 'rgba(255,255,255,0.06)',
                border: '1px solid rgba(255,255,255,0.08)',
              }}
            >
              <span>Серия {selectedEpisode}</span>
              {activeEpisodeMeta?.filler && (
                <span
                  className="mx2-dropdown-badge-amber"
                  title="Филлерная серия (не по первоисточнику)"
                >
                  Филлер
                </span>
              )}
              {activeEpisodeMeta?.recap && (
                <span
                  className="mx2-dropdown-badge-violet"
                  title="Рекап (краткий пересказ предыдущих серий)"
                >
                  Рекап
                </span>
              )}
              {selectedDub && (
                <>
                  <span style={{ color: 'rgba(255,255,255,0.25)' }}>•</span>
                  <span style={{ color: 'var(--accent)', fontWeight: 600 }}>
                    {selectedDub}
                  </span>
                </>
              )}
              {selectedSource && (
                <>
                  <span style={{ color: 'rgba(255,255,255,0.25)' }}>•</span>
                  <span>{selectedSource}</span>
                </>
              )}
            </div>
          )}
        </button>

        <div
          style={{
            display: 'flex',
            alignItems: 'center',
            gap: 10,
            flexShrink: 0,
          }}
        >
          {playerOpen && onEnterMini && (
            <button
              type="button"
              onClick={onEnterMini}
              className="mx-section-link"
              title="Свернуть плеер в компактное окно"
            >
              <i
                className="ti ti-picture-in-picture"
                aria-hidden="true"
                style={{ fontSize: 14, lineHeight: 1 }}
              />
              <span>Мини-плеер</span>
            </button>
          )}
          <button
            type="button"
            onClick={() => setPlayerOpen(!playerOpen)}
            aria-label={playerOpen ? 'Свернуть плеер' : 'Развернуть плеер'}
            style={{
              width: 32,
              height: 32,
              borderRadius: 8,
              background: 'none',
              border: 'none',
              color: 'var(--text-muted)',
              display: 'inline-flex',
              alignItems: 'center',
              justifyContent: 'center',
              cursor: 'pointer',
            }}
          >
            <i
              className="ti ti-chevron-down"
              style={{
                fontSize: 16,
                lineHeight: 1,
                transform: playerOpen ? 'rotate(180deg)' : 'none',
                transition: 'transform 0.25s cubic-bezier(0.16, 1, 0.3, 1)',
              }}
            />
          </button>
        </div>
      </div>

      {/* Player Body */}
      {playerOpen && (
        <div
          className="mx-player-body"
          style={{
            padding: '18px 22px 22px',
            display: 'flex',
            flexDirection: 'column',
            gap: 14,
          }}
        >
          {/* 3-Column Selectors: Episode / Dub / Source */}
          <div
            className="player-dropdowns-bar"
            style={{
              display: 'flex',
              alignItems: 'flex-end',
              gap: 12,
              flexWrap: 'wrap',
              padding: '12px 14px',
              borderRadius: 14,
              background: 'rgba(255, 255, 255, 0.025)',
              border: '1px solid var(--card-border)',
              position: 'relative',
              zIndex: 40,
            }}
          >
            <div
              className="mx-episode-picker"
              style={{ flex: '1 1 180px', minWidth: 0 }}
            >
              <button
                className="mx-step-episode"
                type="button"
                aria-label="Предыдущая серия"
                disabled={!canGoBack}
                onClick={() => onEpisodeChange(previous)}
              >
                <i className="ti ti-chevron-left" aria-hidden="true" />
              </button>
              <MxSelect
                label="Серия"
                triggerSuffix={
                  totalEpisodes > 0 && (
                    <span className="mx-episode-total"> / {totalEpisodes}</span>
                  )
                }
                sublabel={`(${totalEpisodes} эп.)`}
                icon="ti ti-layout-grid"
                value={selectedEpisode}
                onChange={onEpisodeChange}
                options={episodeOptions}
                searchable={episodeOptions.length > 10}
                searchPlaceholder="Номер серии..."
              />
              <button
                className="mx-step-episode"
                type="button"
                aria-label="Следующая серия"
                disabled={!canGoForward}
                onClick={() => onEpisodeChange(next)}
              >
                <i className="ti ti-chevron-right" aria-hidden="true" />
              </button>
            </div>

            <div style={{ flex: '1.3 1 200px', minWidth: 0 }}>
              <MxSelect
                label="Озвучка / Перевод"
                icon="ti ti-microphone"
                value={selectedDub}
                onChange={onDubChange}
                groups={dubGroups}
                placeholder={loadingStream ? 'Загрузка...' : 'Нет озвучек'}
                searchable={
                  dubGroups.reduce((acc, g) => acc + g.options.length, 0) > 6
                }
                searchPlaceholder="Поиск озвучки..."
              />
            </div>

            <div style={{ flex: '1 1 170px', minWidth: 0 }}>
              <MxSelect
                label="Источник / Зеркало"
                icon="ti ti-server"
                value={selectedSource}
                onChange={(val) => setSelectedSource(String(val))}
                options={sourceOptions}
                placeholder={loadingStream ? 'Загрузка...' : 'Нет источников'}
              />
            </div>
          </div>

          {/* Current Episode Metadata & Actions Strip */}
          {(() => {
            const hasUpcomingEpisode = Boolean(
              nextEpisodeAt &&
              !Number.isNaN(Date.parse(nextEpisodeAt)) &&
              Date.parse(nextEpisodeAt) > Date.now() - 3600 * 1000 &&
              (!totalEpisodes || (episodesAired || 0) < totalEpisodes)
            )
            const showEpisodeTitle =
              !effectiveEpisode && Boolean(currentEpisodeTitle)
            const hasBadges = Boolean(
              activeEpisodeMeta?.filler || activeEpisodeMeta?.recap
            )
            const hasActions = hlsEpisodes.length > 1 || hlsTorrents.length > 0
            const miniOnly =
              !showEpisodeTitle &&
              !hasBadges &&
              !hasUpcomingEpisode &&
              !hasActions
            if (miniOnly && !onEnterMini) {
              return null
            }

            return (
              <div
                className={`mx-episode-meta-bar${miniOnly ? 'mx-mini-only' : ''}`}
              >
                <div className="mx-episode-meta-main">
                  {showEpisodeTitle && (
                    <>
                      <i
                        className="ti ti-movie"
                        style={{
                          fontSize: 14,
                          color: 'var(--text-secondary)',
                          flexShrink: 0,
                        }}
                      />
                      <span className="mx-episode-meta-num">
                        Серия {selectedEpisode}
                      </span>
                      <span className="mx-episode-meta-sep">·</span>
                      <span
                        className="mx-episode-meta-title"
                        title={currentEpisodeTitle}
                      >
                        {currentEpisodeTitle}
                      </span>
                    </>
                  )}
                  {activeEpisodeMeta?.filler && (
                    <span
                      className="mx2-dropdown-badge-amber"
                      title="Филлерная серия — сюжетное ответвление, не входящее в первоисточник"
                    >
                      Филлер
                    </span>
                  )}
                  {activeEpisodeMeta?.recap && (
                    <span
                      className="mx2-dropdown-badge-violet"
                      title="Рекап — краткий пересказ предыдущих серий"
                    >
                      Рекап
                    </span>
                  )}
                </div>

                <div
                  className="mx-playback-actions"
                  style={{
                    display: 'flex',
                    alignItems: 'center',
                    flexWrap: 'wrap',
                    gap: 8,
                    flexShrink: 0,
                  }}
                >
                  {showEpisodeTitle && currentEpisodeAired && (
                    <span
                      className="mx-episode-meta-date"
                      title={`Дата выхода серии: ${currentEpisodeAired}`}
                    >
                      <i className="ti ti-calendar" style={{ fontSize: 13 }} />
                      <span>{currentEpisodeAired}</span>
                    </span>
                  )}

                  {hasUpcomingEpisode && nextEpisodeAt && (
                    <div
                      className="mx-upcoming-ep-chip"
                      title={`Выход ${(episodesAired || totalEpisodes || 0) + 1} серии: ${new Date(nextEpisodeAt).toLocaleString('ru-RU')}`}
                    >
                      <i className="ti ti-clock" />
                      <span>
                        {(episodesAired || totalEpisodes || 0) + 1} серия ·{' '}
                        {new Date(nextEpisodeAt).toLocaleDateString('ru-RU', {
                          day: 'numeric',
                          month: 'short',
                        })}
                      </span>
                    </div>
                  )}

                  {hlsEpisodes.length > 1 && (
                    <button
                      type="button"
                      onClick={() => {
                        setBatchOpen((v) => !v)
                        setTorrentsOpen(false)
                      }}
                      title="Пакетное скачивание нескольких серий (AniLibria)"
                      aria-label="Скачать сезон — выбрать несколько серий"
                      aria-expanded={batchOpen}
                      className="mx-section-link"
                      style={{
                        borderColor: batchOpen
                          ? 'rgba(var(--accent-rgb), 0.5)'
                          : undefined,
                        background: batchOpen
                          ? 'rgba(var(--accent-rgb), 0.14)'
                          : undefined,
                        color: batchOpen ? 'var(--accent)' : undefined,
                      }}
                    >
                      <i className="ti ti-download" style={{ fontSize: 14 }} />
                      <span>
                        Скачать<span className="mx-action-extra"> сезон</span>
                      </span>
                    </button>
                  )}

                  {hlsTorrents.length > 0 && (
                    <button
                      type="button"
                      onClick={() => {
                        setTorrentsOpen((v) => !v)
                        setBatchOpen(false)
                      }}
                      title="Торрент-раздачи сезона (AniLiberty)"
                      aria-label="Торренты AniLiberty"
                      aria-expanded={torrentsOpen}
                      className="mx-section-link"
                      style={{
                        borderColor: torrentsOpen
                          ? 'rgba(var(--accent-rgb), 0.5)'
                          : undefined,
                        background: torrentsOpen
                          ? 'rgba(var(--accent-rgb), 0.14)'
                          : undefined,
                        color: torrentsOpen ? 'var(--accent)' : undefined,
                      }}
                    >
                      <i className="ti ti-magnet" style={{ fontSize: 14 }} />
                      <span>
                        Торренты
                        <span className="mx-action-extra">
                          {' '}
                          ({hlsTorrents.length})
                        </span>
                      </span>
                    </button>
                  )}
                  {onEnterMini && (
                    <button
                      type="button"
                      onClick={onEnterMini}
                      className="mx-section-link mx-mobile-mini"
                      aria-label="Мини-плеер"
                    >
                      <i
                        className="ti ti-picture-in-picture"
                        aria-hidden="true"
                      />
                      <span>Мини</span>
                    </button>
                  )}
                </div>
              </div>
            )
          })()}

          {torrentsOpen && hlsTorrents.length > 0 && (
            <div
              style={{
                display: 'flex',
                flexDirection: 'column',
                gap: 8,
                padding: '12px 14px',
                borderRadius: 12,
                background: 'rgba(var(--accent-rgb), 0.05)',
                border: '1px solid rgba(var(--accent-rgb), 0.22)',
                fontSize: 12.5,
                color: 'var(--text-primary)',
              }}
            >
              <div
                style={{
                  display: 'flex',
                  alignItems: 'center',
                  justifyContent: 'space-between',
                  gap: 8,
                }}
              >
                <span style={{ fontWeight: 700 }}>
                  Торрент-раздачи AniLiberty
                </span>
                <span style={{ fontSize: 11.5, color: 'var(--text-muted)' }}>
                  Исходное качество без перекодирования
                </span>
              </div>
              {hlsTorrents.map((t, idx) => {
                const sizeGb =
                  t.size >= 1024 * 1024 * 1024
                    ? `${(t.size / (1024 * 1024 * 1024)).toFixed(2)} ГБ`
                    : t.size > 0
                      ? `${Math.round(t.size / (1024 * 1024))} МБ`
                      : ''
                return (
                  <div
                    key={t.hash || t.id || idx}
                    style={{
                      display: 'flex',
                      alignItems: 'center',
                      justifyContent: 'space-between',
                      flexWrap: 'wrap',
                      gap: 8,
                      padding: '8px 10px',
                      borderRadius: 10,
                      background: 'rgba(255, 255, 255, 0.03)',
                      border: '1px solid var(--card-border)',
                    }}
                  >
                    <div
                      style={{
                        display: 'flex',
                        alignItems: 'center',
                        flexWrap: 'wrap',
                        gap: 6,
                        minWidth: 0,
                      }}
                    >
                      {t.quality && (
                        <span
                          style={{
                            padding: '2px 7px',
                            borderRadius: 6,
                            background: 'rgba(var(--accent-rgb), 0.16)',
                            color: 'var(--accent)',
                            fontWeight: 700,
                            fontSize: 11.5,
                          }}
                        >
                          {t.quality}
                        </span>
                      )}
                      {t.type && (
                        <span
                          style={{
                            padding: '2px 7px',
                            borderRadius: 6,
                            background: 'rgba(255, 255, 255, 0.07)',
                            fontSize: 11.5,
                            fontWeight: 600,
                          }}
                        >
                          {t.type}
                        </span>
                      )}
                      {t.codec && (
                        <span
                          style={{
                            padding: '2px 7px',
                            borderRadius: 6,
                            background: 'rgba(255, 255, 255, 0.07)',
                            fontSize: 11.5,
                            fontWeight: 600,
                          }}
                        >
                          {t.codec}
                        </span>
                      )}
                      {t.is_hardsub && (
                        <span
                          style={{
                            padding: '2px 7px',
                            borderRadius: 6,
                            background: 'rgba(var(--warning-rgb), 0.16)',
                            color: 'var(--warning)',
                            fontSize: 11.5,
                            fontWeight: 600,
                          }}
                        >
                          Хардсаб
                        </span>
                      )}
                      {t.episodes && (
                        <span
                          style={{ color: 'var(--text-muted)', fontSize: 12 }}
                        >
                          Серии {t.episodes}
                        </span>
                      )}
                      {sizeGb && (
                        <span
                          style={{ color: 'var(--text-muted)', fontSize: 12 }}
                        >
                          · {sizeGb}
                        </span>
                      )}
                      {t.seeders > 0 && (
                        <span
                          style={{
                            color: 'var(--success)',
                            fontSize: 11.5,
                            fontWeight: 600,
                          }}
                        >
                          ↑ {t.seeders}
                        </span>
                      )}
                    </div>

                    <div
                      style={{
                        display: 'inline-flex',
                        alignItems: 'center',
                        gap: 6,
                      }}
                    >
                      {t.torrent_url && (
                        <a
                          href={t.torrent_url}
                          target="_blank"
                          rel="noreferrer"
                          style={{
                            padding: '5px 10px',
                            borderRadius: 8,
                            background: 'var(--accent)',
                            color: '#090a10',
                            fontSize: 12,
                            fontWeight: 700,
                            textDecoration: 'none',
                            display: 'inline-flex',
                            alignItems: 'center',
                            gap: 5,
                          }}
                        >
                          <i
                            className="ti ti-file-download"
                            style={{ fontSize: 14 }}
                          />
                          <span>.torrent</span>
                        </a>
                      )}
                      {t.magnet && (
                        <a
                          href={t.magnet}
                          title="Открыть magnet-ссылку в торрент-клиенте"
                          style={{
                            padding: '5px 10px',
                            borderRadius: 8,
                            border: '1px solid var(--card-border)',
                            background: 'rgba(255, 255, 255, 0.05)',
                            color: 'var(--text-primary)',
                            fontSize: 12,
                            fontWeight: 600,
                            textDecoration: 'none',
                            display: 'inline-flex',
                            alignItems: 'center',
                            gap: 5,
                          }}
                        >
                          <i
                            className="ti ti-magnet"
                            style={{ fontSize: 14 }}
                          />
                          <span>Magnet</span>
                        </a>
                      )}
                    </div>
                  </div>
                )
              })}
            </div>
          )}

          {batchOpen && hlsEpisodes.length > 1 && (
            <div
              style={{
                display: 'flex',
                alignItems: 'center',
                flexWrap: 'wrap',
                gap: 10,
                padding: '10px 14px',
                borderRadius: 12,
                background: 'rgba(var(--accent-rgb), 0.06)',
                border: '1px solid rgba(var(--accent-rgb), 0.25)',
                fontSize: 12.5,
                color: 'var(--text-primary)',
              }}
            >
              <span style={{ fontWeight: 700 }}>Пакетное скачивание:</span>
              <label
                style={{ display: 'inline-flex', alignItems: 'center', gap: 6 }}
              >
                <span>С серии</span>
                <input
                  type="number"
                  min={hlsEpisodes[0].ordinal}
                  max={hlsEpisodes[hlsEpisodes.length - 1].ordinal}
                  value={batchFrom}
                  onChange={(e) => setBatchFrom(Number(e.target.value) || 1)}
                  style={{
                    width: 64,
                    padding: '4px 8px',
                    borderRadius: 8,
                    border: '1px solid var(--card-border)',
                    background: 'var(--input-bg)',
                    color: 'var(--text-primary)',
                    fontSize: 12.5,
                  }}
                />
              </label>
              <label
                style={{ display: 'inline-flex', alignItems: 'center', gap: 6 }}
              >
                <span>по</span>
                <input
                  type="number"
                  min={hlsEpisodes[0].ordinal}
                  max={hlsEpisodes[hlsEpisodes.length - 1].ordinal}
                  value={batchTo}
                  onChange={(e) => setBatchTo(Number(e.target.value) || 1)}
                  style={{
                    width: 64,
                    padding: '4px 8px',
                    borderRadius: 8,
                    border: '1px solid var(--card-border)',
                    background: 'var(--input-bg)',
                    color: 'var(--text-primary)',
                    fontSize: 12.5,
                  }}
                />
              </label>
              <button
                type="button"
                onClick={() => {
                  const lo = Math.min(batchFrom, batchTo)
                  const hi = Math.max(batchFrom, batchTo)
                  const batchItems = hlsEpisodes
                    .filter(
                      (ep) =>
                        ep.ordinal >= lo &&
                        ep.ordinal <= hi &&
                        ep.sources.length > 0
                    )
                    .map((ep) => ({ source: ep.sources[0], episode: ep }))
                  if (batchItems.length > 0) {
                    enqueueBatchDownload(batchItems, animeTitle)
                    setBatchOpen(false)
                  }
                }}
                style={{
                  marginLeft: 'auto',
                  padding: '6px 14px',
                  borderRadius: 8,
                  border: 'none',
                  background: 'var(--accent)',
                  color: '#090a10',
                  fontSize: 12.5,
                  fontWeight: 600,
                  cursor: 'pointer',
                }}
              >
                В очередь (
                {
                  hlsEpisodes.filter(
                    (ep) =>
                      ep.ordinal >= Math.min(batchFrom, batchTo) &&
                      ep.ordinal <= Math.max(batchFrom, batchTo)
                  ).length
                }{' '}
                сер.)
              </button>
            </div>
          )}

          {/* Video Viewport: Always ShikiPlayer when direct stream resolved (AniLibria, Kodik, Sibnet, Aksor, CdnVideoHub, Aniboom) */}
          <div
            className="mx-viewport"
            style={{
              aspectRatio: '16/9',
              borderRadius: 16,
              background: '#040509',
              border: '1px solid var(--card-border)',
              position: 'relative',
              overflow: 'hidden',
              boxShadow: '0 12px 36px rgba(0,0,0,0.65)',
            }}
          >
            {resolving ? (
              <div
                style={{
                  width: '100%',
                  height: '100%',
                  display: 'flex',
                  flexDirection: 'column',
                  alignItems: 'center',
                  justifyContent: 'center',
                  gap: 12,
                  color: 'var(--text-muted)',
                  fontSize: 13,
                }}
              >
                <div className="sp-spinner" />
                <span>Загрузка потока {selectedSource}...</span>
              </div>
            ) : effectiveEpisode ? (
              <Suspense
                fallback={
                  <div
                    style={{
                      width: '100%',
                      height: '100%',
                      display: 'flex',
                      flexDirection: 'column',
                      alignItems: 'center',
                      justifyContent: 'center',
                      gap: 12,
                      color: 'var(--text-muted)',
                      fontSize: 13,
                    }}
                  >
                    <div className="sp-spinner" />
                    <span>Загрузка плеера...</span>
                  </div>
                }
              >
                <ShikiPlayer
                  nextStream={
                    isAniLibriaCdn && hlsIdx >= 0
                      ? hlsEpisodes[hlsIdx + 1]?.sources[0]?.url
                      : undefined
                  }
                  animeId={animeId}
                  title={animeTitle}
                  poster={animePoster}
                  dubName={selectedDub}
                  episodePreview={
                    effectiveEpisode?.preview ||
                    richEpisodes[String(selectedEpisode)]?.image ||
                    ''
                  }
                  episodeTitle={
                    effectiveEpisode?.title ||
                    richEpisodes[String(selectedEpisode)]?.title ||
                    activeEpisodeMeta?.title ||
                    ''
                  }
                  animeOriginalName={animeOriginalName}
                  sourceName={selectedSource}
                  episode={effectiveEpisode}
                  openingTheme={activeOpeningTheme}
                  endingTheme={activeEndingTheme}
                  episodes={
                    hlsEpisodes.length > 0
                      ? hlsEpisodes.map((ep) => {
                          const rich = richEpisodes[String(ep.ordinal)]
                          return {
                            ordinal: ep.ordinal,
                            title: ep.title || rich?.title || null,
                            duration:
                              ep.duration ||
                              (rich?.runtime ? rich.runtime * 60 : null),
                            preview: ep.preview || rich?.image || null,
                          }
                        })
                      : episodeOptions.map((opt) => {
                          const ord = Number(opt.value)
                          const rich = richEpisodes[String(ord)]
                          return {
                            ordinal: ord,
                            title: rich?.title || null,
                            duration: rich?.runtime ? rich.runtime * 60 : null,
                            preview: rich?.image || null,
                          }
                        })
                  }
                  onSelectEpisode={(ord) => onEpisodeChange(ord)}
                  nextEpisodeTitle={
                    hlsIdx >= 0 && hlsIdx < hlsEpisodes.length - 1
                      ? hlsEpisodes[hlsIdx + 1]?.title || null
                      : null
                  }
                  hasPrev={canGoBack}
                  hasNext={canGoForward}
                  onPrev={() => canGoBack && onEpisodeChange(previous)}
                  onNext={() => canGoForward && onEpisodeChange(next)}
                  autoPlay={isPlaying}
                  onPlayingChange={setIsPlaying}
                  onEpisodeWatched={onEpisodeWatched}
                  onAllSourcesFailed={() => {
                    tryNextWorkingSource(selectedSource)
                  }}
                />
              </Suspense>
            ) : iframeSrc ? (
              <iframe
                key={iframeSrc}
                src={iframeSrc}
                title="Видеопоток"
                referrerPolicy="no-referrer"
                allowFullScreen
                allow="autoplay; fullscreen; picture-in-picture; encrypted-media; clipboard-write"
                style={{
                  width: '100%',
                  height: '100%',
                  border: 'none',
                  display: 'block',
                }}
              />
            ) : loadingStream ? (
              <div
                style={{
                  width: '100%',
                  height: '100%',
                  display: 'flex',
                  flexDirection: 'column',
                  alignItems: 'center',
                  justifyContent: 'center',
                  gap: 12,
                  color: 'var(--text-muted)',
                  fontSize: 13,
                }}
              >
                <div className="sp-spinner" />
                <span>Поиск видеопотоков и озвучек...</span>
              </div>
            ) : (
              <div
                style={{
                  width: '100%',
                  height: '100%',
                  display: 'flex',
                  flexDirection: 'column',
                  alignItems: 'center',
                  justifyContent: 'center',
                  gap: 12,
                  padding: 24,
                  textAlign: 'center',
                }}
              >
                <i
                  className="ti ti-movie-off"
                  style={{ fontSize: 34, color: 'var(--text-dim)' }}
                />
                <div
                  style={{
                    fontSize: 14,
                    fontWeight: 600,
                    color: 'var(--text-primary)',
                  }}
                >
                  Видеопоток для серии {selectedEpisode} не найден
                </div>
                <a
                  href={shikiUrl}
                  target="_blank"
                  rel="noreferrer"
                  style={{
                    marginTop: 4,
                    padding: '8px 16px',
                    borderRadius: 8,
                    border: '1px solid var(--border-subtle)',
                    background: 'rgba(255,255,255,0.05)',
                    color: 'var(--text-primary)',
                    fontSize: 12.5,
                    fontWeight: 600,
                    textDecoration: 'none',
                  }}
                >
                  Открыть на Shikimori
                </a>
              </div>
            )}
          </div>
        </div>
      )}
    </div>
  )
}
