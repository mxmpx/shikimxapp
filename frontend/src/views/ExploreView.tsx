import React, { useState, useEffect, useRef } from 'react'
import {
  CatalogItem,
  UserProfile,
  ContinueWatchingItem,
  OnScreenItem,
  AnimeUpdateItem,
  NewsTopic,
  FeedTopic,
} from '../types/anime'
import {
  fetchExplore,
  fetchCatalog,
  fetchRandomAnime,
  fetchContinueWatching,
  deleteContinueWatching,
} from '../api/client'
import { ContinueWatchingBanner } from '../components/explore/ContinueWatchingBanner'
import { SeasonalHeroBanner } from '../components/explore/SeasonalHeroBanner'
import { NewsAndTopicsRow } from '../components/explore/NewsAndTopicsRow'
import { OngoingSection } from '../components/explore/OngoingSection'
import { CatalogFilterBar } from '../components/explore/CatalogFilterBar'
import { CatalogGrid } from '../components/explore/CatalogGrid'
import { ProfileSummarySection } from '../components/explore/ProfileSummarySection'
import {
  loadInterfaceSettings,
  subscribeSettingsChanges,
} from '../utils/userSettings'

interface ExploreViewProps {
  onOpenAnime: (id: number) => void
  userProfile?: UserProfile | null
  onNavigateTab?: (tab: string) => void
}

