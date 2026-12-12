import React, { useState } from 'react'
import { TabKey } from './AppHeader'
import { searchAnime } from '../api/client'

interface AppFooterProps {
  setActiveTab: (tab: TabKey) => void
  onOpenAnime: (id: number) => void
  onOpenAbout: () => void
  onOpenSettings: () => void
  onOpenStats: () => void
}

export const AppFooter: React.FC<AppFooterProps> = ({
  setActiveTab,
  onOpenAnime,
  onOpenAbout,
  onOpenSettings,
  onOpenStats,
}) => {
  const [query, setQuery] = useState('')
  const [searching, setSearching] = useState(false)
  const [hint, setHint] = useState<string | null>(null)

  const navigateTab = (tab: TabKey) => {
    setActiveTab(tab)
    window.scrollTo({ top: 0, behavior: 'smooth' })
  }

  const handleQuickSearch = async (e: React.FormEvent) => {
    e.preventDefault()
    const q = query.trim()
    if (!q || searching) return
    setSearching(true)
    setHint(null)
    try {
      const results = await searchAnime(q)
      if (results.length > 0 && results[0].id) {
        setQuery('')
        onOpenAnime(results[0].id)
      } else {
        setHint(`По запросу «${q}» ничего не найдено`)
      }
    } catch {
      setHint('Не удалось выполнить поиск')
    } finally {
      setSearching(false)
    }
  }

  const year = new Date().getFullYear()

  return (
    <footer className="mx-footer" aria-label="Подвал сайта">
      <div className="mx-footer-inner">
        <div className="mx-footer-grid">
          {/* Left editorial column */}
          <div className="mx-footer-lead">
            <h2 className="mx-footer-heading">Найди свой тайтл</h2>
            <form className="mx-footer-form" onSubmit={handleQuickSearch}>
              <input
                type="text"
                className="mx-footer-input"
                value={query}
                onChange={(e) => {
                  setQuery(e.target.value)
                  if (hint) setHint(null)
                }}
                placeholder="Название аниме..."
                aria-label="Быстрый поиск аниме"
              />
              <button
                type="submit"
                className="mx-footer-submit"
                disabled={searching || !query.trim()}
                aria-label="Найти аниме"
                title="Найти"
              >
                {searching ? '…' : '→'}
              </button>
            </form>
            <p className="mx-footer-sub">
              {hint ||
                'Введите название, чтобы сразу открыть карточку тайтла, плеер и список озвучек.'}
            </p>

            <div className="mx-footer-meta">
              <span className="mx-footer-lang">RU</span>
              <button
                type="button"
                className="mx-footer-meta-link"
                onClick={onOpenAbout}
              >
                О проекте
              </button>
              <a
                className="mx-footer-meta-link"
                href="https://shikimori.io"
                target="_blank"
                rel="noreferrer"
              >
                Shikimori API
              </a>
              <span className="mx-footer-copy">
                © {year} Shiki MX App. Все права защищены.
              </span>
            </div>
          </div>

          {/* Column 1: Каталог */}
          <div className="mx-footer-col">
            <div className="mx-footer-col-title">КАТАЛОГ</div>
            <ul className="mx-footer-list">
              <li>
                <button type="button" onClick={() => navigateTab('profile')}>
                  ГЛАВНАЯ
                </button>
              </li>
              <li>
                <button
                  type="button"
                  onClick={() => navigateTab('catalog-anime')}
                >
                  КАТАЛОГ АНИМЕ
                </button>
              </li>
              <li>
                <button type="button" onClick={() => navigateTab('top100')}>
                  ТОП-100
                </button>
              </li>
              <li>
                <button type="button" onClick={() => navigateTab('calendar')}>
                  КАЛЕНДАРЬ ОНГОИНГОВ
                </button>
              </li>
              <li>
                <button
                  type="button"
                  onClick={() => navigateTab('recommendations')}
                >
                  РЕКОМЕНДАЦИИ
                </button>
              </li>
              <li>
                <button
                  type="button"
                  onClick={() => navigateTab('catalog-manga')}
                >
                  МАНГА
                </button>
              </li>
              <li>
                <button
                  type="button"
                  onClick={() => navigateTab('catalog-ranobe')}
                >
                  РАНОБЭ
                </button>
              </li>
            </ul>
          </div>

          {/* Column 2: Сообщество */}
          <div className="mx-footer-col">
            <div className="mx-footer-col-title">СООБЩЕСТВО</div>
            <ul className="mx-footer-list">
              <li>
                <button type="button" onClick={() => navigateTab('forum')}>
                  ФОРУМ
                </button>
              </li>
              <li>
                <button type="button" onClick={() => navigateTab('clubs')}>
                  КЛУБЫ
                </button>
              </li>
              <li>
                <button
                  type="button"
                  onClick={() => navigateTab('collections')}
                >
                  КОЛЛЕКЦИИ
                </button>
              </li>
              <li>
                <button type="button" onClick={() => navigateTab('critiques')}>
                  РЕЦЕНЗИИ
                </button>
              </li>
              <li>
                <button type="button" onClick={() => navigateTab('articles')}>
                  СТАТЬИ
                </button>
              </li>
              <li>
                <button type="button" onClick={() => navigateTab('users')}>
                  ПОЛЬЗОВАТЕЛИ
                </button>
              </li>
            </ul>
          </div>

          {/* Column 3: Приложение */}
          <div className="mx-footer-col">
            <div className="mx-footer-col-title">ПРИЛОЖЕНИЕ</div>
            <ul className="mx-footer-list">
              <li>
                <button type="button" onClick={onOpenSettings}>
                  НАСТРОЙКИ
                </button>
              </li>
              <li>
                <button type="button" onClick={onOpenStats}>
                  СТАТИСТИКА
                </button>
              </li>
              <li>
                <button type="button" onClick={onOpenAbout}>
                  ВЕРСИЯ И ИЗМЕНЕНИЯ
                </button>
              </li>
              <li>
                <a
                  href="https://github.com/mxmpx/shikimxapp"
                  target="_blank"
                  rel="noreferrer"
                >
                  GITHUB
                </a>
              </li>
              <li>
                <a
                  href="https://shikimori.io"
                  target="_blank"
                  rel="noreferrer"
                >
                  SHIKIMORI.IO
                </a>
              </li>
            </ul>
          </div>
        </div>
      </div>

      {/* Giant cropped wordmark (Outway style) */}
      <div className="mx-footer-wordmark-wrap" aria-hidden="true">
        <span className="mx-footer-wordmark">
          {'SHIKIMX'.split('').map((char, idx) => (
            <span
              key={`${char}-${idx}`}
              className={`mx-footer-letter mx-footer-letter-${idx}`}
            >
              {char}
            </span>
          ))}
        </span>
      </div>
    </footer>
  )
}
