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
  return Number.isInteger(num)
    ? String(num)
    : num.toFixed(1).replace(/\.0$/, '')
}

export function MangaChaptersSection({
  mangaTitle,
  altTitle,
  userChapters,
  onOpenReader,
}: MangaChaptersSectionProps) {
  const [lang, setLang] = useState<'ru' | 'en' | 'all'>('ru')
  const [sources, setSources] = useState<MangaSourceInfo[]>([])
  const [selectedSource, setSelectedSource] = useState<string>('') // '' = auto
  const [sourceSearch, setSourceSearch] = useState('')
  const [sourceDropdownOpen, setSourceDropdownOpen] = useState(false)
  const sourcePickerRef = useRef<HTMLDivElement | null>(null)

  const [manualSearchOpen, setManualSearchOpen] = useState(false)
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

  // Load sources list for selected language
  useEffect(() => {
    let mounted = true
    fetchMangaSources(lang, false)
      .then((res) => {
        if (!mounted) return
        setSources(res.sources || [])
      })
      .catch(() => {
        if (mounted) setSources([])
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
        setChaptersError(
          'У этого источника нет доступных глав. Попробуйте выбрать другой.'
        )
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
    async (opts?: {
      q?: string
      alt?: string
      source?: string
      lang?: 'ru' | 'en' | 'all'
    }) => {
      const q = (opts?.q ?? query).trim()
      const alt = (opts?.alt !== undefined ? opts.alt : altTitle || '').trim()
      if (!q && !alt) return
      const src = opts?.source !== undefined ? opts.source : selectedSource
      const targetLang = opts?.lang ?? lang

      setSearching(true)
      setSearchError(null)
      setHits([])
      setActiveHit(null)
      setChapters([])
      setChaptersError(null)

      try {
        const res = await searchMangaInSources(q || alt, {
          alt: alt && alt !== q ? alt : undefined,
          source: src || undefined,
          lang: targetLang === 'all' ? 'ru' : targetLang,
          limit: 24,
        })
        const found = Array.isArray(res.results) ? res.results : []
        setHits(found)
        if (found.length > 0) {
          void loadChaptersForHit(found[0])
        } else {
          setSearchError(
            'Не удалось найти главы автоматически. Выберите другой источник или уточните название.'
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
    [query, altTitle, selectedSource, lang, loadChaptersForHit]
  )

  // Auto-search immediately when opening a manga
  useEffect(() => {
    setQuery(mangaTitle)
    setSelectedSource('')
    setManualSearchOpen(false)
    void runSearch({
      q: mangaTitle,
      alt: altTitle || '',
      source: '',
      lang: 'ru',
    })
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [mangaTitle, altTitle])

  // Best hit per source for clean quick-switch pills
  const bestHitPerSource = useMemo(() => {
    const seen = new Set<string>()
    const list: MangaSearchHit[] = []
    for (const h of hits) {
      if (!seen.has(h.source)) {
        seen.add(h.source)
        list.push(h)
      }
    }
    return list
  }, [hits])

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

  const activeSourceLabel = useMemo(() => {
    if (activeHit) return activeHit.sourceTitle || activeHit.source
    if (selectedSource) {
      const found = sources.find((s) => s.name === selectedSource)
      return found ? found.title : selectedSource
    }
    return 'Автовыбор'
  }, [activeHit, selectedSource, sources])

  const displayedChapters = useMemo(() => {
    const q = chapterFilter.trim().toLowerCase()
    const base = q
      ? chapters.filter((ch) => {
          const text =
            `${ch.volume} ${ch.number} ${ch.title || ''} ${ch.name || ''} ${ch.scanlator || ''}`.toLowerCase()
          return text.includes(q)
        })
      : chapters
    return [...base].sort((a, b) =>
      sortAsc
        ? (a.number || 0) - (b.number || 0)
        : (b.number || 0) - (a.number || 0)
    )
  }, [chapters, chapterFilter, sortAsc])

  const quickStartChapter = useMemo(() => {
    if (chapters.length === 0) return null
    const sortedAsc = [...chapters].sort(
      (a, b) => (a.number || 0) - (b.number || 0)
    )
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
      {/* Compact Header Row */}
      <div className="manga-reader-card-head">
        <SectionLabel icon="ti ti-book-2">ЧИТАТЬ ОНЛАЙН</SectionLabel>

        <div className="manga-reader-head-actions">
          {/* Source Picker Dropdown */}
          <div className="manga-source-picker" ref={sourcePickerRef}>
            <button
              type="button"
              className="manga-source-trigger"
              onClick={() => setSourceDropdownOpen((v) => !v)}
              aria-expanded={sourceDropdownOpen}
              title="Выбрать источник манги"
            >
              <i className="ti ti-world" />
              <span className="manga-source-trigger-label">
                {activeSourceLabel}
              </span>
              <i
                className="ti ti-chevron-down"
                style={{ marginLeft: 'auto', opacity: 0.7 }}
              />
            </button>

            {sourceDropdownOpen && (
              <div className="manga-source-popover">
                <div className="manga-source-popover-top">
                  <div
                    className="manga-lang-tabs"
                    role="group"
                    aria-label="Язык источников"
                  >
                    {(['ru', 'en', 'all'] as const).map((code) => (
                      <button
                        key={code}
                        type="button"
                        className={`manga-lang-tab ${lang === code ? 'active' : ''}`}
                        onClick={() => setLang(code)}
                      >
                        {code === 'ru'
                          ? 'RU'
                          : code === 'en'
                            ? 'EN'
                            : `Все (${sources.length || 991})`}
                      </button>
                    ))}
                  </div>
                  <div className="manga-source-search-box">
                    <i className="ti ti-search" />
                    <input
                      type="text"
                      value={sourceSearch}
                      onChange={(e) => setSourceSearch(e.target.value)}
                      placeholder="Поиск источника..."
                      autoFocus
                    />
                  </div>
                </div>

                <div className="manga-source-list">
                  {bestHitPerSource.length > 0 && !sourceSearch.trim() && (
                    <>
                      <div className="manga-source-group-label">
                        Найдено для этой манги
                      </div>
                      {bestHitPerSource.map((hit) => {
                        const isActive =
                          activeHit?.source === hit.source &&
                          activeHit?.url === hit.url
                        return (
                          <button
                            key={`hit-${hit.source}-${hit.url}`}
                            type="button"
                            className={`manga-source-option ${isActive ? 'active' : ''}`}
                            onClick={() => {
                              setSelectedSource(hit.source)
                              setSourceDropdownOpen(false)
                              void loadChaptersForHit(hit)
                            }}
                          >
                            <span className="manga-source-opt-main">
                              <span>{hit.sourceTitle}</span>
                              <span className="manga-source-opt-sub">
                                {hit.title}
                              </span>
                            </span>
                            <span className="manga-source-locale">
                              {(hit.locale || 'multi').toUpperCase()}
                            </span>
                          </button>
                        )
                      })}
                      <div className="manga-source-group-label">
                        Все источники ({sources.length})
                      </div>
                    </>
                  )}

                  {filteredSources.map((src) => (
                    <button
                      key={src.name}
                      type="button"
                      className={`manga-source-option ${selectedSource === src.name ? 'active' : ''}`}
                      onClick={() => {
                        setSelectedSource(src.name)
                        setSourceDropdownOpen(false)
                        void runSearch({ source: src.name })
                      }}
                    >
                      <span>{src.title}</span>
                      <span className="manga-source-locale">
                        {(src.locale || 'multi').toUpperCase()}
                      </span>
                    </button>
                  ))}
                  {filteredSources.length === 0 && (
                    <div className="manga-source-empty">
                      Источники не найдены
                    </div>
                  )}
                </div>
              </div>
            )}
          </div>

          <button
            type="button"
            className={`manga-icon-toggle-btn ${manualSearchOpen ? 'active' : ''}`}
            onClick={() => setManualSearchOpen((v) => !v)}
            title="Ручной поиск / выбрать другое совпадение"
            aria-label="Ручной поиск"
          >
            <i className="ti ti-search" />
          </button>
        </div>
      </div>

      {/* Collapsible Manual Search & Alternate Matches */}
      {manualSearchOpen && (
        <div className="manga-manual-search-panel">
          <form
            className="manga-reader-search-form"
            onSubmit={(e) => {
              e.preventDefault()
              void runSearch({ q: query, alt: '' })
            }}
          >
            <input
              type="text"
              className="manga-reader-query-input"
              value={query}
              onChange={(e) => setQuery(e.target.value)}
              placeholder="Уточнить название манги..."
            />
            <button
              type="submit"
              className="manga-reader-find-btn"
              disabled={searching || !query.trim()}
            >
              <i
                className={
                  searching ? 'ti ti-loader-2 manga-spin' : 'ti ti-search'
                }
              />
              <span>Найти</span>
            </button>
          </form>

          {hits.length > 1 && (
            <div
              className="manga-hits-strip"
              role="listbox"
              aria-label="Другие совпадения"
            >
              {hits.slice(0, 12).map((hit, idx) => {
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
        </div>
      )}

      {/* Active matched title bar (only if matched title differs noticeably or to confirm source) */}
      {!searching && activeHit && (
        <div className="manga-matched-bar">
          <div className="manga-matched-info">
            <i
              className="ti ti-circle-check"
              style={{ color: '#34d399', fontSize: 15 }}
            />
            <span className="manga-matched-title">{activeHit.title}</span>
            <span className="manga-matched-sep">·</span>
            <span className="manga-matched-source">
              {activeHit.sourceTitle}
            </span>
          </div>
          {bestHitPerSource.length > 1 && (
            <div className="manga-quick-sources">
              {bestHitPerSource.slice(0, 4).map((hit) => {
                const isActive =
                  activeHit.source === hit.source && activeHit.url === hit.url
                return (
                  <button
                    key={`qs-${hit.source}`}
                    type="button"
                    className={`manga-quick-source-pill ${isActive ? 'active' : ''}`}
                    onClick={() => void loadChaptersForHit(hit)}
                    title={`${hit.sourceTitle}: ${hit.title}`}
                  >
                    {hit.sourceTitle}
                  </button>
                )
              })}
            </div>
          )}
        </div>
      )}

      {/* Loading States */}
      {(searching || loadingChapters) && (
        <div className="manga-chapters-loading">
          <i className="ti ti-loader-2 manga-spin" />
          <span>
            {searching
              ? 'Ищем мангу в источниках...'
              : `Загружаем главы из ${activeHit?.sourceTitle || 'источника'}...`}
          </span>
        </div>
      )}

      {/* Errors */}
      {!searching && searchError && (
        <div className="manga-reader-alert">
          <i className="ti ti-info-circle" />
          <span>{searchError}</span>
          <button
            type="button"
            className="manga-alt-query-btn"
            style={{ marginLeft: 'auto' }}
            onClick={() => setManualSearchOpen(true)}
          >
            Искать вручную
          </button>
        </div>
      )}

      {!searching && !loadingChapters && chaptersError && (
        <div className="manga-reader-alert">
          <i className="ti ti-alert-circle" />
          <span>{chaptersError}</span>
        </div>
      )}

      {/* Chapters List */}
      {!searching && !loadingChapters && chapters.length > 0 && (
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
                    : `Читать с ${formatChapterNum(quickStartChapter.number) || '1'}-й главы`}
                </span>
              </button>
            )}

            <div className="manga-chapters-tools-right">
              <input
                type="text"
                className="manga-chapter-filter-input"
                value={chapterFilter}
                onChange={(e) => setChapterFilter(e.target.value)}
                placeholder={`Поиск (${chapters.length} гл.)...`}
              />
              <button
                type="button"
                className="manga-sort-btn"
                onClick={() => setSortAsc((v) => !v)}
                title={sortAsc ? 'Сначала новые' : 'Сначала с 1-й'}
              >
                <i
                  className={
                    sortAsc ? 'ti ti-sort-ascending' : 'ti ti-sort-descending'
                  }
                />
                <span>{sortAsc ? '1 → N' : 'N → 1'}</span>
              </button>
            </div>
          </div>

          <div className="manga-chapters-list">
            {displayedChapters.map((ch, idx) => {
              const isRead =
                userChapters > 0 && ch.number > 0 && ch.number <= userChapters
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
                      <span className="manga-chapter-scanlator">
                        {ch.scanlator}
                      </span>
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
