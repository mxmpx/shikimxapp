import React, { useCallback, useEffect, useRef, useState } from 'react'
import { createPortal } from 'react-dom'
import {
  CharacterDetails,
  PersonDetails,
  fetchCharacterDetails,
  fetchPersonDetails,
  getCachedCharacterDetails,
  getCachedPersonDetails,
} from '../api/entities'
import { useEntityModal } from '../context/ModalStackContext'
import { AnimeHoverTooltip } from './AnimeHoverTooltip'
import { SafeImage } from './SafeImage'

export interface CharacterHoverItem {
  id: number
  name: string
  image?: string | null
}

export interface PersonHoverItem {
  id: number
  name: string
  image?: string | null
}

export interface ActiveHoverPopover<T> {
  item: T
  rect: DOMRect
}

function canUseDesktopHover(): boolean {
  return (
    typeof window !== 'undefined' &&
    window.innerWidth > 900 &&
    typeof window.matchMedia === 'function' &&
    window.matchMedia('(hover: hover) and (pointer: fine)').matches
  )
}

export function useHoverPopover<T>(openDelay = 340, closeDelay = 200) {
  const [active, setActive] = useState<ActiveHoverPopover<T> | null>(null)
  const openTimerRef = useRef<number | null>(null)
  const closeTimerRef = useRef<number | null>(null)

  const clearTimers = useCallback(() => {
    if (openTimerRef.current !== null) {
      window.clearTimeout(openTimerRef.current)
      openTimerRef.current = null
    }
    if (closeTimerRef.current !== null) {
      window.clearTimeout(closeTimerRef.current)
      closeTimerRef.current = null
    }
  }, [])

  useEffect(() => clearTimers, [clearTimers])

  const closeNow = useCallback(() => {
    clearTimers()
    setActive(null)
  }, [clearTimers])

  const scheduleClose = useCallback(() => {
    if (openTimerRef.current !== null) {
      window.clearTimeout(openTimerRef.current)
      openTimerRef.current = null
    }
    if (closeTimerRef.current !== null) {
      window.clearTimeout(closeTimerRef.current)
    }
    closeTimerRef.current = window.setTimeout(() => {
      setActive(null)
      closeTimerRef.current = null
    }, closeDelay)
  }, [closeDelay])

  const cancelClose = useCallback(() => {
    if (closeTimerRef.current !== null) {
      window.clearTimeout(closeTimerRef.current)
      closeTimerRef.current = null
    }
  }, [])

  const triggerEnter = useCallback(
    (item: T, el: HTMLElement) => {
      if (!canUseDesktopHover()) return
      cancelClose()
      if (openTimerRef.current !== null) {
        window.clearTimeout(openTimerRef.current)
      }
      openTimerRef.current = window.setTimeout(() => {
        if (!el.isConnected) return
        setActive({ item, rect: el.getBoundingClientRect() })
        openTimerRef.current = null
      }, openDelay)
    },
    [cancelClose, openDelay]
  )

  return {
    active,
    triggerEnter,
    scheduleClose,
    cancelClose,
    closeNow,
  }
}

function cleanDescriptionText(raw?: string): string {
  if (!raw) return ''
  let text = raw
  // Strip spoiler blocks first so previews don't leak plot twists
  text = text.replace(/\[spoiler[^\]]*\][\s\S]*?\[\/spoiler\]/gi, '')
  // Unwrap Shikimori BBCode links / entity tags: [character=123]Name[/character] -> Name
  text = text.replace(
    /\[(?:character|anime|manga|person|url)[^\]]*\]([\s\S]*?)\[\/(?:character|anime|manga|person|url)\]/gi,
    '$1'
  )
  // Strip remaining BBCode tags
  text = text.replace(/\[\/?[a-z0-9_= -]+\]/gi, '')
  // Strip HTML tags
  text = text.replace(/<[^>]+>/g, ' ')
  // Collapse whitespace
  return text.replace(/\s+/g, ' ').trim()
}

