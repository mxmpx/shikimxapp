import React, { useState, useEffect, useRef, Suspense, lazy } from 'react'
import { AppHeader, TabKey } from './components/AppHeader'
import { TAB_CONFIG } from './components/header/NavigationTabs'
import { useDocumentTitle } from './hooks/useDocumentTitle'
import { AppFooter } from './components/AppFooter'
import { BackToTopButton } from './components/ui/BackToTopButton'
import { TopProgressBar } from './components/ui/TopProgressBar'
import { NetworkStatusBanner } from './components/ui/NetworkStatusBanner'
import { CommandPalette } from './components/ui/CommandPalette'
import { ShortcutsModal } from './components/ui/ShortcutsModal'
import { BottomNav } from './components/navigation/BottomNav'
import { ErrorBoundary } from './components/ErrorBoundary'
import { EntityModalHost } from './components/modals/EntityModalHost'
import { ModalStackProvider } from './context/ModalStackContext'
import { NotFoundView } from './views/NotFoundView'
import { UserProfile } from './types/anime'
import { fetchSettings, fetchUserProfileWithStatus } from './api/client'
import { isEditableEventTarget } from './utils/keyboard'
import {
  applyAllLocalSettingsOnBoot,
  hydrateSettingsFromServer,
  loadInterfaceSettings,
} from './utils/userSettings'

// Code splitting: Lazy load views and heavy modals for minimal initial bundle
const ExploreView = lazy(() =>
  import('./views/ExploreView').then((m) => ({ default: m.ExploreView }))
)
const CatalogView = lazy(() =>
  import('./views/CatalogView').then((m) => ({ default: m.CatalogView }))
)
const Top100View = lazy(() =>
  import('./views/Top100View').then((m) => ({ default: m.Top100View }))
)
const MangaView = lazy(() =>
  import('./views/MangaView').then((m) => ({ default: m.MangaView }))
)
const RanobeView = lazy(() =>
  import('./views/RanobeView').then((m) => ({ default: m.RanobeView }))
)
const ForumView = lazy(() =>
  import('./views/ForumView').then((m) => ({ default: m.ForumView }))
)
const ClubsView = lazy(() =>
  import('./views/ClubsView').then((m) => ({ default: m.ClubsView }))
)
const CollectionsView = lazy(() =>
  import('./views/CollectionsView').then((m) => ({
    default: m.CollectionsView,
  }))
)
const CritiquesView = lazy(() =>
  import('./views/CritiquesView').then((m) => ({ default: m.CritiquesView }))
)
const ArticlesView = lazy(() =>
  import('./views/ArticlesView').then((m) => ({ default: m.ArticlesView }))
)
const UsersView = lazy(() =>
  import('./views/UsersView').then((m) => ({ default: m.UsersView }))
)
const RecommendationsView = lazy(() =>
  import('./views/RecommendationsView').then((m) => ({
    default: m.RecommendationsView,
  }))
)
const CalendarView = lazy(() =>
  import('./views/CalendarView').then((m) => ({ default: m.CalendarView }))
)
const RatesView = lazy(() =>
  import('./views/RatesView').then((m) => ({ default: m.RatesView }))
)
const FavouritesView = lazy(() =>
  import('./views/FavouritesView').then((m) => ({ default: m.FavouritesView }))
)
const FriendsView = lazy(() =>
  import('./views/FriendsView').then((m) => ({ default: m.FriendsView }))
)
const HistoryView = lazy(() =>
  import('./views/HistoryView').then((m) => ({ default: m.HistoryView }))
)
const StatusView = lazy(() =>
  import('./views/StatusView').then((m) => ({ default: m.StatusView }))
)

const AnimeModal = lazy(() =>
  import('./components/AnimeModal').then((m) => ({ default: m.AnimeModal }))
)
const MangaModal = lazy(() =>
  import('./components/MangaModal').then((m) => ({ default: m.MangaModal }))
)
const StatsModal = lazy(() =>
  import('./components/StatsModal').then((m) => ({ default: m.StatsModal }))
)
const SettingsModal = lazy(() =>
  import('./components/SettingsModal').then((m) => ({
    default: m.SettingsModal,
  }))
)
const AboutModal = lazy(() =>
  import('./components/AboutModal').then((m) => ({ default: m.AboutModal }))
)
const GoogleOneTap = lazy(() =>
  import('./components/GoogleOneTap').then((m) => ({
    default: m.GoogleOneTap,
  }))
)

