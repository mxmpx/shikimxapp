import React, { useEffect, useState } from 'react'
import { CharacterDetails, fetchCharacterDetails } from '../../api/entities'
import { useEntityModal } from '../../context/ModalStackContext'
import { formatCharacterRole } from '../../utils/formatters'
import { SafeImage } from '../SafeImage'
import { EntityModalShell } from './EntityModalShell'
import { RichHtmlContent } from './RichHtmlContent'

interface CharacterModalProps {
  characterId: number
}

type CharTab = 'animes' | 'mangas'

export function CharacterModal({ characterId }: CharacterModalProps) {
  const { canGoBack, goBack, closeAll, openAnime, openManga, openPerson } =
    useEntityModal()
  const [data, setData] = useState<CharacterDetails | null>(null)
  const [loading, setLoading] = useState(true)
  const [error, setError] = useState<string | null>(null)
  const [reloadTick, setReloadTick] = useState(0)
  const [tab, setTab] = useState<CharTab>('animes')
  const [visibleCount, setVisibleCount] = useState(12)

  useEffect(() => {
    const controller = new AbortController()
    setLoading(true)
    setError(null)
    setVisibleCount(12)
    fetchCharacterDetails(characterId, controller.signal)
      .then((res) => {
        setData(res)
        if (res.animes.length === 0 && res.mangas.length > 0) {
          setTab('mangas')
        } else {
          setTab('animes')
        }
      })
      .catch((err) => {
        if (!controller.signal.aborted) {
          setError(err?.message || 'Не удалось загрузить данные о персонаже')
        }
      })
      .finally(() => {
        if (!controller.signal.aborted) setLoading(false)
      })
    return () => controller.abort()
  }, [characterId, reloadTick])

  const displayName = data?.russian || data?.name || 'Персонаж'
  const subtitleParts = [
    data?.name && data.name !== data.russian ? data.name : '',
    data?.japanese || '',
  ].filter(Boolean)

  const mediaList = tab === 'animes' ? data?.animes || [] : data?.mangas || []

  const sidebarNode = data ? (
    <>
      <div className="mx-entity-poster-card">
        <SafeImage
          src={data.image || ''}
          fallbackSrc={`/api/poster_fallback/character/${data.id}`}
          alt={displayName}
          style={{ width: '100%', height: '100%', objectFit: 'cover' }}
        />
      </div>

      <div className="mx-entity-sidebar-card">
        <div className="mx-entity-section-label">
          <i className="ti ti-info-circle" />
          <span>Сводка</span>
        </div>
        <div className="mx-entity-facts">
          <div className="mx-entity-meta-line">
            <span className="mx-entity-meta-label">Аниме</span>
            <span>{data.animes.length}</span>
          </div>
          <div className="mx-entity-meta-line">
            <span className="mx-entity-meta-label">Манга и ранобэ</span>
            <span>{data.mangas.length}</span>
          </div>
          <div className="mx-entity-meta-line">
            <span className="mx-entity-meta-label">Сэйю</span>
            <span>{data.seyu.length}</span>
          </div>
          {data.altname && (
            <div className="mx-entity-meta-line">
              <span className="mx-entity-meta-label">Псевдоним</span>
              <span>{data.altname}</span>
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
      badge="Персонаж"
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
          <section className="mx-entity-card">
            <div className="mx-entity-section-label">
              <i className="ti ti-file-description" />
              <span>Описание</span>
            </div>
            <RichHtmlContent
              html={data.description}
              emptyText="Описание персонажа пока отсутствует."
            />
          </section>

          {data.seyu.length > 0 && (
            <section className="mx-entity-card">
              <div className="mx-entity-section-label">
                <i className="ti ti-microphone" />
                <span>Сэйю ({data.seyu.length})</span>
              </div>
              <div className="mx-entity-people-strip">
                {data.seyu.map((s) => (
                  <button
                    key={s.id}
                    type="button"
                    className="mx-entity-person-chip"
                    onClick={() => openPerson(s.id)}
                  >
                    <SafeImage
                      src={s.image || ''}
                      fallbackSrc={`/api/poster_fallback/person/${s.id}`}
                      alt={s.name}
                      className="mx-entity-person-avatar"
                    />
                    <div className="mx-entity-person-meta">
                      <span className="mx-entity-person-name">{s.name}</span>
                      {s.original_name && s.original_name !== s.name && (
                        <span className="mx-entity-person-sub">
                          {s.original_name}
                        </span>
                      )}
                    </div>
                  </button>
                ))}
              </div>
            </section>
          )}

          {(data.animes.length > 0 || data.mangas.length > 0) && (
            <section className="mx-entity-card">
              <div className="mx-entity-tabs">
                <button
                  type="button"
                  className={`mx-entity-tab ${tab === 'animes' ? 'is-active' : ''}`}
                  onClick={() => setTab('animes')}
                >
                  <i className="ti ti-movie" />
                  <span>Аниме</span>
                  <span className="mx-entity-tab-count">
                    {data.animes.length}
                  </span>
                </button>
                <button
                  type="button"
                  className={`mx-entity-tab ${tab === 'mangas' ? 'is-active' : ''}`}
                  onClick={() => setTab('mangas')}
                >
                  <i className="ti ti-book-2" />
                  <span>Манга и ранобэ</span>
                  <span className="mx-entity-tab-count">
                    {data.mangas.length}
                  </span>
                </button>
              </div>

              {mediaList.length === 0 ? (
                <p className="mx-rich-empty">Нет записей в этой категории.</p>
              ) : (
                <>
                  <div className="mx-entity-media-grid">
                    {mediaList.slice(0, visibleCount).map((item) => {
                      const roleText = item.role
                        ? formatCharacterRole(item.role)
                        : ''
                      return (
                        <button
                          key={`${tab}-${item.id}`}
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
                              {item.score && Number(item.score) > 0 && (
                                <span className="mx-entity-score">
                                  <i className="ti ti-star-filled" />
                                  {item.score}
                                </span>
                              )}
                            </div>
                            {roleText && (
                              <span className="mx-entity-role-pill">
                                {roleText}
                              </span>
                            )}
                          </div>
                        </button>
                      )
                    })}
                  </div>
                  {mediaList.length > visibleCount && (
                    <button
                      type="button"
                      className="mx-entity-retry-btn"
                      onClick={() => setVisibleCount((c) => c + 18)}
                    >
                      Показать ещё (осталось {mediaList.length - visibleCount})
                    </button>
                  )}
                </>
              )}
            </section>
          )}
        </>
      )}
    </EntityModalShell>
  )
}
