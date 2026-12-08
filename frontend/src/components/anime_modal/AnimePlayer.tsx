import React, { useEffect, useState } from 'react'
import { MxSelect, MxSelectOption, MxSelectGroup } from '../MxSelect'
import {
  HlsEpisode,
  HlsQualitySource,
  resolveDirectStream,
} from '../../api/client'
import { ShikiPlayer } from './ShikiPlayer'

interface AnimePlayerProps {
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
}

export function AnimePlayer({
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
}: AnimePlayerProps) {
  const isAniLibriaCdn =
    selectedSource === 'AniLibria CDN' && Boolean(activeHlsEpisode)
  const [resolvedSources, setResolvedSources] = useState<
    HlsQualitySource[] | null
  >(null)
  const [resolving, setResolving] = useState(false)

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
        setResolvedSources(res.resolved && res.sources.length > 0 ? res.sources : [])
      })
      .catch(() => {
        if (!cancelled) setResolvedSources([])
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
          padding: '15px 22px',
          background: playerOpen ? 'rgba(var(--accent-rgb), 0.08)' : 'none',
          border: 'none',
          borderBottom: playerOpen ? '1px solid var(--card-border)' : 'none',
          borderRadius: playerOpen ? '20px 20px 0 0' : '20px',
          color: 'var(--text-primary)',
          display: 'flex',
          alignItems: 'center',
          justifyContent: 'space-between',
          cursor: 'pointer',
          transition: 'all 0.2s ease',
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
              width: 30,
              height: 30,
              borderRadius: 9,
              background:
                'linear-gradient(135deg, var(--accent) 0%, #8b5cf6 100%)',
              display: 'flex',
              alignItems: 'center',
              justifyContent: 'center',
              boxShadow: '0 2px 12px rgba(var(--accent-rgb), 0.4)',
            }}
          >
            <i
              className="ti ti-player-play-filled"
              style={{ color: '#fff', fontSize: 13 }}
            />
          </div>
          <span
            style={{
              fontWeight: 800,
              fontSize: 13.5,
              letterSpacing: '0.04em',
            }}
          >
            ОНЛАЙН ПРОСМОТР
          </span>

          <div
            style={{
              display: 'flex',
              alignItems: 'center',
              gap: 6,
              fontSize: 12,
              color: 'var(--text-muted)',
              padding: '3px 10px',
              borderRadius: 999,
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
          </div>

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
              <ShikiPlayer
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
              />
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
