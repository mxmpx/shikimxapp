import React, { useCallback, useEffect, useMemo, useRef, useState } from 'react'
import {
  MangaChapterItem,
  MangaSearchHit,
  MangaSourceInfo,
  fetchMangaChapters,
  fetchMangaSources,
  searchMangaInSources,
} from '../../api/mangaReader'
import { SectionLabel } from '../AnimeModalIcons'

interface MangaChaptersSectionProps {
  mangaTitle: string
  altTitle?: string
  userChapters: number
  onOpenReader: (payload: {
    source: string
    sourceTitle: string
    chapters: MangaChapterItem[]
    chapterIndex: number
  }) => void
}

function formatChapterNum(num: number): string {
  if (!num || num <= 0) return ''
  return Number.isInteger(num) ? String(num) : num.toFixed(1).replace(/\.0$/, '')
}

export function MangaChaptersSection({
  mangaTitle,
  altTitle,
  userChapters,
  onOpenReader,
}: MangaChaptersSectionProps) {
  const [lang, setLang] = useState<'ru' | 'en' | 'all'>('ru')
  const [sources, setSources] = useState<MangaSourceInfo[]>([])
  const [totalSourcesCount, setTotalSourcesCount] = useState<number>(0)
  const [selectedSource, setSelectedSource] = useState<string>('') // '' = auto-search
  const [sourceSearch, setSourceSearch] = useState('')
  const [sourceDropdownOpen, setSourceDropdownOpen] = useState(false)
  const sourcePickerRef = useRef<HTMLDivElement | null>(null)

  const [query, setQuery] = useState(mangaTitle)
  const [searching, setSearching] = useState(false)
  const [searchError, setSearchError] = useState<string | null>(null)
  const [hits, setHits] = useState<MangaSearchHit[]>([])
  const [activeHit, setActiveHit] = useState<MangaSearchHit | null>(null)

  const [chapters, setChapters] = useState<MangaChapterItem[]>([])
  const [loadingChapters, setLoadingChapters] = useState(false)
  const [chaptersError, setChaptersError] = useState<string | null>(null)
  const [chapterFilter, setChapterFilter] = useState('')
  const [sortAsc, setSortAsc] = useState(false)
  const [hasSearchedOnce, setHasSearchedOnce] = useState(false)

  useEffect(() => {
    setQuery(lang === 'en' && altTitle ? altTitle : mangaTitle)
  }, [mangaTitle, altTitle, lang])

  // Load sources list for selected language
  useEffect(() => {
    let mounted = true
    const apiLang = lang === 'all' ? '' : lang
    fetchMangaSources(apiLang, false)
      .then((res) => {
        if (!mounted) return
        setSources(res.sources || [])
        setTotalSourcesCount(res.total || res.sources?.length || 0)
      })
      .catch(() => {
        if (mounted) {
          setSources([])
        }
      })
    return () => {
      mounted = false
    }
  }, [lang])

  // Close source dropdown on outside click
  useEffect(() => {
    if (!sourceDropdownOpen) return
    const handleOutside = (e: MouseEvent) => {
      if (
        sourcePickerRef.current &&
        !sourcePickerRef.current.contains(e.target as Node)
      ) {
        setSourceDropdownOpen(false)
      }
    }
    document.addEventListener('mousedown', handleOutside)
    return () => document.removeEventListener('mousedown', handleOutside)
  }, [sourceDropdownOpen])

  const loadChaptersForHit = useCallback(async (hit: MangaSearchHit) => {
    setActiveHit(hit)
    setLoadingChapters(true)
    setChaptersError(null)
    setChapters([])
    try {
      const res = await fetchMangaChapters(hit.source, hit.url, hit.title)
      const list = Array.isArray(res.chapters) ? res.chapters : []
      setChapters(list)
      if (list.length === 0) {
        setChaptersError('У этого источника не найдено глав для выбранного тайтла.')
      }
    } catch (err: unknown) {
      setChaptersError(
        err instanceof Error ? err.message : 'Не удалось загрузить главы'
      )
    } finally {
      setLoadingChapters(false)
    }
  }, [])

  const runSearch = useCallback(
    async (overrideQuery?: string, overrideSource?: string) => {
      const q = (overrideQuery ?? query).trim()
      if (!q) return
      const src = overrideSource !== undefined ? overrideSource : selectedSource
      setSearching(true)
      setSearchError(null)
      setHasSearchedOnce(true)
      setHits([])
      setActiveHit(null)
      setChapters([])
      setChaptersError(null)

      try {
        const res = await searchMangaInSources(q, {
          source: src || undefined,
          lang: lang === 'all' ? 'ru' : lang,
          limit: 20,
        })
        const found = Array.isArray(res.results) ? res.results : []
        setHits(found)
        if (found.length > 0) {
          void loadChaptersForHit(found[0])
        } else {
          setSearchError(
            'Ничего не найдено. Попробуйте выбрать другой источник или изменить поисковый запрос.'
          )
        }
      } catch (err: unknown) {
        setSearchError(
          err instanceof Error
            ? err.message
            : 'Сервис источников манги временно недоступен'
        )
      } finally {
        setSearching(false)
      }
    },
    [query, selectedSource, lang, loadChaptersForHit]
  )

  const filteredSources = useMemo(() => {
    const q = sourceSearch.trim().toLowerCase()
    if (!q) return sources.slice(0, 120)
    return sources
      .filter(
        (s) =>
          s.title.toLowerCase().includes(q) ||
          s.name.toLowerCase().includes(q) ||
          s.locale.toLowerCase().includes(q)
      )
      .slice(0, 120)
  }, [sources, sourceSearch])

  const selectedSourceTitle = useMemo(() => {
    if (!selectedSource) {
      return lang === 'en' ? 'Автопоиск (EN)' : 'Автопоиск (RU)'
    }
    const found = sources.find((s) => s.name === selectedSource)
    return found ? found.title : selectedSource
  }, [selectedSource, sources, lang])

  const displayedChapters = useMemo(() => {
    const q = chapterFilter.trim().toLowerCase()
    const base = q
      ? chapters.filter((ch) => {
          const text = `${ch.volume} ${ch.number} ${ch.title || ''} ${ch.name || ''} ${ch.scanlator || ''}`.toLowerCase()
          return text.includes(q)
        })
      : chapters
    const sorted = [...base].sort((a, b) =>
      sortAsc ? (a.number || 0) - (b.number || 0) : (b.number || 0) - (a.number || 0)
    )
    return sorted
  }, [chapters, chapterFilter, sortAsc])

  // Find recommended chapter to start/continue reading
  const quickStartChapter = useMemo(() => {
    if (chapters.length === 0) return null
    const sortedAsc = [...chapters].sort((a, b) => (a.number || 0) - (b.number || 0))
    if (userChapters > 0) {
      const nextUnread = sortedAsc.find((c) => (c.number || 0) > userChapters)
      return nextUnread || sortedAsc[sortedAsc.length - 1]
    }
    return sortedAsc[0]
  }, [chapters, userChapters])

  const openChapterInReader = (chapter: MangaChapterItem) => {
    if (!activeHit) return
    const idx = chapters.findIndex(
      (c) => c.url === chapter.url && c.id === chapter.id
    )
    onOpenReader({
      source: activeHit.source,
      sourceTitle: activeHit.sourceTitle || activeHit.source,
      chapters,
      chapterIndex: idx >= 0 ? idx : 0,
    })
  }

  return (
    <div className="manga-reader-card">
      <div className="manga-reader-card-head">
        <SectionLabel icon="ti ti-book-2">ЧИТАТЬ ОНЛАЙН</SectionLabel>
        <div className="manga-reader-card-meta">
          {totalSourcesCount > 0 && (
            <span className="manga-source-count-pill">
              <i className="ti ti-books" />
              {totalSourcesCount} ист.
            </span>
          )}
          <div className="manga-lang-tabs" role="group" aria-label="Язык источников">
            {(['ru', 'en', 'all'] as const).map((code) => (
              <button
                key={code}
                type="button"
                className={`manga-lang-tab ${lang === code ? 'active' : ''}`}
                onClick={() => {
                  setLang(code)
                  setSelectedSource('')
                }}
              >
                {code === 'ru' ? 'RU' : code === 'en' ? 'EN' : 'Все'}
              </button>
            ))}
          </div>
        </div>
      </div>

      {/* Source & Query Controls */}
      <div className="manga-reader-controls">
        {/* Searchable Source Picker */}
        <div className="manga-source-picker" ref={sourcePickerRef}>
          <button
            type="button"
            className="manga-source-trigger"
            onClick={() => setSourceDropdownOpen((v) => !v)}
            aria-expanded={sourceDropdownOpen}
          >
            <i className="ti ti-world" />
            <span className="manga-source-trigger-label">{selectedSourceTitle}</span>
            <i className="ti ti-chevron-down" style={{ marginLeft: 'auto', opacity: 0.7 }} />
          </button>

          {sourceDropdownOpen && (
            <div className="manga-source-popover">
              <div className="manga-source-search-box">
                <i className="ti ti-search" />
                <input
                  type="text"
                  value={sourceSearch}
                  onChange={(e) => setSourceSearch(e.target.value)}
                  placeholder="Найти источник (MangaLib, Desu, MangaDex...)"
                  autoFocus
                />
              </div>
              <div className="manga-source-list">
                <button
                  type="button"
                  className={`manga-source-option ${selectedSource === '' ? 'active' : ''}`}
                  onClick={() => {
                    setSelectedSource('')
                    setSourceDropdownOpen(false)
                    if (hasSearchedOnce) void runSearch(query, '')
                  }}
                >
                  <span>Автопоиск ({lang === 'en' ? 'EN' : 'RU'})</span>
                  <span className="manga-source-locale">AUTO</span>
                </button>
                {filteredSources.map((src) => (
                  <button
                    key={src.name}
                    type="button"
                    className={`manga-source-option ${selectedSource === src.name ? 'active' : ''}`}
                    onClick={() => {
                      setSelectedSource(src.name)
                      setSourceDropdownOpen(false)
                      void runSearch(query, src.name)
                    }}
                  >
                    <span>{src.title}</span>
                    <span className="manga-source-locale">
                      {(src.locale || 'multi').toUpperCase()}
                    </span>
                  </button>
                ))}
                {filteredSources.length === 0 && (
                  <div className="manga-source-empty">Источники не найдены</div>
                )}
              </div>
            </div>
          )}
        </div>

        {/* Search Input */}
        <form
          className="manga-reader-search-form"
          onSubmit={(e) => {
            e.preventDefault()
            void runSearch()
          }}
        >
          <input
            type="text"
            className="manga-reader-query-input"
            value={query}
            onChange={(e) => setQuery(e.target.value)}
            placeholder="Название для поиска в источнике..."
          />
          <button
            type="submit"
            className="manga-reader-find-btn"
            disabled={searching || !query.trim()}
          >
            <i className={searching ? 'ti ti-loader-2 manga-spin' : 'ti ti-search'} />
            <span>{searching ? 'Поиск...' : 'Найти главы'}</span>
          </button>
        </form>
      </div>

      {/* Initial CTA before first search */}
      {!hasSearchedOnce && !searching && (
        <div className="manga-reader-initial-hint">
          <div>
            Подключено <strong>{totalSourcesCount || '1300+'}</strong> источников из{' '}
            <code>kotatsu-parsers</code>. Нажмите «Найти главы» или выберите конкретный сайт.
          </div>
          {altTitle && altTitle !== mangaTitle && (
            <button
              type="button"
              className="manga-alt-query-btn"
              onClick={() => {
                setQuery(altTitle)
                void runSearch(altTitle)
              }}
            >
              Искать по оригиналу: «{altTitle}»
            </button>
          )}
        </div>
      )}

      {/* Search error */}
      {searchError && !searching && (
        <div className="manga-reader-alert">
          <i className="ti ti-info-circle" />
          <span>{searchError}</span>
        </div>
      )}

      {/* Search Hits Selector */}
      {hits.length > 0 && (
        <div className="manga-hits-strip" role="listbox" aria-label="Найденные совпадения">
          {hits.slice(0, 10).map((hit, idx) => {
            const isSelected =
              activeHit?.source === hit.source && activeHit?.url === hit.url
            return (
              <button
                key={`${hit.source}-${hit.url}-${idx}`}
                type="button"
                className={`manga-hit-chip ${isSelected ? 'active' : ''}`}
                onClick={() => void loadChaptersForHit(hit)}
                title={`${hit.title} (${hit.sourceTitle})`}
              >
                <span className="manga-hit-title">{hit.title}</span>
                <span className="manga-hit-source">{hit.sourceTitle}</span>
              </button>
            )
          })}
        </div>
      )}

      {/* Chapters Loading */}
      {loadingChapters && (
        <div className="manga-chapters-loading">
          <i className="ti ti-loader-2 manga-spin" />
          <span>Загружаем список глав из {activeHit?.sourceTitle}...</span>
        </div>
      )}

      {/* Chapters Error */}
      {chaptersError && !loadingChapters && (
        <div className="manga-reader-alert">
          <i className="ti ti-alert-circle" />
          <span>{chaptersError}</span>
        </div>
      )}

      {/* Chapters List */}
      {!loadingChapters && chapters.length > 0 && (
        <div className="manga-chapters-panel">
          <div className="manga-chapters-toolbar">
            {quickStartChapter && (
              <button
                type="button"
                className="manga-quick-read-btn"
                onClick={() => openChapterInReader(quickStartChapter)}
              >
                <i className="ti ti-player-play" />
                <span>
                  {userChapters > 0
                    ? `Продолжить (гл. ${formatChapterNum(quickStartChapter.number) || '?'})`
                    : `Читать гл. ${formatChapterNum(quickStartChapter.number) || '1'}`}
                </span>
              </button>
            )}

            <div className="manga-chapters-tools-right">
              <input
                type="text"
                className="manga-chapter-filter-input"
                value={chapterFilter}
                onChange={(e) => setChapterFilter(e.target.value)}
                placeholder={`Фильтр (${chapters.length} гл.)...`}
              />
              <button
                type="button"
                className="manga-sort-btn"
                onClick={() => setSortAsc((v) => !v)}
                title={sortAsc ? 'Сначала новые' : 'Сначала с 1-й'}
              >
                <i className={sortAsc ? 'ti ti-sort-ascending' : 'ti ti-sort-descending'} />
                <span>{sortAsc ? '1 → N' : 'N → 1'}</span>
              </button>
            </div>
          </div>

          <div className="manga-chapters-list">
            {displayedChapters.map((ch, idx) => {
              const isRead = userChapters > 0 && ch.number > 0 && ch.number <= userChapters
              const chNum = formatChapterNum(ch.number)
              const chTitle = (ch.title || ch.name || '').trim()
              return (
                <button
                  key={`${ch.id}-${ch.url}-${idx}`}
                  type="button"
                  className={`manga-chapter-row ${isRead ? 'is-read' : ''}`}
                  onClick={() => openChapterInReader(ch)}
                >
                  <div className="manga-chapter-row-main">
                    <span className="manga-chapter-badge">
                      {ch.volume > 0 ? `Т.${ch.volume} ` : ''}
                      {chNum ? `Гл. ${chNum}` : 'Глава'}
                    </span>
                    {chTitle && (
                      <span className="manga-chapter-name">{chTitle}</span>
                    )}
                  </div>
                  <div className="manga-chapter-row-meta">
                    {ch.scanlator && (
                      <span className="manga-chapter-scanlator">{ch.scanlator}</span>
                    )}
                    {isRead && (
                      <i
                        className="ti ti-check manga-chapter-read-icon"
                        title="Прочитано"
                      />
                    )}
                    <i className="ti ti-chevron-right manga-chapter-arrow" />
                  </div>
                </button>
              )
            })}
          </div>
        </div>
      )}
    </div>
  )
}
