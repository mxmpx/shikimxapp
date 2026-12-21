import React, { useEffect, useMemo, useRef, useState } from 'react'
import { SectionLabel } from '../AnimeModalIcons'
import { useEntityModal } from '../../context/ModalStackContext'
import { CharacterItem } from '../../types/anime'
import { formatCharacterRole } from '../../utils/formatters'
import { SafeImage } from '../SafeImage'
import {
  CharacterHoverItem,
  CharacterHoverTooltip,
  useHoverPopover,
} from '../EntityHoverTooltips'

interface AnimeCharactersProps {
  characters?: CharacterItem[]
  title?: string
}

export function AnimeCharacters({
  characters,
  title = 'ПЕРСОНАЖИ И СЭЙЮ',
}: AnimeCharactersProps) {
  const { openCharacter } = useEntityModal()
  const [hoveredCard, setHoveredCard] = useState<number | null>(null)
  const charHover = useHoverPopover<CharacterHoverItem>()
  const stripRef = useRef<HTMLDivElement>(null)

  const sortedCharacters = useMemo(() => {
    if (!characters || characters.length === 0) return []
    return [...characters].sort((a, b) => {
      const aMain = formatCharacterRole(a.role).includes('Главный') ? 0 : 1
      const bMain = formatCharacterRole(b.role).includes('Главный') ? 0 : 1
      return aMain - bMain
    })
  }, [characters])

  useEffect(() => {
    const el = stripRef.current
    if (!el) return

    let targetLeft = el.scrollLeft
    let rafId: number | null = null

    const animateWheel = () => {
      const diff = targetLeft - el.scrollLeft
      if (Math.abs(diff) < 0.8) {
        el.scrollLeft = targetLeft
        rafId = null
        return
      }
      el.scrollLeft += diff * 0.2
      rafId = window.requestAnimationFrame(animateWheel)
    }

    const onNativeWheel = (e: WheelEvent) => {
      if (el.scrollWidth <= el.clientWidth) return
      if (Math.abs(e.deltaY) > Math.abs(e.deltaX)) {
        const maxLeft = el.scrollWidth - el.clientWidth
        const atStart = el.scrollLeft <= 1 && e.deltaY < 0
        const atEnd = el.scrollLeft >= maxLeft - 1 && e.deltaY > 0
        if (!atStart && !atEnd) {
          e.preventDefault()
          if (rafId === null) {
            targetLeft = el.scrollLeft
          }
          targetLeft = Math.max(
            0,
            Math.min(maxLeft, targetLeft + e.deltaY * 1.15)
          )
          if (rafId === null) {
            rafId = window.requestAnimationFrame(animateWheel)
          }
        }
      }
    }

    el.addEventListener('wheel', onNativeWheel, { passive: false })
    return () => {
      el.removeEventListener('wheel', onNativeWheel)
      if (rafId !== null) window.cancelAnimationFrame(rafId)
    }
  }, [sortedCharacters.length])

  if (sortedCharacters.length === 0) {
    return null
  }

  return (
    <div
      className="reveal-on-scroll"
      style={{
        background: 'var(--card-bg)',
        border: '1px solid var(--card-border)',
        borderRadius: 16,
        padding: '20px clamp(12px, 3vw, 24px)',
        maxWidth: '100%',
        minWidth: 0,
        overflow: 'hidden',
        boxSizing: 'border-box',
      }}
    >
      <div
        style={{
          display: 'flex',
          justifyContent: 'space-between',
          alignItems: 'center',
          gap: 10,
          marginBottom: 14,
        }}
      >
        <SectionLabel icon="ti ti-users" style={{ marginBottom: 0 }}>
          {title}
        </SectionLabel>
        <div
          style={{
            display: 'inline-flex',
            alignItems: 'center',
            gap: 5,
            padding: '3px 10px',
            borderRadius: 999,
            background: 'rgba(var(--accent-rgb), 0.1)',
            border: '1px solid rgba(var(--accent-rgb), 0.22)',
            color: 'var(--accent)',
            fontSize: 11,
            fontWeight: 600,
          }}
        >
          <i className="ti ti-users" style={{ fontSize: 12 }} />
          <span>{sortedCharacters.length} персонажей</span>
        </div>
      </div>

      <div
        ref={stripRef}
        tabIndex={0}
        role="region"
        aria-label="Персонажи и сэйю"
        style={{
          display: 'flex',
          gap: 14,
          overflowX: 'auto',
          maxWidth: '100%',
          minWidth: 0,
          WebkitOverflowScrolling: 'touch',
          scrollbarWidth: 'thin',
          padding: '8px 4px 12px 4px',
          outline: 'none',
        }}
      >
        {sortedCharacters.map((char) => {
          const isHovered = hoveredCard === char.id
          const roleRu = formatCharacterRole(char.role)
          const isMain = roleRu.includes('Главный')
          return (
            <button
              key={char.id}
              type="button"
              onClick={() => {
                charHover.closeNow()
                openCharacter(char.id)
              }}
              aria-label={`Открыть карточку персонажа ${char.name}`}
              className="character-card reveal-item"
              style={{
                flexShrink: 0,
                width: 130,
                borderRadius: 16,
                padding: '16px 12px',
                display: 'flex',
                flexDirection: 'column',
                alignItems: 'center',
                gap: 10,
                cursor: 'pointer',
                background: isHovered
                  ? 'var(--card-hover-bg)'
                  : 'var(--card-bg)',
                border: `1px solid ${isHovered ? 'rgba(255, 255, 255, 0.18)' : 'rgba(255, 255, 255, 0.08)'}`,
                transition:
                  'transform 0.15s ease, box-shadow 0.15s ease, border-color 0.15s ease',
                transform: isHovered ? 'translateY(-2px)' : 'none',
                boxShadow: isHovered
                  ? '0 8px 24px rgba(0, 0, 0, 0.45)'
                  : 'none',
              }}
              onMouseEnter={(e) => {
                setHoveredCard(char.id)
                charHover.triggerEnter(
                  { id: char.id, name: char.name, image: char.image },
                  e.currentTarget
                )
              }}
              onMouseLeave={() => {
                setHoveredCard(null)
                charHover.scheduleClose()
              }}
            >
              <SafeImage
                src={char.image || ''}
                fallbackSrc={
                  char.id
                    ? `/api/poster_fallback/character/${char.id}`
                    : undefined
                }
                alt={char.name}
                fallbackIcon="ti-user"
                fallbackIconSize={24}
                style={{
                  width: 60,
                  height: 60,
                  borderRadius: '50%',
                  objectFit: 'cover',
                  border: '1px solid rgba(255, 255, 255, 0.12)',
                }}
              />
              <div style={{ textAlign: 'center' }}>
                <div
                  style={{
                    color: 'var(--text-primary)',
                    fontSize: 12,
                    fontWeight: 700,
                    lineHeight: 1.3,
                    overflow: 'hidden',
                    textOverflow: 'ellipsis',
                    whiteSpace: 'nowrap',
                    width: 106,
                  }}
                >
                  {char.name}
                </div>
                <div
                  style={{
                    display: 'inline-block',
                    marginTop: 6,
                    padding: '2px 8px',
                    borderRadius: 999,
                    fontSize: 9.5,
                    fontWeight: 700,
                    background: isMain
                      ? 'rgba(var(--accent-rgb), 0.18)'
                      : 'rgba(255,255,255,0.06)',
                    color: isMain ? 'var(--accent)' : 'var(--text-dim)',
                  }}
                >
                  {roleRu}
                </div>
              </div>
            </button>
          )
        })}
      </div>
      {charHover.active && (
        <CharacterHoverTooltip
          character={charHover.active.item}
          anchorRect={charHover.active.rect}
          onMouseEnter={charHover.cancelClose}
          onMouseLeave={charHover.scheduleClose}
          onClose={charHover.closeNow}
        />
      )}
    </div>
  )
}