function computePopoverCoords(
  anchorRect: DOMRect,
  popoverWidth: number,
  estimatedHeight: number
): { top: number; left: number; side: 'right' | 'left' } {
  const vw = typeof window !== 'undefined' ? window.innerWidth : 1280
  const vh = typeof window !== 'undefined' ? window.innerHeight : 800
  const gap = 10
  const width = Math.min(popoverWidth, vw - 24)

  const fitsRight = anchorRect.right + gap + width <= vw - 12
  const fitsLeft = anchorRect.left - gap - width >= 12

  let side: 'right' | 'left' = 'right'
  let left: number
  if (fitsRight) {
    side = 'right'
    left = anchorRect.right + gap
  } else if (fitsLeft) {
    side = 'left'
    left = anchorRect.left - width - gap
  } else {
    side = 'right'
    left = Math.max(12, Math.min(anchorRect.left, vw - width - 12))
  }

  const top = Math.max(
    64,
    Math.min(anchorRect.top - 8, vh - estimatedHeight - 12)
  )

  return { top, left, side }
}

interface CharacterHoverTooltipProps {
  character: CharacterHoverItem
  anchorRect: DOMRect
  zIndex?: number
  depth?: number
  onMouseEnter: () => void
  onMouseLeave: () => void
  onClose: () => void
}

const CHAR_POPOVER_WIDTH = 472