export function ExploreView({
  onOpenAnime,
  userProfile,
  onNavigateTab,
}: ExploreViewProps) {
  // Explore tab data
  const [onScreens, setOnScreens] = useState<OnScreenItem[]>([])
  const [updates, setUpdates] = useState<AnimeUpdateItem[]>([])
  const [communityContent, setCommunityContent] = useState<FeedTopic[]>([])
  const [hotTopics, setHotTopics] = useState<FeedTopic[]>([])
  const [news, setNews] = useState<NewsTopic[]>([])
  const [continueList, setContinueList] = useState<ContinueWatchingItem[]>([])
  const [showContinueWatching, setShowContinueWatching] = useState<boolean>(
    () => loadInterfaceSettings().showContinueWatching
  )
  const [loadingExplore, setLoadingExplore] = useState(true)

  useEffect(() => {
    return subscribeSettingsChanges(() => {
      setShowContinueWatching(loadInterfaceSettings().showContinueWatching)
    })
  }, [])
  const [exploreError, setExploreError] = useState<string | null>(null)
  const [exploreReloadTick, setExploreReloadTick] = useState(0)

  // Inline catalog with 6 filters
  const [catalogItems, setCatalogItems] = useState<CatalogItem[]>([])
  const [catalogPage, setCatalogPage] = useState(1)
  const [catalogLoading, setCatalogLoading] = useState(false)
  const [catalogError, setCatalogError] = useState<string | null>(null)
  const [genre, setGenre] = useState('')
  const [season, setSeason] = useState('')
  const [kind, setKind] = useState('')
  const [status, setStatus] = useState('')
  const [score, setScore] = useState('')
  const [order, setOrder] = useState('popularity')

  const isAuthenticated = Boolean(userProfile)

  // Load explore feed
  useEffect(() => {
    let cancelled = false
    setLoadingExplore(true)
    setExploreError(null)
    fetchExplore()
      .then((exp) => {
        if (cancelled) return
        setOnScreens(exp.on_screens)
        setUpdates(exp.anime_updates)
        setCommunityContent(exp.content)
        setHotTopics(exp.hot)
        setNews([...exp.latest, ...exp.other])
      })
      .catch((err) => {
        if (!cancelled) {
          setExploreError(err?.message || 'Не удалось загрузить ленту обзора')
        }
      })
      .finally(() => {
        if (!cancelled) setLoadingExplore(false)
      })
    return () => {
      cancelled = true
    }
  }, [exploreReloadTick])

  // Load continue watching (re-sync when auth state changes)
  useEffect(() => {
    let cancelled = false
    fetchContinueWatching(isAuthenticated)
      .then((cont) => {
        if (!cancelled) {
          setContinueList(Array.isArray(cont) ? cont : [])
        }
      })
      .catch(() => {
        if (!cancelled) setContinueList([])
      })
    return () => {
      cancelled = true
    }
  }, [isAuthenticated])

  const catalogReqIdRef = useRef(0)

  // Load inline catalog (guarded against out-of-order responses)
  const loadCatalog = async (page = 1, append = false) => {
    const reqId = ++catalogReqIdRef.current
    setCatalogLoading(true)
    if (!append) setCatalogError(null)
    try {
      const items = await fetchCatalog(
        page,
        genre,
        season,
        kind,
        status,
        score,
        order
      )
      if (reqId !== catalogReqIdRef.current) return
      if (append) {
        setCatalogItems((prev) => [...prev, ...items])
      } else {
        setCatalogItems(items)
      }
      setCatalogPage(page)
    } catch (err: any) {
      if (reqId === catalogReqIdRef.current) {
        console.error('Ошибка каталога:', err)
        if (!append) {
          setCatalogItems([])
          setCatalogError(err?.message || 'Не удалось загрузить каталог')
        }
      }
    } finally {
      if (reqId === catalogReqIdRef.current) {
        setCatalogLoading(false)
      }
    }
  }

  useEffect(() => {
    loadCatalog(1, false)
  }, [genre, season, kind, status, score, order])

  // Random anime button
  const handleRandomAnime = async () => {
    const item = await fetchRandomAnime()
    if (item && item.id) {
      onOpenAnime(item.id)
    }
  }

  const handleDeleteContinue = async (id: number, e: React.MouseEvent) => {
    e.stopPropagation()
    await deleteContinueWatching(id, isAuthenticated)
    setContinueList((prev) =>
      prev.filter((item) => String(item.id) !== String(id))
    )
  }

  const featuredAnime = onScreens[0] || null

  return (
    <div className="page-container">
      {/* 1. Continue Watching Banner */}
      {showContinueWatching && (
        <ContinueWatchingBanner
          continueList={continueList}
          onOpenAnime={onOpenAnime}
          onDeleteContinue={handleDeleteContinue}
        />
      )}

      {exploreError && (
        <div
          style={{
            marginBottom: 24,
            padding: '14px 18px',
            borderRadius: 12,
            background: 'rgba(239, 68, 68, 0.08)',
            border: '1px solid rgba(239, 68, 68, 0.25)',
            display: 'flex',
            alignItems: 'center',
            justifyContent: 'space-between',
            gap: 12,
            flexWrap: 'wrap',
          }}
        >
          <span style={{ color: '#fca5a5', fontSize: 13 }}>{exploreError}</span>
          <button
            onClick={() => setExploreReloadTick((t) => t + 1)}
            style={{
              padding: '6px 12px',
              borderRadius: 8,
              border: '1px solid var(--border-subtle)',
              background: 'var(--sub-bg)',
              color: 'var(--text-primary)',
              fontSize: 12,
              cursor: 'pointer',
            }}
          >
            Повторить
          </button>
        </div>
      )}

      {/* 2. Seasonal Hero Banner */}
      {featuredAnime && (
        <SeasonalHeroBanner
          featuredAnime={featuredAnime}
          onOpenAnime={onOpenAnime}
          onRandomAnime={handleRandomAnime}
        />
      )}

      {/* 3. News & Hot Topics Row */}
      <NewsAndTopicsRow
        news={news}
        hotTopics={hotTopics}
        onNavigateTab={onNavigateTab}
      />

      {/* 4. On-screens / seasonal ongoings & community content */}
      <OngoingSection
        loadingExplore={loadingExplore}
        onScreens={onScreens}
        updates={updates}
        communityContent={communityContent}
        onOpenAnime={onOpenAnime}
        onNavigateTab={onNavigateTab}
      />

      {/* 5. Complete Anime Catalog with Filters */}
      <section style={{ marginBottom: 40 }}>
        <CatalogFilterBar
          genre={genre}
          setGenre={setGenre}
          season={season}
          setSeason={setSeason}
          kind={kind}
          setKind={setKind}
          status={status}
          setStatus={setStatus}
          score={score}
          setScore={setScore}
          order={order}
          setOrder={setOrder}
          onRandomAnime={handleRandomAnime}
        />

        {catalogError && !catalogLoading && (
          <div
            style={{
              marginBottom: 16,
              padding: '12px 16px',
              borderRadius: 10,
              background: 'rgba(239, 68, 68, 0.08)',
              border: '1px solid rgba(239, 68, 68, 0.25)',
              display: 'flex',
              alignItems: 'center',
              justifyContent: 'space-between',
              gap: 12,
            }}
          >
            <span style={{ color: '#fca5a5', fontSize: 13 }}>
              {catalogError}
            </span>
            <button
              onClick={() => loadCatalog(1, false)}
              style={{
                padding: '6px 12px',
                borderRadius: 8,
                border: '1px solid var(--border-subtle)',
                background: 'var(--sub-bg)',
                color: 'var(--text-primary)',
                fontSize: 12,
                cursor: 'pointer',
              }}
            >
              Повторить
            </button>
          </div>
        )}

        <CatalogGrid
          catalogLoading={catalogLoading}
          catalogItems={catalogItems}
          catalogPage={catalogPage}
          onLoadMore={() => loadCatalog(catalogPage + 1, true)}
          onOpenAnime={onOpenAnime}
        />
      </section>

      {/* 6. User Profile Card Section (if logged in) */}
      <ProfileSummarySection
        userProfile={userProfile}
        onNavigateTab={onNavigateTab}
      />
    </div>
  )
}
