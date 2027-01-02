import React from 'react'
import { UserProfile } from '../types/anime'
import { NavigationTabs, TabKey } from './header/NavigationTabs'
import { SearchBar } from './header/SearchBar'
import { UserMenu } from './header/UserMenu'

export type { TabKey }

export interface AppHeaderProps {
  activeTab: TabKey
  setActiveTab: (tab: TabKey) => void
  userProfile: UserProfile | null
  onOpenAnime: (id: number) => void
  onOpenManga?: (id: number) => void
  onOpenStats: () => void
  onOpenSettings: () => void
}

export function AppHeader({
  activeTab,
  setActiveTab,
  userProfile,
  onOpenAnime,
  onOpenManga,
  onOpenStats,
  onOpenSettings,
}: AppHeaderProps) {
  return (
    <header
      className="app-header-mx2"
      style={{
        height: 'var(--header-height, 56px)',
      }}
    >
      <div className="app-header-inner">
        <NavigationTabs activeTab={activeTab} setActiveTab={setActiveTab} />
        <SearchBar onOpenAnime={onOpenAnime} onOpenManga={onOpenManga} />
        <UserMenu
          userProfile={userProfile}
          activeTab={activeTab}
          setActiveTab={setActiveTab}
          onOpenAnime={onOpenAnime}
          onOpenStats={onOpenStats}
          onOpenSettings={onOpenSettings}
        />
      </div>
    </header>
  )
}
