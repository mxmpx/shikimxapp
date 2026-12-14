import { TabKey } from '../components/header/NavigationTabs'
import {
  fetchCatalog,
  fetchTop100,
  fetchMangaCatalog,
  fetchRanobeCatalog,
  fetchCalendar,
  fetchRecommendations,
  fetchExplore,
  fetchForumTopics,
  fetchPopularClubs,
  fetchCollections,
  fetchCritiques,
  fetchArticles,
  fetchUsersSearch,
} from '../api/client'

const PREFETCH_COOLDOWN_MS = 2 * 60 * 1000
const _prefetchedAt = new Map<TabKey, number>()

/**
 * Preload both the lazy React view chunk and its initial cached API payload
 * when the user hovers/focuses a navigation menu item so clicks feel instant (0 ms).
 */
export function prefetchTab(tab: TabKey): void {
  const now = Date.now()
  const last = _prefetchedAt.get(tab) || 0
  if (now - last < PREFETCH_COOLDOWN_MS) return
  _prefetchedAt.set(tab, now)

  switch (tab) {
    case 'profile':
      void import('../views/ExploreView')
      void fetchExplore().catch(() => {})
      break
    case 'catalog-anime':
      void import('../views/CatalogView')
      void fetchCatalog({ page: 1, order: 'popularity' }).catch(() => {})
      break
    case 'top100':
      void import('../views/Top100View')
      void fetchTop100('anime', 100).catch(() => {})
      break
    case 'catalog-manga':
      void import('../views/MangaView')
      void fetchMangaCatalog(1, '', 'ranked', '').catch(() => {})
      break
    case 'catalog-ranobe':
      void import('../views/RanobeView')
      void fetchRanobeCatalog(1, '', 'ranked', '').catch(() => {})
      break
    case 'forum':
      void import('../views/ForumView')
      void fetchForumTopics('all', 1, 30).catch(() => {})
      break
    case 'clubs':
      void import('../views/ClubsView')
      void fetchPopularClubs('', 1, 60).catch(() => {})
      break
    case 'collections':
      void import('../views/CollectionsView')
      void fetchCollections('', 1, 60).catch(() => {})
      break
    case 'critiques':
      void import('../views/CritiquesView')
      void fetchCritiques(1, 30).catch(() => {})
      break
    case 'articles':
      void import('../views/ArticlesView')
      void fetchArticles(1, 30).catch(() => {})
      break
    case 'users':
      void import('../views/UsersView')
      void fetchUsersSearch('', 1, 30).catch(() => {})
      break
    case 'recommendations':
      void import('../views/RecommendationsView')
      void fetchRecommendations(1, 36).catch(() => {})
      break
    case 'calendar':
      void import('../views/CalendarView')
      void fetchCalendar().catch(() => {})
      break
    default:
      break
  }
}
