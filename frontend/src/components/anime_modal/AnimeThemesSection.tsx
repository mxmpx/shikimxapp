import React, { useEffect, useState } from 'react'
import {
  AnimeThemeSong,
  AnimeThemesResponse,
  ArtistSongResult,
  fetchAnimeThemes,
  searchMusicByArtist,
} from '../../api/client'
import { useToast } from '../../context/ToastContext'
import { useDownloadManager } from '../../context/DownloadManagerContext'
import { getThemeYoutubeUrl } from '../../utils/themeMatch'
import { formatThemeEpisodesRu } from '../../utils/anilistTagsRu'

const MiniShikiPlayer = React.lazy(async () => ({
  default: (await import('./MiniShikiPlayer')).MiniShikiPlayer,
}))

const VALID_YT_ID_RE = /^[A-Za-z0-9_-]{6,20}$/

function formatDuration(sec: number): string {
  if (!sec || sec <= 0) return ''
  const mins = Math.floor(sec / 60)
  const rem = Math.floor(sec % 60)
  return `${mins}:${String(rem).padStart(2, '0')}`
}

function formatViews(views: number): string {
  if (!views || views <= 0) return ''
  if (views >= 1_000_000) return `${(views / 1_000_000).toFixed(1)}M`
  if (views >= 1_000) return `${Math.round(views / 1_000)}K`
  return String(views)
}

function buildClipDownloadUrl(url: string, filename: string): string {
  const params = new URLSearchParams({ url, filename })
  return `/api/media/download_clip?${params.toString()}`
}

interface AnimeThemesSectionProps {
  animeId: number
  animeName: string
  onOpenAnime?: (id: number) => void
}

