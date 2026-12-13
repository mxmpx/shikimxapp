import React, { useEffect, useRef } from 'react'

export interface PlayerEpisodeItem {
  ordinal: number
  title?: string | null
  duration?: number | null
  preview?: string | null
}

interface PlayerEpisodesDrawerProps {
  episodes: PlayerEpisodeItem[]
  currentOrdinal: number
  tvMode: boolean
  onSelectEpisode: (ordinal: number) => void
  onClose: () => void
}

function formatDurationMin(sec?: number | null): string | null {
  if (!sec || !Number.isFinite(sec) || sec <= 0) return null
  return `${Math.round(sec / 60)} мин`
}

export const PlayerEpisodesDrawer: React.FC<PlayerEpisodesDrawerProps> = ({
  episodes,
  currentOrdinal,
  tvMode,
  onSelectEpisode,
  onClose,
}) => {
  const drawerRef = useRef<HTMLDivElement>(null)
  const activeBtnRef = useRef<HTMLButtonElement>(null)

  useEffect(() => {
    const btn = activeBtnRef.current
    if (btn) {
      btn.scrollIntoView({ block: 'center', behavior: 'auto' })
      if (tvMode) {
        btn.focus()
      }
    }
  }, [tvMode, currentOrdinal])

  const handleKeyDown = (e: React.KeyboardEvent<HTMLDivElement>) => {
    const root = drawerRef.current
    if (!root) return

    if (e.key === 'Escape' || (tvMode && e.key === 'ArrowRight')) {
      e.preventDefault()
      e.stopPropagation()
      onClose()
      return
    }

    if (e.key === 'ArrowDown' || e.key === 'ArrowUp') {
      const items = Array.from(
        root.querySelectorAll<HTMLElement>('.sp-ep-drawer-item')
      )
      if (items.length === 0) return
      e.preventDefault()
      e.stopPropagation()
      const idx = items.indexOf(document.activeElement as HTMLElement)
      const delta = e.key === 'ArrowDown' ? 1 : -1
      const next =
        idx === -1 ? 0 : (idx + delta + items.length) % items.length
      items[next]?.focus()
      items[next]?.scrollIntoView({ block: 'nearest' })
    }
  }

  return (
    <div
      ref={drawerRef}
      className={`sp-ep-drawer ${tvMode ? 'sp-ep-drawer-tv' : ''}`}
      role="dialog"
      aria-label="Список эпизодов"
      onClick={(e) => e.stopPropagation()}
      onKeyDown={handleKeyDown}
    >
      <div className="sp-ep-drawer-head">
        <span className="sp-ep-drawer-title">
          Эпизоды <span className="sp-ep-drawer-count">{episodes.length}</span>
        </span>
        <button
          type="button"
          className="sp-tv-close"
          onClick={onClose}
          aria-label="Закрыть список эпизодов"
        >
          <svg viewBox="0 0 24 24" width="18" height="18" fill="currentColor">
            <path d="M19 6.41L17.59 5 12 10.59 6.41 5 5 6.41 10.59 12 5 17.59 6.41 19 12 13.41 17.59 19 19 17.59 13.41 12z" />
          </svg>
        </button>
      </div>

      <div className="sp-ep-drawer-list custom-scroll">
        {episodes.map((ep) => {
          const isActive = ep.ordinal === currentOrdinal
          const dur = formatDurationMin(ep.duration)
          return (
            <button
              key={ep.ordinal}
              ref={isActive ? activeBtnRef : undefined}
              type="button"
              className={`sp-ep-drawer-item ${ep.preview ? 'has-preview' : ''} ${isActive ? 'active' : ''}`}
              onClick={() => {
                onSelectEpisode(ep.ordinal)
                onClose()
              }}
            >
              {ep.preview && (
                <div className="sp-ep-thumb-wrap">
                  <img
                    src={ep.preview}
                    alt={`Серия ${ep.ordinal}`}
                    className="sp-ep-thumb"
                    loading="lazy"
                    onError={(e) => {
                      const wrap = e.currentTarget.parentElement
                      if (wrap) wrap.style.display = 'none'
                    }}
                  />
                  {dur && <span className="sp-ep-thumb-dur">{dur}</span>}
                </div>
              )}
              <div className="sp-ep-info">
                <span className="sp-ep-drawer-num">Серия {ep.ordinal}</span>
                {ep.title && (
                  <span className="sp-ep-drawer-name">{ep.title}</span>
                )}
                {!ep.preview && dur && (
                  <span className="sp-ep-drawer-dur">{dur}</span>
                )}
              </div>
            </button>
          )
        })}
      </div>
    </div>
  )
}
