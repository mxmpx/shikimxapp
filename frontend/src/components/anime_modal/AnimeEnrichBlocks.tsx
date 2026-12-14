import React, { useEffect, useState } from 'react'
import {
  AnimeEnrichResponse,
  SakugaClip,
  fetchAnimeSakuga,
} from '../../api/client'
import { RelatedItem } from '../../types/anime'
import { useDownloadManager } from '../../context/DownloadManagerContext'
import {
  selectAdaptationPair,
  translateAnilistTag,
  translateMangaUpdatesText,
  translateWatchOrderName,
} from '../../utils/anilistTagsRu'
import { MiniShikiPlayer } from './MiniShikiPlayer'

function buildClipDownloadUrl(url: string, filename: string): string {
  const params = new URLSearchParams({ url, filename })
  return `/api/media/download_clip?${params.toString()}`
}

interface AnimeEnrichBlocksProps {
  animeId: number
  animeName: string
  animeKind?: string
  enrich: AnimeEnrichResponse | null
  related?: RelatedItem[]
  onOpenAnime: (id: number) => void
  onOpenManga?: (id: number) => void
}

export function AnimeEnrichBlocks({
  animeId,
  animeName,
  animeKind = '',
  enrich,
  related = [],
  onOpenAnime,
  onOpenManga,
}: AnimeEnrichBlocksProps) {
  const [showSpoilers, setShowSpoilers] = useState(false)
  const [showAllAdaptation, setShowAllAdaptation] = useState(false)
  const [watchOrderIdx, setWatchOrderIdx] = useState(0)
  const [sakugaClips, setSakugaClips] = useState<SakugaClip[]>([])
  const [activeClipId, setActiveClipId] = useState<number | null>(null)
  const { startClipDownload } = useDownloadManager()

  const handleDownloadSakuga = (clip: SakugaClip) => {
    const ext = clip.ext ? `.${clip.ext}` : '.mp4'
    const fname = `${animeName || 'Anime'} - Sakuga ${clip.id}${ext}`
    void startClipDownload({
      title: animeName || 'Аниме',
      subtitle: `Сакуга #${clip.id} (★ ${clip.score})`,
      proxyUrl: buildClipDownloadUrl(clip.file_url, fname),
      filename: fname,
    })
  }

  useEffect(() => {
    setShowSpoilers(false)
    setShowAllAdaptation(false)
    setWatchOrderIdx(0)
    setActiveClipId(null)
    setSakugaClips([])
    if (!animeId || !animeName) return
    let active = true
    fetchAnimeSakuga(animeId, animeName)
      .then((clips) => {
        if (active) setSakugaClips(clips)
      })
      .catch(() => {})
    return () => {
      active = false
    }
  }, [animeId, animeName])

  const relatedManga = related.find(
    (r) => r.url && (r.url.includes('/mangas/') || r.url.includes('/ranobe/'))
  )

  const tags = enrich?.tags || []
  const safeTags = tags.filter((t) => !t.spoiler)
  const spoilerTags = tags.filter((t) => t.spoiler)
  const visibleTags = showSpoilers ? tags : safeTags

  const watchOrder = enrich?.watch_order
  const activeOrder =
    watchOrder?.orders?.[watchOrderIdx] || watchOrder?.orders?.[0]

  const hasAny =
    Boolean(enrich?.manga_adaptation) ||
    Boolean(enrich?.vndb) ||
    Boolean(enrich?.schedule?.delayed) ||
    tags.length > 0 ||
    Boolean(activeOrder) ||
    sakugaClips.length > 0

  if (!hasAny) return null

  return (
    <div className="mx-enrich-stack">
      {/* Broadcast Delay Alert (AnimeSchedule) */}
      {enrich?.schedule?.delayed && (
        <div className="mx-enrich-alert">
          <i className="ti ti-alert-triangle" />
          <span>
            Перенос эфира:{' '}
            {enrich.schedule.delayed_text ||
              'выход новой серии временно отложен'}
          </span>
        </div>
      )}

      {/* MangaUpdates Adaptation & VNDB Source Row */}
      {(enrich?.manga_adaptation || enrich?.vndb) && (
        <div className="mx-enrich-source-grid">
          {enrich.manga_adaptation &&
            (() => {
              const pair = selectAdaptationPair(
                enrich.manga_adaptation.start,
                enrich.manga_adaptation.end,
                animeName,
                animeKind
              )
              const canToggleAll = pair.hasMultiple
              return (
                <div className="mx-enrich-card">
                  <div className="mx-enrich-card-head">
                    <i
                      className="ti ti-book-2"
                      style={{ color: 'var(--accent)', fontSize: 15 }}
                    />
                    <span>Где читать мангу после аниме</span>
                    {canToggleAll && (
                      <button
                        type="button"
                        className="mx-enrich-link"
                        style={{ marginLeft: 'auto', padding: '3px 8px' }}
                        onClick={() => setShowAllAdaptation((v) => !v)}
                      >
                        {showAllAdaptation ? 'Только этот сезон' : 'Все сезоны'}
                      </button>
                    )}
                  </div>
                  <div className="mx-enrich-kv-list">
                    {enrich.manga_adaptation.start && (
                      <div className="mx-enrich-kv">
                        <span className="mx-enrich-k">Начало экранизации</span>
                        <span className="mx-enrich-v">
                          {showAllAdaptation
                            ? translateMangaUpdatesText(
                                enrich.manga_adaptation.start
                              )
                            : pair.start}
                        </span>
                      </div>
                    )}
                    {enrich.manga_adaptation.end && (
                      <div className="mx-enrich-kv">
                        <span className="mx-enrich-k">Конец экранизации</span>
                        <span className="mx-enrich-v">
                          {showAllAdaptation
                            ? translateMangaUpdatesText(
                                enrich.manga_adaptation.end
                              )
                            : pair.end}
                        </span>
                      </div>
                    )}
                    {enrich.manga_adaptation.status && (
                      <div className="mx-enrich-kv">
                        <span className="mx-enrich-k">Выход оригинала</span>
                        <span className="mx-enrich-v">
                          {translateMangaUpdatesText(
                            enrich.manga_adaptation.status
                          )}
                        </span>
                      </div>
                    )}
                  </div>
                  <div className="mx-enrich-actions">
                    {relatedManga && onOpenManga && (
                      <button
                        type="button"
                        className="mx-enrich-cta"
                        onClick={() => onOpenManga(Number(relatedManga.id))}
                      >
                        <i className="ti ti-book" />
                        <span>Открыть мангу в читалке</span>
                      </button>
                    )}
                    {enrich.manga_adaptation.url && (
                      <a
                        href={enrich.manga_adaptation.url}
                        target="_blank"
                        rel="noopener noreferrer"
                        className="mx-enrich-link"
                      >
                        <span>MangaUpdates</span>
                        <i className="ti ti-external-link" />
                      </a>
                    )}
                  </div>
                </div>
              )
            })()}

          {enrich.vndb && (
            <div className="mx-enrich-card">
              <div className="mx-enrich-card-head">
                <i
                  className="ti ti-device-gamepad-2"
                  style={{ color: 'var(--accent)', fontSize: 15 }}
                />
                <span>Первоисточник: Визуальная новелла</span>
              </div>
              <div className="mx-enrich-kv-list">
                <div className="mx-enrich-kv">
                  <span className="mx-enrich-k">Название</span>
                  <span className="mx-enrich-v">{enrich.vndb.title}</span>
                </div>
                {enrich.vndb.rating !== null && (
                  <div className="mx-enrich-kv">
                    <span className="mx-enrich-k">Оценка VNDB</span>
                    <span className="mx-enrich-v">
                      ★ {enrich.vndb.rating.toFixed(2)} (
                      {enrich.vndb.votecount.toLocaleString('ru-RU')})
                    </span>
                  </div>
                )}
                {enrich.vndb.length_hours !== null && (
                  <div className="mx-enrich-kv">
                    <span className="mx-enrich-k">Прохождение</span>
                    <span className="mx-enrich-v">
                      ~{enrich.vndb.length_hours} ч.
                    </span>
                  </div>
                )}
                {enrich.vndb.has_russian && (
                  <div className="mx-enrich-kv">
                    <span className="mx-enrich-k">Перевод</span>
                    <span className="mx-enrich-v" style={{ color: '#4ade80' }}>
                      Есть русский перевод
                    </span>
                  </div>
                )}
              </div>
              <div className="mx-enrich-actions">
                <a
                  href={enrich.vndb.url}
                  target="_blank"
                  rel="noopener noreferrer"
                  className="mx-enrich-link"
                >
                  <span>Открыть на VNDB</span>
                  <i className="ti ti-external-link" />
                </a>
              </div>
            </div>
          )}
        </div>
      )}

      {/* AniList Weighted Tropes / Tags */}
      {tags.length > 0 && (
        <div className="mx-enrich-card">
          <div className="mx-enrich-card-head">
            <i
              className="ti ti-tags"
              style={{ color: 'var(--accent)', fontSize: 15 }}
            />
            <span>Тропы и теги</span>
            {spoilerTags.length > 0 && (
              <button
                type="button"
                className="mx-enrich-spoiler-btn"
                onClick={() => setShowSpoilers((v) => !v)}
              >
                <i className={`ti ${showSpoilers ? 'ti-eye-off' : 'ti-eye'}`} />
                <span>
                  {showSpoilers
                    ? 'Скрыть спойлеры'
                    : `Спойлеры (${spoilerTags.length})`}
                </span>
              </button>
            )}
          </div>
          <div className="mx-enrich-tags-wrap">
            {visibleTags.map((tag) => (
              <span
                key={tag.name}
                className={`mx-enrich-tag ${tag.spoiler ? 'spoiler' : ''}`}
                title={tag.description || tag.name}
              >
                <span>{translateAnilistTag(tag.name)}</span>
                <span className="mx-enrich-tag-rank">{tag.rank}%</span>
              </span>
            ))}
          </div>
        </div>
      )}

      {/* Franchise Watch Order */}
      {watchOrder && activeOrder && (
        <div className="mx-enrich-card">
          <div className="mx-enrich-card-head">
            <i
              className="ti ti-route"
              style={{ color: 'var(--accent)', fontSize: 15 }}
            />
            <span>Порядок просмотра: {watchOrder.franchise}</span>
          </div>
          {watchOrder.orders.length > 1 && (
            <div className="mx-wo-tabs">
              {watchOrder.orders.map((ord, idx) => (
                <button
                  key={ord.name}
                  type="button"
                  className={`mx-wo-tab ${idx === watchOrderIdx ? 'active' : ''}`}
                  onClick={() => setWatchOrderIdx(idx)}
                >
                  {translateWatchOrderName(ord.name)}
                </button>
              ))}
            </div>
          )}
          <div className="mx-wo-steps">
            {activeOrder.steps.map((step, idx) => {
              const isCurrent = Number(step.mal_id) === Number(animeId)
              return (
                <button
                  key={`${step.mal_id}-${idx}`}
                  type="button"
                  className={`mx-wo-step ${isCurrent ? 'current' : ''}`}
                  onClick={() => {
                    if (!isCurrent) onOpenAnime(step.mal_id)
                  }}
                >
                  <span className="mx-wo-step-num">{idx + 1}</span>
                  <span className="mx-wo-step-title">{step.title}</span>
                </button>
              )
            })}
          </div>
        </div>
      )}

      {/* Sakugabooru Key Animation Clips */}
      {sakugaClips.length > 0 &&
        (() => {
          const activeClip =
            sakugaClips.find((c) => c.id === activeClipId) || null
          return (
            <div className="mx-enrich-card">
              <div className="mx-enrich-card-head">
                <i
                  className="ti ti-sparkles"
                  style={{ color: 'var(--accent)', fontSize: 15 }}
                />
                <span>
                  Сакуга — лучшие сцены анимации ({sakugaClips.length})
                </span>
              </div>

              {activeClip && (
                <MiniShikiPlayer
                  key={activeClip.file_url}
                  src={activeClip.file_url}
                  badge={`★ ${activeClip.score}`}
                  title={
                    activeClip.tags.slice(0, 4).join(' · ') || 'Сакуга-клип'
                  }
                  onDownload={() => handleDownloadSakuga(activeClip)}
                  loop
                  autoPlay
                  onClose={() => setActiveClipId(null)}
                />
              )}

              <div className="mx-sakuga-grid">
                {sakugaClips.map((clip) => {
                  const isPlaying = activeClipId === clip.id
                  return (
                    <div
                      key={clip.id}
                      className={`mx-sakuga-card ${isPlaying ? 'active' : ''}`}
                    >
                      <div className="mx-sakuga-media">
                        <button
                          type="button"
                          className="mx-sakuga-thumb-btn"
                          onClick={() =>
                            setActiveClipId(isPlaying ? null : clip.id)
                          }
                          aria-label={
                            isPlaying
                              ? 'Закрыть сакуга-клип'
                              : 'Воспроизвести сакуга-клип'
                          }
                        >
                          {clip.preview_url && (
                            <img
                              src={clip.preview_url}
                              alt=""
                              loading="lazy"
                              referrerPolicy="no-referrer"
                            />
                          )}
                          <span className="mx-sakuga-play-icon">
                            <i
                              className={
                                isPlaying
                                  ? 'ti ti-player-stop'
                                  : 'ti ti-player-play-filled'
                              }
                            />
                          </span>
                          <span className="mx-sakuga-score">
                            ★ {clip.score}
                          </span>
                        </button>
                      </div>
                      <div className="mx-sakuga-meta">
                        <div className="mx-sakuga-tags">
                          {clip.tags.slice(0, 3).map((t) => (
                            <span key={t} className="mx-sakuga-tag">
                              {t}
                            </span>
                          ))}
                        </div>
                        <div
                          style={{
                            display: 'inline-flex',
                            alignItems: 'center',
                            gap: 6,
                            flexShrink: 0,
                          }}
                        >
                          <button
                            type="button"
                            onClick={() => handleDownloadSakuga(clip)}
                            className="mx-sakuga-ext"
                            style={{
                              background: 'none',
                              border: 'none',
                              padding: 0,
                              cursor: 'pointer',
                            }}
                            title="Скачать сакуга-клип в менеджер загрузок"
                            aria-label="Скачать сакуга-клип"
                          >
                            <i className="ti ti-download" />
                          </button>
                          <a
                            href={clip.post_url}
                            target="_blank"
                            rel="noopener noreferrer"
                            className="mx-sakuga-ext"
                            title="Открыть на Sakugabooru"
                          >
                            <i className="ti ti-external-link" />
                          </a>
                        </div>
                      </div>
                    </div>
                  )
                })}
              </div>
            </div>
          )
        })()}
    </div>
  )
}
