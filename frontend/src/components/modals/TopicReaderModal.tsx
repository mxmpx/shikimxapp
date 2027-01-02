import React, { useEffect, useMemo, useRef, useState } from 'react'
import {
  TopicCommentItem,
  TopicDetails,
  fetchTopicComments,
  fetchTopicDetails,
  postTopicComment,
} from '../../api/entities'
import { useEntityModal } from '../../context/ModalStackContext'
import { useToast } from '../../context/ToastContext'
import { SafeImage } from '../SafeImage'
import { AVATAR_PLACEHOLDER } from '../../utils/placeholders'
import { EntityModalShell } from './EntityModalShell'
import { RichHtmlContent } from './RichHtmlContent'

interface TopicReaderModalProps {
  topicId: number
  badgeLabel?: string
}

const LINKED_STATUS_MAP: Record<string, string> = {
  anons: 'Анонс',
  ongoing: 'Онгоинг',
  released: 'Вышло',
  paused: 'Приостановлено',
  discontinued: 'Прекращено',
}

const STATUS_STAT_COLORS: Record<string, string> = {
  Запланировано: 'var(--accent)',
  Смотрю: '#38bdf8',
  Читаю: '#38bdf8',
  Просмотрено: 'var(--success)',
  Прочитано: 'var(--success)',
  Отложено: 'var(--warning)',
  Брошено: 'var(--danger)',
}

const AUTO_STUB_RE =
  /^топик обсуждения (аниме|манги|ранобэ|персонажа|человека|клуба)\.?$/i

function isStubTopicBody(html: string): boolean {
  if (!html) return true
  if (typeof DOMParser !== 'undefined') {
    const doc = new DOMParser().parseFromString(html, 'text/html')
    if (doc.querySelector('img')) return false
    const plain = (doc.body.textContent || '')
      .replace(/\u00a0/g, ' ')
      .replace(/\s+/g, ' ')
      .trim()
    if (!plain) return true
    return AUTO_STUB_RE.test(plain)
  }
  const plain = html.replace(/\s+/g, ' ').trim()
  if (!plain) return true
  return AUTO_STUB_RE.test(plain)
}

function formatRelativeDate(raw: string): { label: string; title: string } {
  if (!raw) return { label: '', title: '' }
  const dateOnly = raw.slice(0, 10)
  const parsed = Date.parse(raw)
  if (Number.isNaN(parsed)) {
    return { label: dateOnly, title: raw }
  }
  const fullTitle = new Date(parsed).toLocaleString('ru-RU', {
    day: '2-digit',
    month: '2-digit',
    year: 'numeric',
    hour: '2-digit',
    minute: '2-digit',
  })
  // If backend gave only YYYY-MM-DD without time, show formatted date
  if (raw.length <= 10) {
    return { label: dateOnly, title: dateOnly }
  }
  const diffSec = Math.floor((Date.now() - parsed) / 1000)
  if (diffSec < 60) return { label: 'только что', title: fullTitle }
  const diffMin = Math.floor(diffSec / 60)
  if (diffMin < 60) return { label: `${diffMin} мин. назад`, title: fullTitle }
  const diffHours = Math.floor(diffMin / 60)
  if (diffHours < 24)
    return { label: `${diffHours} ч. назад`, title: fullTitle }
  const diffDays = Math.floor(diffHours / 24)
  if (diffDays < 30) return { label: `${diffDays} дн. назад`, title: fullTitle }
  return {
    label: new Date(parsed).toLocaleDateString('ru-RU', {
      day: '2-digit',
      month: 'short',
      year: 'numeric',
    }),
    title: fullTitle,
  }
}

