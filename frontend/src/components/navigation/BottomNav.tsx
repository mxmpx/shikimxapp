import React, { useState, useEffect, useRef } from 'react'
import { useDevice } from '../../utils/device'
import { TAB_CONFIG, TabKey } from '../header/NavigationTabs'
import { MobileNavSheet } from './MobileNavSheet'

interface BottomNavProps {
  activeTab: TabKey
  setActiveTab: (tab: TabKey) => void
  onOpenSettings?: () => void
  onOpenAbout?: () => void
  onOpenStats?: () => void
}

export function BottomNav({
  activeTab,
  setActiveTab,
  onOpenSettings,
  onOpenAbout,
  onOpenStats,
}: BottomNavProps) {
  const shortcut = useDevice().shortcut as TabKey
  const activeShortcut =
    shortcut === 'forum' ? isForum() : activeTab === shortcut
  function isForum() {
    return [
      'forum',
      'clubs',
      'collections',
      'critiques',
      'articles',
      'users',
    ].includes(activeTab)
  }
  const [sheetOpen, setSheetOpen] = useState(false)
  const lastCatalogTabRef = useRef<TabKey>('catalog-anime')

  useEffect(() => {
    if (
      activeTab === 'catalog-anime' ||
      activeTab === 'top100' ||
      activeTab === 'catalog-manga' ||
      activeTab === 'catalog-ranobe'
    ) {
      lastCatalogTabRef.current = activeTab
    }
  }, [activeTab])

  const isMain = activeTab === 'profile'
  const isCatalog =
    !activeShortcut &&
    (activeTab === 'catalog-anime' ||
      activeTab === 'top100' ||
      activeTab === 'catalog-manga' ||
      activeTab === 'catalog-ranobe')
  const isRates =
    !activeShortcut &&
    (activeTab === 'rates' ||
      activeTab === 'favourites' ||
      activeTab === 'history')
  return (
    <>
      <nav className="mobile-bottom-nav" aria-label="Мобильная навигация">
        {/* 1. Главная */}
        <button
          onClick={() => setActiveTab('profile')}
          className={`bottom-nav-item ${isMain ? 'is-active' : ''}`}
          aria-label="Главная страница"
          aria-current={isMain ? 'page' : undefined}
        >
          <i className="ti ti-home" />
          <span>Главная</span>
        </button>

        {/* 2. Каталог */}
        <button
          onClick={() => setActiveTab(lastCatalogTabRef.current)}
          className={`bottom-nav-item ${isCatalog ? 'is-active' : ''}`}
          aria-label="Каталог аниме и манги"
          aria-current={isCatalog ? 'page' : undefined}
        >
          <i className="ti ti-player-play" />
          <span>Каталог</span>
        </button>

        {/* 3. Списки */}
        <button
          onClick={() => setActiveTab('rates')}
          className={`bottom-nav-item ${isRates ? 'is-active' : ''}`}
          aria-label="Списки — персональные списки"
          aria-current={isRates ? 'page' : undefined}
        >
          <i className="ti ti-list-check" />
          <span>Списки</span>
        </button>

        {/* 4. Сообщество */}
        <button
          onClick={() => setActiveTab(shortcut)}
          className={`bottom-nav-item ${activeShortcut ? 'is-active' : ''}`}
          aria-label={TAB_CONFIG[shortcut]?.label}
          aria-current={activeShortcut ? 'page' : undefined}
        >
          <i className={'ti ' + TAB_CONFIG[shortcut]?.icon} />
          <span>{TAB_CONFIG[shortcut]?.label}</span>
        </button>

        {/* 5. Ещё / Все разделы */}
        <button
          onClick={() => setSheetOpen(true)}
          className={`bottom-nav-item ${sheetOpen ? 'is-active' : ''}`}
          aria-label="Ещё — все разделы сайта"
          aria-expanded={sheetOpen}
        >
          <i className="ti ti-grid-dots" />
          <span>Ещё</span>
        </button>
      </nav>

      {/* Fullscreen category sheet */}
      <MobileNavSheet
        isOpen={sheetOpen}
        onClose={() => setSheetOpen(false)}
        activeTab={activeTab}
        onSelectTab={(tab) => {
          setActiveTab(tab)
          setSheetOpen(false)
        }}
        onOpenSettings={onOpenSettings}
        onOpenAbout={onOpenAbout}
        onOpenStats={onOpenStats}
      />
    </>
  )
}
