import React, { useEffect, useState } from 'react'
import {
  UserDetails,
  UserFavouritesPublic,
  UserPublicHistoryItem,
  UserPublicRateItem,
  fetchUserDetails,
  fetchUserFavouritesPublic,
  fetchUserHistoryPublic,
  fetchUserRatesPublic,
} from '../../api/entities'
import { useEntityModal } from '../../context/ModalStackContext'
import { SafeImage } from '../SafeImage'
import {
  CharacterHoverItem,
  CharacterHoverTooltip,
  PersonHoverItem,
  PersonHoverTooltip,
  useHoverPopover,
} from '../EntityHoverTooltips'
import { AVATAR_PLACEHOLDER } from '../../utils/placeholders'
import { EntityModalShell } from './EntityModalShell'
import { RichHtmlContent } from './RichHtmlContent'

interface UserModalProps {
  userId: number
}

type UserTab = 'overview' | 'anime' | 'manga' | 'favourites' | 'history'

const STATUS_LABELS: Record<string, string> = {
  watching: 'Смотрю',
  completed: 'Просмотрено',
  planned: 'Запланировано',
  on_hold: 'Отложено',
  dropped: 'Брошено',
  rewatching: 'Пересматриваю',
}

function StatBar({
  label,
  total,
  segments,
}: {
  label: string
  total: number
  segments: { key: string; name: string; value: number; color: string }[]
}) {
  return (
    <div className="mx-user-stat-block">
      <div className="mx-user-stat-head">
        <span>{label}</span>
        <strong>{total}</strong>
      </div>
      <div className="mx-user-stat-track">
        {total > 0 &&
          segments
            .filter((s) => s.value > 0)
            .map((s) => (
              <div
                key={s.key}
                title={`${s.name}: ${s.value}`}
                style={{
                  width: `${(s.value / total) * 100}%`,
                  background: s.color,
                }}
              />
            ))}
      </div>
      <div className="mx-user-stat-legend">
        {segments.map((s) => (
          <span key={s.key} className="mx-user-stat-chip">
            <i style={{ background: s.color }} />
            <span>{s.name}</span>
            <strong>{s.value}</strong>
          </span>
        ))}
      </div>
    </div>
  )
}

