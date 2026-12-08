import React, { useEffect } from 'react'
import { MxSelect, MxSelectOption } from '../MxSelect'
import { HlsEpisode } from '../../api/client'
import { ShikiPlayer } from './ShikiPlayer'

interface AnimePlayerProps {
  playerOpen: boolean
  setPlayerOpen: (open: boolean) => void
  selectedEpisode: number
  onEpisodeChange: (ep: string | number) => void
  episodeOptions: MxSelectOption[]
  hlsEpisodes: HlsEpisode[]
  hlsLoading: boolean
  isPlaying: boolean
  setIsPlaying: (playing: boolean) => void
  miniPlayerActive: boolean
  setMiniPlayerActive: (active: boolean) => void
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
  hlsEpisodes,
  hlsLoading,
  isPlaying,
  setIsPlaying,
  miniPlayerActive,
  setMiniPlayerActive,
  totalEpisodes,
  animeTitle,
  shikiUrl,
}: AnimePlayerProps) {
  const activeEpisode =
    hlsEpisodes.find((ep) => ep.ordinal === selectedEpisode) ||
    hlsEpisodes[selectedEpisode - 1] ||
    null

  const currentIdx = activeEpisode
    ? hlsEpisodes.findIndex((ep) => ep.id === activeEpisode.id)
    : -1

  useEffect(() => {
    if (miniPlayerActive) {
      document.body.classList.add('has-mini-player')
    } else {
      document.body.classList.remove('has-mini-player')
    }
    return () => {
      document.body.classList.remove('has-mini-player')
    }
  }, [miniPlayerActive])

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
            <span style={{ color: 'rgba(255,255,255,0.25)' }}>•</span>
            <span style={{ color: 'var(--accent)', fontWeight: 600 }}>
              ShikiPlayer HLS
            </span>
          </div>
        </div>

        <i
          className={`ti ti-chevron-down`}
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
          {/* Episode selector bar */}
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
            <div style={{ flex: '1 1 220px', minWidth: 0 }}>
              <MxSelect
                label="Серия"
                sublabel={`(${hlsEpisodes.length || totalEpisodes} эп.)`}
                icon="ti ti-layout-grid"
                value={selectedEpisode}
                onChange={onEpisodeChange}
                options={episodeOptions}
                searchable={episodeOptions.length > 10}
                searchPlaceholder="Номер серии..."
              />
            </div>

            <div
              style={{
                display: 'flex',
                alignItems: 'center',
                gap: 8,
                fontSize: 12,
                color: 'var(--text-muted)',
                paddingBottom: 6,
              }}
            >
              <span>Space — пауза · ←/→ ±5с · J/L ±10с · F — экран</span>
            </div>
          </div>

          {/* Placeholder while video is docked in floating mini-player */}
          {miniPlayerActive && (
            <div
              style={{
                borderRadius: 14,
                padding: '22px 20px',
                background: 'rgba(var(--accent-rgb), 0.06)',
                border: '1px dashed rgba(var(--accent-rgb), 0.35)',
                display: 'flex',
                alignItems: 'center',
                justifyContent: 'space-between',
                gap: 12,
                flexWrap: 'wrap',
              }}
            >
              <div
                style={{
                  display: 'flex',
                  alignItems: 'center',
                  gap: 10,
                  color: 'var(--text-secondary)',
                  fontSize: 13,
                }}
              >
                <i
                  className="ti ti-picture-in-picture"
                  style={{ fontSize: 18, color: 'var(--accent)' }}
                />
                <span>
                  Мини-плеер активен в правом нижнем углу — можно листать
                  страницу, не прерывая просмотр
                </span>
              </div>
              <button
                type="button"
                onClick={() => setMiniPlayerActive(false)}
                style={{
                  padding: '7px 14px',
                  borderRadius: 8,
                  border: '1px solid rgba(var(--accent-rgb), 0.4)',
                  background: 'rgba(var(--accent-rgb), 0.16)',
                  color: '#fff',
                  fontSize: 12.5,
                  fontWeight: 600,
                  cursor: 'pointer',
                }}
              >
                Вернуть сюда
              </button>
            </div>
          )}

          {/* Custom HLS Video Viewport */}
          <div
            className={miniPlayerActive ? 'mini-player-floating' : undefined}
            style={
              miniPlayerActive
                ? {
                    position: 'fixed',
                    bottom: 20,
                    right: 20,
                    width: 'min(420px, calc(100vw - 32px))',
                    zIndex: 99990,
                    background: '#07080d',
                    borderRadius: 14,
                    border: '1px solid rgba(var(--accent-rgb), 0.45)',
                    display: 'flex',
                    flexDirection: 'column',
                    overflow: 'hidden',
                    boxShadow: '0 18px 48px rgba(0, 0, 0, 0.85)',
                  }
                : {
                    aspectRatio: '16/9',
                    borderRadius: 16,
                    background: '#040509',
                    border: '1px solid var(--card-border)',
                    position: 'relative',
                    overflow: 'hidden',
                    boxShadow: '0 12px 36px rgba(0,0,0,0.65)',
                  }
            }
          >
            {miniPlayerActive && (
              <div
                style={{
                  display: 'flex',
                  alignItems: 'center',
                  justifyContent: 'space-between',
                  gap: 8,
                  padding: '6px 10px',
                  background: 'rgba(13, 14, 22, 0.96)',
                  borderBottom: '1px solid rgba(255, 255, 255, 0.08)',
                  fontSize: 12,
                  color: 'var(--text-primary)',
                }}
              >
                <span
                  style={{
                    fontWeight: 600,
                    overflow: 'hidden',
                    textOverflow: 'ellipsis',
                    whiteSpace: 'nowrap',
                  }}
                >
                  Серия {selectedEpisode} · {animeTitle}
                </span>
                <div style={{ display: 'flex', alignItems: 'center', gap: 4 }}>
                  <button
                    type="button"
                    onClick={() => setMiniPlayerActive(false)}
                    title="Обычный вид"
                    aria-label="Вернуть обычный вид плеера"
                    style={{
                      width: 28,
                      height: 28,
                      borderRadius: 6,
                      border: 'none',
                      background: 'rgba(255, 255, 255, 0.08)',
                      color: '#fff',
                      cursor: 'pointer',
                      display: 'inline-flex',
                      alignItems: 'center',
                      justifyContent: 'center',
                    }}
                  >
                    <i
                      className="ti ti-arrows-maximize"
                      style={{ fontSize: 14 }}
                    />
                  </button>
                  <button
                    type="button"
                    onClick={() => {
                      setMiniPlayerActive(false)
                      setIsPlaying(false)
                    }}
                    title="Закрыть мини-плеер"
                    aria-label="Закрыть мини-плеер"
                    style={{
                      width: 28,
                      height: 28,
                      borderRadius: 6,
                      border: 'none',
                      background: 'rgba(239, 68, 68, 0.16)',
                      color: '#fca5a5',
                      cursor: 'pointer',
                      display: 'inline-flex',
                      alignItems: 'center',
                      justifyContent: 'center',
                    }}
                  >
                    <i className="ti ti-x" style={{ fontSize: 14 }} />
                  </button>
                </div>
              </div>
            )}

            <div
              style={{
                width: '100%',
                height: miniPlayerActive ? undefined : '100%',
                aspectRatio: miniPlayerActive ? '16/9' : undefined,
              }}
            >
              {hlsLoading ? (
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
                  <span>Загрузка HLS-потока AniLibria...</span>
                </div>
              ) : activeEpisode ? (
                <ShikiPlayer
                  title={animeTitle}
                  episode={activeEpisode}
                  hasPrev={currentIdx > 0}
                  hasNext={
                    currentIdx >= 0 && currentIdx < hlsEpisodes.length - 1
                  }
                  onPrev={() => {
                    if (currentIdx > 0) {
                      onEpisodeChange(hlsEpisodes[currentIdx - 1].ordinal)
                    }
                  }}
                  onNext={() => {
                    if (
                      currentIdx >= 0 &&
                      currentIdx < hlsEpisodes.length - 1
                    ) {
                      onEpisodeChange(hlsEpisodes[currentIdx + 1].ordinal)
                    }
                  }}
                  autoPlay={isPlaying}
                  onPlayingChange={setIsPlaying}
                />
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
                    Прямой HLS-поток для серии {selectedEpisode} не найден
                  </div>
                  <div
                    style={{
                      fontSize: 12.5,
                      color: 'var(--text-muted)',
                      maxWidth: 420,
                    }}
                  >
                    Тайтл отсутствует в базе AniLibria или серия ещё не вышла в
                    озвучке AniLibria.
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

          {/* Bottom Episode Navigation & Mini-Player Bar */}
          <div
            style={{
              display: 'flex',
              alignItems: 'center',
              justifyContent: 'space-between',
              gap: 10,
              flexWrap: 'wrap',
            }}
          >
            <div style={{ display: 'flex', alignItems: 'center', gap: 8 }}>
              <button
                type="button"
                disabled={currentIdx <= 0}
                onClick={() => {
                  if (currentIdx > 0) {
                    onEpisodeChange(hlsEpisodes[currentIdx - 1].ordinal)
                  }
                }}
                style={{
                  padding: '7px 14px',
                  borderRadius: 8,
                  background: 'rgba(255,255,255,0.06)',
                  border: '1px solid rgba(255,255,255,0.1)',
                  color:
                    currentIdx <= 0
                      ? 'var(--text-dim)'
                      : 'var(--text-primary)',
                  fontSize: 12.5,
                  fontWeight: 600,
                  cursor: currentIdx <= 0 ? 'default' : 'pointer',
                  display: 'flex',
                  alignItems: 'center',
                  gap: 6,
                  opacity: currentIdx <= 0 ? 0.45 : 1,
                }}
              >
                <i className="ti ti-player-skip-back" />
                <span>Пред. серия</span>
              </button>

              <button
                type="button"
                disabled={
                  currentIdx < 0 || currentIdx >= hlsEpisodes.length - 1
                }
                onClick={() => {
                  if (
                    currentIdx >= 0 &&
                    currentIdx < hlsEpisodes.length - 1
                  ) {
                    onEpisodeChange(hlsEpisodes[currentIdx + 1].ordinal)
                  }
                }}
                style={{
                  padding: '7px 14px',
                  borderRadius: 8,
                  background: 'rgba(var(--accent-rgb), 0.14)',
                  border: '1px solid rgba(var(--accent-rgb), 0.35)',
                  color: 'var(--text-primary)',
                  fontSize: 12.5,
                  fontWeight: 600,
                  cursor:
                    currentIdx < 0 || currentIdx >= hlsEpisodes.length - 1
                      ? 'default'
                      : 'pointer',
                  display: 'flex',
                  alignItems: 'center',
                  gap: 6,
                  opacity:
                    currentIdx < 0 || currentIdx >= hlsEpisodes.length - 1
                      ? 0.45
                      : 1,
                }}
              >
                <span>След. серия</span>
                <i className="ti ti-player-skip-forward" />
              </button>
            </div>

            <button
              type="button"
              onClick={() => setMiniPlayerActive(!miniPlayerActive)}
              style={{
                padding: '7px 14px',
                borderRadius: 8,
                background: miniPlayerActive
                  ? 'rgba(var(--accent-rgb), 0.2)'
                  : 'rgba(255,255,255,0.06)',
                border: miniPlayerActive
                  ? '1px solid rgba(var(--accent-rgb), 0.45)'
                  : '1px solid rgba(255,255,255,0.1)',
                color: 'var(--text-primary)',
                fontSize: 12.5,
                fontWeight: 600,
                cursor: 'pointer',
                display: 'flex',
                alignItems: 'center',
                gap: 6,
              }}
            >
              <i className="ti ti-picture-in-picture-top" />
              <span>{miniPlayerActive ? 'Обычный вид' : 'Мини-плеер'}</span>
            </button>
          </div>
        </div>
      )}
    </div>
  )
}
