import React, { useCallback, useEffect, useMemo, useRef, useState } from 'react'
import { useDocumentTitle } from '../../hooks/useDocumentTitle'
import {
  MangaChapterItem,
  MangaPageItem,
  buildMangaPageImageUrl,
  fetchMangaPages,
} from '../../api/mangaReader'

type ReadMode = 'webtoon' | 'paged'
type WidthPreset = '720' | '920' | '1120' | 'full'

interface MangaReaderOverlayProps {
  onChapterChange?: (chapter: MangaChapterItem) => void
  mangaTitle: string
  source: string
  sourceTitle: string
  chapters: MangaChapterItem[]
  initialChapterIndex: number
  onClose: () => void
  onMarkChapterRead?: (chapterNumber: number) => void
}

function formatChapterLabel(ch: MangaChapterItem): string {
  const parts: string[] = []
  if (ch.volume > 0) parts.push(`Том ${ch.volume}`)
  if (ch.number > 0) {
    const numStr = Number.isInteger(ch.number)
      ? String(ch.number)
      : ch.number.toFixed(1).replace(/\.0$/, '')
    parts.push(`Глава ${numStr}`)
  }
  const base = parts.join(' · ')
  const rawName = (ch.title || ch.name || '').trim()
  if (rawName && !rawName.toLowerCase().startsWith('глава') && base) {
    return `${base} — ${rawName}`
  }
  return rawName || base || 'Глава'
}