export function UserModal({ userId }: UserModalProps) {
  const {
    canGoBack,
    goBack,
    closeAll,
    openAnime,
    openManga,
    openCharacter,
    openPerson,
  } = useEntityModal()
  const charHover = useHoverPopover<CharacterHoverItem>()
  const personHover = useHoverPopover<PersonHoverItem>()

  const [data, setData] = useState<UserDetails | null>(null)
  const [loading, setLoading] = useState(true)
  const [error, setError] = useState<string | null>(null)
  const [reloadTick, setReloadTick] = useState(0)
  const [tab, setTab] = useState<UserTab>('overview')

  const [rates, setRates] = useState<UserPublicRateItem[]>([])
  const [ratesStatus, setRatesStatus] = useState('')
  const [visibleRates, setVisibleRates] = useState(12)
  const [favs, setFavs] = useState<UserFavouritesPublic | null>(null)
  const [history, setHistory] = useState<UserPublicHistoryItem[]>([])
  const [subLoading, setSubLoading] = useState(false)

  useEffect(() => {
    const controller = new AbortController()
    setLoading(true)
    setError(null)
    setTab('overview')
    setRates([])
    setRatesStatus('')
    setFavs(null)
    setHistory([])

    fetchUserDetails(userId, controller.signal)
      .then((res) => setData(res))
      .catch((err) => {
        if (!controller.signal.aborted) {
          setError(err?.message || 'Не удалось загрузить профиль пользователя')
        }
      })
      .finally(() => {
        if (!controller.signal.aborted) setLoading(false)
      })
    return () => controller.abort()
  }, [userId, reloadTick])

  useEffect(() => {
    if (tab === 'overview') return
    const controller = new AbortController()
    setSubLoading(true)

    if (tab === 'anime' || tab === 'manga') {
      setVisibleRates(12)
      fetchUserRatesPublic(userId, tab, ratesStatus, controller.signal)
        .then((res) => setRates(res))
        .catch(() => {
          if (!controller.signal.aborted) setRates([])
        })
        .finally(() => {
          if (!controller.signal.aborted) setSubLoading(false)
        })
    } else if (tab === 'favourites') {
      fetchUserFavouritesPublic(userId, controller.signal)
        .then((res) => setFavs(res))
        .catch(() => {
          if (!controller.signal.aborted) {
            setFavs({ animes: [], mangas: [], characters: [], people: [] })
          }
        })
        .finally(() => {
          if (!controller.signal.aborted) setSubLoading(false)
        })
    } else if (tab === 'history') {
      fetchUserHistoryPublic(userId, controller.signal)
        .then((res) => setHistory(res))
        .catch(() => {
          if (!controller.signal.aborted) setHistory([])
        })
        .finally(() => {
          if (!controller.signal.aborted) setSubLoading(false)
        })
    }

    return () => controller.abort()
  }, [userId, tab, ratesStatus])

  const displayName = data?.nickname || data?.name || 'Пользователь'
  const subtitleParts = [
    data?.last_online ||
      (data?.last_online_at ? `Визит: ${data.last_online_at}` : ''),
    data?.sex && data.sex !== '—' ? data.sex : '',
    data?.age && data.age !== '—' ? `${data.age} лет` : '',
  ].filter(Boolean)

  const sidebarNode = data ? (
    <>
      <div className="mx-entity-poster-card is-square">
        <img src={data.image || AVATAR_PLACEHOLDER} alt={displayName} />
      </div>

      <div className="mx-entity-sidebar-card">
        <div className="mx-entity-section-label">
          <i className="ti ti-user-circle" />
          <span>Профиль</span>
        </div>
        <div className="mx-entity-facts">
          <div className="mx-entity-meta-line">
            <span className="mx-entity-meta-label">ID</span>
            <span>{data.id}</span>
          </div>
          <div className="mx-entity-meta-line">
            <span className="mx-entity-meta-label">Аниме в списке</span>
            <span>{data.total_anime}</span>
          </div>
          <div className="mx-entity-meta-line">
            <span className="mx-entity-meta-label">Манги в списке</span>
            <span>{data.total_manga}</span>
          </div>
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
      </div>
    </>
  ) : undefined

  return (
    <EntityModalShell
      title={displayName}
      subtitle={subtitleParts.join(' · ')}
      badge="Пользователь"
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
        <>
          <div className="mx-entity-tabs">
            <button
              type="button"
              className={`mx-entity-tab ${tab === 'overview' ? 'is-active' : ''}`}
              onClick={() => setTab('overview')}
            >
              <i className="ti ti-user" />
              <span>Обзор</span>
            </button>
            <button
              type="button"
              className={`mx-entity-tab ${tab === 'anime' ? 'is-active' : ''}`}
              onClick={() => {
                setRatesStatus('')
                setTab('anime')
              }}
            >
              <i className="ti ti-movie" />
              <span>Аниме</span>
              <span className="mx-entity-tab-count">{data.total_anime}</span>
            </button>
            <button
              type="button"
              className={`mx-entity-tab ${tab === 'manga' ? 'is-active' : ''}`}
              onClick={() => {
                setRatesStatus('')
                setTab('manga')
              }}
            >
              <i className="ti ti-book-2" />
              <span>Манга</span>
              <span className="mx-entity-tab-count">{data.total_manga}</span>
            </button>
            <button
              type="button"
              className={`mx-entity-tab ${tab === 'favourites' ? 'is-active' : ''}`}
              onClick={() => setTab('favourites')}
            >
              <i className="ti ti-heart" />
              <span>Избранное</span>
            </button>
            <button
              type="button"
              className={`mx-entity-tab ${tab === 'history' ? 'is-active' : ''}`}
              onClick={() => setTab('history')}
            >
              <i className="ti ti-history" />
              <span>История</span>
            </button>
          </div>

          {tab === 'overview' && (
            <>
              <section className="mx-entity-card">
                <div className="mx-entity-section-label">
                  <i className="ti ti-chart-bar" />
                  <span>Статистика списков</span>
                </div>
                <div className="mx-user-stats-grid">
                  <StatBar
                    label="Аниме"
                    total={data.total_anime}
                    segments={[
                      {
                        key: 'completed',
                        name: 'Просмотрено',
                        value: data.completed_anime,
                        color: 'var(--success)',
                      },
                      {
                        key: 'watching',
                        name: 'Смотрит',
                        value: data.watching_anime,
                        color: 'var(--info)',
                      },
                      {
                        key: 'planned',
                        name: 'В планах',
                        value: data.planned_anime,
                        color: 'var(--accent)',
                      },
                      {
                        key: 'on_hold',
                        name: 'Отложено',
                        value: data.on_hold_anime,
                        color: '#eab308',
                      },
                      {
                        key: 'dropped',
                        name: 'Брошено',
                        value: data.dropped_anime,
                        color: 'var(--danger)',
                      },
                    ]}
                  />
                  <StatBar
                    label="Манга"
                    total={data.total_manga}
                    segments={[
                      {
                        key: 'completed',
                        name: 'Прочитано',
                        value: data.completed_manga,
                        color: 'var(--success)',
                      },
                      {
                        key: 'reading',
                        name: 'Читает',
                        value: data.reading_manga,
                        color: 'var(--info)',
                      },
                      {
                        key: 'planned',
                        name: 'В планах',
                        value: data.planned_manga,
                        color: 'var(--accent)',
                      },
                      {
                        key: 'on_hold',
                        name: 'Отложено',
                        value: data.on_hold_manga,
                        color: '#eab308',
                      },
                      {
                        key: 'dropped',
                        name: 'Брошено',
                        value: data.dropped_manga,
                        color: 'var(--danger)',
                      },
                    ]}
                  />
                </div>
              </section>

              <section className="mx-entity-card">
                <div className="mx-entity-section-label">
                  <i className="ti ti-info-circle" />
                  <span>О себе</span>
                </div>
                <RichHtmlContent
                  html={data.about_html || data.about}
                  emptyText="Информация о себе не заполнена."
                />
              </section>
            </>
          )}

          {(tab === 'anime' || tab === 'manga') && (
            <section className="mx-entity-card">
              <div className="mx-entity-tabs">
                {[
                  { id: '', label: 'Все' },
                  {
                    id: 'watching',
                    label: tab === 'anime' ? 'Смотрит' : 'Читает',
                  },
                  {
                    id: 'completed',
                    label: tab === 'anime' ? 'Просмотрено' : 'Прочитано',
                  },
                  { id: 'planned', label: 'В планах' },
                  { id: 'on_hold', label: 'Отложено' },
                  { id: 'dropped', label: 'Брошено' },
                ].map((st) => (
                  <button
                    key={st.id || 'all'}
                    type="button"
                    className={`mx-entity-tab ${ratesStatus === st.id ? 'is-active' : ''}`}
                    onClick={() => setRatesStatus(st.id)}
                  >
                    {st.label}
                  </button>
                ))}
              </div>

              {subLoading ? (
                <div className="mx-entity-loading">
                  <div className="mx-entity-spinner" />
                </div>
              ) : rates.length === 0 ? (
                <p className="mx-rich-empty">
                  Список пуст или скрыт настройками приватности.
                </p>
              ) : (
                <>
                  <div className="mx-entity-media-grid">
                    {rates.slice(0, visibleRates).map((r) => (
                      <button
                        key={r.id}
                        type="button"
                        className="mx-entity-media-card"
                        onClick={() =>
                          r.media_type === 'anime'
                            ? openAnime(r.target_id)
                            : openManga(r.target_id)
                        }
                      >
                        <SafeImage
                          src={r.image || ''}
                          fallbackSrc={`/api/poster_fallback/${r.media_type === 'manga' ? 'manga' : 'anime'}/${r.target_id}`}
                          alt={r.name}
                          className="mx-entity-media-thumb"
                        />
                        <div className="mx-entity-media-info">
                          <div className="mx-entity-media-title">{r.name}</div>
                          <div className="mx-entity-media-sub">
                            <span>{STATUS_LABELS[r.status] || r.status}</span>
                            {r.score > 0 && (
                              <span className="mx-entity-score">
                                <i className="ti ti-star-filled" />
                                {r.score}
                              </span>
                            )}
                          </div>
                          <span className="mx-entity-role-pill">
                            {tab === 'anime'
                              ? `${r.episodes} / ${r.total || '?'} эп.`
                              : `${r.chapters} / ${r.total || '?'} гл.`}
                          </span>
                        </div>
                      </button>
                    ))}
                  </div>
                  {rates.length > visibleRates && (
                    <button
                      type="button"
                      className="mx-entity-retry-btn"
                      onClick={() => setVisibleRates((c) => c + 18)}
                    >
                      Показать ещё (осталось {rates.length - visibleRates})
                    </button>
                  )}
                </>
              )}
            </section>
          )}

          {tab === 'favourites' && (
            <section className="mx-entity-card">
              {subLoading || !favs ? (
                <div className="mx-entity-loading">
                  <div className="mx-entity-spinner" />
                </div>
              ) : favs.animes.length === 0 &&
                favs.mangas.length === 0 &&
                favs.characters.length === 0 &&
                favs.people.length === 0 ? (
                <p className="mx-rich-empty">Избранное пусто.</p>
              ) : (
                <>
                  {favs.animes.length > 0 && (
                    <div className="mx-entity-section">
                      <div className="mx-entity-section-label">
                        <i className="ti ti-movie" />
                        <span>Аниме ({favs.animes.length})</span>
                      </div>
                      <div className="mx-entity-people-strip">
                        {favs.animes.map((a) => (
                          <button
                            key={a.id}
                            type="button"
                            className="mx-entity-person-chip"
                            onClick={() => openAnime(a.id)}
                          >
                            <SafeImage
                              src={a.image || ''}
                              fallbackSrc={`/api/poster_fallback/anime/${a.id}`}
                              alt={a.name}
                              className="mx-entity-person-avatar"
                            />
                            <span className="mx-entity-person-name">
                              {a.name}
                            </span>
                          </button>
                        ))}
                      </div>
                    </div>
                  )}

                  {favs.mangas.length > 0 && (
                    <div className="mx-entity-section">
                      <div className="mx-entity-section-label">
                        <i className="ti ti-book-2" />
                        <span>Манга ({favs.mangas.length})</span>
                      </div>
                      <div className="mx-entity-people-strip">
                        {favs.mangas.map((m) => (
                          <button
                            key={m.id}
                            type="button"
                            className="mx-entity-person-chip"
                            onClick={() => openManga(m.id)}
                          >
                            <SafeImage
                              src={m.image || ''}
                              fallbackSrc={`/api/poster_fallback/manga/${m.id}`}
                              alt={m.name}
                              className="mx-entity-person-avatar"
                            />
                            <span className="mx-entity-person-name">
                              {m.name}
                            </span>
                          </button>
                        ))}
                      </div>
                    </div>
                  )}

                  {favs.characters.length > 0 && (
                    <div className="mx-entity-section">
                      <div className="mx-entity-section-label">
                        <i className="ti ti-sparkles" />
                        <span>Персонажи ({favs.characters.length})</span>
                      </div>
                      <div className="mx-entity-people-strip">
                        {favs.characters.map((c) => (
                          <button
                            key={c.id}
                            type="button"
                            className="mx-entity-person-chip"
                            onMouseEnter={(e) => {
                              personHover.closeNow()
                              charHover.triggerEnter(
                                { id: c.id, name: c.name, image: c.image },
                                e.currentTarget
                              )
                            }}
                            onMouseLeave={charHover.scheduleClose}
                            onClick={() => {
                              charHover.closeNow()
                              openCharacter(c.id)
                            }}
                          >
                            <SafeImage
                              src={c.image || ''}
                              fallbackSrc={`/api/poster_fallback/character/${c.id}`}
                              alt={c.name}
                              className="mx-entity-person-avatar"
                            />
                            <span className="mx-entity-person-name">
                              {c.name}
                            </span>
                          </button>
                        ))}
                      </div>
                    </div>
                  )}

                  {favs.people.length > 0 && (
                    <div className="mx-entity-section">
                      <div className="mx-entity-section-label">
                        <i className="ti ti-microphone" />
                        <span>Сэйю и авторы ({favs.people.length})</span>
                      </div>
                      <div className="mx-entity-people-strip">
                        {favs.people.map((p) => (
                          <button
                            key={p.id}
                            type="button"
                            className="mx-entity-person-chip"
                            onMouseEnter={(e) => {
                              charHover.closeNow()
                              personHover.triggerEnter(
                                { id: p.id, name: p.name, image: p.image },
                                e.currentTarget
                              )
                            }}
                            onMouseLeave={personHover.scheduleClose}
                            onClick={() => {
                              personHover.closeNow()
                              openPerson(p.id)
                            }}
                          >
                            <SafeImage
                              src={p.image || ''}
                              fallbackSrc={`/api/poster_fallback/person/${p.id}`}
                              alt={p.name}
                              className="mx-entity-person-avatar"
                            />
                            <span className="mx-entity-person-name">
                              {p.name}
                            </span>
                          </button>
                        ))}
                      </div>
                    </div>
                  )}
                </>
              )}
            </section>
          )}

          {tab === 'history' && (
            <section className="mx-entity-card">
              {subLoading ? (
                <div className="mx-entity-loading">
                  <div className="mx-entity-spinner" />
                </div>
              ) : history.length === 0 ? (
                <p className="mx-rich-empty">История активности пуста.</p>
              ) : (
                <div className="mx-user-history-list">
                  {history.map((h) => (
                    <div key={h.id} className="mx-user-history-row">
                      <span className="mx-user-history-date">
                        {h.created_at}
                      </span>
                      <div className="mx-user-history-body">
                        {h.target_id && h.target_name && (
                          <button
                            type="button"
                            className="mx-user-history-link"
                            onClick={() =>
                              h.target_type === 'manga'
                                ? openManga(h.target_id!)
                                : openAnime(h.target_id!)
                            }
                          >
                            {h.target_name}
                          </button>
                        )}
                        <RichHtmlContent
                          html={h.description}
                          className="mx-rich-html mx-user-history-desc"
                          emptyText=""
                        />
                      </div>
                    </div>
                  ))}
                </div>
              )}
            </section>
          )}
        </>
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
      {personHover.active && (
        <PersonHoverTooltip
          person={personHover.active.item}
          anchorRect={personHover.active.rect}
          onMouseEnter={personHover.cancelClose}
          onMouseLeave={personHover.scheduleClose}
          onClose={personHover.closeNow}
        />
      )}
    </EntityModalShell>
  )
}