function ViewSkeleton() {
  return (
    <div
      style={{
        maxWidth: 1400,
        margin: '0 auto',
        padding: '60px 32px',
        textAlign: 'center',
        display: 'flex',
        flexDirection: 'column',
        alignItems: 'center',
        justifyContent: 'center',
        minHeight: '40vh',
      }}
    >
      <div
        style={{
          width: 36,
          height: 36,
          borderRadius: '50%',
          border: '3px solid rgba(var(--accent-rgb), 0.2)',
          borderTopColor: 'var(--accent)',
          animation: 'spin 0.8s linear infinite',
          marginBottom: 16,
        }}
      />
      <div style={{ color: 'var(--text-dim)', fontSize: 13, fontWeight: 500 }}>
        Загрузка раздела...
      </div>
      <style>{`@keyframes spin { 0% { transform: rotate(0deg); } 100% { transform: rotate(360deg); } }`}</style>
    </div>
  )
}

const VALID_TABS = new Set<TabKey>([
  'profile',
  'catalog-anime',
  'top100',
  'catalog-manga',
  'catalog-ranobe',
  'forum',
  'clubs',
  'collections',
  'critiques',
  'articles',
  'users',
  'recommendations',
  'calendar',
  'rates',
  'favourites',
  'friends',
  'history',
  'status',
])

const PATH_TO_TAB: Record<string, TabKey> = {
  '/': 'profile',
  '/explore': 'profile',
  '/catalog': 'catalog-anime',
  '/top100': 'top100',
  '/manga': 'catalog-manga',
  '/ranobe': 'catalog-ranobe',
  '/forum': 'forum',
  '/news': 'forum',
  '/clubs': 'clubs',
  '/collections': 'collections',
  '/critiques': 'critiques',
  '/articles': 'articles',
  '/users': 'users',
  '/recommendations': 'recommendations',
  '/calendar': 'calendar',
  '/rates': 'rates',
  '/favourites': 'favourites',
  '/friends': 'friends',
  '/history': 'history',
  '/status': 'status',
  '/settings': 'profile',
}

function normalizePathname(pathname: string): string {
  if (!pathname || pathname === '/') return '/'
  return pathname.replace(/\/+$/, '') || '/'
}

function isUnknownLocation(): boolean {
  if (typeof window === 'undefined') return false
  const pathname = normalizePathname(window.location.pathname)
  if (
    /^\/(animes|mangas|characters|people|users|clubs|topics)\/\d+$/.test(
      pathname
    )
  ) {
    return false
  }
  if (!(pathname in PATH_TO_TAB)) {
    return true
  }
  const rawHash = window.location.hash.replace('#', '')
  if (rawHash && !VALID_TABS.has(rawHash as TabKey)) {
    return true
  }
  return false
}

function resolveTabFromLocation(): TabKey {
  if (typeof window === 'undefined') return 'profile'
  const rawHash = window.location.hash.replace('#', '')
  if (rawHash && VALID_TABS.has(rawHash as TabKey)) {
    return rawHash as TabKey
  }
  const normalized = normalizePathname(window.location.pathname)
  if (normalized === '/') {
    const startTab = loadInterfaceSettings().startTab
    if (VALID_TABS.has(startTab as TabKey)) {
      return startTab as TabKey
    }
  }
  const pathTab = PATH_TO_TAB[normalized]
  return pathTab || 'profile'
}