export function AnimeThemesSection({
  animeId,
  animeName,
  onOpenAnime,
}: AnimeThemesSectionProps) {
  const { showToast } = useToast()
  const { startClipDownload } = useDownloadManager()
  const [isOpen, setIsOpen] = useState(false)
  const [loading, setLoading] = useState(false)
  const [loaded, setLoaded] = useState(false)
  const [data, setData] = useState<AnimeThemesResponse | null>(null)
  const [showAllOp, setShowAllOp] = useState(false)
  const [showAllEd, setShowAllEd] = useState(false)
  const [activeMediaSong, setActiveMediaSong] = useState<AnimeThemeSong | null>(
    null
  )
  const [artistQuery, setArtistQuery] = useState('')
  const [artistSongs, setArtistSongs] = useState<ArtistSongResult[]>([])
  const [loadingArtist, setLoadingArtist] = useState(false)

  useEffect(() => {
    setIsOpen(false)
    setLoading(false)
    setLoaded(false)
    setData(null)
    setShowAllOp(false)
    setShowAllEd(false)
    setActiveMediaSong(null)
    setArtistQuery('')
    setArtistSongs([])
  }, [animeId, animeName])

  useEffect(() => {
    if (!isOpen || loaded || !animeId || !animeName) return
    let active = true
    setLoading(true)
    fetchAnimeThemes(animeId, animeName)
      .then((res) => {
        if (!active) return
        setData(res)
        setLoaded(true)
      })
      .catch(() => {
        if (active) setLoaded(true)
      })
      .finally(() => {
        if (active) setLoading(false)
      })
    return () => {
      active = false
    }
  }, [isOpen, loaded, animeId, animeName])

  const inserts = data?.inserts || []
  const totalCount =
    (data?.openings.length || 0) + (data?.endings.length || 0) + inserts.length
  const hasTracks = totalCount > 0

  const handleCopy = async (song: AnimeThemeSong) => {
    const text = song.artist ? `${song.title} — ${song.artist}` : song.title
    try {
      await navigator.clipboard.writeText(text)
      showToast(`Скопировано: ${text}`, 'success')
    } catch {
      showToast('Не удалось скопировать название', 'error')
    }
  }

  const handleArtistSearch = async (artist: string) => {
    const q = artist.trim()
    if (!q) return
    if (artistQuery === q) {
      setArtistQuery('')
      setArtistSongs([])
      return
    }
    setArtistQuery(q)
    setLoadingArtist(true)
    try {
      const results = await searchMusicByArtist(q)
      setArtistSongs(results)
    } finally {
      setLoadingArtist(false)
    }
  }

  const renderColumn = (
    heading: string,
    prefix: 'OP' | 'ED' | 'IN',
    items: AnimeThemeSong[],
    expanded: boolean,
    setExpanded: (v: boolean) => void
  ) => {
    if (items.length === 0) return null
    const limit = 4
    const visible = expanded ? items : items.slice(0, limit)
    const hasMore = items.length > limit

    return (
      <div className="mx-themes-col">
        <div className="mx-themes-col-title">
          <i
            className={
              prefix === 'OP'
                ? 'ti ti-music'
                : prefix === 'ED'
                  ? 'ti ti-headphones'
                  : 'ti ti-sparkles'
            }
            style={{ color: 'var(--accent)', fontSize: 14 }}
          />
          <span>
            {heading} ({items.length})
          </span>
        </div>

        <div className="mx-themes-list">
          {visible.map((song, idx) => {
            const hasValidVideo = VALID_YT_ID_RE.test(song.video_id || '')
            const hasDirectMedia = Boolean(
              song.direct_video_url || song.direct_audio_url
            )
            const isPlayingDirect =
              activeMediaSong &&
              activeMediaSong.type === song.type &&
              activeMediaSong.number === song.number &&
              activeMediaSong.title === song.title
            const directMediaUrl =
              song.direct_video_url || song.direct_audio_url || ''
            const downloadHref = directMediaUrl
              ? buildClipDownloadUrl(
                  directMediaUrl,
                  `${animeName || 'Anime'} - ${prefix} ${song.number} ${song.title}`
                )
              : ''
            const ytHref = getThemeYoutubeUrl(song, animeName)
            const dur = formatDuration(song.duration)
            const views = formatViews(song.view_count)

            return (
              <div
                key={`${song.type}-${song.number}-${idx}`}
                className={`mx-theme-row ${isPlayingDirect ? 'active' : ''}`}
              >
                <span
                  className={`mx-theme-num ${prefix === 'OP' ? 'op' : prefix === 'ED' ? 'ed' : 'in'}`}
                >
                  {prefix} {song.number}
                </span>

                <div className="mx-theme-info">
                  <a
                    href={ytHref}
                    target="_blank"
                    rel="noopener noreferrer"
                    className="mx-theme-title"
                    title={song.title}
                  >
                    {song.title}
                  </a>
                  <div className="mx-theme-sub">
                    {song.artist && (
                      <button
                        type="button"
                        className="mx-theme-artist-btn"
                        onClick={() => handleArtistSearch(song.artist)}
                        title={`Найти другие треки ${song.artist} (AniSongDB)`}
                      >
                        {song.artist}
                      </button>
                    )}
                    {song.composer && song.composer !== song.artist && (
                      <button
                        type="button"
                        className="mx-theme-artist-btn"
                        onClick={() => handleArtistSearch(song.composer || '')}
                        title={`Композитор: ${song.composer} — найти треки`}
                      >
                        ♪ {song.composer}
                      </button>
                    )}
                    {song.episodes && (
                      <span className="mx-theme-ep">
                        {formatThemeEpisodesRu(song.episodes)}
                      </span>
                    )}
                    {dur && <span>{dur}</span>}
                    {views && (
                      <span title="Просмотров на YouTube">{views}</span>
                    )}
                  </div>
                </div>

                <div className="mx-theme-actions">
                  {hasDirectMedia && (
                    <button
                      type="button"
                      className={`mx-theme-btn ${isPlayingDirect ? 'active' : ''}`}
                      onClick={() =>
                        setActiveMediaSong(isPlayingDirect ? null : song)
                      }
                      title={
                        isPlayingDirect
                          ? 'Остановить'
                          : song.direct_video_url
                            ? 'Смотреть без титров (WebM)'
                            : 'Слушать трек'
                      }
                      aria-label={
                        isPlayingDirect ? 'Остановить' : 'Воспроизвести'
                      }
                    >
                      <i
                        className={
                          isPlayingDirect
                            ? 'ti ti-player-stop'
                            : 'ti ti-player-play-filled'
                        }
                      />
                    </button>
                  )}
                  {downloadHref && (
                    <button
                      type="button"
                      className="mx-theme-btn"
                      onClick={() => {
                        const ext = song.direct_video_url ? '.webm' : '.mp3'
                        void startClipDownload({
                          title: animeName || 'Аниме',
                          subtitle: `${prefix} ${song.number} · ${song.title}`,
                          proxyUrl: downloadHref,
                          filename: `${animeName || 'Anime'} - ${prefix} ${song.number} ${song.title}${ext}`,
                        })
                      }}
                      title={
                        song.direct_video_url
                          ? 'Скачать клип в менеджер загрузок'
                          : 'Скачать трек в менеджер загрузок'
                      }
                      aria-label="Скачать"
                    >
                      <i className="ti ti-download" />
                    </button>
                  )}
                  <button
                    type="button"
                    className="mx-theme-btn"
                    onClick={() => handleCopy(song)}
                    title="Скопировать название"
                    aria-label="Скопировать название"
                  >
                    <i className="ti ti-copy" />
                  </button>
                  <a
                    href={ytHref}
                    target="_blank"
                    rel="noopener noreferrer"
                    className="mx-theme-btn"
                    title={
                      hasValidVideo ? 'Открыть на YouTube' : 'Найти на YouTube'
                    }
                    aria-label="YouTube"
                  >
                    <i className="ti ti-brand-youtube" />
                  </a>
                </div>
              </div>
            )
          })}
        </div>

        {hasMore && (
          <button
            type="button"
            className="mx-themes-more-btn"
            onClick={() => setExpanded(!expanded)}
          >
            <span>
              {expanded ? 'Свернуть' : `Показать все (${items.length})`}
            </span>
            <i
              className={`ti ${expanded ? 'ti-chevron-up' : 'ti-chevron-down'}`}
            />
          </button>
        )}
      </div>
    )
  }

  return (
    <section
      className={`mx-themes-card ${isOpen ? 'is-open' : 'is-collapsed'}`}
      aria-label="Музыка: опенинги, эндинги и OST"
    >
      <button
        type="button"
        className="mx-themes-toggle-btn"
        onClick={() => setIsOpen((v) => !v)}
        aria-expanded={isOpen}
      >
        <div className="mx-themes-heading">
          <i
            className="ti ti-disc"
            style={{ color: 'var(--accent)', fontSize: 16 }}
          />
          <span>Опенинги, эндинги и OST</span>
          {loaded && hasTracks && (
            <span className="mx-enrich-pill">{totalCount}</span>
          )}
        </div>
        <span className="mx-themes-toggle-action">
          {loading ? (
            <>
              <i className="ti ti-loader-2 mx-spin-icon" />
              <span>Загрузка…</span>
            </>
          ) : (
            <>
              <span>{isOpen ? 'Свернуть' : 'Открыть список'}</span>
              <i
                className={`ti ${isOpen ? 'ti-chevron-up' : 'ti-chevron-down'}`}
              />
            </>
          )}
        </span>
      </button>

      {isOpen && loading && !loaded && (
        <div className="mx-ondemand-status">
          <i className="ti ti-loader-2 mx-spin-icon" />
          <span>Загружаем опенинги, эндинги и OST…</span>
        </div>
      )}

      {isOpen && loaded && !hasTracks && (
        <div className="mx-ondemand-status">
          <i className="ti ti-music-off" />
          <span>Опенинги, эндинги и OST для этого аниме не найдены</span>
        </div>
      )}

      {isOpen && hasTracks && data && (
        <>
          {/* Compact ShikiPlayer for Direct WebM/Audio (No YouTube Embed Blocks) */}
          {activeMediaSong &&
            (activeMediaSong.direct_video_url ||
              activeMediaSong.direct_audio_url) &&
            (activeMediaSong.direct_video_url ? (
              <React.Suspense fallback={<span role="status">Загрузка...</span>}>
                <MiniShikiPlayer
                  key={activeMediaSong.direct_video_url}
                  src={activeMediaSong.direct_video_url}
                  badge={`${activeMediaSong.type === 'opening' ? 'OP' : activeMediaSong.type === 'ending' ? 'ED' : 'IN'} ${activeMediaSong.number}`}
                  title={`${activeMediaSong.title}${activeMediaSong.artist ? ` — ${activeMediaSong.artist}` : ''}`}
                  onDownload={() => {
                    const pfx =
                      activeMediaSong.type === 'opening'
                        ? 'OP'
                        : activeMediaSong.type === 'ending'
                          ? 'ED'
                          : 'IN'
                    const fname = `${animeName || 'Anime'} - ${pfx} ${activeMediaSong.number} ${activeMediaSong.title}.webm`
                    void startClipDownload({
                      title: animeName || 'Аниме',
                      subtitle: `${pfx} ${activeMediaSong.number} · ${activeMediaSong.title}`,
                      proxyUrl: buildClipDownloadUrl(
                        activeMediaSong.direct_video_url || '',
                        fname
                      ),
                      filename: fname,
                    })
                  }}
                  autoPlay
                  onClose={() => setActiveMediaSong(null)}
                />
              </React.Suspense>
            ) : (
              <div className="mx-themes-native-player">
                <div className="mx-themes-native-bar">
                  <span className="mx-themes-native-label">
                    {activeMediaSong.type === 'opening'
                      ? 'OP'
                      : activeMediaSong.type === 'ending'
                        ? 'ED'
                        : 'IN'}{' '}
                    {activeMediaSong.number} · {activeMediaSong.title}
                    {activeMediaSong.artist
                      ? ` — ${activeMediaSong.artist}`
                      : ''}
                  </span>
                  <button
                    type="button"
                    className="mx-theme-btn"
                    onClick={() => setActiveMediaSong(null)}
                    title="Закрыть плеер"
                    aria-label="Закрыть плеер"
                  >
                    <i className="ti ti-x" />
                  </button>
                </div>
                <audio
                  key={activeMediaSong.direct_audio_url}
                  src={activeMediaSong.direct_audio_url}
                  controls
                  autoPlay
                  style={{ width: '100%' }}
                />
              </div>
            ))}

          <div
            className={`mx-themes-grid ${data.openings.length === 0 || data.endings.length === 0 ? 'single' : ''}`}
          >
            {renderColumn(
              'Опенинги',
              'OP',
              data.openings,
              showAllOp,
              setShowAllOp
            )}
            {renderColumn(
              'Эндинги',
              'ED',
              data.endings,
              showAllEd,
              setShowAllEd
            )}
          </div>

          {inserts.length > 0 && (
            <div style={{ marginTop: 4 }}>
              {renderColumn('Инсерт-треки', 'IN', inserts, true, () => {})}
            </div>
          )}

          {/* AniSongDB Artist / Composer Search Drawer */}
          {artistQuery && (
            <div className="mx-artist-drawer">
              <div className="mx-artist-drawer-head">
                <span>
                  <i className="ti ti-search" style={{ marginRight: 6 }} />
                  Треки исполнителя: <strong>{artistQuery}</strong>
                </span>
                <button
                  type="button"
                  className="mx-theme-btn"
                  onClick={() => {
                    setArtistQuery('')
                    setArtistSongs([])
                  }}
                  aria-label="Закрыть поиск"
                >
                  <i className="ti ti-x" />
                </button>
              </div>
              {loadingArtist ? (
                <div className="mx-artist-drawer-empty">
                  Поиск в AniSongDB...
                </div>
              ) : artistSongs.length === 0 ? (
                <div className="mx-artist-drawer-empty">Ничего не найдено</div>
              ) : (
                <div className="mx-artist-songs-list">
                  {artistSongs.slice(0, 12).map((item, idx) => (
                    <div
                      key={`${item.anime_id}-${item.title}-${idx}`}
                      className="mx-artist-song-item"
                    >
                      <div className="mx-artist-song-main">
                        <span className="mx-artist-song-title">
                          {item.title}
                        </span>
                        <span className="mx-artist-song-sub">
                          {item.song_type} · {item.anime_name}
                          {item.vintage ? ` (${item.vintage})` : ''}
                        </span>
                      </div>
                      {item.anime_id > 0 && onOpenAnime && (
                        <button
                          type="button"
                          className="mx-enrich-link"
                          onClick={() => onOpenAnime(item.anime_id)}
                        >
                          <span>Открыть</span>
                          <i className="ti ti-arrow-right" />
                        </button>
                      )}
                    </div>
                  ))}
                </div>
              )}
            </div>
          )}
        </>
      )}
    </section>
  )
}
