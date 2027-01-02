import { bookmark, readLocal, storeLocal } from '../utils/device'
import React, { useEffect, useMemo, useState } from 'react'
import { MangaItem, UserRate } from '../types/anime'
import {
  fetchMangaDetails,
  updateUserRate,
  deleteUserRate,
} from '../api/client'
import { formatKind, formatStatus } from '../utils/formatters'
import { useToast } from '../context/ToastContext'
import { MangaRateForm } from './manga_modal/MangaRateForm'
import { MangaChaptersSection } from './manga_modal/MangaChaptersSection'

import { MangaChapterItem, fetchMangaChapters } from '../api/mangaReader'
import { AnimeLightbox } from './anime_modal/AnimeLightbox'
import { AnimeCharacters } from './anime_modal/AnimeCharacters'
import { AnimeRelatedTimeline } from './anime_modal/AnimeRelatedTimeline'
import { ShikimoriIcon, MalIcon, SectionLabel } from './AnimeModalIcons'
import { SafeImage, normalizeReliableSrc } from './SafeImage'
import { sanitizeHtml } from '../utils/sanitizeHtml'
import { isEditableEventTarget } from '../utils/keyboard'
import { useEntityModal } from '../context/ModalStackContext'
import { useDocumentTitle } from '../hooks/useDocumentTitle'

const MangaReaderOverlay = React.lazy(async () => ({
  default: (await import('./manga_modal/MangaReaderOverlay'))
    .MangaReaderOverlay,
}))

type MangaDetailTab = 'main' | 'characters' | 'related'

interface MangaModalProps {
  mangaId: number
  onClose: () => void
  onOpenAnime?: (id: number) => void
  footer?: React.ReactNode
}

function stripHtml(html?: string): string {
  if (!html) return ''
  let text = html
  if (typeof DOMParser !== 'undefined') {
    const doc = new DOMParser().parseFromString(html, 'text/html')
    doc.querySelectorAll('br').forEach((br) => br.replaceWith('\n'))
    doc.querySelectorAll('p').forEach((p) => p.append('\n\n'))
    text = doc.body.textContent || ''
  } else {
    text = text.replace(/[<>]/g, '')
  }
  return text
    .replace(/\[\/?\w+[^\]]*\]/g, '')
    .replace(/\n{3,}/g, '\n\n')
    .trim()
}

