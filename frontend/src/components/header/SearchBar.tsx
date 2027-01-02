import React, { useState, useEffect, useRef } from 'react'
import { createPortal } from 'react-dom'
import { CatalogItem } from '../../types/anime'
import { searchAnime } from '../../api/client'
import { appConfig } from '../../config/appConfig'
import { formatKind } from '../../utils/formatters'
import { SafeImage } from '../SafeImage'

interface SearchBarProps {
  onOpenAnime: (id: number) => void
  onOpenManga?: (id: number) => void
}

export function SearchBar({ onOpenAnime, onOpenManga }: SearchBarProps) {
  const handleSelectItem = (item: CatalogItem) => {
    if (item.content_type === 'manga') {
      if (onOpenManga) {
        onOpenManga(item.id)
      } else {
        window.open(
          item.url || `https://shikimori.io/mangas/${item.id}`,
          '_blank',
          'noopener,noreferrer'
        )
      }
      return
    }
    onOpenAnime(item.id)
  }
  const [searchQuery, setSearchQuery] = useState('')
  const [searchResults, setSearchResults] = useState<CatalogItem[]>([])
  const [searchFocused, setSearchFocused] = useState(false)
  const [isSearching, setIsSearching] = useState(false)

  const searchInputRef = useRef<HTMLInputElement>(null)
  const searchContainerRef = useRef<HTMLDivElement>(null)
  const [mobileSearchOpen, setMobileSearchOpen] = useState(false)
  const mobileInputRef = useRef<HTMLInputElement>(null)

  useEffect(() => {
    if (mobileSearchOpen) {
      setTimeout(() => mobileInputRef.current?.focus(), 50)
      document.body.style.overflow = 'hidden'
      const handleEscape = (e: KeyboardEvent) => {
        if (e.key === 'Escape') setMobileSearchOpen(false)
      }
      window.addEventListener('keydown', handleEscape)
      return () => {
        window.removeEventListener('keydown', handleEscape)
        document.body.style.overflow = ''
      }
    }
  }, [mobileSearchOpen])

  useEffect(() => {
    const handleKeyDown = (e: KeyboardEvent) => {
      const activeEl = document.activeElement
      const isInputActive =
        activeEl?.tagName === 'INPUT' ||
        activeEl?.tagName === 'TEXTAREA' ||
        (activeEl as HTMLElement)?.isContentEditable

      const targetKey = appConfig.search.hotkey || '/'
      if (
        (e.key === targetKey ||
          (targetKey === '/' &&
            (e.code === 'Slash' || e.code === 'NumpadDivide'))) &&
        !isInputActive
      ) {
        e.preventDefault()
        setSearchFocused(true)
        searchInputRef.current?.focus()
      }
    }
    window.addEventListener('keydown', handleKeyDown)
    return () => window.removeEventListener('keydown', handleKeyDown)
  }, [])

  useEffect(() => {
    const trimmed = searchQuery.trim()
    if (!trimmed || trimmed.length < 2) {
      setSearchResults([])
      setIsSearching(false)
      return
    }
    const controller = new AbortController()
    let timeoutId: number | null = null
    const timer = setTimeout(async () => {
      setIsSearching(true)
      timeoutId = window.setTimeout(() => controller.abort(), 7000)
      try {
        const results = await searchAnime(trimmed, controller.signal)
        if (!controller.signal.aborted) {
          setSearchResults(results)
        }
      } catch (err: any) {
        if (err?.name !== 'AbortError') {
          console.error('Search error:', err)
        }
      } finally {
        if (timeoutId !== null) window.clearTimeout(timeoutId)
        setIsSearching(false)
      }
    }, 280)
    return () => {
      clearTimeout(timer)
      if (timeoutId !== null) window.clearTimeout(timeoutId)
      controller.abort()
    }
  }, [searchQuery])

  useEffect(() => {
    const handleClickOutside = (e: MouseEvent) => {
      if (
        searchContainerRef.current &&
        !searchContainerRef.current.contains(e.target as Node)
      ) {
        setSearchFocused(false)
      }
    }
    document.addEventListener('mousedown', handleClickOutside)
    return () => document.removeEventListener('mousedown', handleClickOutside)
  }, [])

  return (
    <>
      {/* Mobile Search Trigger Icon */}
      <div className="mobile-only" style={{ marginLeft: 'auto' }}>
        <button
          onClick={() => setMobileSearchOpen(true)}
          aria-label="Поиск аниме и манги"
          style={{
            width: 44,
            height: 44,
            borderRadius: 9,
            background: 'var(--subtle-bg)',
            border: '1px solid var(--subtle-border)',
            color: 'var(--text-primary)',
            fontSize: 16,
            cursor: 'pointer',
            padding: 0,
            display: 'inline-flex',
            alignItems: 'center',
            justifyContent: 'center',
          }}
        >
          <i className="ti ti-search" />
        </button>
      </div>

      {/* Mobile Fullscreen Search Overlay Portaled into Body */}
      {mobileSearchOpen &&
        typeof document !== 'undefined' &&
        createPortal(
          <div
            className="mobile-search-overlay"
            role="dialog"
            aria-modal="true"
            aria-label="Полноэкранный поиск"
          >
            {/* Top Bar */}
            <div
              style={{
                display: 'flex',
                alignItems: 'center',
                gap: 10,
                padding: '10px 14px',
                borderBottom: '1px solid var(--modal-border)',
                background: 'var(--header-bg)',
                width: '100%',
                boxSizing: 'border-box',
              }}
            >
              <button
                onClick={() => setMobileSearchOpen(false)}
                aria-label="Закрыть поиск"
                className="touch-btn"
                style={{
                  background: 'none',
                  border: 'none',
                  color: 'var(--text-muted)',
                  fontSize: 20,
                  cursor: 'pointer',
                  padding: 0,
                  flexShrink: 0,
                }}
              >
                <i className="ti ti-arrow-left" />
              </button>
              <div
                style={{
                  flex: 1,
                  minWidth: 0,
                  display: 'flex',
                  alignItems: 'center',
                  gap: 8,
                  background: 'var(--input-bg)',
                  border: '1px solid var(--accent)',
                  borderRadius: 12,
                  padding: '8px 12px',
                }}
              >
                <i
                  className="ti ti-search"
                  style={{
                    color: 'var(--accent)',
                    fontSize: 16,
                    flexShrink: 0,
                  }}
                />
                <input
                  ref={mobileInputRef}
                  type="search"
                  value={searchQuery}
                  onChange={(e) => setSearchQuery(e.target.value)}
                  placeholder="Поиск аниме, манги..."
                  aria-label="Поисковый запрос"
                  style={{
                    flex: 1,
                    minWidth: 0,
                    background: 'none',
                    border: 'none',
                    outline: 'none',
                    color: 'var(--text-primary)',
                    fontSize: 16,
                    padding: 0,
                  }}
                />
                {searchQuery && (
                  <button
                    onClick={() => setSearchQuery('')}
                    aria-label="Очистить"
                    style={{
                      background: 'none',
                      border: 'none',
                      color: 'var(--text-dim)',
                      cursor: 'pointer',
                      padding: 4,
                      flexShrink: 0,
                    }}
                  >
                    <i className="ti ti-x" style={{ fontSize: 16 }} />
                  </button>
                )}
              </div>
              <button
                onClick={() => setMobileSearchOpen(false)}
                className="touch-btn"
                style={{
                  background: 'none',
                  border: 'none',
                  color: 'var(--accent)',
                  fontSize: 14,
                  fontWeight: 600,
                  cursor: 'pointer',
                  padding: '6px 8px',
                  flexShrink: 0,
                }}
              >
                Отмена
              </button>
            </div>

            {/* Results List */}
            <div
              style={{
                flex: 1,
                overflowY: 'auto',
                padding: '12px 14px',
                WebkitOverflowScrolling: 'touch',
              }}
            >
              {isSearching && (
                <div
                  style={{
                    textAlign: 'center',
                    padding: '30px 0',
                    color: 'var(--text-dim)',
                    fontSize: 14,
                  }}
                >
                  Поиск...
                </div>
              )}
              {!isSearching &&
                searchQuery.trim().length >= 2 &&
                searchResults.length === 0 && (
                  <div
                    role="status"
                    style={{
                      textAlign: 'center',
                      padding: '40px 16px',
                      color: 'var(--text-muted)',
                      fontSize: 14,
                      wordBreak: 'break-word',
                    }}
                  >
                    Ничего не найдено по запросу «
                    {searchQuery.trim().length > 48
                      ? `${searchQuery.trim().slice(0, 48)}…`
                      : searchQuery.trim()}
                    »
                  </div>
                )}
              {searchResults.map((item) => (
                <button
                  type="button"
                  key={`${item.content_type || 'anime'}_${item.id}`}
                  onClick={() => {
                    handleSelectItem(item)
                    setMobileSearchOpen(false)
                  }}
                  className="touch-btn"
                  style={{
                    display: 'flex',
                    textAlign: 'left',
                    width: '100%',
                    alignItems: 'center',
                    gap: 12,
                    padding: '10px 12px',
                    borderRadius: 12,
                    marginBottom: 8,
                    background: 'var(--subtle-bg)',
                    border: '1px solid var(--card-border)',
                    cursor: 'pointer',
                    boxSizing: 'border-box',
                  }}
                >
                  <SafeImage
                    src={item.image}
                    fallbackSrc={
                      item.id
                        ? `/api/poster_fallback/${item.content_type === 'manga' ? 'manga' : 'anime'}/${item.id}`
                        : undefined
                    }
                    alt={item.name}
                    fallbackIcon="ti-movie"
                    fallbackIconSize={16}
                    style={{
                      width: 40,
                      height: 56,
                      borderRadius: 8,
                      objectFit: 'cover',
                      flexShrink: 0,
                    }}
                  />
                  <div style={{ flex: 1, minWidth: 0, textAlign: 'left' }}>
                    <div
                      style={{
                        fontSize: 14,
                        fontWeight: 600,
                        color: 'var(--text-primary)',
                        overflow: 'hidden',
                        textOverflow: 'ellipsis',
                        whiteSpace: 'nowrap',
                      }}
                    >
                      {item.russian || item.name}
                    </div>
                    <div
                      style={{
                        fontSize: 12,
                        color: 'var(--text-dim)',
                        display: 'flex',
                        alignItems: 'center',
                        gap: 8,
                        marginTop: 4,
                      }}
                    >
                      <span>{formatKind(item.kind, 'Аниме')}</span>
                      {item.score ? (
                        <span
                          style={{
                            color: 'var(--score-color)',
                            fontWeight: 600,
                            display: 'inline-flex',
                            alignItems: 'center',
                            gap: 3,
                            fontVariantNumeric: 'tabular-nums',
                          }}
                        >
                          <i
                            className="ti ti-star-filled"
                            aria-hidden="true"
                            style={{ fontSize: 11 }}
                          />
                          {item.score}
                        </span>
                      ) : null}
                    </div>
                  </div>
                </button>
              ))}
            </div>
          </div>,
          document.body
        )}

      {/* Desktop Search Bar */}
      <search
        role="search"
        ref={searchContainerRef}
        className="desktop-only"
        style={{
          position: 'relative',
          width: searchFocused ? 380 : 300,
          minWidth: 0,
          maxWidth: '100%',
          transition: 'width 0.22s cubic-bezier(0.16, 1, 0.3, 1)',
        }}
      >
        <div
          className="mx-header-search-box"
          style={{
            display: 'flex',
            alignItems: 'center',
            gap: 8,
            background: searchFocused
              ? 'var(--input-focus-bg)'
              : 'var(--input-bg)',
            border: `1px solid ${searchFocused ? 'rgba(255, 255, 255, 0.22)' : 'var(--input-border)'}`,
            boxShadow: searchFocused
              ? '0 0 0 3px rgba(255, 255, 255, 0.05)'
              : 'none',
            borderRadius: 20,
            padding: '6px 10px 6px 14px',
            minHeight: 36,
            boxSizing: 'border-box',
            transition:
              'background-color 0.16s ease, border-color 0.16s ease, box-shadow 0.16s ease',
          }}
        >
          <i
            className="ti ti-search"
            aria-hidden="true"
            style={{
              fontSize: 15,
              lineHeight: 1,
              display: 'inline-flex',
              alignItems: 'center',
              justifyContent: 'center',
              flexShrink: 0,
              color: searchFocused ? 'var(--text-primary)' : 'var(--text-dim)',
              transition: 'color 0.16s ease',
            }}
          />
          <input
            ref={searchInputRef}
            type="search"
            id="global-header-search"
            className="mx-header-search-input"
            name="q"
            value={searchQuery}
            onChange={(e) => setSearchQuery(e.target.value)}
            onFocus={() => setSearchFocused(true)}
            placeholder="Поиск по базе аниме и манги..."
            aria-label="Поиск по базе аниме и манги"
            autoComplete="off"
            autoCorrect="off"
            autoCapitalize="none"
            spellCheck={false}
            style={{
              flex: 1,
              minWidth: 0,
              background: 'none',
              border: 'none',
              outline: 'none',
              color: 'var(--text-primary)',
              fontSize: 12.5,
              lineHeight: '20px',
              height: 20,
              padding: 0,
            }}
          />
          {searchQuery ? (
            <button
              onClick={() => setSearchQuery('')}
              aria-label="Очистить поисковый запрос"
              style={{
                background: 'none',
                border: 'none',
                color: 'var(--text-dim)',
                cursor: 'pointer',
                padding: 2,
                display: 'flex',
                alignItems: 'center',
              }}
            >
              <i className="ti ti-x" style={{ fontSize: 13 }} />
            </button>
          ) : (
            <kbd
              style={{
                fontSize: 10,
                padding: '2px 5px',
                borderRadius: 4,
                background: 'rgba(255, 255, 255, 0.08)',
                color: 'var(--text-dim)',
                border: '1px solid rgba(255, 255, 255, 0.1)',
              }}
            >
              /
            </kbd>
          )}
        </div>

        {searchFocused &&
          (searchResults.length > 0 ||
            isSearching ||
            searchQuery.trim().length >= 2) && (
            <div
              className="reveal-pop"
              style={{
                position: 'absolute',
                top: 'calc(100% + 8px)',
                left: 0,
                right: 0,
                background: 'var(--modal-bg)',
                backdropFilter: 'blur(24px)',
                border: '1px solid rgba(255, 255, 255, 0.08)',
                borderRadius: 14,
                boxShadow: '0 16px 40px rgba(0, 0, 0, 0.65)',
                maxHeight: 400,
                overflowY: 'auto',
                padding: '8px',
                zIndex: 100,
                display: 'flex',
                flexDirection: 'column',
                gap: 4,
              }}
            >
              {isSearching ? (
                <div
                  style={{
                    padding: '16px',
                    textAlign: 'center',
                    color: 'var(--text-dim)',
                    fontSize: 12,
                  }}
                >
                  Поиск...
                </div>
              ) : searchResults.length === 0 ? (
                <div
                  role="status"
                  style={{
                    padding: '20px 14px',
                    textAlign: 'center',
                    color: 'var(--text-muted)',
                    fontSize: 13,
                    wordBreak: 'break-word',
                  }}
                >
                  Ничего не найдено по запросу «
                  {searchQuery.trim().length > 40
                    ? `${searchQuery.trim().slice(0, 40)}…`
                    : searchQuery.trim()}
                  »
                </div>
              ) : (
                searchResults.map((item) => (
                  <button
                    type="button"
                    key={`${item.content_type || 'anime'}_${item.id}`}
                    onClick={() => {
                      handleSelectItem(item)
                      setSearchFocused(false)
                    }}
                    className="reveal-item"
                    style={{
                      display: 'flex',
                      textAlign: 'left',
                      width: '100%',
                      alignItems: 'center',
                      gap: 10,
                      padding: '8px 10px',
                      borderRadius: 10,
                      cursor: 'pointer',
                      transition: 'background 0.12s ease',
                    }}
                    onMouseEnter={(e) => {
                      e.currentTarget.style.background =
                        'rgba(255, 255, 255, 0.06)'
                    }}
                    onMouseLeave={(e) => {
                      e.currentTarget.style.background = 'transparent'
                    }}
                  >
                    <SafeImage
                      src={item.image}
                      fallbackSrc={
                        item.id
                          ? `/api/poster_fallback/${item.content_type === 'manga' ? 'manga' : 'anime'}/${item.id}`
                          : undefined
                      }
                      alt={item.name}
                      fallbackIcon="ti-movie"
                      fallbackIconSize={16}
                      style={{
                        width: 32,
                        height: 44,
                        borderRadius: 6,
                        objectFit: 'cover',
                      }}
                    />
                    <div style={{ flex: 1, minWidth: 0 }}>
                      <div
                        style={{
                          fontSize: 13,
                          fontWeight: 600,
                          color: 'var(--text-primary)',
                          overflow: 'hidden',
                          textOverflow: 'ellipsis',
                          whiteSpace: 'nowrap',
                        }}
                      >
                        {item.russian || item.name}
                      </div>
                      <div
                        style={{
                          fontSize: 11,
                          color: 'var(--text-dim)',
                          display: 'flex',
                          alignItems: 'center',
                          gap: 6,
                          marginTop: 2,
                        }}
                      >
                        <span>{formatKind(item.kind, 'Аниме')}</span>
                        {item.score ? (
                          <span
                            style={{
                              color: 'var(--score-color)',
                              display: 'inline-flex',
                              alignItems: 'center',
                              gap: 3,
                              fontVariantNumeric: 'tabular-nums',
                            }}
                          >
                            <i
                              className="ti ti-star-filled"
                              aria-hidden="true"
                              style={{ fontSize: 11 }}
                            />
                            {item.score}
                          </span>
                        ) : null}
                      </div>
                    </div>
                  </button>
                ))
              )}
            </div>
          )}
      </search>
    </>
  )
}
