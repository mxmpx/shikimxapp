import React, { useEffect, useState } from 'react'
import {
  AnimeEnrichTag,
  AnimeMangaAdaptation,
  AnimeVndbInfo,
  AnimeWatchOrder,
  SakugaClip,
  fetchAnimeEnrichSection,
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

const MiniShikiPlayer = React.lazy(async () => ({
  default: (await import('./MiniShikiPlayer')).MiniShikiPlayer,
}))

function buildClipDownloadUrl(url: string, filename: string): string {
  const params = new URLSearchParams({ url, filename })
  return `/api/media/download_clip?${params.toString()}`
}

type EnrichPanelKey = 'manga' | 'tropes' | 'watch_order' | 'sakuga'

interface AnimeEnrichBlocksProps {
  animeId: number
  animeName: string
  animeKind?: string
  animeSource?: string
  related?: RelatedItem[]
  onOpenAnime: (id: number) => void
  onOpenManga?: (id: number) => void
}

export function AnimeEnrichBlocks({
  animeId,
  animeName,
  animeKind = '',
  animeSource = '',
  related = [],
  onOpenAnime,
  onOpenManga,
}: AnimeEnrichBlocksProps) {
  const [openPanels, setOpenPanels] = useState<Record<EnrichPanelKey, boolean>>(
    {
      manga: false,
      tropes: false,
      watch_order: false,
      sakuga: false,
    }
  )
  const [loadingPanels, setLoadingPanels] = useState<
    Record<EnrichPanelKey, boolean>
  >({
    manga: false,
    tropes: false,
    watch_order: false,
    sakuga: false,
  })
  const [loadedPanels, setLoadedPanels] = useState<
    Record<EnrichPanelKey, boolean>
  >({
    manga: false,
    tropes: false,
    watch_order: false,
    sakuga: false,
  })

  const [mangaAdaptation, setMangaAdaptation] =
    useState<AnimeMangaAdaptation | null>(null)
  const [vndb, setVndb] = useState<AnimeVndbInfo | null>(null)
  const [tags, setTags] = useState<AnimeEnrichTag[]>([])
  const [watchOrder, setWatchOrder] = useState<AnimeWatchOrder | null>(null)
  const [sakugaClips, setSakugaClips] = useState<SakugaClip[]>([])

  const [showSpoilers, setShowSpoilers] = useState(false)
  const [showAllAdaptation, setShowAllAdaptation] = useState(false)
  const [watchOrderIdx, setWatchOrderIdx] = useState(0)
  const [activeClipId, setActiveClipId] = useState<number | null>(null)
  const { startClipDownload } = useDownloadManager()

  // Reset all on-demand panels when switching to another anime (zero auto-fetches!)
  useEffect(() => {
    setOpenPanels({
      manga: false,
      tropes: false,
      watch_order: false,
      sakuga: false,
    })
    setLoadingPanels({
      manga: false,
      tropes: false,
      watch_order: false,
      sakuga: false,
    })
    setLoadedPanels({
      manga: false,
      tropes: false,
      watch_order: false,
      sakuga: false,
    })
    setMangaAdaptation(null)
    setVndb(null)
    setTags([])
    setWatchOrder(null)
    setSakugaClips([])
    setShowSpoilers(false)
    setShowAllAdaptation(false)
    setWatchOrderIdx(0)
    setActiveClipId(null)
  }, [animeId, animeName])

  // On-demand fetch: Manga / VNDB
  useEffect(() => {
    if (!openPanels.manga || loadedPanels.manga || !animeId) return
    let active = true
    setLoadingPanels((prev) => ({ ...prev, manga: true }))
    fetchAnimeEnrichSection(animeId, 'manga', animeName, animeSource)
      .then((res) => {
        if (!active) return
        setMangaAdaptation(res?.manga_adaptation ?? null)
        setVndb(res?.vndb ?? null)
        setLoadedPanels((prev) => ({ ...prev, manga: true }))
      })
      .catch(() => {
        if (active) setLoadedPanels((prev) => ({ ...prev, manga: true }))
      })
      .finally(() => {
        if (active) setLoadingPanels((prev) => ({ ...prev, manga: false }))
      })
    return () => {
      active = false
    }
  }, [openPanels.manga, loadedPanels.manga, animeId, animeName, animeSource])

  // On-demand fetch: Tropes & Tags (AniList)
  useEffect(() => {
    if (!openPanels.tropes || loadedPanels.tropes || !animeId) return
    let active = true
    setLoadingPanels((prev) => ({ ...prev, tropes: true }))
    fetchAnimeEnrichSection(animeId, 'tropes')
      .then((res) => {
        if (!active) return
        setTags(res?.tags || [])
        setLoadedPanels((prev) => ({ ...prev, tropes: true }))
      })
      .catch(() => {
        if (active) setLoadedPanels((prev) => ({ ...prev, tropes: true }))
      })
      .finally(() => {
        if (active) setLoadingPanels((prev) => ({ ...prev, tropes: false }))
      })
    return () => {
      active = false
    }
  }, [openPanels.tropes, loadedPanels.tropes, animeId])

  // On-demand fetch: Franchise Watch Order
  useEffect(() => {
    if (!openPanels.watch_order || loadedPanels.watch_order || !animeId) return
    let active = true
    setLoadingPanels((prev) => ({ ...prev, watch_order: true }))
    fetchAnimeEnrichSection(animeId, 'watch_order')
      .then((res) => {
        if (!active) return
        setWatchOrder(res?.watch_order ?? null)
        setLoadedPanels((prev) => ({ ...prev, watch_order: true }))
      })
      .catch(() => {
        if (active) setLoadedPanels((prev) => ({ ...prev, watch_order: true }))
      })
      .finally(() => {
        if (active)
          setLoadingPanels((prev) => ({ ...prev, watch_order: false }))
      })
    return () => {
      active = false
    }
  }, [openPanels.watch_order, loadedPanels.watch_order, animeId])

  // On-demand fetch: Sakugabooru clips
  useEffect(() => {
    if (!openPanels.sakuga || loadedPanels.sakuga || !animeId) return
    let active = true
    setLoadingPanels((prev) => ({ ...prev, sakuga: true }))
    fetchAnimeSakuga(animeId, animeName)
      .then((clips) => {
        if (!active) return
        setSakugaClips(clips)
        setLoadedPanels((prev) => ({ ...prev, sakuga: true }))
      })
      .catch(() => {
        if (active) setLoadedPanels((prev) => ({ ...prev, sakuga: true }))
      })
      .finally(() => {
        if (active) setLoadingPanels((prev) => ({ ...prev, sakuga: false }))
      })
    return () => {
      active = false
    }
  }, [openPanels.sakuga, loadedPanels.sakuga, animeId, animeName])

  const togglePanel = (key: EnrichPanelKey) => {
    setOpenPanels((prev) => ({ ...prev, [key]: !prev[key] }))
  }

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

  const relatedManga = related.find(
    (r) => r.url && (r.url.includes('/mangas/') || r.url.includes('/ranobe/'))
  )

  const safeTags = tags.filter((t) => !t.spoiler)
  const spoilerTags = tags.filter((t) => t.spoiler)
  const visibleTags = showSpoilers ? tags : safeTags

  const activeOrder =
    watchOrder?.orders?.[watchOrderIdx] || watchOrder?.orders?.[0]

  const buttons: {
    key: EnrichPanelKey
    label: string
    icon: string
    badge?: number
  }[] = [
    { key: 'manga', label: 'Где читать мангу', icon: 'ti-book-2' },
    {
      key: 'tropes',
      label: 'Тропы и теги',
      icon: 'ti-tags',
      badge: loadedPanels.tropes && tags.length > 0 ? tags.length : undefined,
    },
    { key: 'watch_order', label: 'Порядок просмотра', icon: 'ti-route' },
    {
      key: 'sakuga',
      label: 'Сакуга',
      icon: 'ti-sparkles',
      badge:
        loadedPanels.sakuga && sakugaClips.length > 0
          ? sakugaClips.length
          : undefined,
    },
  ]

  return (
    <div className="mx-enrich-stack">
      {/* On-demand section buttons */}
      <div
        className="mx-enrich-triggers"
        role="group"
        aria-label="Дополнительные разделы аниме"
      >
        {buttons.map((btn) => {
          const isOpen = openPanels[btn.key]
          const isLoading = loadingPanels[btn.key]
          return (
            <button
              key={btn.key}
              type="button"
              className={`mx-enrich-trigger-btn ${isOpen ? 'active' : ''}`}
              onClick={() => togglePanel(btn.key)}
              aria-expanded={isOpen}
            >
              <i
                className={
                  isLoading ? 'ti ti-loader-2 mx-spin-icon' : `ti ${btn.icon}`
                }
              />
              <span>{btn.label}</span>
              {btn.badge !== undefined && (
                <span className="mx-enrich-pill">{btn.badge}</span>
              )}
              <i
                className={`ti ${isOpen ? 'ti-chevron-up' : 'ti-chevron-down'} mx-enrich-trigger-chevron`}
              />
            </button>
          )
        })}
      </div>

      {/* MangaUpdates Adaptation & VNDB Source Panel */}
      {openPanels.manga &&
        (loadingPanels.manga && !loadedPanels.manga ? (
          <div className="mx-enrich-card">
            <div className="mx-ondemand-status">
              <i className="ti ti-loader-2 mx-spin-icon" />
              <span>Ищем информацию об экранизации манги…</span>
            </div>
          </div>
        ) : mangaAdaptation || vndb ? (
          <div className="mx-enrich-source-grid">
            {mangaAdaptation &&
              (() => {
                const pair = selectAdaptationPair(
                  mangaAdaptation.start,
                  mangaAdaptation.end,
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
                          {showAllAdaptation
                            ? 'Только этот сезон'
                            : 'Все сезоны'}
                        </button>
                      )}
                    </div>
                    <div className="mx-enrich-kv-list">
                      {mangaAdaptation.start && (
                        <div className="mx-enrich-kv">
                          <span className="mx-enrich-k">
                            Начало экранизации
                          </span>
                          <span className="mx-enrich-v">
                            {showAllAdaptation
                              ? translateMangaUpdatesText(mangaAdaptation.start)
                              : pair.start}
                          </span>
                        </div>
                      )}
                      {mangaAdaptation.end && (
                        <div className="mx-enrich-kv">
                          <span className="mx-enrich-k">Конец экранизации</span>
                          <span className="mx-enrich-v">
                            {showAllAdaptation
                              ? translateMangaUpdatesText(mangaAdaptation.end)
                              : pair.end}
                          </span>
                        </div>
                      )}
                      {mangaAdaptation.status && (
                        <div className="mx-enrich-kv">
                          <span className="mx-enrich-k">Выход оригинала</span>
                          <span className="mx-enrich-v">
                            {translateMangaUpdatesText(mangaAdaptation.status)}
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
                      {mangaAdaptation.url && (
                        <a
                          href={mangaAdaptation.url}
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

            {vndb && (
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
                    <span className="mx-enrich-v">{vndb.title}</span>
                  </div>
                  {vndb.rating !== null && (
                    <div className="mx-enrich-kv">
                      <span className="mx-enrich-k">Оценка VNDB</span>
                      <span className="mx-enrich-v">
                        ★ {vndb.rating.toFixed(2)} (
                        {vndb.votecount.toLocaleString('ru-RU')})
                      </span>
                    </div>
                  )}
                  {vndb.length_hours !== null && (
                    <div className="mx-enrich-kv">
                      <span className="mx-enrich-k">Прохождение</span>
                      <span className="mx-enrich-v">
                        ~{vndb.length_hours} ч.
                      </span>
                    </div>
                  )}
                  {vndb.has_russian && (
                    <div className="mx-enrich-kv">
                      <span className="mx-enrich-k">Перевод</span>
                      <span
                        className="mx-enrich-v"
                        style={{ color: 'var(--success)' }}
                      >
                        Есть русский перевод
                      </span>
                    </div>
                  )}
                </div>
                <div className="mx-enrich-actions">
                  <a
                    href={vndb.url}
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
        ) : (
          <div className="mx-enrich-card">
            <div className="mx-ondemand-status">
              <i className="ti ti-book-off" />
              <span>Информация о главах манги после аниме не найдена</span>
            </div>
            {relatedManga && onOpenManga && (
              <div className="mx-enrich-actions">
                <button
                  type="button"
                  className="mx-enrich-cta"
                  onClick={() => onOpenManga(Number(relatedManga.id))}
                >
                  <i className="ti ti-book" />
                  <span>Открыть связанную мангу в читалке</span>
                </button>
              </div>
            )}
          </div>
        ))}

      {/* AniList Weighted Tropes / Tags Panel */}
      {openPanels.tropes &&
        (loadingPanels.tropes && !loadedPanels.tropes ? (
          <div className="mx-enrich-card">
            <div className="mx-ondemand-status">
              <i className="ti ti-loader-2 mx-spin-icon" />
              <span>Загружаем тропы и теги…</span>
            </div>
          </div>
        ) : tags.length > 0 ? (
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
                  <i
                    className={`ti ${showSpoilers ? 'ti-eye-off' : 'ti-eye'}`}
                  />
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
        ) : (
          <div className="mx-enrich-card">
            <div className="mx-ondemand-status">
              <i className="ti ti-tags-off" />
              <span>Тропы и теги для этого аниме не найдены</span>
            </div>
          </div>
        ))}

      {/* Franchise Watch Order Panel */}
      {openPanels.watch_order &&
        (loadingPanels.watch_order && !loadedPanels.watch_order ? (
          <div className="mx-enrich-card">
            <div className="mx-ondemand-status">
              <i className="ti ti-loader-2 mx-spin-icon" />
              <span>Загружаем порядок просмотра франшизы…</span>
            </div>
          </div>
        ) : watchOrder && activeOrder ? (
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
        ) : (
          <div className="mx-enrich-card">
            <div className="mx-ondemand-status">
              <i className="ti ti-route-off" />
              <span>Порядок просмотра для этого аниме не найден</span>
            </div>
          </div>
        ))}

      {/* Sakugabooru Key Animation Clips Panel */}
      {openPanels.sakuga &&
        (loadingPanels.sakuga && !loadedPanels.sakuga ? (
          <div className="mx-enrich-card">
            <div className="mx-ondemand-status">
              <i className="ti ti-loader-2 mx-spin-icon" />
              <span>Загружаем сакуга-клипы…</span>
            </div>
          </div>
        ) : sakugaClips.length > 0 ? (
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
                  <React.Suspense
                    fallback={<span role="status">Загрузка...</span>}
                  >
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
                  </React.Suspense>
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
          })()
        ) : (
          <div className="mx-enrich-card">
            <div className="mx-ondemand-status">
              <i className="ti ti-movie-off" />
              <span>Сакуга-клипы для этого аниме не найдены</span>
            </div>
          </div>
        ))}
    </div>
  )
}
