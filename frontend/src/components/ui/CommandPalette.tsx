import React, { useEffect, useMemo, useRef, useState } from 'react'
import { createPortal } from 'react-dom'
import { TabKey } from '../AppHeader'
import { searchAnime } from '../../api/client'
import { CatalogItem } from '../../types/anime'
import { SafeImage } from '../SafeImage'
import { useDownloadManager } from '../../context/DownloadManagerContext'

interface CommandAction {
  id: string
  label: string
  category: string
  icon: string
  keywords: string
  run: () => void
}

interface CommandPaletteProps {
  open: boolean
  onClose: () => void
  onSelectTab: (tab: TabKey) => void
  onOpenManga: (id: number) => void
  onOpenAnime: (id: number) => void
  onOpenSettings: () => void
  onOpenStats: () => void
  onOpenAbout: () => void
  onOpenShortcuts: () => void
}

export const CommandPalette: React.FC<CommandPaletteProps> = ({
  open,
  onClose,
  onSelectTab,
  onOpenManga,
  onOpenAnime,
  onOpenSettings,
  onOpenStats,
  onOpenAbout,
  onOpenShortcuts,
}) => {
  const [query, setQuery] = useState('')
  const [results, setResults] = useState<CatalogItem[]>([])
  const [searching, setSearching] = useState(false)
  const [activeIdx, setActiveIdx] = useState(0)
  const inputRef = useRef<HTMLInputElement>(null)
  const { setIsOpen: setDownloadsOpen } = useDownloadManager()

  const actions = useMemo<CommandAction[]>(() => {
    const goTab = (tab: TabKey) => () => {
      onSelectTab(tab)
      onClose()
    }
    return [
      {
        id: 'tab-profile',
        label: 'Главная лента',
        category: 'Навигация',
        icon: 'ti-home',
        keywords: 'главная explore home',
        run: goTab('profile'),
      },
      {
        id: 'tab-anime',
        label: 'Каталог аниме',
        category: 'Навигация',
        icon: 'ti-player-play',
        keywords: 'каталог аниме catalog anime',
        run: goTab('catalog-anime'),
      },
      {
        id: 'tab-top100',
        label: 'Топ-100',
        category: 'Навигация',
        icon: 'ti-trophy',
        keywords: 'топ рейтинг top100',
        run: goTab('top100'),
      },
      {
        id: 'tab-calendar',
        label: 'Календарь онгоингов',
        category: 'Навигация',
        icon: 'ti-calendar',
        keywords: 'календарь расписание онгоинги calendar',
        run: goTab('calendar'),
      },
      {
        id: 'tab-recs',
        label: 'Рекомендации',
        category: 'Навигация',
        icon: 'ti-sparkles',
        keywords: 'рекомендации recommendations',
        run: goTab('recommendations'),
      },
      {
        id: 'tab-manga',
        label: 'Каталог манги',
        category: 'Навигация',
        icon: 'ti-book-2',
        keywords: 'манга manga',
        run: goTab('catalog-manga'),
      },
      {
        id: 'tab-ranobe',
        label: 'Каталог ранобэ',
        category: 'Навигация',
        icon: 'ti-notebook',
        keywords: 'ранобэ ranobe',
        run: goTab('catalog-ranobe'),
      },
      {
        id: 'tab-rates',
        label: 'Мои списки',
        category: 'Личное',
        icon: 'ti-list-check',
        keywords: 'списки смотрю просмотрено rates',
        run: goTab('rates'),
      },
      {
        id: 'tab-fav',
        label: 'Избранное',
        category: 'Личное',
        icon: 'ti-heart',
        keywords: 'избранное favourites',
        run: goTab('favourites'),
      },
      {
        id: 'tab-history',
        label: 'История просмотров',
        category: 'Личное',
        icon: 'ti-history',
        keywords: 'история history',
        run: goTab('history'),
      },
      {
        id: 'tab-forum',
        label: 'Форум и обсуждения',
        category: 'Сообщество',
        icon: 'ti-messages',
        keywords: 'форум новости forum',
        run: goTab('forum'),
      },
      {
        id: 'act-downloads',
        label: 'Открыть Менеджер загрузок',
        category: 'Действия',
        icon: 'ti-download',
        keywords: 'загрузки скачать downloads manager',
        run: () => {
          onClose()
          setDownloadsOpen(true)
        },
      },
      {
        id: 'act-settings',
        label: 'Настройки',
        category: 'Действия',
        icon: 'ti-settings',
        keywords: 'настройки тема фон settings',
        run: () => {
          onClose()
          onOpenSettings()
        },
      },
      {
        id: 'act-stats',
        label: 'Статистика профиля',
        category: 'Действия',
        icon: 'ti-chart-bar',
        keywords: 'статистика stats',
        run: () => {
          onClose()
          onOpenStats()
        },
      },
      {
        id: 'act-shortcuts',
        label: 'Горячие клавиши (?)',
        category: 'Действия',
        icon: 'ti-keyboard',
        keywords: 'клавиши шорткаты shortcuts help',
        run: () => {
          onClose()
          onOpenShortcuts()
        },
      },
      {
        id: 'act-about',
        label: 'О проекте',
        category: 'Действия',
        icon: 'ti-info-circle',
        keywords: 'о проекте версия about',
        run: () => {
          onClose()
          onOpenAbout()
        },
      },
    ]
  }, [
    onSelectTab,
    onClose,
    onOpenSettings,
    onOpenStats,
    onOpenAbout,
    onOpenShortcuts,
    setDownloadsOpen,
  ])

  useEffect(() => {
    if (!open) {
      setQuery('')
      setResults([])
      setActiveIdx(0)
      return
    }
    window.setTimeout(() => inputRef.current?.focus(), 20)
  }, [open])

  useEffect(() => {
    if (!open) return
    const q = query.trim()
    if (q.length < 2) {
      setResults([])
      setSearching(false)
      return
    }
    const ctrl = new AbortController()
    setSearching(true)
    const timer = window.setTimeout(() => {
      searchAnime(q, ctrl.signal)
        .then((items) => {
          if (!ctrl.signal.aborted) setResults(items.slice(0, 6))
        })
        .catch(() => {})
        .finally(() => {
          if (!ctrl.signal.aborted) setSearching(false)
        })
    }, 220)
    return () => {
      window.clearTimeout(timer)
      ctrl.abort()
    }
  }, [open, query])

  const filteredActions = useMemo(() => {
    const q = query.trim().toLowerCase()
    if (!q) return actions.slice(0, 10)
    return actions.filter(
      (a) =>
        a.label.toLowerCase().includes(q) ||
        a.keywords.toLowerCase().includes(q) ||
        a.category.toLowerCase().includes(q)
    )
  }, [actions, query])

  const combinedItems = useMemo(() => {
    const list: { key: string; run: () => void }[] = []
    for (const r of results) {
      list.push({
        key: `${r.content_type}-${r.id}`,
        run: () => {
          onClose()
          ;(r.content_type === 'manga' ? onOpenManga : onOpenAnime)(r.id)
        },
      })
    }
    for (const a of filteredActions) {
      list.push({ key: a.id, run: a.run })
    }
    return list
  }, [results, filteredActions, onClose, onOpenAnime, onOpenManga])

  useEffect(() => {
    setActiveIdx(0)
  }, [query, results.length])

  if (!open) return null

  const handleKeyDown = (e: React.KeyboardEvent) => {
    if (e.key === 'Escape') {
      e.preventDefault()
      onClose()
    } else if (e.key === 'ArrowDown') {
      e.preventDefault()
      setActiveIdx((i) =>
        combinedItems.length ? (i + 1) % combinedItems.length : 0
      )
    } else if (e.key === 'ArrowUp') {
      e.preventDefault()
      setActiveIdx((i) =>
        combinedItems.length
          ? (i - 1 + combinedItems.length) % combinedItems.length
          : 0
      )
    } else if (e.key === 'Enter' && combinedItems[activeIdx]) {
      e.preventDefault()
      combinedItems[activeIdx].run()
    }
  }

  return createPortal(
    <div
      className="mx-cmd-backdrop"
      role="dialog"
      aria-modal="true"
      aria-label="Командная палитра"
      onClick={onClose}
      onKeyDown={handleKeyDown}
    >
      <div className="mx-cmd-dialog" onClick={(e) => e.stopPropagation()}>
        <div className="mx-cmd-input-row">
          <i className="ti ti-search mx-cmd-search-icon" />
          <input
            ref={inputRef}
            type="text"
            className="mx-cmd-input"
            value={query}
            onChange={(e) => setQuery(e.target.value)}
            placeholder="Поиск аниме, манги или быстрая команда..."
            aria-label="Поиск аниме, манги или команды"
          />
          <kbd className="mx-kbd">Esc</kbd>
        </div>

        <div className="mx-cmd-body">
          {results.length > 0 && (
            <div className="mx-cmd-section">
              <div className="mx-cmd-section-title">
                Тайтлы {searching ? '• поиск...' : ''}
              </div>
              {results.map((item, idx) => (
                <button
                  key={item.content_type + '-' + item.id}
                  type="button"
                  className={`mx-cmd-item ${activeIdx === idx ? 'is-active' : ''}`}
                  onMouseEnter={() => setActiveIdx(idx)}
                  onClick={() => {
                    onClose()
                    ;(item.content_type === 'manga'
                      ? onOpenManga
                      : onOpenAnime)(item.id)
                  }}
                >
                  <SafeImage
                    src={item.image}
                    alt={item.russian || item.name}
                    className="mx-cmd-thumb"
                  />
                  <div className="mx-cmd-item-text">
                    <span className="mx-cmd-item-title">
                      {item.russian || item.name}
                    </span>
                    <span className="mx-cmd-item-sub">
                      {item.kind || 'Аниме'}
                      {item.score ? (
                        <>
                          {' • '}
                          <i
                            className="ti ti-star-filled"
                            aria-hidden="true"
                            style={{
                              fontSize: 11,
                              color: 'var(--score-color)',
                              marginRight: 3,
                            }}
                          />
                          {item.score}
                        </>
                      ) : null}
                    </span>
                  </div>
                </button>
              ))}
            </div>
          )}

          {filteredActions.length > 0 && (
            <div className="mx-cmd-section">
              <div className="mx-cmd-section-title">Команды и разделы</div>
              {filteredActions.map((act, idx) => {
                const flatIdx = results.length + idx
                return (
                  <button
                    key={act.id}
                    type="button"
                    className={`mx-cmd-item ${activeIdx === flatIdx ? 'is-active' : ''}`}
                    onMouseEnter={() => setActiveIdx(flatIdx)}
                    onClick={act.run}
                  >
                    <i className={`ti ${act.icon} mx-cmd-item-icon`} />
                    <span className="mx-cmd-item-title">{act.label}</span>
                    <span className="mx-cmd-item-cat">{act.category}</span>
                  </button>
                )
              })}
            </div>
          )}

          {combinedItems.length === 0 && (
            <div className="mx-cmd-empty">
              {searching
                ? 'Поиск...'
                : 'Ничего не найдено. Попробуйте другой запрос.'}
            </div>
          )}
        </div>

        <div className="mx-cmd-footer">
          <span>
            <kbd className="mx-kbd">↑</kbd> <kbd className="mx-kbd">↓</kbd>{' '}
            выбор
          </span>
          <span>
            <kbd className="mx-kbd">Enter</kbd> открыть
          </span>
          <span>
            <kbd className="mx-kbd">?</kbd> все клавиши
          </span>
        </div>
      </div>
    </div>,
    document.body
  )
}