export function TopicReaderModal({
  topicId,
  badgeLabel,
}: TopicReaderModalProps) {
  const {
    canGoBack,
    goBack,
    closeAll,
    openAnime,
    openManga,
    openUser,
    openTopic,
  } = useEntityModal()
  const { showToast } = useToast()

  const [data, setData] = useState<TopicDetails | null>(null)
  const [loading, setLoading] = useState(true)
  const [error, setError] = useState<string | null>(null)
  const [reloadTick, setReloadTick] = useState(0)

  const [comments, setComments] = useState<TopicCommentItem[]>([])
  const [commentsPage, setCommentsPage] = useState(1)
  const [commentsLoading, setCommentsLoading] = useState(false)
  const [hasMoreComments, setHasMoreComments] = useState(false)
  const [commentsSort, setCommentsSort] = useState<'desc' | 'asc'>('desc')
  const [commentText, setCommentText] = useState('')
  const [submittingComment, setSubmittingComment] = useState(false)
  const [commentError, setCommentError] = useState<string | null>(null)

  const composerInputRef = useRef<HTMLTextAreaElement | null>(null)

  useEffect(() => {
    const controller = new AbortController()
    setLoading(true)
    setError(null)
    setComments([])
    setCommentsPage(1)
    setHasMoreComments(false)
    setCommentsSort('desc')

    fetchTopicDetails(topicId, controller.signal)
      .then((res) => {
        setData(res)
        if (res.comments_count > 0) {
          setCommentsLoading(true)
          fetchTopicComments(topicId, 1, 20, controller.signal, 1)
            .then((list) => {
              setComments(list)
              setHasMoreComments(list.length >= 20)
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
          setError(err?.message || 'Не удалось загрузить публикацию')
        }
      })
      .finally(() => {
        if (!controller.signal.aborted) setLoading(false)
      })

    return () => controller.abort()
  }, [topicId, reloadTick])

  const handleSortChange = async (nextSort: 'desc' | 'asc') => {
    if (nextSort === commentsSort || commentsLoading) return
    setCommentsSort(nextSort)
    setCommentsPage(1)
    setCommentsLoading(true)
    try {
      const list = await fetchTopicComments(
        topicId,
        1,
        20,
        undefined,
        nextSort === 'desc' ? 1 : 0
      )
      setComments(list)
      setHasMoreComments(list.length >= 20)
    } catch {
      // keep previous list on failure
    } finally {
      setCommentsLoading(false)
    }
  }

  const loadMoreComments = async () => {
    if (commentsLoading || !hasMoreComments) return
    const nextPage = commentsPage + 1
    setCommentsLoading(true)
    try {
      const more = await fetchTopicComments(
        topicId,
        nextPage,
        20,
        undefined,
        commentsSort === 'desc' ? 1 : 0
      )
      setComments((prev) => {
        const seen = new Set(prev.map((c) => c.id))
        return [...prev, ...more.filter((c) => !seen.has(c.id))]
      })
      setCommentsPage(nextPage)
      setHasMoreComments(more.length >= 20)
    } catch {
      setHasMoreComments(false)
    } finally {
      setCommentsLoading(false)
    }
  }

  const handleSubmitComment = async (e: React.FormEvent) => {
    e.preventDefault()
    const trimmed = commentText.trim()
    if (!trimmed || submittingComment) return
    setSubmittingComment(true)
    setCommentError(null)
    try {
      const created = await postTopicComment(topicId, trimmed)
      setComments((prev) =>
        commentsSort === 'asc' ? [...prev, created] : [created, ...prev]
      )
      setData((prev) =>
        prev ? { ...prev, comments_count: prev.comments_count + 1 } : prev
      )
      setCommentText('')
      showToast('Комментарий опубликован', 'success')
    } catch (err: unknown) {
      const msg =
        err instanceof Error ? err.message : 'Не удалось отправить комментарий'
      setCommentError(msg)
    } finally {
      setSubmittingComment(false)
    }
  }

  const handleReplyTo = (nickname: string) => {
    const mention = `@${nickname}, `
    setCommentText((prev) =>
      prev.includes(mention)
        ? prev
        : prev.trim()
          ? `${prev.trimEnd()}\n${mention}`
          : mention
    )
    const input = composerInputRef.current
    if (input) {
      input.scrollIntoView({ behavior: 'smooth', block: 'center' })
      input.focus()
    }
  }

  const wrapTag = (tag: string) => {
    setCommentText((prev) => `${prev}[${tag}][/${tag}]`)
  }

  const badge = badgeLabel || data?.forum_name || 'Публикация'
  const topicDate = useMemo(() => {
    if (!data?.created_at) return ''
    const d = new Date(data.created_at)
    if (Number.isNaN(d.getTime())) return data.created_at.slice(0, 10)
    return d.toLocaleDateString('ru-RU', {
      day: 'numeric',
      month: 'short',
      year: 'numeric',
    })
  }, [data?.created_at])
  const subtitleParts = [
    data?.original_title || '',
    topicDate,
    data ? `Комментариев: ${data.comments_count}` : '',
  ].filter(Boolean)

  const hasEmbeddedCatalog = Boolean(
    data?.body_html && data.body_html.includes('b-catalog-entry-embedded')
  )

  const linkedImg =
    data?.linked?.image && !data.linked.image.includes('missing_')
      ? data.linked.image
      : ''
  const posterSrc = data?.cover_image || linkedImg
  const fallbackPoster = data?.linked?.id
    ? `/api/poster_fallback/${data.linked.media_type === 'manga' ? 'manga' : 'anime'}/${data.linked.id}`
    : undefined

  const showBodyCard = useMemo(
    () => Boolean(data && !isStubTopicBody(data.body_html)),
    [data]
  )

  const sortedScores = useMemo(() => {
    const raw = data?.linked?.scores_stats || []
    return [...raw].sort((a, b) => Number(b.name) - Number(a.name))
  }, [data?.linked?.scores_stats])

  const maxScoreVal = useMemo(
    () => sortedScores.reduce((acc, s) => Math.max(acc, s.value), 0),
    [sortedScores]
  )

  const sortedStatuses = useMemo(() => {
    const raw = data?.linked?.statuses_stats || []
    return [...raw].filter((s) => s.value > 0).sort((a, b) => b.value - a.value)
  }, [data?.linked?.statuses_stats])

  const maxStatusVal = useMemo(
    () => sortedStatuses.reduce((acc, s) => Math.max(acc, s.value), 0),
    [sortedStatuses]
  )

  const hasSidebar = Boolean(data && (data.linked || posterSrc || data.user))

  const sidebarNode =
    data && hasSidebar ? (
      <>
        {(posterSrc || fallbackPoster) && (
          <div className="mx-entity-poster-card">
            <SafeImage
              src={posterSrc || fallbackPoster}
              fallbackSrc={fallbackPoster}
              alt={data.linked?.name || data.title}
              style={{ width: '100%', height: '100%', objectFit: 'cover' }}
            />
          </div>
        )}

        {data.linked && data.linked.id && (
          <>
            <button
              type="button"
              className="mx-entity-primary-cta"
              onClick={() =>
                data.linked!.media_type === 'manga'
                  ? openManga(data.linked!.id)
                  : openAnime(data.linked!.id)
              }
            >
              <span>Открыть {data.linked.name}</span>
              <i className="ti ti-arrow-right" />
            </button>

            {!hasEmbeddedCatalog && (
              <div className="mx-entity-sidebar-card">
                <div className="mx-entity-section-label">
                  <i
                    className={
                      data.linked.media_type === 'manga'
                        ? 'ti ti-book-2'
                        : 'ti ti-movie'
                    }
                  />
                  <span>
                    {data.linked.media_type === 'manga'
                      ? 'Связанная манга'
                      : 'Связанное аниме'}
                  </span>
                </div>
                <div className="mx-entity-facts">
                  <div className="mx-entity-meta-line">
                    <span className="mx-entity-meta-label">Название</span>
                    <span>{data.linked.name}</span>
                  </div>
                  {data.linked.kind && (
                    <div className="mx-entity-meta-line">
                      <span className="mx-entity-meta-label">Тип</span>
                      <span>{data.linked.kind}</span>
                    </div>
                  )}
                  {data.linked.status && (
                    <div className="mx-entity-meta-line">
                      <span className="mx-entity-meta-label">Статус</span>
                      <span>
                        {LINKED_STATUS_MAP[data.linked.status] ||
                          data.linked.status}
                      </span>
                    </div>
                  )}
                  {data.linked.aired_on && (
                    <div className="mx-entity-meta-line">
                      <span className="mx-entity-meta-label">Год</span>
                      <span>{data.linked.aired_on.slice(0, 4)}</span>
                    </div>
                  )}
                  {data.linked.score && Number(data.linked.score) > 0 && (
                    <div className="mx-entity-meta-line">
                      <span className="mx-entity-meta-label">Оценка</span>
                      <span className="mx-entity-score">
                        <i className="ti ti-star-filled" />
                        {data.linked.score}
                      </span>
                    </div>
                  )}
                </div>
              </div>
            )}

            {sortedScores.length > 0 && maxScoreVal > 0 && (
              <div className="mx-entity-sidebar-card">
                <div className="mx-entity-section-label">
                  <i className="ti ti-chart-bar" />
                  <span>Оценки людей</span>
                </div>
                <div className="mx-topic-stat-bars">
                  {sortedScores.map((s) => (
                    <div key={String(s.name)} className="mx-topic-stat-row">
                      <span className="mx-topic-stat-key">{s.name}</span>
                      <div className="mx-topic-stat-track">
                        <div
                          className="mx-topic-stat-fill"
                          style={{
                            width: `${Math.max(4, Math.round((s.value / maxScoreVal) * 100))}%`,
                          }}
                        />
                      </div>
                      <span className="mx-topic-stat-val">
                        {s.value.toLocaleString('ru-RU')}
                      </span>
                    </div>
                  ))}
                </div>
              </div>
            )}

            {sortedStatuses.length > 0 && maxStatusVal > 0 && (
              <div className="mx-entity-sidebar-card">
                <div className="mx-entity-section-label">
                  <i className="ti ti-list-check" />
                  <span>В списках у людей</span>
                </div>
                <div className="mx-topic-stat-bars">
                  {sortedStatuses.map((s) => (
                    <div key={String(s.name)} className="mx-topic-stat-row">
                      <span className="mx-topic-stat-key is-status">
                        {s.name}
                      </span>
                      <div className="mx-topic-stat-track">
                        <div
                          className="mx-topic-stat-fill"
                          style={{
                            width: `${Math.max(4, Math.round((s.value / maxStatusVal) * 100))}%`,
                            background:
                              STATUS_STAT_COLORS[String(s.name)] ||
                              'var(--accent)',
                          }}
                        />
                      </div>
                      <span className="mx-topic-stat-val">
                        {s.value.toLocaleString('ru-RU')}
                      </span>
                    </div>
                  ))}
                </div>
              </div>
            )}
          </>
        )}

        {data.user && (
          <div className="mx-entity-sidebar-card">
            <div className="mx-entity-section-label">
              <i className="ti ti-user" />
              <span>Автор публикации</span>
            </div>
            <button
              type="button"
              className="mx-entity-person-chip"
              onClick={() => openUser(data.user!.id)}
            >
              <img
                src={data.user.avatar || AVATAR_PLACEHOLDER}
                alt={data.user.nickname}
                className="mx-entity-person-avatar"
              />
              <div className="mx-entity-person-meta">
                <span className="mx-entity-person-name">
                  {data.user.nickname}
                </span>
                <span className="mx-entity-person-sub">Открыть профиль</span>
              </div>
            </button>
          </div>
        )}

        {data.related_topics && data.related_topics.length > 0 && (
          <div className="mx-entity-sidebar-card">
            <div className="mx-entity-section-label">
              <i className="ti ti-flame" />
              <span>Ещё в разделе «{data.forum_name}»</span>
            </div>
            <div className="mx-topic-related-list">
              {data.related_topics.map((rt) => (
                <button
                  key={rt.id}
                  type="button"
                  className="mx-topic-related-item"
                  onClick={() => openTopic(rt.id, data.forum_name)}
                >
                  <span className="mx-topic-related-title">{rt.title}</span>
                  <span className="mx-topic-related-meta">
                    {rt.created_at} · {rt.comments_count} комм.
                  </span>
                </button>
              ))}
            </div>
          </div>
        )}
      </>
    ) : undefined

  return (
    <EntityModalShell
      title={data?.title || 'Публикация'}
      subtitle={subtitleParts.join(' · ')}
      badge={badge}
      backdropImage={posterSrc || fallbackPoster}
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
          {/* Article / Topic body card (hidden for auto-generated stub topics) */}
          {showBodyCard && (
            <article className="mx-entity-card">
              <div className="mx-entity-section-label">
                <i
                  className={
                    hasEmbeddedCatalog ? 'ti ti-info-circle' : 'ti ti-file-text'
                  }
                />
                <span>
                  {hasEmbeddedCatalog ? 'Информация о тайтле' : 'Содержание'}
                </span>
              </div>
              <RichHtmlContent
                html={data.body_html}
                className={`mx-rich-html mx-topic-body ${posterSrc ? 'hide-lead-poster' : ''}`}
                emptyText="Текст публикации отсутствует."
              />
            </article>
          )}

          {/* Comments card */}
          <section className="mx-entity-card">
            <div className="mx-topic-comments-header">
              <div className="mx-entity-section-label">
                <i className="ti ti-messages" />
                <span>Комментарии ({data.comments_count})</span>
              </div>

              {data.comments_count > 1 && (
                <div className="mx-topic-sort-group" role="group">
                  <button
                    type="button"
                    className={`mx-topic-sort-btn ${commentsSort === 'desc' ? 'is-active' : ''}`}
                    onClick={() => handleSortChange('desc')}
                  >
                    Сначала новые
                  </button>
                  <button
                    type="button"
                    className={`mx-topic-sort-btn ${commentsSort === 'asc' ? 'is-active' : ''}`}
                    onClick={() => handleSortChange('asc')}
                  >
                    Сначала старые
                  </button>
                </div>
              )}
            </div>

            {/* Comment composer (matching Shikimori) */}
            <form className="mx-topic-composer" onSubmit={handleSubmitComment}>
              <div className="mx-topic-composer-toolbar">
                <button
                  type="button"
                  title="Жирный"
                  onClick={() => wrapTag('b')}
                >
                  <strong>B</strong>
                </button>
                <button
                  type="button"
                  title="Курсив"
                  onClick={() => wrapTag('i')}
                >
                  <em>I</em>
                </button>
                <button
                  type="button"
                  title="Спойлер"
                  onClick={() => wrapTag('spoiler')}
                >
                  Спойлер
                </button>
                <button
                  type="button"
                  title="Цитата"
                  onClick={() => wrapTag('quote')}
                >
                  Цитата
                </button>
              </div>
              <textarea
                ref={composerInputRef}
                className="mx2-input mx-topic-composer-input"
                rows={3}
                placeholder="Написать комментарий (поддерживается BBCode)…"
                value={commentText}
                onChange={(e) => setCommentText(e.target.value)}
              />
              {commentError && (
                <div className="mx-topic-composer-error">{commentError}</div>
              )}
              <div className="mx-topic-composer-actions">
                <button
                  type="submit"
                  className="mx-enrich-cta"
                  style={{ height: 36, padding: '0 16px' }}
                  disabled={submittingComment || !commentText.trim()}
                >
                  <i
                    className={
                      submittingComment
                        ? 'ti ti-loader-2 mx-spin-icon'
                        : 'ti ti-send'
                    }
                  />
                  <span>{submittingComment ? 'Отправка…' : 'Отправить'}</span>
                </button>
              </div>
            </form>

            {commentsLoading && comments.length === 0 ? (
              <div className="mx-entity-loading">
                <div className="mx-entity-spinner" />
              </div>
            ) : comments.length === 0 ? (
              <p className="mx-rich-empty">Комментариев пока нет.</p>
            ) : (
              <div className="mx-topic-comments-list">
                {comments.map((c) => {
                  const timeMeta = formatRelativeDate(c.created_at)
                  return (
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
                        <div className="mx-topic-comment-meta">
                          <span
                            className="mx-user-history-date"
                            title={timeMeta.title}
                          >
                            {timeMeta.label}
                          </span>
                          {c.user && (
                            <button
                              type="button"
                              className="mx-topic-reply-btn"
                              onClick={() => handleReplyTo(c.user!.nickname)}
                              title={`Ответить ${c.user.nickname}`}
                            >
                              <i className="ti ti-corner-up-left" />
                              <span>Ответить</span>
                            </button>
                          )}
                        </div>
                      </div>
                      <RichHtmlContent
                        html={c.body_html}
                        className="mx-rich-html mx-topic-comment-body"
                        emptyText=""
                      />
                    </div>
                  )
                })}

                {hasMoreComments && (
                  <button
                    type="button"
                    className="mx-entity-retry-btn"
                    disabled={commentsLoading}
                    onClick={loadMoreComments}
                  >
                    {commentsLoading ? 'Загрузка…' : 'Показать ещё комментарии'}
                  </button>
                )}
              </div>
            )}
          </section>
        </>
      )}
    </EntityModalShell>
  )
}