export function CharacterHoverTooltip({
  character,
  anchorRect,
  zIndex = 160,
  depth = 0,
  onMouseEnter,
  onMouseLeave,
  onClose,
}: CharacterHoverTooltipProps) {
  const { openCharacter, openAnime, openManga, openPerson } = useEntityModal()
  const [detail, setDetail] = useState<CharacterDetails | null>(() =>
    getCachedCharacterDetails(character.id)
  )
  const [loading, setLoading] = useState<boolean>(
    () => !getCachedCharacterDetails(character.id)
  )

  const nestedAnime = useHoverPopover<{
    id: number
    name: string
    mediaType: 'anime' | 'manga'
    kind?: string
    score?: string
  }>(220, 180)

  const nestedPerson = useHoverPopover<PersonHoverItem>(220, 180)

  useEffect(() => {
    let active = true
    const cached = getCachedCharacterDetails(character.id)
    if (cached) {
      setDetail(cached)
      setLoading(false)
      return
    }
    setLoading(true)
    fetchCharacterDetails(character.id)
      .then((res) => {
        if (active) setDetail(res)
      })
      .catch(() => {
        // Fallback to basic card info
      })
      .finally(() => {
        if (active) setLoading(false)
      })
    return () => {
      active = false
    }
  }, [character.id])

  const { top, left, side } = computePopoverCoords(
    anchorRect,
    CHAR_POPOVER_WIDTH,
    240
  )

  const displayName = detail?.russian || detail?.name || character.name
  const subName = detail?.name && detail.name !== displayName ? detail.name : ''
  const posterSrc = detail?.image || character.image || ''
  const cleanDesc = cleanDescriptionText(detail?.description)

  const primaryAnime = detail?.animes?.[0]
  const primaryManga = !primaryAnime ? detail?.mangas?.[0] : undefined
  const primaryMedia = primaryAnime || primaryManga
  const primaryMediaType: 'anime' | 'manga' = primaryAnime ? 'anime' : 'manga'
  const primarySeyu = detail?.seyu?.[0]

  const closeAllTooltips = () => {
    nestedAnime.closeNow()
    nestedPerson.closeNow()
    onClose()
  }

  return createPortal(
    <>
      <div
        role="dialog"
        aria-label={displayName}
        className={`mx-char-tooltip is-${side}`}
        style={{
          top,
          left,
          width: `min(${CHAR_POPOVER_WIDTH}px, calc(100vw - 24px))`,
          zIndex,
        }}
        onMouseEnter={onMouseEnter}
        onMouseLeave={onMouseLeave}
        onClick={(e) => e.stopPropagation()}
      >
        <button
          type="button"
          className="mx-char-tooltip-close"
          aria-label="Закрыть подсказку"
          onClick={closeAllTooltips}
        >
          <i className="ti ti-x" />
        </button>

        <div className="mx-char-tooltip-body">
          {/* Left: Character portrait */}
          <button
            type="button"
            className="mx-char-tooltip-poster-btn"
            aria-label={`Открыть страницу персонажа ${displayName}`}
            onClick={() => {
              closeAllTooltips()
              openCharacter(character.id)
            }}
          >
            <SafeImage
              src={posterSrc}
              fallbackSrc={`/api/poster_fallback/character/${character.id}`}
              alt={displayName}
              fallbackIcon="ti-user"
              fallbackIconSize={28}
              className="mx-char-tooltip-poster"
            />
          </button>

          {/* Center: Name & description */}
          <div className="mx-char-tooltip-main">
            <button
              type="button"
              className="mx-char-tooltip-title"
              onClick={() => {
                closeAllTooltips()
                openCharacter(character.id)
              }}
            >
              {displayName}
            </button>
            {subName && <div className="mx-char-tooltip-sub">{subName}</div>}

            {loading && !detail ? (
              <div className="mx-hover-tooltip-skeleton">
                <span />
                <span />
                <span />
                <span style={{ width: '72%' }} />
              </div>
            ) : cleanDesc ? (
              <p className="mx-char-tooltip-desc">{cleanDesc}</p>
            ) : (
              <p className="mx-char-tooltip-desc is-empty">
                Описание персонажа отсутствует.
              </p>
            )}
          </div>

          {/* Right: Mini Anime & Seiyu column */}
          {(primaryMedia || primarySeyu) && (
            <div className="mx-char-tooltip-side">
              {primaryMedia && (
                <div className="mx-char-tooltip-mini">
                  <span className="mx-char-tooltip-mini-label">
                    {primaryMediaType === 'anime' ? 'Аниме' : 'Манга'}
                  </span>
                  <button
                    type="button"
                    className="mx-char-tooltip-mini-card"
                    title={primaryMedia.name}
                    aria-label={`Открыть ${primaryMedia.name}`}
                    onMouseEnter={(e) => {
                      if (depth < 2) {
                        nestedPerson.closeNow()
                        nestedAnime.triggerEnter(
                          {
                            id: primaryMedia.id,
                            name: primaryMedia.name,
                            mediaType: primaryMediaType,
                            kind: primaryMedia.kind,
                            score: primaryMedia.score,
                          },
                          e.currentTarget
                        )
                      }
                    }}
                    onMouseLeave={nestedAnime.scheduleClose}
                    onClick={() => {
                      closeAllTooltips()
                      if (primaryMediaType === 'anime') {
                        openAnime(primaryMedia.id)
                      } else {
                        openManga(primaryMedia.id)
                      }
                    }}
                  >
                    <SafeImage
                      src={primaryMedia.image || ''}
                      fallbackSrc={`/api/poster_fallback/${primaryMediaType}/${primaryMedia.id}`}
                      alt={primaryMedia.name}
                      fallbackIcon="ti-movie"
                      fallbackIconSize={18}
                      className="mx-char-tooltip-mini-img"
                    />
                  </button>
                </div>
              )}

              {primarySeyu && (
                <div className="mx-char-tooltip-mini">
                  <span className="mx-char-tooltip-mini-label">Сэйю</span>
                  <button
                    type="button"
                    className="mx-char-tooltip-mini-card"
                    title={primarySeyu.name}
                    aria-label={`Открыть сэйю ${primarySeyu.name}`}
                    onMouseEnter={(e) => {
                      if (depth < 2) {
                        nestedAnime.closeNow()
                        nestedPerson.triggerEnter(
                          {
                            id: primarySeyu.id,
                            name: primarySeyu.name,
                            image: primarySeyu.image,
                          },
                          e.currentTarget
                        )
                      }
                    }}
                    onMouseLeave={nestedPerson.scheduleClose}
                    onClick={() => {
                      closeAllTooltips()
                      openPerson(primarySeyu.id)
                    }}
                  >
                    <SafeImage
                      src={primarySeyu.image || ''}
                      fallbackSrc={`/api/poster_fallback/person/${primarySeyu.id}`}
                      alt={primarySeyu.name}
                      fallbackIcon="ti-microphone"
                      fallbackIconSize={18}
                      className="mx-char-tooltip-mini-img"
                    />
                  </button>
                </div>
              )}
            </div>
          )}
        </div>
      </div>

      {/* Nested Anime / Manga hover card stacked ABOVE this card */}
      {nestedAnime.active && (
        <AnimeHoverTooltip
          anime={{
            id: nestedAnime.active.item.id,
            name: nestedAnime.active.item.name,
            russian: nestedAnime.active.item.name,
            kind: nestedAnime.active.item.kind,
            score: nestedAnime.active.item.score,
          }}
          mediaType={nestedAnime.active.item.mediaType}
          anchorRect={nestedAnime.active.rect}
          zIndex={zIndex + 12}
          onSelect={(id) => {
            closeAllTooltips()
            if (nestedAnime.active?.item.mediaType === 'manga') {
              openManga(id)
            } else {
              openAnime(id)
            }
          }}
          onMouseEnter={() => {
            onMouseEnter()
            nestedAnime.cancelClose()
          }}
          onMouseLeave={() => {
            nestedAnime.scheduleClose()
            onMouseLeave()
          }}
          onClose={nestedAnime.closeNow}
        />
      )}

      {/* Nested Seiyu hover card stacked ABOVE this card */}
      {nestedPerson.active && (
        <PersonHoverTooltip
          person={nestedPerson.active.item}
          anchorRect={nestedPerson.active.rect}
          zIndex={zIndex + 12}
          depth={depth + 1}
          onMouseEnter={() => {
            onMouseEnter()
            nestedPerson.cancelClose()
          }}
          onMouseLeave={() => {
            nestedPerson.scheduleClose()
            onMouseLeave()
          }}
          onClose={nestedPerson.closeNow}
        />
      )}
    </>,
    document.body
  )
}

