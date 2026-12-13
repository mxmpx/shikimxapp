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
  HlsEpisode,
  HlsQualitySource,
  resolveDirectStream,
} from '../../api/client'
import { useDownloadManager } from '../../context/DownloadManagerContext'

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
  hlsEpisodes: HlsEpisode[]
  iframeSrc: string
  loadingStream: boolean
  isPlaying: boolean
  setIsPlaying: (playing: boolean) => void
  totalEpisodes: number
  animeTitle: string
  shikiUrl: string
  onEpisodeWatched?: (episodeOrdinal: number) => void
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
  hlsEpisodes,
  iframeSrc,
  loadingStream,
  isPlaying,
  setIsPlaying,
  totalEpisodes,
  animeTitle,
  shikiUrl,
  onEpisodeWatched,
}: AnimePlayerProps) {
  const isAniLibriaCdn =
    selectedSource === 'AniLibria CDN' && Boolean(activeHlsEpisode)
  const [resolvedSources, setResolvedSources] = useState<
    HlsQualitySource[] | null
  >(null)
  const [resolving, setResolving] = useState(false)
  const [batchOpen, setBatchOpen] = useState(false)
  const [batchFrom, setBatchFrom] = useState(1)
  const [batchTo, setBatchTo] = useState(1)
  const failedSourcesRef = useRef<Set<string>>(new Set())
  const { enqueueBatchDownload } = useDownloadManager()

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
      failedSourcesRef.current.add(failedSource)
      const nextOpt = sourceOptions.find((opt) => {
        const val = String(opt.value)
        return val !== failedSource && !failedSourcesRef.current.has(val)
      })
      if (nextOpt) {
        setSelectedSource(String(nextOpt.value))
        return true
      }
      return false
    },
    [sourceOptions, setSelectedSource]
  )

  const tryNextWorkingSourceRef = useRef(tryNextWorkingSource)
  tryNextWorkingSourceRef.current = tryNextWorkingSource
  const selectedSourceRef = useRef(selectedSource)
  selectedSourceRef.current = selectedSource

  // Resolve any embed source (Kodik, AnimeGo CDN, Aksor TV, Sibnet, Aniboom...) into direct streams for ShikiPlayer
  useEffect(() => {
    if (isAniLibriaCdn || !iframeSrc) {
      setResolvedSources(null)
      setResolving(false)
      return
    }
    let cancelled = false
    setResolvedSources(null)
    setResolving(true)
    resolveDirectStream(iframeSrc)
      .then((res) => {
        if (cancelled) return
        if (res.resolved && res.sources.length > 0) {
          setResolvedSources(res.sources)
        } else {
          setResolvedSources([])
          tryNextWorkingSourceRef.current(selectedSourceRef.current)
        }
      })
      .catch(() => {
        if (!cancelled) {
          setResolvedSources([])
          tryNextWorkingSourceRef.current(selectedSourceRef.current)
        }
      })
      .finally(() => {
        if (!cancelled) setResolving(false)
      })
    return () => {
      cancelled = true
    }
  }, [isAniLibriaCdn, iframeSrc])

  const effectiveEpisode: HlsEpisode | null = isAniLibriaCdn
    ? activeHlsEpisode
    : resolvedSources && resolvedSources.length > 0
      ? {
          id: `resolved-${selectedEpisode}-${selectedDub}-${selectedSource}`,
          ordinal: selectedEpisode,
          title: activeHlsEpisode?.title || null,
          duration: activeHlsEpisode?.duration || null,
          opening: activeHlsEpisode?.opening || null,
          ending: activeHlsEpisode?.ending || null,
          sources: resolvedSources,
        }
      : null

  const hlsIdx = activeHlsEpisode
    ? hlsEpisodes.findIndex((ep) => ep.id === activeHlsEpisode.id)
    : -1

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
      <button
        type="button"
        onClick={() => setPlayerOpen(!playerOpen)}
        aria-expanded={playerOpen}
        style={{
          width: '100%',
          padding: '16px 20px',
          background: playerOpen ? 'rgba(var(--accent-rgb), 0.08)' : 'none',
          border: 'none',
          borderBottom: playerOpen ? '1px solid var(--card-border)' : 'none',
          borderRadius: playerOpen ? '20px 20px 0 0' : '20px',
          color: 'var(--text-primary)',
          display: 'flex',
          alignItems: 'center',
          justifyContent: 'space-between',
          cursor: 'pointer',
          transition: 'background-color 0.18s ease',
        }}
      >
        <div
          style={{
            display: 'flex',
            alignItems: 'center',
            gap: 12,
            flexWrap: 'wrap',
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
            }}
          >
            <i
              className="ti ti-player-play-filled"
              style={{ color: '#fff', fontSize: 14 }}
            />
          </div>
          <span
            style={{
              fontWeight: 600,
              fontSize: 14,
            }}
          >
            Онлайн просмотр
          </span>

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
        </div>

        <i
          className="ti ti-chevron-down"
          style={{
            fontSize: 16,
            color: 'var(--text-muted)',
            transform: playerOpen ? 'rotate(180deg)' : 'none',
            transition: 'transform 0.25s cubic-bezier(0.16, 1, 0.3, 1)',
          }}
        />
      </button>

      {/* Player Body */}
      {playerOpen && (
        <div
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
            <div style={{ flex: '1 1 180px', minWidth: 0 }}>
              <MxSelect
                label="Серия"
                sublabel={`(${totalEpisodes} эп.)`}
                icon="ti ti-layout-grid"
                value={selectedEpisode}
                onChange={onEpisodeChange}
                options={episodeOptions}
                searchable={episodeOptions.length > 10}
                searchPlaceholder="Номер серии..."
              />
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

            {hlsEpisodes.length > 1 && (
              <button
                type="button"
                onClick={() => setBatchOpen((v) => !v)}
                title="Пакетное скачивание нескольких серий (AniLibria)"
                aria-label="Скачать несколько серий"
                style={{
                  height: 40,
                  padding: '0 12px',
                  borderRadius: 10,
                  border: `1px solid ${batchOpen ? 'rgba(var(--accent-rgb), 0.5)' : 'var(--card-border)'}`,
                  background: batchOpen
                    ? 'rgba(var(--accent-rgb), 0.14)'
                    : 'rgba(255, 255, 255, 0.04)',
                  color: batchOpen ? 'var(--accent)' : 'var(--text-primary)',
                  fontSize: 12.5,
                  fontWeight: 700,
                  display: 'inline-flex',
                  alignItems: 'center',
                  gap: 6,
                  cursor: 'pointer',
                  flexShrink: 0,
                }}
              >
                <i className="ti ti-download" style={{ fontSize: 15 }} />
                <span>Сезон</span>
              </button>
            )}
          </div>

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
              <label style={{ display: 'inline-flex', alignItems: 'center', gap: 6 }}>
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
              <label style={{ display: 'inline-flex', alignItems: 'center', gap: 6 }}>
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
                    .filter((ep) => ep.ordinal >= lo && ep.ordinal <= hi && ep.sources.length > 0)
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
                  animeId={animeId}
                  title={animeTitle}
                  episode={effectiveEpisode}
                  hasPrev={
                    hlsIdx > 0 || (hlsIdx === -1 && selectedEpisode > 1)
                  }
                  hasNext={
                    (hlsIdx >= 0 && hlsIdx < hlsEpisodes.length - 1) ||
                    selectedEpisode < totalEpisodes
                  }
                  onPrev={() => {
                    if (hlsIdx > 0) {
                      onEpisodeChange(hlsEpisodes[hlsIdx - 1].ordinal)
                    } else if (selectedEpisode > 1) {
                      onEpisodeChange(selectedEpisode - 1)
                    }
                  }}
                  onNext={() => {
                    if (hlsIdx >= 0 && hlsIdx < hlsEpisodes.length - 1) {
                      onEpisodeChange(hlsEpisodes[hlsIdx + 1].ordinal)
                    } else if (selectedEpisode < totalEpisodes) {
                      onEpisodeChange(selectedEpisode + 1)
                    }
                  }}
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