export function MangaReaderOverlay({
  onChapterChange,
  mangaTitle,
  source,
  sourceTitle,
  chapters,
  initialChapterIndex,
  onClose,
  onMarkChapterRead,
}: MangaReaderOverlayProps) {
  const [chapterIdx, setChapterIdx] = useState(
    Math.max(0, Math.min(initialChapterIndex, Math.max(0, chapters.length - 1)))
  )
  const [pages, setPages] = useState<MangaPageItem[]>([])
  const [loading, setLoading] = useState(true)
  const [error, setError] = useState<string | null>(null)
  const [readMode, setReadMode] = useState<ReadMode>(() => {
    try {
      return localStorage.getItem('mx_manga_read_mode') === 'paged'
        ? 'paged'
        : 'webtoon'
    } catch {
      return 'webtoon'
    }
  })
  const [widthPreset, setWidthPreset] = useState<WidthPreset>(() => {
    try {
      const saved = localStorage.getItem('mx_manga_width')
      if (
        saved === '720' ||
        saved === '920' ||
        saved === '1120' ||
        saved === 'full'
      ) {
        return saved
      }
    } catch {
      // ignore
    }
    return '920'
  })
  const [currentPage, setCurrentPage] = useState(0)
  const [failedPages, setFailedPages] = useState<Record<number, number>>({})
  const [markedRead, setMarkedRead] = useState(false)
  const scrollRef = useRef<HTMLDivElement | null>(null)

  useEffect(() => {
    if (loading || readMode !== 'paged') return
    const connection = (
      navigator as Navigator & { connection?: { saveData?: boolean } }
    ).connection
    if (connection?.saveData) return
    for (const page of pages.slice(currentPage + 1, currentPage + 4)) {
      const image = new Image()
      image.decoding = 'async'
      image.fetchPriority = 'low'
      image.src = buildMangaPageImageUrl(page.source || source, page.url)
    }
  }, [currentPage, loading, pages, readMode, source])

  const currentChapter = chapters[chapterIdx] || null

  const readerTabTitle = useMemo(() => {
    if (!currentChapter) return mangaTitle || null
    const parts: string[] = []
    if (currentChapter.volume > 0) parts.push(`Т.${currentChapter.volume}`)
    if (currentChapter.number > 0) {
      const numStr = Number.isInteger(currentChapter.number)
        ? String(currentChapter.number)
        : currentChapter.number.toFixed(1).replace(/\.0$/, '')
      parts.push(`Гл.${numStr}`)
    }
    const chLabel =
      parts.join(' ') ||
      (currentChapter.title || currentChapter.name || '').trim() ||
      'Глава'
    return `${chLabel} · ${mangaTitle}`
  }, [currentChapter, mangaTitle])
  useDocumentTitle(readerTabTitle, 50)
  const notify = useRef(onChapterChange)
  notify.current = onChapterChange
  useEffect(() => {
    if (currentChapter) notify.current?.(currentChapter)
  }, [currentChapter])

  // Determine ascending/descending ordering so "Next" always moves to the higher chapter number
  const isDescending = useMemo(() => {
    if (chapters.length < 2) return false
    const first = chapters[0]?.number ?? 0
    const last = chapters[chapters.length - 1]?.number ?? 0
    return first > last
  }, [chapters])

  const prevChapterIdx = isDescending ? chapterIdx + 1 : chapterIdx - 1
  const nextChapterIdx = isDescending ? chapterIdx - 1 : chapterIdx + 1
  const hasPrev = prevChapterIdx >= 0 && prevChapterIdx < chapters.length
  const hasNext = nextChapterIdx >= 0 && nextChapterIdx < chapters.length

  const persistReadMode = (next: ReadMode) => {
    setReadMode(next)
    try {
      localStorage.setItem('mx_manga_read_mode', next)
    } catch {
      // ignore
    }
  }

  const persistWidth = (next: WidthPreset) => {
    setWidthPreset(next)
    try {
      localStorage.setItem('mx_manga_width', next)
    } catch {
      // ignore
    }
  }

  const loadChapterPages = useCallback(async () => {
    if (!currentChapter) return
    setLoading(true)
    setError(null)
    setPages([])
    setCurrentPage(0)
    setFailedPages({})
    setMarkedRead(false)
    try {
      const res = await fetchMangaPages(source, currentChapter.url)
      const list = Array.isArray(res.pages) ? res.pages : []
      if (list.length === 0) {
        setError(
          'Источник не вернул страницы для этой главы. Попробуйте другой источник.'
        )
      } else {
        setPages(list)
      }
    } catch (err: unknown) {
      setError(
        err instanceof Error
          ? err.message
          : 'Не удалось загрузить страницы главы'
      )
    } finally {
      setLoading(false)
      scrollRef.current?.scrollTo({ top: 0, behavior: 'auto' })
    }
  }, [currentChapter, source])

  useEffect(() => {
    void loadChapterPages()
  }, [loadChapterPages])

  const goToChapter = useCallback(
    (idx: number) => {
      if (idx < 0 || idx >= chapters.length) return
      setChapterIdx(idx)
    },
    [chapters.length]
  )

  const handleMarkRead = useCallback(() => {
    if (!currentChapter || !onMarkChapterRead) return
    const num = Math.floor(currentChapter.number || 0)
    if (num > 0) {
      onMarkChapterRead(num)
      setMarkedRead(true)
    }
  }, [currentChapter, onMarkChapterRead])

  // Keyboard shortcuts (capture phase so Escape only closes the reader, not MangaModal)
  useEffect(() => {
    const onKeyDown = (e: KeyboardEvent) => {
      if (e.key === 'Escape') {
        e.preventDefault()
        e.stopPropagation()
        onClose()
        return
      }
      if (
        e.target instanceof HTMLInputElement ||
        e.target instanceof HTMLSelectElement ||
        e.target instanceof HTMLTextAreaElement
      ) {
        return
      }
      if (readMode === 'paged' && pages.length > 0) {
        if (e.key === 'ArrowRight' || e.key === ' ') {
          e.preventDefault()
          if (currentPage < pages.length - 1) {
            setCurrentPage((p) => p + 1)
            scrollRef.current?.scrollTo({ top: 0, behavior: 'auto' })
          } else if (hasNext) {
            goToChapter(nextChapterIdx)
          }
        } else if (e.key === 'ArrowLeft') {
          e.preventDefault()
          if (currentPage > 0) {
            setCurrentPage((p) => p - 1)
            scrollRef.current?.scrollTo({ top: 0, behavior: 'auto' })
          } else if (hasPrev) {
            goToChapter(prevChapterIdx)
          }
        }
      } else {
        if (e.key === 'ArrowRight' && e.shiftKey && hasNext) {
          e.preventDefault()
          goToChapter(nextChapterIdx)
        } else if (e.key === 'ArrowLeft' && e.shiftKey && hasPrev) {
          e.preventDefault()
          goToChapter(prevChapterIdx)
        }
      }
    }
    window.addEventListener('keydown', onKeyDown, true)
    return () => window.removeEventListener('keydown', onKeyDown, true)
  }, [
    onClose,
    readMode,
    pages.length,
    currentPage,
    hasNext,
    hasPrev,
    nextChapterIdx,
    prevChapterIdx,
    goToChapter,
  ])

  const maxWidthStyle =
    widthPreset === 'full' ? '100%' : `${Number(widthPreset)}px`

  const retryPage = (idx: number) => {
    setFailedPages((prev) => ({ ...prev, [idx]: (prev[idx] || 0) + 1 }))
  }

  return (
    <div
      className="manga-reader-overlay"
      role="dialog"
      aria-modal="true"
      aria-label={`Читалка: ${mangaTitle}`}
    >
      {/* Top Toolbar */}
      <header className="manga-reader-toolbar">
        <div className="manga-reader-toolbar-left">
          <button
            type="button"
            className="manga-reader-btn"
            onClick={onClose}
            title="Закрыть читалку (Esc)"
          >
            <i className="ti ti-arrow-left" />
            <span className="manga-reader-hide-sm">Назад</span>
          </button>

          <div className="manga-reader-title-block">
            <div className="manga-reader-title" title={mangaTitle}>
              {mangaTitle}
            </div>
            <div className="manga-reader-subtitle">
              {sourceTitle}
              {pages.length > 0 && (
                <>
                  {' · '}
                  {readMode === 'paged'
                    ? `Стр. ${currentPage + 1} / ${pages.length}`
                    : `${pages.length} стр.`}
                </>
              )}
            </div>
          </div>
        </div>

        <div className="manga-reader-toolbar-center">
          <button
            type="button"
            className="manga-reader-btn icon-only"
            disabled={!hasPrev}
            onClick={() => goToChapter(prevChapterIdx)}
            title="Предыдущая глава"
          >
            <i className="ti ti-chevron-left" />
          </button>

          <select
            className="manga-reader-chapter-select"
            value={chapterIdx}
            onChange={(e) => goToChapter(Number(e.target.value))}
            aria-label="Выбор главы"
          >
            {chapters.map((ch, idx) => (
              <option key={`${ch.id}-${idx}`} value={idx}>
                {formatChapterLabel(ch)}
              </option>
            ))}
          </select>

          <button
            type="button"
            className="manga-reader-btn icon-only"
            disabled={!hasNext}
            onClick={() => goToChapter(nextChapterIdx)}
            title="Следующая глава"
          >
            <i className="ti ti-chevron-right" />
          </button>
        </div>

        <div className="manga-reader-toolbar-right">
          <div
            className="manga-reader-segmented"
            role="group"
            aria-label="Режим чтения"
          >
            <button
              type="button"
              className={`manga-reader-seg-btn ${readMode === 'webtoon' ? 'active' : ''}`}
              onClick={() => persistReadMode('webtoon')}
              title="Вертикальная лента (Вебтун)"
            >
              <i className="ti ti-arrows-vertical" />
              <span className="manga-reader-hide-md">Лента</span>
            </button>
            <button
              type="button"
              className={`manga-reader-seg-btn ${readMode === 'paged' ? 'active' : ''}`}
              onClick={() => persistReadMode('paged')}
              title="Постраничный режим (← / →)"
            >
              <i className="ti ti-book-2" />
              <span className="manga-reader-hide-md">Страницы</span>
            </button>
          </div>

          <select
            className="manga-reader-width-select manga-reader-hide-sm"
            value={widthPreset}
            onChange={(e) => persistWidth(e.target.value as WidthPreset)}
            aria-label="Ширина страниц"
            title="Ширина страниц"
          >
            <option value="720">Узко (720px)</option>
            <option value="920">Стандарт (920px)</option>
            <option value="1120">Широко (1120px)</option>
            <option value="full">Во всю ширину</option>
          </select>

          {onMarkChapterRead && currentChapter && currentChapter.number > 0 && (
            <button
              type="button"
              className={`manga-reader-btn ${markedRead ? 'is-done' : 'is-accent'}`}
              onClick={handleMarkRead}
              title="Сохранить прочитанную главу в Shikimori"
            >
              <i
                className={markedRead ? 'ti ti-check' : 'ti ti-bookmark-plus'}
              />
              <span className="manga-reader-hide-md">
                {markedRead ? 'Отмечено' : 'Прочитано'}
              </span>
            </button>
          )}
        </div>
      </header>

      {/* Main Scrollable Stage */}
      <div className="manga-reader-stage" ref={scrollRef}>
        {loading && (
          <div className="manga-reader-state">
            <div className="manga-reader-spinner" />
            <div>Загружаем страницы главы...</div>
          </div>
        )}

        {!loading && error && (
          <div className="manga-reader-state">
            <i
              className="ti ti-alert-triangle"
              style={{ fontSize: 36, color: 'var(--warning)' }}
            />
            <div
              style={{ maxWidth: 420, textAlign: 'center', lineHeight: 1.5 }}
            >
              {error}
            </div>
            <button
              type="button"
              className="manga-reader-btn is-accent"
              onClick={() => void loadChapterPages()}
            >
              <i className="ti ti-refresh" />
              <span>Повторить</span>
            </button>
          </div>
        )}

        {!loading && !error && pages.length > 0 && readMode === 'webtoon' && (
          <div
            className="manga-reader-pages-webtoon"
            style={{ maxWidth: maxWidthStyle }}
          >
            {pages.map((page, idx) => {
              const retryCount = failedPages[idx] || 0
              const imgSrc =
                buildMangaPageImageUrl(page.source || source, page.url) +
                (retryCount > 0 ? `&r=${retryCount}` : '')
              return (
                <div
                  key={`${page.url}-${idx}`}
                  className="manga-reader-page-wrap"
                >
                  <img
                    src={imgSrc}
                    alt={`Страница ${idx + 1}`}
                    loading={idx < 3 ? 'eager' : 'lazy'}
                    decoding="async"
                    className="manga-reader-page-img"
                    onError={(e) => {
                      e.currentTarget.dataset.failed = '1'
                    }}
                  />
                  <button
                    type="button"
                    className="manga-reader-retry-chip"
                    onClick={() => retryPage(idx)}
                    title={`Перезагрузить страницу ${idx + 1}`}
                  >
                    <i className="ti ti-refresh" />
                    <span>Стр. {idx + 1}</span>
                  </button>
                </div>
              )
            })}

            {/* Bottom chapter navigation */}
            <div className="manga-reader-footer-nav">
              <button
                type="button"
                className="manga-reader-btn"
                disabled={!hasPrev}
                onClick={() => goToChapter(prevChapterIdx)}
              >
                <i className="ti ti-chevron-left" />
                <span>Предыдущая глава</span>
              </button>

              {onMarkChapterRead &&
                currentChapter &&
                currentChapter.number > 0 && (
                  <button
                    type="button"
                    className={`manga-reader-btn ${markedRead ? 'is-done' : ''}`}
                    onClick={handleMarkRead}
                  >
                    <i
                      className={
                        markedRead ? 'ti ti-check' : 'ti ti-bookmark-plus'
                      }
                    />
                    <span>
                      {markedRead
                        ? `Глава ${Math.floor(currentChapter.number)} отмечена`
                        : `Отметить гл. ${Math.floor(currentChapter.number)}`}
                    </span>
                  </button>
                )}

              <button
                type="button"
                className="manga-reader-btn is-accent"
                disabled={!hasNext}
                onClick={() => {
                  if (
                    onMarkChapterRead &&
                    currentChapter &&
                    currentChapter.number > 0 &&
                    !markedRead
                  ) {
                    handleMarkRead()
                  }
                  goToChapter(nextChapterIdx)
                }}
              >
                <span>Следующая глава</span>
                <i className="ti ti-chevron-right" />
              </button>
            </div>
          </div>
        )}

        {!loading && !error && pages.length > 0 && readMode === 'paged' && (
          <div
            className="manga-reader-paged-wrap"
            style={{ maxWidth: maxWidthStyle }}
          >
            <div
              className="manga-reader-paged-canvas"
              onClick={(e) => {
                const rect = e.currentTarget.getBoundingClientRect()
                const clickX = e.clientX - rect.left
                if (clickX < rect.width * 0.35) {
                  if (currentPage > 0) {
                    setCurrentPage((p) => p - 1)
                    scrollRef.current?.scrollTo({ top: 0, behavior: 'auto' })
                  } else if (hasPrev) {
                    goToChapter(prevChapterIdx)
                  }
                } else {
                  if (currentPage < pages.length - 1) {
                    setCurrentPage((p) => p + 1)
                    scrollRef.current?.scrollTo({ top: 0, behavior: 'auto' })
                  } else if (hasNext) {
                    goToChapter(nextChapterIdx)
                  }
                }
              }}
              title="Клик справа — следующая страница, слева — предыдущая (или ← / →)"
            >
              <img
                key={`${pages[currentPage].url}-${failedPages[currentPage] || 0}`}
                src={
                  buildMangaPageImageUrl(
                    pages[currentPage].source || source,
                    pages[currentPage].url
                  ) +
                  ((failedPages[currentPage] || 0) > 0
                    ? `&r=${failedPages[currentPage]}`
                    : '')
                }
                alt={`Страница ${currentPage + 1} из ${pages.length}`}
                className="manga-reader-page-img"
              />
            </div>

            <div className="manga-reader-footer-nav">
              <button
                type="button"
                className="manga-reader-btn"
                disabled={currentPage === 0 && !hasPrev}
                onClick={() => {
                  if (currentPage > 0) {
                    setCurrentPage((p) => p - 1)
                    scrollRef.current?.scrollTo({ top: 0, behavior: 'auto' })
                  } else if (hasPrev) {
                    goToChapter(prevChapterIdx)
                  }
                }}
              >
                <i className="ti ti-chevron-left" />
                <span>Назад</span>
              </button>

              <span className="manga-reader-page-indicator">
                {currentPage + 1} / {pages.length}
              </span>

              <button
                type="button"
                className="manga-reader-btn is-accent"
                disabled={currentPage >= pages.length - 1 && !hasNext}
                onClick={() => {
                  if (currentPage < pages.length - 1) {
                    setCurrentPage((p) => p + 1)
                    scrollRef.current?.scrollTo({ top: 0, behavior: 'auto' })
                  } else if (hasNext) {
                    if (
                      onMarkChapterRead &&
                      currentChapter &&
                      currentChapter.number > 0 &&
                      !markedRead
                    ) {
                      handleMarkRead()
                    }
                    goToChapter(nextChapterIdx)
                  }
                }}
              >
                <span>Вперёд</span>
                <i className="ti ti-chevron-right" />
              </button>
            </div>
          </div>
        )}
      </div>
    </div>
  )
}