export function MangaModal({ mangaId, onClose, footer }: MangaModalProps) {
  const [manga, setManga] = useState<MangaItem | null>(null)
  const { openAnime, openManga } = useEntityModal()
  const { showToast } = useToast()
  const [loading, setLoading] = useState(true)
  const [error, setError] = useState<string | null>(null)
  const [showFullDesc, setShowFullDesc] = useState(false)
  const [lightboxOpen, setLightboxOpen] = useState(false)
  const [activeTab, setActiveTab] = useState<MangaDetailTab>('main')
  const readKey = 'mx.chapter.' + mangaId
  const savedChapter = readLocal<{
    source: string
    sourceTitle: string
    bookUrl: string
    url: string
    number: number
  } | null>(readKey, null)
  const [opening, setOpening] = useState(false)
  const [readerSession, setReaderSession] = useState<{
    bookUrl: string
    source: string
    sourceTitle: string
    chapters: MangaChapterItem[]
    chapterIndex: number
  } | null>(null)

  const [status, setStatus] = useState('planned')
  const [chapters, setChapters] = useState(0)
  const [volumes, setVolumes] = useState(0)
  const [score, setScore] = useState(0)
  const [note, setNote] = useState('')
  const [saving, setSaving] = useState(false)
  const [saved, setSaved] = useState(false)
  const [saveError, setSaveError] = useState<string | null>(null)

  useEffect(() => {
    let mounted = true
    setLoading(true)
    setError(null)
    setShowFullDesc(false)
    setLightboxOpen(false)
    setReaderSession(null)
    fetchMangaDetails(mangaId)
      .then((data) => {
        if (!mounted) return
        setManga(data)
        setActiveTab('main')
        const rate = data.user_rate as UserRate | null | undefined
        if (rate) {
          setStatus(rate.status || 'planned')
          setChapters(rate.chapters || 0)
          setVolumes(rate.volumes || 0)
          setScore(rate.score || 0)
          setNote(rate.text || '')
        } else {
          setStatus('planned')
          setChapters(0)
          setVolumes(0)
          setScore(0)
          setNote('')
        }
      })
      .catch((err) => {
        if (mounted) setError(err?.message || 'Не удалось загрузить мангу')
      })
      .finally(() => {
        if (mounted) setLoading(false)
      })
    return () => {
      mounted = false
    }
  }, [mangaId])

  useEffect(() => {
    const onKey = (e: KeyboardEvent) => {
      if (isEditableEventTarget(e)) return
      if (e.key === 'Escape') {
        if (readerSession) return
        if (lightboxOpen) {
          setLightboxOpen(false)
          return
        }
        onClose()
      }
    }
    window.addEventListener('keydown', onKey)
    return () => window.removeEventListener('keydown', onKey)
  }, [onClose, lightboxOpen, readerSession])

  const safeDescription = useMemo(
    () => sanitizeHtml(manga?.description || ''),
    [manga?.description]
  )
  const plainDescription = useMemo(
    () => stripHtml(manga?.description),
    [manga?.description]
  )

  const handleSave = async () => {
    setSaving(true)
    setSaveError(null)
    try {
      const ok = await updateUserRate(
        mangaId,
        status,
        0,
        score,
        note,
        'Manga',
        chapters,
        volumes
      )
      if (ok) {
        setSaved(true)
        showToast('Прогресс сохранён', 'success')
        setManga((prev) =>
          prev
            ? {
                ...prev,
                user_rate: {
                  ...(prev.user_rate || {}),
                  status,
                  chapters,
                  volumes,
                  score,
                  text: note,
                } as UserRate,
              }
            : prev
        )
        setTimeout(() => setSaved(false), 2500)
      } else {
        setSaveError('Не удалось сохранить. Возможно, требуется авторизация.')
      }
    } catch (err: unknown) {
      setSaveError(err instanceof Error ? err.message : 'Ошибка сохранения')
    } finally {
      setSaving(false)
    }
  }

  const handleDelete = async () => {
    setSaving(true)
    setSaveError(null)
    try {
      const ok = await deleteUserRate(mangaId, 'Manga', manga?.user_rate?.id)
      if (ok) {
        setStatus('planned')
        setChapters(0)
        setVolumes(0)
        setScore(0)
        setNote('')
        setManga((prev) => (prev ? { ...prev, user_rate: null } : prev))
        showToast('Удалено из списка', 'info')
      } else {
        setSaveError('Не удалось удалить из списка.')
      }
    } catch (err: unknown) {
      setSaveError(err instanceof Error ? err.message : 'Ошибка удаления')
    } finally {
      setSaving(false)
    }
  }

  const totalChapters = Number(manga?.chapters) || 0
  const totalVolumes = Number(manga?.volumes) || 0
  const kindLow = String(manga?.kind || '').toLowerCase()
  const isRanobe =
    kindLow === 'light_novel' ||
    kindLow === 'novel' ||
    kindLow.includes('новелл') ||
    kindLow.includes('ранобэ')
  const title = manga?.russian || manga?.name || (isRanobe ? 'Ранобэ' : 'Манга')
  useDocumentTitle(manga ? manga.russian || manga.name : null, 30)
  const posterFallback = `/api/poster_fallback/manga/${mangaId}`
  const posterSrc =
    !manga?.image || /missing_(?:original|preview)/i.test(manga.image)
      ? posterFallback
      : normalizeReliableSrc(manga.image)
  const shikiScore =
    manga?.score && manga.score !== '—' ? String(manga.score) : '—'
  const shikiUrl =
    manga?.shikimori_url || `https://shikimori.one/mangas/${mangaId}`
  const malUrl = `https://myanimelist.net/manga/${mangaId}`

  return (
    <div
      className="modal-shell"
      role="dialog"
      aria-modal="true"
      aria-labelledby="manga-modal-title"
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
        type="button"
        className="modal-close-floating"
        onClick={onClose}
        aria-label={isRanobe ? 'Закрыть окно ранобэ' : 'Закрыть окно манги'}
        title="Закрыть (Esc)"
        style={{
          position: 'absolute',
          top: 'calc(var(--header-height, 56px) + 14px)',
          left: 'max(var(--site-gutter, 32px), calc((100% - var(--site-max-width, 1400px)) / 2 + var(--site-gutter, 32px)))',
          width: 36,
          height: 36,
          borderRadius: 8,
          background: 'rgba(17, 18, 23, 0.64)',
          border: '1px solid rgba(255, 255, 255, 0.12)',
          color: 'var(--text-secondary)',
          display: 'flex',
          alignItems: 'center',
          justifyContent: 'center',
          cursor: 'pointer',
          zIndex: 60,
          backdropFilter: 'blur(12px)',
          transition:
            'background-color 0.16s ease, border-color 0.16s ease, color 0.16s ease',
        }}
        onMouseEnter={(e) => {
          e.currentTarget.style.color = 'var(--text-primary)'
          e.currentTarget.style.borderColor = 'var(--accent)'
        }}
        onMouseLeave={(e) => {
          e.currentTarget.style.color = 'var(--text-muted)'
          e.currentTarget.style.borderColor = 'var(--border-subtle)'
        }}
      >
        <i className="ti ti-x" style={{ fontSize: 18 }} />
      </button>

      <div
        className="modal-unified-scroll custom-scroll has-floating-close"
        style={{ flex: 1, overflowY: 'auto', overflowX: 'hidden' }}
      >
        {loading ? (
          <div className="modal-columns-layout">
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
                style={{ borderRadius: 18, aspectRatio: '2/3', width: '100%' }}
              />
              <div
                className="mx-skeleton"
                style={{ borderRadius: 14, height: 240, width: '100%' }}
              />
            </div>
            <div
              className="modal-main"
              style={{
                flex: 1,
                minWidth: 0,
                display: 'flex',
                flexDirection: 'column',
                gap: 20,
              }}
            >
              <div
                className="mx-skeleton"
                style={{ height: 36, width: '65%', borderRadius: 10 }}
              />
              <div
                className="mx-skeleton"
                style={{ height: 18, width: '35%', borderRadius: 6 }}
              />
              <div
                className="mx-skeleton"
                style={{ height: 84, width: '100%', borderRadius: 14 }}
              />
              <div
                className="mx-skeleton"
                style={{ height: 220, width: '100%', borderRadius: 16 }}
              />
            </div>
          </div>
        ) : error || !manga ? (
          <div
            style={{
              textAlign: 'center',
              padding: '80px 20px',
              color: 'var(--text-dim)',
            }}
          >
            <i
              className="ti ti-alert-triangle"
              style={{
                fontSize: 36,
                opacity: 0.4,
                display: 'block',
                marginBottom: 12,
              }}
            />
            <div>{error || 'Манга не найдена'}</div>
          </div>
        ) : (
          <div className="modal-columns-layout mx-title-layout">
            {/* ── LEFT SIDEBAR (Compact) ── */}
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
              {/* Poster with fullscreen zoom */}
              <div
                className="sidebar-poster-box"
                role="button"
                tabIndex={0}
                onClick={() => setLightboxOpen(true)}
                onKeyDown={(e) => {
                  if (e.key === 'Enter' || e.key === ' ') {
                    e.preventDefault()
                    setLightboxOpen(true)
                  }
                }}
                title="Открыть обложку на весь экран"
                style={{
                  position: 'relative',
                  borderRadius: 18,
                  overflow: 'hidden',
                  aspectRatio: '2/3',
                  background: 'var(--card-bg)',
                  border: '1px solid var(--card-border)',
                  boxShadow: '0 8px 30px rgba(0, 0, 0, 0.35)',
                  cursor: 'zoom-in',
                }}
              >
                <SafeImage
                  src={posterSrc}
                  fallbackSrc={posterFallback}
                  alt={title}
                  fallbackIcon="ti-book"
                  fallbackIconSize={44}
                  loading="eager"
                  className="sidebar-poster-img"
                  style={{
                    width: '100%',
                    height: '100%',
                    objectFit: 'cover',
                    display: 'block',
                  }}
                />
                <div
                  className="poster-zoom-btn"
                  aria-hidden="true"
                  style={{
                    position: 'absolute',
                    top: 10,
                    right: 10,
                    zIndex: 3,
                    width: 32,
                    height: 32,
                    borderRadius: '50%',
                    background: 'rgba(10, 11, 15, 0.82)',
                    backdropFilter: 'blur(14px)',
                    WebkitBackdropFilter: 'blur(14px)',
                    border: '1px solid rgba(255, 255, 255, 0.22)',
                    color: '#fff',
                    display: 'flex',
                    alignItems: 'center',
                    justifyContent: 'center',
                    boxShadow: '0 4px 16px rgba(0,0,0,0.4)',
                  }}
                >
                  <i
                    className="ti ti-arrows-maximize"
                    style={{ fontSize: 14, color: 'var(--accent)' }}
                  />
                </div>
              </div>

              {/* Scores Badges (Shikimori + MAL) */}
              <div
                className="mx-title-scores"
                style={{
                  display: 'flex',
                  alignItems: 'stretch',
                  gap: 8,
                  padding: '2px 0',
                }}
              >
                <a
                  href={shikiUrl}
                  target="_blank"
                  rel="noreferrer"
                  title={`Shikimori: ${shikiScore}`}
                  style={{
                    flex: 1,
                    minHeight: 36,
                    height: 36,
                    boxSizing: 'border-box',
                    display: 'inline-flex',
                    alignItems: 'center',
                    justifyContent: 'center',
                    gap: 6,
                    padding: '0 10px',
                    borderRadius: 10,
                    background: '#ffffff',
                    color: '#111217',
                    fontSize: 13.5,
                    fontWeight: 700,
                    fontVariantNumeric: 'tabular-nums',
                    textDecoration: 'none',
                    border: '1px solid rgba(255, 255, 255, 0.14)',
                    boxShadow: '0 2px 8px rgba(0, 0, 0, 0.25)',
                  }}
                >
                  <ShikimoriIcon size={16} color="#111217" />
                  <span>{shikiScore}</span>
                </a>
                <a
                  href={malUrl}
                  target="_blank"
                  rel="noreferrer"
                  title="Открыть на MyAnimeList"
                  style={{
                    flex: 1,
                    minHeight: 36,
                    height: 36,
                    boxSizing: 'border-box',
                    display: 'inline-flex',
                    alignItems: 'center',
                    justifyContent: 'center',
                    padding: '0 10px',
                    borderRadius: 10,
                    background: '#2e51a2',
                    color: '#ffffff',
                    textDecoration: 'none',
                    border: '1px solid rgba(255, 255, 255, 0.14)',
                    boxShadow: '0 2px 8px rgba(0, 0, 0, 0.25)',
                  }}
                >
                  <MalIcon width={38} height={16} />
                </a>
              </div>

              {/* Quick Share Row (Shikimori already linked on the white badge above) */}
              <div
                className="mx-title-actions"
                style={{
                  display: 'flex',
                  alignItems: 'center',
                  justifyContent: 'center',
                  fontSize: 12,
                  color: 'var(--text-muted)',
                }}
              >
                <button
                  type="button"
                  onClick={async () => {
                    const shareUrl = `${window.location.origin}/mangas/${mangaId}`
                    try {
                      if (navigator.share) {
                        await navigator.share({ title, url: shareUrl })
                        return
                      }
                    } catch {
                      // fallback to clipboard
                    }
                    try {
                      await navigator.clipboard.writeText(shareUrl)
                      showToast('Ссылка скопирована', 'success')
                    } catch {
                      showToast('Не удалось скопировать ссылку', 'error')
                    }
                  }}
                  style={{
                    background: 'none',
                    border: 'none',
                    padding: '8px 12px',
                    minHeight: 38,
                    color: 'inherit',
                    fontSize: 12.5,
                    cursor: 'pointer',
                    display: 'inline-flex',
                    alignItems: 'center',
                    gap: 5,
                  }}
                >
                  <i className="ti ti-share-3" style={{ fontSize: 13 }} />
                  <span>Поделиться ссылкой</span>
                </button>
              </div>

              {/* Modern Rate Tracker in sidebar (Compact by default) */}
              <MangaRateForm
                status={status}
                setStatus={setStatus}
                chapters={chapters}
                setChapters={setChapters}
                totalChapters={totalChapters}
                volumes={volumes}
                setVolumes={setVolumes}
                totalVolumes={totalVolumes}
                score={score}
                setScore={setScore}
                note={note}
                setNote={setNote}
                saving={saving}
                saved={saved}
                saveError={saveError}
                hasRate={Boolean(manga.user_rate)}
                isRanobe={isRanobe}
                onSave={handleSave}
                onDelete={handleDelete}
              />
            </div>

            {/* ── RIGHT MAIN CONTENT (Compact Tabbed Layout) ── */}
            <div
              className="modal-main"
              style={{
                flex: 1,
                minWidth: 0,
                display: 'flex',
                flexDirection: 'column',
                gap: 16,
              }}
            >
              {/* ── Title Header + Compact Meta Strip ── */}
              <div className="header-spacer">
                <h1
                  id="manga-modal-title"
                  className="title-main"
                  style={{
                    fontWeight: 600,
                    fontSize: 'clamp(20px, 3.6vw, 30px)',
                    lineHeight: 1.16,
                    margin: 0,
                    paddingRight: 44,
                  }}
                >
                  {title}
                </h1>
                <div
                  className="mx-anime-sub-row"
                  style={{
                    display: 'flex',
                    alignItems: 'center',
                    flexWrap: 'wrap',
                    gap: '6px 10px',
                    marginTop: 6,
                  }}
                >
                  {manga.name &&
                    manga.russian &&
                    manga.name !== manga.russian && (
                      <span
                        style={{
                          color: 'var(--text-secondary)',
                          fontSize: 13.5,
                          fontWeight: 500,
                          marginRight: 2,
                        }}
                      >
                        {manga.name}
                      </span>
                    )}
                  <div className="mx-compact-meta-row" style={{ marginTop: 0 }}>
                    <span className="mx-compact-meta-pill">
                      {formatKind(manga.kind, isRanobe ? 'Ранобэ' : 'Манга')}
                    </span>
                    {manga.status && (
                      <span className="mx-compact-meta-pill">
                        {formatStatus(manga.status)}
                      </span>
                    )}
                    {totalVolumes > 0 && (
                      <span className="mx-compact-meta-pill">
                        {totalVolumes} том.
                      </span>
                    )}
                    {totalChapters > 0 && (
                      <span className="mx-compact-meta-pill">
                        {totalChapters} гл.
                      </span>
                    )}
                    {(() => {
                      const rawDate = String(
                        manga.aired_on_formatted || manga.aired_on || ''
                      )
                      const yearMatch = rawDate.match(/\b(19|20)\d{2}\b/)?.[0]
                      return yearMatch ? (
                        <span className="mx-compact-meta-pill">
                          {yearMatch}
                        </span>
                      ) : null
                    })()}
                    {manga.publishers && manga.publishers.length > 0 && (
                      <span className="mx-compact-meta-pill is-accent">
                        {manga.publishers[0]}
                      </span>
                    )}
                  </div>
                </div>
              </div>

              {/* ── Section Tabs ── */}
              <div
                className="mx-detail-tabs"
                role="tablist"
                aria-label={
                  isRanobe
                    ? 'Разделы карточки ранобэ'
                    : 'Разделы карточки манги'
                }
              >
                {(
                  [
                    {
                      id: 'main',
                      label: isRanobe ? 'О ранобэ' : 'Главы',
                      icon: isRanobe ? 'ti-info-circle' : 'ti-book-2',
                    },
                    manga.characters && manga.characters.length > 0
                      ? {
                          id: 'characters',
                          label: 'Персонажи',
                          icon: 'ti-users',
                          count: manga.characters.length,
                        }
                      : null,
                    manga.related && manga.related.length > 0
                      ? {
                          id: 'related',
                          label: 'Связанное',
                          icon: 'ti-git-fork',
                          count: manga.related.length,
                        }
                      : null,
                  ] as ({
                    id: MangaDetailTab
                    label: string
                    icon: string
                    count?: number
                  } | null)[]
                )
                  .filter(
                    (
                      t
                    ): t is {
                      id: MangaDetailTab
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

              {/* ── Tab: Main (Chapters for Manga + Synopsis + Info Details) ── */}
              {activeTab === 'main' && (
                <div
                  className="mx-detail-tab-panel"
                  style={{ display: 'flex', flexDirection: 'column', gap: 16 }}
                >
                  {!isRanobe && (
                    <>
                      {' '}
                      {savedChapter && (
                        <button
                          className="mx-action"
                          disabled={opening}
                          onClick={async () => {
                            setOpening(true)
                            try {
                              const { chapters } = await fetchMangaChapters(
                                savedChapter.source,
                                savedChapter.bookUrl,
                                title
                              )
                              const chapterIndex = chapters.findIndex(
                                (c) => c.url === savedChapter.url
                              )
                              if (chapterIndex < 0) throw new Error()
                              setReaderSession({
                                ...savedChapter,
                                chapters,
                                chapterIndex,
                              })
                            } catch {
                              showToast(
                                'Глава недоступна. Выберите источник из списка.',
                                'error'
                              )
                            } finally {
                              setOpening(false)
                            }
                          }}
                        >
                          Продолжить чтение ·{' '}
                          {savedChapter.number || savedChapter.sourceTitle}
                        </button>
                      )}
                      <MangaChaptersSection
                        mangaTitle={title}
                        altTitle={manga.name}
                        userChapters={chapters}
                        onOpenReader={(session) => {
                          setReaderSession(session)
                        }}
                      />
                    </>
                  )}

                  {plainDescription && (
                    <div
                      style={{
                        background: 'var(--card-bg)',
                        border: '1px solid var(--card-border)',
                        borderRadius: 16,
                        padding: '18px 20px',
                      }}
                    >
                      <div
                        style={{
                          display: 'flex',
                          alignItems: 'center',
                          justifyContent: 'space-between',
                          gap: 12,
                          marginBottom: 10,
                        }}
                      >
                        <SectionLabel
                          icon="ti ti-align-left"
                          style={{ marginBottom: 0 }}
                        >
                          Описание сюжета
                        </SectionLabel>
                        {plainDescription.length > 260 && (
                          <button
                            type="button"
                            onClick={() => setShowFullDesc(!showFullDesc)}
                            className="mx-section-link"
                          >
                            <span>
                              {showFullDesc ? 'Свернуть' : 'Читать полностью'}
                            </span>
                            <i
                              className={
                                showFullDesc
                                  ? 'ti ti-chevron-up'
                                  : 'ti ti-chevron-down'
                              }
                            />
                          </button>
                        )}
                      </div>
                      <div
                        style={{
                          color: 'var(--text-muted)',
                          fontSize: 14.5,
                          lineHeight: 1.85,
                          maxHeight: showFullDesc ? 'none' : 148,
                          overflow: 'hidden',
                          position: 'relative',
                          maskImage: showFullDesc
                            ? 'none'
                            : 'linear-gradient(to bottom, #000 58%, transparent 100%)',
                          WebkitMaskImage: showFullDesc
                            ? 'none'
                            : 'linear-gradient(to bottom, #000 58%, transparent 100%)',
                        }}
                        dangerouslySetInnerHTML={{ __html: safeDescription }}
                      />
                    </div>
                  )}

                  <div
                    id="info-section"
                    style={{
                      background: 'var(--card-bg)',
                      border: '1px solid var(--card-border)',
                      borderRadius: 16,
                      padding: 'clamp(14px, 3vw, 18px) clamp(12px, 3vw, 20px)',
                      maxWidth: '100%',
                      minWidth: 0,
                      boxSizing: 'border-box',
                    }}
                  >
                    <SectionLabel icon="ti ti-info-circle">
                      Информация о тайтле
                    </SectionLabel>
                    <div
                      style={{
                        display: 'grid',
                        gridTemplateColumns:
                          'repeat(auto-fit, minmax(min(220px, 100%), 1fr))',
                        gap: '4px 36px',
                        maxWidth: '100%',
                        minWidth: 0,
                      }}
                    >
                      <div style={{ display: 'flex', flexDirection: 'column' }}>
                        <div className="info-table-row">
                          <span className="info-key">Тип:</span>
                          <span className="info-val">
                            {formatKind(
                              manga.kind,
                              isRanobe ? 'Ранобэ' : 'Манга'
                            )}
                          </span>
                        </div>
                        <div className="info-table-row">
                          <span className="info-key">Тома:</span>
                          <span className="info-val">
                            {totalVolumes || '?'} том.
                          </span>
                        </div>
                        <div className="info-table-row">
                          <span className="info-key">Главы:</span>
                          <span className="info-val">
                            {totalChapters || '?'} гл.
                          </span>
                        </div>
                      </div>

                      <div style={{ display: 'flex', flexDirection: 'column' }}>
                        <div className="info-table-row">
                          <span className="info-key">Статус:</span>
                          <span className="info-val">
                            {formatStatus(manga.status)}
                          </span>
                        </div>
                        <div className="info-table-row">
                          <span className="info-key">Выход:</span>
                          <span className="info-val">
                            {manga.aired_on_formatted || manga.aired_on || '—'}
                          </span>
                        </div>
                        {manga.publishers && manga.publishers.length > 0 && (
                          <div className="info-table-row">
                            <span className="info-key">Издатель:</span>
                            <span className="info-val">
                              {manga.publishers.join(', ')}
                            </span>
                          </div>
                        )}
                      </div>
                    </div>
                    {manga.genres && manga.genres.length > 0 && (
                      <div
                        style={{
                          marginTop: 14,
                          paddingTop: 14,
                          borderTop: '1px solid rgba(255,255,255,0.06)',
                        }}
                      >
                        <div
                          style={{
                            color: 'var(--text-dim)',
                            fontSize: 12,
                            marginBottom: 8,
                            fontWeight: 600,
                          }}
                        >
                          Жанры
                        </div>
                        <div
                          style={{ display: 'flex', flexWrap: 'wrap', gap: 6 }}
                        >
                          {manga.genres.map((g) => (
                            <span
                              key={g}
                              className="mx-genre-pill"
                              style={{ cursor: 'default' }}
                            >
                              {g}
                            </span>
                          ))}
                        </div>
                      </div>
                    )}
                  </div>
                </div>
              )}

              {/* ── Tab: Characters ── */}
              {activeTab === 'characters' && (
                <div className="mx-detail-tab-panel">
                  <AnimeCharacters
                    characters={manga.characters}
                    title="Персонажи"
                  />
                </div>
              )}

              {/* ── Tab: Related ── */}
              {activeTab === 'related' && (
                <div className="mx-detail-tab-panel">
                  <AnimeRelatedTimeline
                    related={manga.related}
                    onOpenAnime={openAnime}
                    onOpenManga={openManga}
                  />
                </div>
              )}
            </div>
          </div>
        )}
        {footer}
      </div>

      {readerSession && manga && (
        <React.Suspense fallback={<span role="status">Загрузка...</span>}>
          <MangaReaderOverlay
            mangaTitle={title}
            source={readerSession.source}
            sourceTitle={readerSession.sourceTitle}
            chapters={readerSession.chapters}
            initialChapterIndex={readerSession.chapterIndex}
            onChapterChange={(chapter) => {
              const { source, sourceTitle, bookUrl } = readerSession
              storeLocal(readKey, {
                source,
                sourceTitle,
                bookUrl,
                url: chapter.url,
                number: chapter.number,
              })
              bookmark('mx.read', {
                id: mangaId,
                title:
                  title + (chapter.number ? ' · гл. ' + chapter.number : ''),
              })
            }}
            onClose={() => setReaderSession(null)}
            onMarkChapterRead={(chapterNum) => {
              const nextChapters = Math.max(chapters, chapterNum)
              const nextStatus = status === 'planned' ? 'watching' : status
              setChapters(nextChapters)
              setStatus(nextStatus)
              void updateUserRate(
                mangaId,
                nextStatus,
                0,
                score,
                note,
                'Manga',
                nextChapters,
                volumes
              ).then((ok) => {
                if (ok) {
                  showToast(
                    `Прогресс обновлён: глава ${nextChapters}`,
                    'success'
                  )
                }
              })
            }}
          />
        </React.Suspense>
      )}

      {lightboxOpen && manga && (
        <AnimeLightbox
          index={0}
          items={[
            {
              id: 'poster',
              type: 'poster',
              url: posterSrc,
              thumb: posterSrc,
              title: `Обложка · ${title}`,
            },
          ]}
          animeTitle={title}
          onClose={() => setLightboxOpen(false)}
          onChangeIndex={() => {}}
        />
      )}
    </div>
  )
}