interface PersonHoverTooltipProps {
  person: PersonHoverItem
  anchorRect: DOMRect
  zIndex?: number
  depth?: number
  onMouseEnter: () => void
  onMouseLeave: () => void
  onClose: () => void
}

const PERSON_POPOVER_WIDTH = 440

export function PersonHoverTooltip({
  person,
  anchorRect,
  zIndex = 160,
  depth = 0,
  onMouseEnter,
  onMouseLeave,
  onClose,
}: PersonHoverTooltipProps) {
  const { openPerson, openCharacter, openAnime, openManga } = useEntityModal()
  const [detail, setDetail] = useState<PersonDetails | null>(() =>
    getCachedPersonDetails(person.id)
  )
  const [loading, setLoading] = useState<boolean>(
    () => !getCachedPersonDetails(person.id)
  )

  const nestedChar = useHoverPopover<CharacterHoverItem>(220, 180)
  const nestedAnime = useHoverPopover<{
    id: number
    name: string
    mediaType: 'anime' | 'manga'
    kind?: string
    score?: string
  }>(220, 180)

  useEffect(() => {
    let active = true
    const cached = getCachedPersonDetails(person.id)
    if (cached) {
      setDetail(cached)
      setLoading(false)
      return
    }
    setLoading(true)
    fetchPersonDetails(person.id)
      .then((res) => {
        if (active) setDetail(res)
      })
      .catch(() => {
        // Fallback to basic info
      })
      .finally(() => {
        if (active) setLoading(false)
      })
    return () => {
      active = false
    }
  }, [person.id])

  const { top, left, side } = computePopoverCoords(
    anchorRect,
    PERSON_POPOVER_WIDTH,
    225
  )

  const displayName = detail?.russian || detail?.name || person.name
  const subName = detail?.name && detail.name !== displayName ? detail.name : ''
  const posterSrc = detail?.image || person.image || ''

  const topVoice = detail?.roles?.[0]
  const topChar = topVoice?.characters?.[0]
  const topAnimeFromRole = topVoice?.animes?.[0]
  const topWork = !topAnimeFromRole ? detail?.works?.[0] : undefined
  const primaryMedia = topAnimeFromRole
    ? {
        id: topAnimeFromRole.id,
        name: topAnimeFromRole.name,
        image: topAnimeFromRole.image,
        kind: topAnimeFromRole.kind,
        score: topAnimeFromRole.score,
        mediaType: 'anime' as const,
      }
    : topWork
      ? {
          id: topWork.id,
          name: topWork.name,
          image: topWork.image,
          kind: topWork.kind,
          score: topWork.score,
          mediaType: topWork.media_type,
        }
      : undefined

  const closeAllTooltips = () => {
    nestedChar.closeNow()
    nestedAnime.closeNow()
    onClose()
  }

  return createPortal(
    <>
      <div
        role="dialog"
        aria-label={displayName}
        className={`mx-char-tooltip is-${side}`}
        style={{
          top,
          left,
          width: `min(${PERSON_POPOVER_WIDTH}px, calc(100vw - 24px))`,
          zIndex,
        }}
        onMouseEnter={onMouseEnter}
        onMouseLeave={onMouseLeave}
        onClick={(e) => e.stopPropagation()}
      >
        <button
          type="button"
          className="mx-char-tooltip-close"
          aria-label="Закрыть подсказку"
          onClick={closeAllTooltips}
        >
          <i className="ti ti-x" />
        </button>

        <div className="mx-char-tooltip-body">
          <button
            type="button"
            className="mx-char-tooltip-poster-btn"
            aria-label={`Открыть страницу персоны ${displayName}`}
            onClick={() => {
              closeAllTooltips()
              openPerson(person.id)
            }}
          >
            <SafeImage
              src={posterSrc}
              fallbackSrc={`/api/poster_fallback/person/${person.id}`}
              alt={displayName}
              fallbackIcon="ti-microphone"
              fallbackIconSize={26}
              className="mx-char-tooltip-poster"
            />
          </button>

          <div className="mx-char-tooltip-main">
            <button
              type="button"
              className="mx-char-tooltip-title"
              onClick={() => {
                closeAllTooltips()
                openPerson(person.id)
              }}
            >
              {displayName}
            </button>
            {subName && <div className="mx-char-tooltip-sub">{subName}</div>}

            {loading && !detail ? (
              <div className="mx-hover-tooltip-skeleton">
                <span />
                <span style={{ width: '80%' }} />
                <span style={{ width: '60%' }} />
              </div>
            ) : (
              <div className="mx-person-tooltip-meta">
                {detail?.job_title && (
                  <div className="mx-hover-tooltip-row">
                    <span className="mx-hover-tooltip-key">Карьера:</span>
                    <span className="mx-hover-tooltip-val">
                      {detail.job_title}
                    </span>
                  </div>
                )}
                {detail?.birth_on && (
                  <div className="mx-hover-tooltip-row">
                    <span className="mx-hover-tooltip-key">Дата рожд.:</span>
                    <span className="mx-hover-tooltip-val">
                      {detail.birth_on}
                    </span>
                  </div>
                )}
                {detail?.grouped_roles && detail.grouped_roles.length > 0 && (
                  <div className="mx-hover-tooltip-tags">
                    {detail.grouped_roles.slice(0, 4).map((gr) => (
                      <span key={gr.role} className="mx-ht-tag">
                        {gr.role} · {gr.count}
                      </span>
                    ))}
                  </div>
                )}
                {detail?.roles && detail.roles.length > 0 && (
                  <div className="mx-person-tooltip-roles-note">
                    Озвучено ролей: {detail.roles.length}
                  </div>
                )}
              </div>
            )}
          </div>

          {(primaryMedia || topChar) && (
            <div className="mx-char-tooltip-side">
              {primaryMedia && (
                <div className="mx-char-tooltip-mini">
                  <span className="mx-char-tooltip-mini-label">
                    {primaryMedia.mediaType === 'anime' ? 'Аниме' : 'Манга'}
                  </span>
                  <button
                    type="button"
                    className="mx-char-tooltip-mini-card"
                    title={primaryMedia.name}
                    aria-label={`Открыть ${primaryMedia.name}`}
                    onMouseEnter={(e) => {
                      if (depth < 2) {
                        nestedChar.closeNow()
                        nestedAnime.triggerEnter(primaryMedia, e.currentTarget)
                      }
                    }}
                    onMouseLeave={nestedAnime.scheduleClose}
                    onClick={() => {
                      closeAllTooltips()
                      if (primaryMedia.mediaType === 'anime') {
                        openAnime(primaryMedia.id)
                      } else {
                        openManga(primaryMedia.id)
                      }
                    }}
                  >
                    <SafeImage
                      src={primaryMedia.image || ''}
                      fallbackSrc={`/api/poster_fallback/${primaryMedia.mediaType}/${primaryMedia.id}`}
                      alt={primaryMedia.name}
                      fallbackIcon="ti-movie"
                      fallbackIconSize={18}
                      className="mx-char-tooltip-mini-img"
                    />
                  </button>
                </div>
              )}

              {topChar && (
                <div className="mx-char-tooltip-mini">
                  <span className="mx-char-tooltip-mini-label">Персонаж</span>
                  <button
                    type="button"
                    className="mx-char-tooltip-mini-card"
                    title={topChar.name}
                    aria-label={`Открыть персонажа ${topChar.name}`}
                    onMouseEnter={(e) => {
                      if (depth < 2) {
                        nestedAnime.closeNow()
                        nestedChar.triggerEnter(
                          {
                            id: topChar.id,
                            name: topChar.name,
                            image: topChar.image,
                          },
                          e.currentTarget
                        )
                      }
                    }}
                    onMouseLeave={nestedChar.scheduleClose}
                    onClick={() => {
                      closeAllTooltips()
                      openCharacter(topChar.id)
                    }}
                  >
                    <SafeImage
                      src={topChar.image || ''}
                      fallbackSrc={`/api/poster_fallback/character/${topChar.id}`}
                      alt={topChar.name}
                      fallbackIcon="ti-user"
                      fallbackIconSize={18}
                      className="mx-char-tooltip-mini-img"
                    />
                  </button>
                </div>
              )}
            </div>
          )}
        </div>
      </div>

      {nestedAnime.active && (
        <AnimeHoverTooltip
          anime={{
            id: nestedAnime.active.item.id,
            name: nestedAnime.active.item.name,
            russian: nestedAnime.active.item.name,
            kind: nestedAnime.active.item.kind,
            score: nestedAnime.active.item.score,
          }}
          mediaType={nestedAnime.active.item.mediaType}
          anchorRect={nestedAnime.active.rect}
          zIndex={zIndex + 12}
          onSelect={(id) => {
            closeAllTooltips()
            if (nestedAnime.active?.item.mediaType === 'manga') {
              openManga(id)
            } else {
              openAnime(id)
            }
          }}
          onMouseEnter={() => {
            onMouseEnter()
            nestedAnime.cancelClose()
          }}
          onMouseLeave={() => {
            nestedAnime.scheduleClose()
            onMouseLeave()
          }}
          onClose={nestedAnime.closeNow}
        />
      )}

      {nestedChar.active && (
        <CharacterHoverTooltip
          character={nestedChar.active.item}
          anchorRect={nestedChar.active.rect}
          zIndex={zIndex + 12}
          depth={depth + 1}
          onMouseEnter={() => {
            onMouseEnter()
            nestedChar.cancelClose()
          }}
          onMouseLeave={() => {
            nestedChar.scheduleClose()
            onMouseLeave()
          }}
          onClose={nestedChar.closeNow}
        />
      )}
    </>,
    document.body
  )
}
