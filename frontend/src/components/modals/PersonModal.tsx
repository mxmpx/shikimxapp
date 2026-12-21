import React, { useEffect, useMemo, useState } from 'react'
import { PersonDetails, fetchPersonDetails } from '../../api/entities'
import { useEntityModal } from '../../context/ModalStackContext'
import { SafeImage } from '../SafeImage'
import {
  CharacterHoverItem,
  CharacterHoverTooltip,
  useHoverPopover,
} from '../EntityHoverTooltips'
import { EntityModalShell } from './EntityModalShell'

interface PersonModalProps {
  personId: number
}

type PersonTab = 'roles' | 'works'

export function PersonModal({ personId }: PersonModalProps) {
  const { canGoBack, goBack, closeAll, openAnime, openManga, openCharacter } =
    useEntityModal()
  const charHover = useHoverPopover<CharacterHoverItem>()
  const [data, setData] = useState<PersonDetails | null>(null)
  const [loading, setLoading] = useState(true)
  const [error, setError] = useState<string | null>(null)
  const [reloadTick, setReloadTick] = useState(0)
  const [tab, setTab] = useState<PersonTab>('roles')
  const [query, setQuery] = useState('')
  const [visibleCount, setVisibleCount] = useState(12)

  useEffect(() => {
    const controller = new AbortController()
    setLoading(true)
    setError(null)
    setQuery('')
    setVisibleCount(12)
    fetchPersonDetails(personId, controller.signal)
      .then((res) => {
        setData(res)
        if (res.roles.length === 0 && res.works.length > 0) {
          setTab('works')
        } else {
          setTab('roles')
        }
      })
      .catch((err) => {
        if (!controller.signal.aborted) {
          setError(err?.message || 'Не удалось загрузить данные о персоне')
        }
      })
      .finally(() => {
        if (!controller.signal.aborted) setLoading(false)
      })
    return () => controller.abort()
  }, [personId, reloadTick])

  const displayName = data?.russian || data?.name || 'Персона'
  const subtitleParts = [
    data?.name && data.name !== data.russian ? data.name : '',
    data?.japanese || '',
  ].filter(Boolean)

  const q = query.trim().toLowerCase()

  const filteredRoles = useMemo(() => {
    if (!data) return []
    if (!q) return data.roles
    return data.roles.filter((r) => {
      const charMatch = r.characters.some((c) =>
        `${c.name} ${c.original_name || ''}`.toLowerCase().includes(q)
      )
      const animeMatch = r.animes.some((a) =>
        `${a.name} ${a.original_name || ''}`.toLowerCase().includes(q)
      )
      return charMatch || animeMatch
    })
  }, [data, q])

  const filteredWorks = useMemo(() => {
    if (!data) return []
    if (!q) return data.works
    return data.works.filter((w) =>
      `${w.name} ${w.original_name || ''} ${w.role || ''}`
        .toLowerCase()
        .includes(q)
    )
  }, [data, q])

  const sidebarNode = data ? (
    <>
      <div className="mx-entity-poster-card">
        <SafeImage
          src={data.image || ''}
          fallbackSrc={`/api/poster_fallback/person/${data.id}`}
          alt={displayName}
          style={{ width: '100%', height: '100%', objectFit: 'cover' }}
        />
      </div>

      <div className="mx-entity-sidebar-card">
        <div className="mx-entity-section-label">
          <i className="ti ti-id" />
          <span>Информация</span>
        </div>
        <div className="mx-entity-facts">
          {data.job_title && (
            <div className="mx-entity-meta-line">
              <span className="mx-entity-meta-label">Деятельность</span>
              <span>{data.job_title}</span>
            </div>
          )}
          {data.birth_on && (
            <div className="mx-entity-meta-line">
              <span className="mx-entity-meta-label">Дата рождения</span>
              <span>{data.birth_on}</span>
            </div>
          )}
          {data.deceased_on && (
            <div className="mx-entity-meta-line">
              <span className="mx-entity-meta-label">Дата смерти</span>
              <span>{data.deceased_on}</span>
            </div>
          )}
          {data.website && (
            <div className="mx-entity-meta-line">
              <span className="mx-entity-meta-label">Сайт</span>
              <a
                href={data.website}
                target="_blank"
                rel="noreferrer"
                className="mx-entity-ext-link"
              >
                Открыть
              </a>
            </div>
          )}
        </div>
        {data.grouped_roles.length > 0 && (
          <div className="mx-entity-role-summary">
            {data.grouped_roles.map((gr) => (
              <span key={gr.role} className="mx-entity-summary-pill">
                <span>{gr.role}</span>
                <strong>{gr.count}</strong>
              </span>
            ))}
          </div>
        )}
      </div>
    </>
  ) : undefined

  return (
    <EntityModalShell
      title={displayName}
      subtitle={subtitleParts.join(' · ')}
      badge={data?.job_title || 'Персона'}
      backdropImage={data?.image}
      shikimoriUrl={data?.shikimori_url}
      canGoBack={canGoBack}
      onBack={goBack}
      onClose={closeAll}
      loading={loading}
      error={error}
      onRetry={() => setReloadTick((t) => t + 1)}
      sidebar={sidebarNode}
    >
      {data && (
        <section className="mx-entity-card">
          <div className="mx-entity-tabs-bar">
            <div className="mx-entity-tabs">
              <button
                type="button"
                className={`mx-entity-tab ${tab === 'roles' ? 'is-active' : ''}`}
                onClick={() => {
                  setTab('roles')
                  setVisibleCount(12)
                }}
              >
                <i className="ti ti-microphone" />
                <span>Озвученные персонажи</span>
                <span className="mx-entity-tab-count">{data.roles.length}</span>
              </button>
              <button
                type="button"
                className={`mx-entity-tab ${tab === 'works' ? 'is-active' : ''}`}
                onClick={() => {
                  setTab('works')
                  setVisibleCount(12)
                }}
              >
                <i className="ti ti-briefcase" />
                <span>Работы</span>
                <span className="mx-entity-tab-count">{data.works.length}</span>
              </button>
            </div>

            <input
              type="search"
              className="mx2-input mx-entity-filter-input"
              placeholder="Фильтр по названию или роли…"
              aria-label="Фильтр ролей и работ"
              value={query}
              onChange={(e) => {
                setQuery(e.target.value)
                setVisibleCount(12)
              }}
            />
          </div>

          {tab === 'roles' ? (
            filteredRoles.length === 0 ? (
              <p className="mx-rich-empty">Роли озвучки не найдены.</p>
            ) : (
              <div className="mx-entity-voice-list">
                {filteredRoles.slice(0, visibleCount).map((entry, idx) => {
                  const mainChar = entry.characters[0]
                  const mainAnime = entry.animes[0]
                  return (
                    <div
                      key={`${mainChar?.id || idx}-${mainAnime?.id || idx}`}
                      className="mx-entity-voice-row"
                    >
                      {mainChar ? (
                        <button
                          type="button"
                          className="mx-entity-voice-side"
                          onMouseEnter={(e) =>
                            charHover.triggerEnter(
                              {
                                id: mainChar.id,
                                name: mainChar.name,
                                image: mainChar.image,
                              },
                              e.currentTarget
                            )
                          }
                          onMouseLeave={charHover.scheduleClose}
                          onClick={() => {
                            charHover.closeNow()
                            openCharacter(mainChar.id)
                          }}
                        >
                          <SafeImage
                            src={mainChar.image || ''}
                            fallbackSrc={`/api/poster_fallback/character/${mainChar.id}`}
                            alt={mainChar.name}
                            className="mx-entity-voice-thumb"
                          />
                          <div className="mx-entity-voice-text">
                            <span className="mx-entity-voice-name">
                              {mainChar.name}
                            </span>
                            {mainChar.original_name &&
                              mainChar.original_name !== mainChar.name && (
                                <span className="mx-entity-voice-sub">
                                  {mainChar.original_name}
                                </span>
                              )}
                          </div>
                        </button>
                      ) : (
                        <div className="mx-entity-voice-side" />
                      )}

                      {mainAnime ? (
                        <button
                          type="button"
                          className="mx-entity-voice-side is-right"
                          onClick={() => openAnime(mainAnime.id)}
                        >
                          <div className="mx-entity-voice-text is-right">
                            <span className="mx-entity-voice-name">
                              {mainAnime.name}
                            </span>
                            <span className="mx-entity-voice-sub">
                              {[
                                mainAnime.kind,
                                mainAnime.score && Number(mainAnime.score) > 0
                                  ? mainAnime.score
                                  : '',
                              ]
                                .filter(Boolean)
                                .join(' · ')}
                            </span>
                          </div>
                          <SafeImage
                            src={mainAnime.image || ''}
                            fallbackSrc={`/api/poster_fallback/anime/${mainAnime.id}`}
                            alt={mainAnime.name}
                            className="mx-entity-voice-thumb"
                          />
                        </button>
                      ) : (
                        <div className="mx-entity-voice-side is-right" />
                      )}
                    </div>
                  )
                })}
                {filteredRoles.length > visibleCount && (
                  <button
                    type="button"
                    className="mx-entity-retry-btn"
                    onClick={() => setVisibleCount((c) => c + 20)}
                  >
                    Показать ещё (осталось {filteredRoles.length - visibleCount}
                    )
                  </button>
                )}
              </div>
            )
          ) : filteredWorks.length === 0 ? (
            <p className="mx-rich-empty">Работы не найдены.</p>
          ) : (
            <>
              <div className="mx-entity-media-grid">
                {filteredWorks.slice(0, visibleCount).map((w, idx) => (
                  <button
                    key={`${w.media_type}-${w.id}-${idx}`}
                    type="button"
                    className="mx-entity-media-card"
                    onClick={() =>
                      w.media_type === 'anime'
                        ? openAnime(w.id)
                        : openManga(w.id)
                    }
                  >
                    <SafeImage
                      src={w.image || ''}
                      fallbackSrc={`/api/poster_fallback/${w.media_type === 'manga' ? 'manga' : 'anime'}/${w.id}`}
                      alt={w.name}
                      className="mx-entity-media-thumb"
                    />
                    <div className="mx-entity-media-info">
                      <div className="mx-entity-media-title">{w.name}</div>
                      <div className="mx-entity-media-sub">
                        {w.kind && <span>{w.kind}</span>}
                        {w.score && Number(w.score) > 0 && (
                          <span className="mx-entity-score">
                            <i className="ti ti-star-filled" />
                            {w.score}
                          </span>
                        )}
                      </div>
                      {w.role && (
                        <span className="mx-entity-role-pill">{w.role}</span>
                      )}
                    </div>
                  </button>
                ))}
              </div>
              {filteredWorks.length > visibleCount && (
                <button
                  type="button"
                  className="mx-entity-retry-btn"
                  onClick={() => setVisibleCount((c) => c + 20)}
                >
                  Показать ещё (осталось {filteredWorks.length - visibleCount})
                </button>
              )}
            </>
          )}
        </section>
      )}
      {charHover.active && (
        <CharacterHoverTooltip
          character={charHover.active.item}
          anchorRect={charHover.active.rect}
          onMouseEnter={charHover.cancelClose}
          onMouseLeave={charHover.scheduleClose}
          onClose={charHover.closeNow}
        />
      )}
    </EntityModalShell>
  )
}