export default function App() {
  const [activeTab, setActiveTab] = useState<TabKey>(resolveTabFromLocation)
  const [isNotFound, setIsNotFound] = useState<boolean>(isUnknownLocation)
  const [notFoundPath, setNotFoundPath] = useState<string>(() =>
    typeof window !== 'undefined'
      ? `${window.location.pathname}${window.location.hash}` || '/'
      : '/'
  )
  const [ratesTargetType, setRatesTargetType] = useState<'Anime' | 'Manga'>(
    'Anime'
  )
  const [forumCategory, setForumCategory] = useState<string>('all')
  const [entityCloseTick, setEntityCloseTick] = useState(0)
  const [catalogFilter, setCatalogFilter] = useState<{
    genre?: string
    season?: string
    label?: string
    tick: number
  } | null>(null)

  // Direct deep link modal check
  const [isInitialDirectModalOpen, setIsInitialDirectModalOpen] =
    useState<boolean>(() => {
      if (typeof window !== 'undefined') {
        return Boolean(
          window.location.pathname.match(
            /\/(animes|mangas|characters|people|users|clubs|topics)\/\d+/
          )
        )
      }
      return false
    })

  // Modals state initialized synchronously from current URL
  const [mini, setMini] = useState(false)
  const [resume, setResume] =
    useState<import('./types/anime').ContinueWatchingItem>()
  const [modalAnimeId, setModalAnimeId] = useState<number | null>(() => {
    if (typeof window !== 'undefined') {
      const match = window.location.pathname.match(/\/animes\/(\d+)/)
      if (match && match[1]) return Number(match[1])
    }
    return null
  })
  const [modalMangaId, setModalMangaId] = useState<number | null>(() => {
    if (typeof window !== 'undefined') {
      const match = window.location.pathname.match(/\/mangas\/(\d+)/)
      if (match && match[1]) return Number(match[1])
    }
    return null
  })
  const [showStatsModal, setShowStatsModal] = useState(false)
  const [showSettingsModal, setShowSettingsModal] = useState(false)
  const [showAboutModal, setShowAboutModal] = useState(false)
  const [showCommandPalette, setShowCommandPalette] = useState(false)
  const [showShortcutsModal, setShowShortcutsModal] = useState(false)

  // Global keyboard shortcuts: Ctrl+K (Command Palette), ? (Shortcuts help)
  useEffect(() => {
    const onGlobalKey = (e: KeyboardEvent) => {
      if (
        (e.ctrlKey || e.metaKey) &&
        (e.code === 'KeyK' || e.key.toLowerCase() === 'k')
      ) {
        e.preventDefault()
        setShowCommandPalette((v) => !v)
        return
      }
      if (isEditableEventTarget(e)) {
        return
      }
      if (e.key === '?' && !e.ctrlKey && !e.metaKey && !e.altKey) {
        e.preventDefault()
        setShowShortcutsModal((v) => !v)
      }
    }
    window.addEventListener('keydown', onGlobalKey)
    const onCatalogFilter = (ev: Event) => {
      const detail = (
        ev as CustomEvent<{ genre?: string; season?: string; label?: string }>
      ).detail
      if (!detail) return
      setCatalogFilter({
        genre: detail.genre || '',
        season: detail.season || '',
        label: detail.label || '',
        tick: Date.now(),
      })
      setIsNotFound(false)
      setIsInitialDirectModalOpen(false)
      setModalAnimeId(null)
      setModalMangaId(null)
      setEntityCloseTick((t) => t + 1)
      setActiveTab('catalog-anime')
      if (
        `${window.location.pathname}${window.location.hash}` !==
        '/#catalog-anime'
      ) {
        window.history.pushState(
          { tab: 'catalog-anime' },
          '',
          '/#catalog-anime'
        )
      }
    }
    window.addEventListener('mx:open-catalog-filter', onCatalogFilter)
    return () => {
      window.removeEventListener('keydown', onGlobalKey)
      window.removeEventListener('mx:open-catalog-filter', onCatalogFilter)
    }
  }, [])

  const [userProfile, setUserProfile] = useState<UserProfile | null>(null)
  const [profileLoading, setProfileLoading] = useState(true)

  useEffect(() => {
    document.documentElement.setAttribute('data-theme', 'dark')
    let meta = document.querySelector<HTMLMetaElement>(
      'meta[name="color-scheme"]'
    )
    if (!meta) {
      meta = document.createElement('meta')
      meta.name = 'color-scheme'
      document.head.appendChild(meta)
    }
    meta.content = 'dark'

    // Apply persisted appearance & background immediately on mount, then sync from backend
    applyAllLocalSettingsOnBoot()
    fetchSettings()
      .then((s) => {
        hydrateSettingsFromServer(s)
      })
      .catch(() => {})
  }, [])

  const preModalUrlRef = useRef<string | null>(null)
  const modalPushedHistoryRef = useRef<boolean>(false)

  useEffect(() => {
    fetchUserProfileWithStatus()
      .then((res) => {
        if (res.status === 'authenticated') {
          setUserProfile(res.profile)
        } else if (res.status === 'unauthorized') {
          setUserProfile(null)
        }
        // On transient network/upstream error, keep the last known profile state
      })
      .finally(() => setProfileLoading(false))
  }, [])

  // Listen to browser URL for deep linking
  useEffect(() => {
    const syncFromLocation = () => {
      setMini(false)
      setResume(undefined)
      const animeMatch = window.location.pathname.match(/\/animes\/(\d+)/)
      const mangaMatch = window.location.pathname.match(/\/mangas\/(\d+)/)

      if (animeMatch && animeMatch[1]) {
        setModalMangaId(null)
        setModalAnimeId(Number(animeMatch[1]))
      } else if (mangaMatch && mangaMatch[1]) {
        setModalAnimeId(null)
        setModalMangaId(Number(mangaMatch[1]))
      } else {
        modalPushedHistoryRef.current = false
        preModalUrlRef.current = null
        setIsInitialDirectModalOpen(false)
        setModalAnimeId(null)
        setModalMangaId(null)
      }

      if (!animeMatch && !mangaMatch) {
        const unknown = isUnknownLocation()
        setIsNotFound(unknown)
        if (unknown) {
          setNotFoundPath(
            `${window.location.pathname}${window.location.hash}` || '/'
          )
        } else {
          setActiveTab(resolveTabFromLocation())
          if (normalizePathname(window.location.pathname) === '/settings') {
            setShowSettingsModal(true)
          }
        }
      } else {
        setIsNotFound(false)
      }
    }

    syncFromLocation()
    window.addEventListener('popstate', syncFromLocation)
    window.addEventListener('hashchange', syncFromLocation)
    return () => {
      window.removeEventListener('popstate', syncFromLocation)
      window.removeEventListener('hashchange', syncFromLocation)
    }
  }, [])

  const handleOpenAnime = (
    id: number,
    item?: import('./types/anime').ContinueWatchingItem
  ) => {
    setMini(false)
    setResume(item)
    if (!modalPushedHistoryRef.current && window.location.pathname === '/') {
      preModalUrlRef.current =
        window.location.pathname + window.location.search + window.location.hash
    }
    setModalMangaId(null)
    setModalAnimeId(id)
    if (!modalPushedHistoryRef.current) {
      modalPushedHistoryRef.current = true
      window.history.pushState(
        { modal: 'anime', id, tab: activeTab },
        '',
        `/animes/${id}`
      )
    } else {
      window.history.replaceState(
        { modal: 'anime', id, tab: activeTab },
        '',
        `/animes/${id}`
      )
    }
  }

  const closeModalAndRestoreUrl = () => {
    setMini(false)
    const wasDirect = isInitialDirectModalOpen
    setIsInitialDirectModalOpen(false)
    setModalAnimeId(null)
    setModalMangaId(null)
    if (
      !wasDirect &&
      modalPushedHistoryRef.current &&
      window.history.state?.modal
    ) {
      modalPushedHistoryRef.current = false
      window.history.back()
      return
    }
    modalPushedHistoryRef.current = false
    if (window.location.pathname !== '/') {
      const fallbackUrl =
        preModalUrlRef.current ||
        (activeTab === 'profile' ? '/' : `/#${activeTab}`)
      preModalUrlRef.current = null
      window.history.replaceState(null, '', fallbackUrl)
    }
  }

  const closeSettings = () => {
    setShowSettingsModal(false)
    if (normalizePathname(window.location.pathname) === '/settings')
      window.history.replaceState({ tab: 'profile' }, '', '/')
  }
  const handleCloseAnime = () => {
    closeModalAndRestoreUrl()
  }

  const handleOpenManga = (id: number) => {
    setMini(false)
    if (!modalPushedHistoryRef.current && window.location.pathname === '/') {
      preModalUrlRef.current =
        window.location.pathname + window.location.search + window.location.hash
    }
    setModalAnimeId(null)
    setModalMangaId(id)
    if (!modalPushedHistoryRef.current) {
      modalPushedHistoryRef.current = true
      window.history.pushState(
        { modal: 'manga', id, tab: activeTab },
        '',
        `/mangas/${id}`
      )
    } else {
      window.history.replaceState(
        { modal: 'manga', id, tab: activeTab },
        '',
        `/mangas/${id}`
      )
    }
  }

  const handleCloseManga = () => {
    closeModalAndRestoreUrl()
  }

  const isAnyModalOpen =
    (modalAnimeId !== null && !mini) ||
    modalMangaId !== null ||
    showStatsModal ||
    showSettingsModal ||
    showAboutModal

  useEffect(() => {
    if (isAnyModalOpen) {
      document.body.classList.add('modal-open', 'has-modal')
      document.documentElement.classList.add('modal-open')
    } else {
      document.body.classList.remove('modal-open', 'has-modal')
      document.documentElement.classList.remove('modal-open')
    }
    return () => {
      document.body.classList.remove('modal-open', 'has-modal')
      document.documentElement.classList.remove('modal-open')
    }
  }, [isAnyModalOpen])

  const scrollPageToTop = (smooth: boolean) => {
    const run = () => {
      window.scrollTo({ top: 0, left: 0, behavior: smooth ? 'smooth' : 'auto' })
    }
    if (isAnyModalOpen) {
      requestAnimationFrame(run)
    } else {
      run()
    }
  }

  const handleTabChange = (tab: TabKey) => {
    const validTab = VALID_TABS.has(tab) ? tab : 'profile'
    const isSameTab = activeTab === validTab && !isAnyModalOpen
    setIsNotFound(false)
    setIsInitialDirectModalOpen(false)
    if (!mini) setModalAnimeId(null)
    setModalMangaId(null)
    setEntityCloseTick((t) => t + 1)
    setActiveTab(validTab)
    const targetUrl = validTab === 'profile' ? '/' : `/#${validTab}`
    if (`${window.location.pathname}${window.location.hash}` !== targetUrl) {
      window.history.pushState({ tab: validTab }, '', targetUrl)
    }
    scrollPageToTop(isSameTab)
  }

  const handleOpenRatesWithType = (type: 'Anime' | 'Manga') => {
    const isSameTab = activeTab === 'rates' && !isAnyModalOpen
    setIsNotFound(false)
    setIsInitialDirectModalOpen(false)
    if (!mini) setModalAnimeId(null)
    setModalMangaId(null)
    setEntityCloseTick((t) => t + 1)
    setRatesTargetType(type)
    setActiveTab('rates')
    if (`${window.location.pathname}${window.location.hash}` !== '/#rates') {
      window.history.pushState({ tab: 'rates' }, '', '/#rates')
    }
    scrollPageToTop(isSameTab)
  }

  const handleNavigateFromExplore = (tab: string) => {
    if (tab === 'forum:news') {
      setForumCategory('news')
      handleTabChange('forum')
      return
    }
    if (tab === 'forum') {
      setForumCategory('all')
    }
    handleTabChange(tab as TabKey)
  }

  const tabTitle = isNotFound
    ? 'Страница не найдена'
    : activeTab !== 'profile'
      ? TAB_CONFIG[activeTab]?.label || null
      : null
  useDocumentTitle(tabTitle, 10)

  const utilityModalTitle = showSettingsModal
    ? 'Настройки'
    : showStatsModal
      ? 'Статистика'
      : showAboutModal
        ? 'О приложении'
        : null
  useDocumentTitle(utilityModalTitle, 60)

  // Global scroll reveal observer across all views (rAF-throttled & scoped to main)
  useEffect(() => {
    const observer = new IntersectionObserver(
      (entries) => {
        entries.forEach((entry) => {
          if (entry.isIntersecting) {
            entry.target.classList.add('is-revealed')
            observer.unobserve(entry.target)
          }
        })
      },
      {
        threshold: 0.01,
        rootMargin: '50px 0px 50px 0px',
      }
    )

    const rootEl = document.querySelector('main') || document.body
    const observeAll = () => {
      const targets = rootEl.querySelectorAll(
        '.reveal-on-scroll:not(.is-revealed), .reveal-item:not(.is-revealed), .reveal-pop:not(.is-revealed), .reveal-slide-left:not(.is-revealed), .reveal-slide-right:not(.is-revealed), .reveal-bar:not(.is-revealed)'
      )
      targets.forEach((el) => observer.observe(el))
    }

    observeAll()

    let rafId: number | null = null
    const mutationObserver = new MutationObserver(() => {
      if (rafId !== null) return
      rafId = window.requestAnimationFrame(() => {
        rafId = null
        observeAll()
      })
    })

    mutationObserver.observe(rootEl, { childList: true, subtree: true })

    return () => {
      if (rafId !== null) window.cancelAnimationFrame(rafId)
      observer.disconnect()
      mutationObserver.disconnect()
    }
  }, [activeTab, modalAnimeId])

  return (
    <ModalStackProvider
      onOpenAnime={handleOpenAnime}
      onOpenManga={handleOpenManga}
      closeSignal={entityCloseTick}
    >
      <div
        style={{
          minHeight: '100vh',
          background: 'transparent',
          color: 'var(--text-primary)',
          display: 'flex',
          flexDirection: 'column',
        }}
      >
        {/* Global Header */}
        <AppHeader
          activeTab={activeTab}
          setActiveTab={handleTabChange}
          userProfile={userProfile}
          onOpenAnime={handleOpenAnime}
          onOpenManga={handleOpenManga}
          onOpenStats={() => setShowStatsModal(true)}
          onOpenSettings={() => setShowSettingsModal(true)}
          onOpenAbout={() => setShowAboutModal(true)}
          onOpenRatesWithType={handleOpenRatesWithType}
        />

        {/* Main View Router for All Tabs with Suspense code splitting */}
        <main
          className="main-content-wrapper"
          style={{ flex: 1, paddingTop: 'var(--header-height, 56px)' }}
        >
          <h1 className="sr-only">
            Shiki MX — Каталог аниме, манги и расписание онгоингов
          </h1>
          {isInitialDirectModalOpen ? (
            <div style={{ minHeight: '80vh' }} />
          ) : isNotFound ? (
            <NotFoundView
              path={notFoundPath}
              onGoHome={() => handleTabChange('profile')}
              onGoCatalog={() => handleTabChange('catalog-anime')}
            />
          ) : (
            <ErrorBoundary key={activeTab}>
              <Suspense fallback={<ViewSkeleton />}>
                {/* 1. Главная / Explore */}
                {activeTab === 'profile' && (
                  <ExploreView
                    onResume={(item) => handleOpenAnime(item.id, item)}
                    onOpenAnime={handleOpenAnime}
                    userProfile={userProfile}
                    onNavigateTab={handleNavigateFromExplore}
                  />
                )}

                {/* 2. БАЗА ДАННЫХ */}
                {activeTab === 'catalog-anime' && (
                  <CatalogView
                    onOpenAnime={handleOpenAnime}
                    initialFilter={catalogFilter}
                  />
                )}
                {activeTab === 'top100' && (
                  <Top100View
                    onOpenAnime={handleOpenAnime}
                    onOpenManga={handleOpenManga}
                  />
                )}
                {activeTab === 'catalog-manga' && (
                  <MangaView onOpenManga={handleOpenManga} />
                )}
                {activeTab === 'catalog-ranobe' && (
                  <RanobeView onOpenManga={handleOpenManga} />
                )}

                {/* 3. СООБЩЕСТВО */}
                {activeTab === 'forum' && (
                  <ForumView initialForum={forumCategory} />
                )}
                {activeTab === 'clubs' && <ClubsView />}
                {activeTab === 'collections' && <CollectionsView />}
                {activeTab === 'critiques' && (
                  <CritiquesView
                    onOpenAnime={handleOpenAnime}
                    onOpenManga={handleOpenManga}
                  />
                )}
                {activeTab === 'articles' && <ArticlesView />}
                {activeTab === 'users' && <UsersView />}

                {/* 4. РАЗНОЕ */}
                {activeTab === 'recommendations' && (
                  <RecommendationsView onOpenAnime={handleOpenAnime} />
                )}
                {activeTab === 'calendar' && (
                  <CalendarView onOpenAnime={handleOpenAnime} />
                )}

                {/* 5. ПОЛЬЗОВАТЕЛЬ */}
                {activeTab === 'rates' && (
                  <RatesView
                    onOpenAnime={handleOpenAnime}
                    onOpenManga={handleOpenManga}
                    initialTargetType={ratesTargetType}
                    isGuest={!profileLoading && !userProfile}
                    profileLoading={profileLoading}
                  />
                )}
                {(activeTab === 'favourites' || activeTab === 'friends') &&
                  (profileLoading ? (
                    <ViewSkeleton />
                  ) : !userProfile ? (
                    <section className="page-container">
                      <h2>
                        {activeTab === 'friends' ? 'Друзья' : 'Избранное'}
                      </h2>
                      <p>
                        Войдите, чтобы увидеть{' '}
                        {activeTab === 'friends'
                          ? 'друзей и клубы из Shikimori'
                          : 'своё избранное'}
                        .
                      </p>
                      <div
                        style={{
                          display: 'flex',
                          flexWrap: 'wrap',
                          gap: 10,
                          marginTop: 16,
                        }}
                      >
                        <a href="/api/auth/login" className="mx-action">
                          Войти через Shikimori
                        </a>
                        {activeTab === 'favourites' && (
                          <>
                            <a
                              href="/api/auth/google/login"
                              className="mx-action"
                            >
                              Войти через Google
                            </a>
                            <a
                              href="/api/auth/anilist/login"
                              className="mx-action"
                            >
                              Войти через AniList
                            </a>
                            <a href="/api/auth/mal/login" className="mx-action">
                              Войти через MAL
                            </a>
                          </>
                        )}
                      </div>
                    </section>
                  ) : activeTab === 'friends' ? (
                    <FriendsView />
                  ) : (
                    <FavouritesView
                      onOpenAnime={handleOpenAnime}
                      onOpenManga={handleOpenManga}
                    />
                  ))}

                {activeTab === 'history' && (
                  <HistoryView
                    authorized={!!userProfile}
                    profileLoading={profileLoading}
                    onOpenAnime={handleOpenAnime}
                    onOpenManga={handleOpenManga}
                  />
                )}

                {activeTab === 'status' && <StatusView />}
              </Suspense>
            </ErrorBoundary>
          )}
        </main>

        {(modalAnimeId === null || mini) && modalMangaId === null && (
          <AppFooter
            setActiveTab={handleTabChange}
            onOpenAnime={handleOpenAnime}
            onOpenAbout={() => setShowAboutModal(true)}
            onOpenSettings={() => setShowSettingsModal(true)}
            onOpenStats={() => setShowStatsModal(true)}
          />
        )}

        <TopProgressBar
          triggerKey={`${activeTab}-${modalAnimeId ?? ''}-${modalMangaId ?? ''}`}
        />
        <NetworkStatusBanner />
        <BackToTopButton />

        <CommandPalette
          onOpenManga={handleOpenManga}
          open={showCommandPalette}
          onClose={() => setShowCommandPalette(false)}
          onSelectTab={handleTabChange}
          onOpenAnime={handleOpenAnime}
          onOpenSettings={() => setShowSettingsModal(true)}
          onOpenStats={() => setShowStatsModal(true)}
          onOpenAbout={() => setShowAboutModal(true)}
          onOpenShortcuts={() => setShowShortcutsModal(true)}
        />

        <ShortcutsModal
          open={showShortcutsModal}
          onClose={() => setShowShortcutsModal(false)}
        />

        {/* Modals with Suspense fallback */}
        <Suspense fallback={null}>
          {/* Anime Modal (mxstyle2) */}
          {modalAnimeId !== null && (
            <ErrorBoundary>
              <AnimeModal
                mini={mini}
                onMini={(value) => {
                  setMini(value)
                  modalPushedHistoryRef.current = false
                  setIsInitialDirectModalOpen(false)
                  window.history.replaceState(
                    { tab: activeTab },
                    '',
                    value
                      ? activeTab === 'profile'
                        ? '/'
                        : '/#' + activeTab
                      : '/animes/' + modalAnimeId
                  )
                }}
                key={modalAnimeId}
                authorized={!!userProfile}
                resume={resume?.id === modalAnimeId ? resume : undefined}
                animeId={modalAnimeId}
                onClose={handleCloseAnime}
                footer={
                  <AppFooter
                    setActiveTab={(tab) => {
                      handleCloseAnime()
                      handleTabChange(tab)
                    }}
                    onOpenAnime={handleOpenAnime}
                    onOpenAbout={() => setShowAboutModal(true)}
                    onOpenSettings={() => setShowSettingsModal(true)}
                    onOpenStats={() => setShowStatsModal(true)}
                  />
                }
              />
            </ErrorBoundary>
          )}

          {/* Manga / Ranobe Modal */}
          {modalMangaId !== null && (
            <ErrorBoundary>
              <MangaModal
                key={modalMangaId}
                mangaId={modalMangaId}
                onClose={handleCloseManga}
                onOpenAnime={handleOpenAnime}
                footer={
                  <AppFooter
                    setActiveTab={(tab) => {
                      handleCloseManga()
                      handleTabChange(tab)
                    }}
                    onOpenAnime={(id) => {
                      handleCloseManga()
                      handleOpenAnime(id)
                    }}
                    onOpenAbout={() => setShowAboutModal(true)}
                    onOpenSettings={() => setShowSettingsModal(true)}
                    onOpenStats={() => setShowStatsModal(true)}
                  />
                }
              />
            </ErrorBoundary>
          )}

          {/* Stats Modal */}
          {showStatsModal && (
            <StatsModal
              userProfile={userProfile}
              onClose={() => setShowStatsModal(false)}
            />
          )}

          {/* Settings Modal */}
          {showSettingsModal && (
            <SettingsModal
              userProfile={userProfile}
              onClose={closeSettings}
              onOpenAbout={() => {
                closeSettings()
                setShowAboutModal(true)
              }}
              onOpenShortcuts={() => {
                closeSettings()
                setShowShortcutsModal(true)
              }}
            />
          )}

          {/* About Modal */}
          {showAboutModal && (
            <AboutModal onClose={() => setShowAboutModal(false)} />
          )}

          {/* Google One Tap 1-click sign-in prompt for guests */}
          {!profileLoading && !userProfile && (
            <GoogleOneTap
              isAuthenticated={Boolean(userProfile)}
              profileLoading={profileLoading}
              onSignedIn={() => {
                fetchUserProfileWithStatus().then((res) => {
                  if (res.status === 'authenticated') {
                    setUserProfile(res.profile)
                  }
                })
                fetchSettings()
                  .then((s) => hydrateSettingsFromServer(s))
                  .catch(() => {})
              }}
            />
          )}
        </Suspense>

        {/* Entity Modals (Character, Person, User, Club, Topic) */}
        <EntityModalHost
          footer={
            <AppFooter
              setActiveTab={(tab) => {
                handleTabChange(tab)
              }}
              onOpenAnime={handleOpenAnime}
              onOpenAbout={() => setShowAboutModal(true)}
              onOpenSettings={() => setShowSettingsModal(true)}
              onOpenStats={() => setShowStatsModal(true)}
            />
          }
        />

        {/* Mobile Bottom Navigation (shown on <= 768px) */}
        <BottomNav
          activeTab={activeTab}
          setActiveTab={handleTabChange}
          onOpenSettings={() => setShowSettingsModal(true)}
          onOpenAbout={() => setShowAboutModal(true)}
          onOpenStats={() => setShowStatsModal(true)}
        />
      </div>
    </ModalStackProvider>
  )
}
