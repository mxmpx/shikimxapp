import React, { useEffect, useState } from 'react'
import {
  ClubDetails,
  TopicCommentItem,
  fetchClubModalDetails,
  fetchTopicComments,
} from '../../api/entities'
import { useEntityModal } from '../../context/ModalStackContext'
import {
  AVATAR_PLACEHOLDER,
  POSTER_PLACEHOLDER,
} from '../../utils/placeholders'
import { SafeImage } from '../SafeImage'
import {
  CharacterHoverItem,
  CharacterHoverTooltip,
  useHoverPopover,
} from '../EntityHoverTooltips'
import { EntityModalShell } from './EntityModalShell'
import { RichHtmlContent } from './RichHtmlContent'

interface ClubModalProps {
  clubId: number
}

type ClubTab =
  'overview' | 'animes' | 'mangas' | 'characters' | 'images' | 'members'

export function ClubModal({ clubId }: ClubModalProps) {
  const {
    canGoBack,
    goBack,
    closeAll,
    openAnime,
    openManga,
    openCharacter,
    openUser,
  } = useEntityModal()
  const charHover = useHoverPopover<CharacterHoverItem>()

  const [data, setData] = useState<ClubDetails | null>(null)
  const [loading, setLoading] = useState(true)
  const [error, setError] = useState<string | null>(null)
  const [reloadTick, setReloadTick] = useState(0)
  const [tab, setTab] = useState<ClubTab>('overview')
  const [visibleCount, setVisibleCount] = useState(18)

  // Club comments (via club's topic_id)
  const [comments, setComments] = useState<TopicCommentItem[]>([])
  const [commentsPage, setCommentsPage] = useState(1)
  const [commentsLoading, setCommentsLoading] = useState(false)
  const [hasMoreComments, setHasMoreComments] = useState(false)

  useEffect(() => {
    const controller = new AbortController()
    setLoading(true)
    setError(null)
    setTab('overview')
    setVisibleCount(18)
    setComments([])
    setCommentsPage(1)
    setHasMoreComments(false)

    fetchClubModalDetails(clubId, controller.signal)
      .then((res) => {
        setData(res)
        if (res.topic_id) {
          setCommentsLoading(true)
          fetchTopicComments(res.topic_id, 1, 15, controller.signal)
            .then((list) => {
              setComments(list)
              setHasMoreComments(list.length >= 15)
            })
            .catch(() => {
              if (!controller.signal.aborted) setComments([])
            })
            .finally(() => {
              if (!controller.signal.aborted) setCommentsLoading(false)
            })
        }
      })
      .catch((err) => {
        if (!controller.signal.aborted) {
          setError(err?.message || 'Не удалось загрузить данные клуба')
        }
      })
      .finally(() => {
        if (!controller.signal.aborted) setLoading(false)
      })
    return () => controller.abort()
  }, [clubId, reloadTick])

  const loadMoreComments = async () => {
    if (!data?.topic_id || commentsLoading || !hasMoreComments) return
    const nextPage = commentsPage + 1
    setCommentsLoading(true)
    try {
      const more = await fetchTopicComments(data.topic_id, nextPage, 15)
      setComments((prev) => {
        const seen = new Set(prev.map((c) => c.id))
        return [...prev, ...more.filter((c) => !seen.has(c.id))]
      })
      setCommentsPage(nextPage)
      setHasMoreComments(more.length >= 15)
    } catch {
      setHasMoreComments(false)
    } finally {
      setCommentsLoading(false)
    }
  }

  const animes = data?.animes || []
  const mangas = data?.mangas || []
  const characters = data?.characters || []
  const images = data?.images || []
  const members = data?.members || []

  const subtitleParts = [
    data ? `Участников: ${data.members_count}` : '',
    data?.is_private ? 'Закрытый клуб' : 'Открытый клуб',
    data?.is_censored ? '18+' : '',
  ].filter(Boolean)

  const sidebarNode = data ? (
    <>
      <div className="mx-entity-poster-card is-square">
        <img src={data.image || POSTER_PLACEHOLDER} alt={data.name} />
      </div>

      <div className="mx-entity-sidebar-card">
        <div className="mx-entity-section-label">
          <i className="ti ti-circles-relation" />
          <span>О клубе</span>
        </div>
        <div className="mx-entity-facts">
          <div className="mx-entity-meta-line">
            <span className="mx-entity-meta-label">Участники</span>
            <span>{data.members_count}</span>
          </div>
          <div className="mx-entity-meta-line">
            <span className="mx-entity-meta-label">Аниме</span>
            <span>{data.animes_count ?? animes.length}</span>
          </div>
          <div className="mx-entity-meta-line">
            <span className="mx-entity-meta-label">Манга</span>
            <span>{data.mangas_count ?? mangas.length}</span>
          </div>
          <div className="mx-entity-meta-line">
            <span className="mx-entity-meta-label">Персонажи</span>
            <span>{data.characters_count ?? characters.length}</span>
          </div>
          <div className="mx-entity-meta-line">
            <span className="mx-entity-meta-label">Картинки</span>
            <span>{data.images_count ?? images.length}</span>
          </div>
          <div className="mx-entity-meta-line">
            <span className="mx-entity-meta-label">Доступ</span>
            <span>{data.is_private ? 'По приглашению' : 'Открытый'}</span>
          </div>
        </div>
      </div>

      {members.length > 0 && (
        <div className="mx-entity-sidebar-card">
          <div className="mx-entity-section-label">
            <i className="ti ti-users" />
            <span>Участники ({data.members_count})</span>
          </div>
          <div className="mx-club-avatar-grid">
            {members.slice(0, 12).map((m) => (
              <button
                key={m.id}
                type="button"
                className="mx-club-mini-avatar"
                title={m.nickname}
                onClick={() => openUser(m.id)}
              >
                <img
                  src={m.avatar || AVATAR_PLACEHOLDER}
                  alt={m.nickname}
                  loading="lazy"
                />
              </button>
            ))}
          </div>
        </div>
      )}
    </>
  ) : undefined

  return (
    <EntityModalShell
      title={data?.name || 'Клуб'}
      subtitle={subtitleParts.join(' · ')}
      badge="Клуб"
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
              <i className="ti ti-layout-grid" />
              <span>Обзор</span>
            </button>
            <button
              type="button"
              className={`mx-entity-tab ${tab === 'animes' ? 'is-active' : ''}`}
              onClick={() => {
                setTab('animes')
                setVisibleCount(18)
              }}
            >
              <i className="ti ti-movie" />
              <span>Аниме</span>
              <span className="mx-entity-tab-count">{animes.length}</span>
            </button>
            <button
              type="button"
              className={`mx-entity-tab ${tab === 'mangas' ? 'is-active' : ''}`}
              onClick={() => {
                setTab('mangas')
                setVisibleCount(18)
              }}
            >
              <i className="ti ti-book-2" />
              <span>Манга</span>
              <span className="mx-entity-tab-count">{mangas.length}</span>
            </button>
            <button
              type="button"
              className={`mx-entity-tab ${tab === 'characters' ? 'is-active' : ''}`}
              onClick={() => {
                setTab('characters')
                setVisibleCount(24)
              }}
            >
              <i className="ti ti-sparkles" />
              <span>Персонажи</span>
              <span className="mx-entity-tab-count">{characters.length}</span>
            </button>
            {images.length > 0 && (
              <button
                type="button"
                className={`mx-entity-tab ${tab === 'images' ? 'is-active' : ''}`}
                onClick={() => {
                  setTab('images')
                  setVisibleCount(24)
                }}
              >
                <i className="ti ti-photo" />
                <span>Галерея</span>
                <span className="mx-entity-tab-count">{images.length}</span>
              </button>
            )}
            <button
              type="button"
              className={`mx-entity-tab ${tab === 'members' ? 'is-active' : ''}`}
              onClick={() => {
                setTab('members')
                setVisibleCount(30)
              }}
            >
              <i className="ti ti-users" />
              <span>Участники</span>
              <span className="mx-entity-tab-count">{members.length}</span>
            </button>
          </div>

          {tab === 'overview' && (
            <>
              <section className="mx-entity-card">
                <div className="mx-entity-section-label">
                  <i className="ti ti-file-description" />
                  <span>Описание</span>
                </div>
                <RichHtmlContent
                  html={data.description}
                  emptyText="Описание клуба отсутствует."
                />
              </section>

              {images.length > 0 && (
                <section className="mx-entity-card">
                  <div className="mx-entity-tabs-bar">
                    <div className="mx-entity-section-label">
                      <i className="ti ti-photo" />
                      <span>Галерея клуба ({images.length})</span>
                    </div>
                    {images.length > 8 && (
                      <button
                        type="button"
                        className="mx-entity-shiki-link"
                        onClick={() => setTab('images')}
                      >
                        Все картинки ({images.length})
                      </button>
                    )}
                  </div>
                  <div className="mx-club-gallery-grid">
                    {images.slice(0, 8).map((img) => (
                      <div
                        key={img.id}
                        className="mx-entity-poster-card mx-club-gallery-item"
                      >
                        <img
                          src={img.original_url || img.preview_url}
                          alt={data.name}
                          loading="lazy"
                        />
                      </div>
                    ))}
                  </div>
                </section>
              )}

              {(animes.length > 0 || mangas.length > 0) && (
                <section className="mx-entity-card">
                  <div className="mx-entity-tabs-bar">
                    <div className="mx-entity-section-label">
                      <i className="ti ti-movie" />
                      <span>
                        Аниме и манга клуба ({animes.length + mangas.length})
                      </span>
                    </div>
                    <button
                      type="button"
                      className="mx-entity-shiki-link"
                      onClick={() =>
                        setTab(animes.length > 0 ? 'animes' : 'mangas')
                      }
                    >
                      Смотреть все
                    </button>
                  </div>
                  <div className="mx-entity-media-grid">
                    {animes.slice(0, 6).map((a) => (
                      <button
                        key={`a-${a.id}`}
                        type="button"
                        className="mx-entity-media-card"
                        onClick={() => openAnime(a.id)}
                      >
                        <SafeImage
                          src={a.image || ''}
                          fallbackSrc={`/api/poster_fallback/anime/${a.id}`}
                          alt={a.name}
                          className="mx-entity-media-thumb"
                        />
                        <div className="mx-entity-media-info">
                          <div className="mx-entity-media-title">{a.name}</div>
                          <div className="mx-entity-media-sub">
                            {a.kind && <span>{a.kind}</span>}
                            {a.score && (
                              <span className="mx-entity-score">
                                <i className="ti ti-star-filled" />
                                {a.score}
                              </span>
                            )}
                          </div>
                        </div>
                      </button>
                    ))}
                    {mangas.slice(0, 6).map((m) => (
                      <button
                        key={`m-${m.id}`}
                        type="button"
                        className="mx-entity-media-card"
                        onClick={() => openManga(m.id)}
                      >
                        <SafeImage
                          src={m.image || ''}
                          fallbackSrc={`/api/poster_fallback/manga/${m.id}`}
                          alt={m.name}
                          className="mx-entity-media-thumb"
                        />
                        <div className="mx-entity-media-info">
                          <div className="mx-entity-media-title">{m.name}</div>
                          <div className="mx-entity-media-sub">
                            {m.kind && <span>{m.kind}</span>}
                            {m.score && (
                              <span className="mx-entity-score">
                                <i className="ti ti-star-filled" />
                                {m.score}
                              </span>
                            )}
                          </div>
                        </div>
                      </button>
                    ))}
                  </div>
                </section>
              )}

              {data.topic_id && (
                <section className="mx-entity-card">
                  <div className="mx-entity-section-label">
                    <i className="ti ti-messages" />
                    <span>Комментарии клуба</span>
                  </div>
                  {commentsLoading && comments.length === 0 ? (
                    <div className="mx-entity-loading">
                      <div className="mx-entity-spinner" />
                    </div>
                  ) : comments.length === 0 ? (
                    <p className="mx-rich-empty">Комментариев пока нет.</p>
                  ) : (
                    <div className="mx-topic-comments-list">
                      {comments.map((c) => (
                        <div key={c.id} className="mx-topic-comment">
                          <div className="mx-topic-comment-head">
                            {c.user ? (
                              <button
                                type="button"
                                className="mx-topic-comment-author"
                                onClick={() => openUser(c.user!.id)}
                              >
                                <img
                                  src={c.user.avatar || AVATAR_PLACEHOLDER}
                                  alt={c.user.nickname}
                                  className="mx-topic-comment-avatar"
                                />
                                <span>{c.user.nickname}</span>
                              </button>
                            ) : (
                              <span className="mx-topic-comment-author">
                                Пользователь
                              </span>
                            )}
                            <span className="mx-user-history-date">
                              {c.created_at}
                            </span>
                          </div>
                          <RichHtmlContent
                            html={c.body_html}
                            className="mx-rich-html mx-topic-comment-body"
                            emptyText=""
                          />
                        </div>
                      ))}
                      {hasMoreComments && (
                        <button
                          type="button"
                          className="mx-entity-retry-btn"
                          disabled={commentsLoading}
                          onClick={loadMoreComments}
                        >
                          {commentsLoading
                            ? 'Загрузка…'
                            : 'Показать ещё комментарии'}
                        </button>
                      )}
                    </div>
                  )}
                </section>
              )}
            </>
          )}

          {(tab === 'animes' || tab === 'mangas') && (
            <section className="mx-entity-card">
              {(tab === 'animes' ? animes : mangas).length === 0 ? (
                <p className="mx-rich-empty">Список пуст.</p>
              ) : (
                <>
                  <div className="mx-entity-media-grid">
                    {(tab === 'animes' ? animes : mangas)
                      .slice(0, visibleCount)
                      .map((item) => (
                        <button
                          key={item.id}
                          type="button"
                          className="mx-entity-media-card"
                          onClick={() =>
                            tab === 'animes'
                              ? openAnime(item.id)
                              : openManga(item.id)
                          }
                        >
                          <SafeImage
                            src={item.image || ''}
                            fallbackSrc={`/api/poster_fallback/${tab === 'animes' ? 'anime' : 'manga'}/${item.id}`}
                            alt={item.name}
                            className="mx-entity-media-thumb"
                          />
                          <div className="mx-entity-media-info">
                            <div className="mx-entity-media-title">
                              {item.name}
                            </div>
                            <div className="mx-entity-media-sub">
                              {item.kind && <span>{item.kind}</span>}
                              {item.score && (
                                <span className="mx-entity-score">
                                  <i className="ti ti-star-filled" />
                                  {item.score}
                                </span>
                              )}
                            </div>
                          </div>
                        </button>
                      ))}
                  </div>
                  {(tab === 'animes' ? animes : mangas).length >
                    visibleCount && (
                    <button
                      type="button"
                      className="mx-entity-retry-btn"
                      onClick={() => setVisibleCount((c) => c + 18)}
                    >
                      Показать ещё (осталось{' '}
                      {(tab === 'animes' ? animes : mangas).length -
                        visibleCount}
                      )
                    </button>
                  )}
                </>
              )}
            </section>
          )}

          {tab === 'characters' && (
            <section className="mx-entity-card">
              {characters.length === 0 ? (
                <p className="mx-rich-empty">Персонажи клуба не указаны.</p>
              ) : (
                <>
                  <div className="mx-entity-people-strip">
                    {characters.slice(0, visibleCount).map((c) => (
                      <button
                        key={c.id}
                        type="button"
                        className="mx-entity-person-chip"
                        onMouseEnter={(e) =>
                          charHover.triggerEnter(
                            { id: c.id, name: c.name, image: c.image },
                            e.currentTarget
                          )
                        }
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
                        <span className="mx-entity-person-name">{c.name}</span>
                      </button>
                    ))}
                  </div>
                  {characters.length > visibleCount && (
                    <button
                      type="button"
                      className="mx-entity-retry-btn"
                      onClick={() => setVisibleCount((c) => c + 24)}
                    >
                      Показать ещё (осталось {characters.length - visibleCount})
                    </button>
                  )}
                </>
              )}
            </section>
          )}

          {tab === 'images' && (
            <section className="mx-entity-card">
              <div className="mx-club-gallery-grid">
                {images.slice(0, visibleCount).map((img) => (
                  <div
                    key={img.id}
                    className="mx-entity-poster-card mx-club-gallery-item"
                  >
                    <img
                      src={img.original_url || img.preview_url}
                      alt={data.name}
                      loading="lazy"
                    />
                  </div>
                ))}
              </div>
              {images.length > visibleCount && (
                <button
                  type="button"
                  className="mx-entity-retry-btn"
                  onClick={() => setVisibleCount((c) => c + 24)}
                >
                  Показать ещё (осталось {images.length - visibleCount})
                </button>
              )}
            </section>
          )}

          {tab === 'members' && (
            <section className="mx-entity-card">
              {members.length === 0 ? (
                <p className="mx-rich-empty">Список участников недоступен.</p>
              ) : (
                <>
                  <div className="mx-entity-people-strip">
                    {members.slice(0, visibleCount).map((m) => (
                      <button
                        key={m.id}
                        type="button"
                        className="mx-entity-person-chip"
                        onClick={() => openUser(m.id)}
                      >
                        <img
                          src={m.avatar || AVATAR_PLACEHOLDER}
                          alt={m.nickname}
                          className="mx-entity-person-avatar"
                        />
                        <span className="mx-entity-person-name">
                          {m.nickname}
                        </span>
                      </button>
                    ))}
                  </div>
                  {members.length > visibleCount && (
                    <button
                      type="button"
                      className="mx-entity-retry-btn"
                      onClick={() => setVisibleCount((c) => c + 30)}
                    >
                      Показать ещё (осталось {members.length - visibleCount})
                    </button>
                  )}
                </>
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
    </EntityModalShell>
  )
}
