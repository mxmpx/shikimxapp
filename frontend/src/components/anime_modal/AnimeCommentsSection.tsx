import React, { useEffect, useState } from 'react'
import { AnimeCommentItem, fetchAnimeComments } from '../../api/client'
import { postTopicComment } from '../../api/entities'
import { useEntityModal } from '../../context/ModalStackContext'
import { useToast } from '../../context/ToastContext'
import { AVATAR_PLACEHOLDER } from '../../utils/placeholders'
import { SafeImage } from '../SafeImage'
import { SectionLabel } from '../AnimeModalIcons'
import { RichHtmlContent } from '../modals/RichHtmlContent'

interface AnimeCommentsSectionProps {
  animeId: number
  isAuthorized?: boolean
}

function formatCommentDate(raw: string): { label: string; title: string } {
  if (!raw) return { label: '', title: '' }
  const parsed = Date.parse(raw)
  if (Number.isNaN(parsed)) {
    return { label: raw.slice(0, 10), title: raw }
  }
  const title = new Date(parsed).toLocaleString('ru-RU', {
    day: '2-digit',
    month: '2-digit',
    year: 'numeric',
    hour: '2-digit',
    minute: '2-digit',
  })
  const diffSec = Math.floor((Date.now() - parsed) / 1000)
  if (diffSec < 60) return { label: 'только что', title }
  const diffMin = Math.floor(diffSec / 60)
  if (diffMin < 60) return { label: `${diffMin} мин. назад`, title }
  const diffHours = Math.floor(diffMin / 60)
  if (diffHours < 24) return { label: `${diffHours} ч. назад`, title }
  const diffDays = Math.floor(diffHours / 24)
  if (diffDays < 30) return { label: `${diffDays} дн. назад`, title }
  return {
    label: new Date(parsed).toLocaleDateString('ru-RU', {
      day: '2-digit',
      month: 'short',
      year: 'numeric',
    }),
    title,
  }
}

const PAGE_LIMIT = 15

export function AnimeCommentsSection({
  animeId,
  isAuthorized = false,
}: AnimeCommentsSectionProps) {
  const { openUser } = useEntityModal()
  const { showToast } = useToast()

  const [topicId, setTopicId] = useState<number | null>(null)
  const [comments, setComments] = useState<AnimeCommentItem[]>([])
  const [page, setPage] = useState(1)
  const [sortDesc, setSortDesc] = useState(true)
  const [loading, setLoading] = useState(true)
  const [loadingMore, setLoadingMore] = useState(false)
  const [hasMore, setHasMore] = useState(false)

  const [commentText, setCommentText] = useState('')
  const [submitting, setSubmitting] = useState(false)

  useEffect(() => {
    let active = true
    setLoading(true)
    setComments([])
    setPage(1)
    setHasMore(false)
    setTopicId(null)

    fetchAnimeComments(animeId, 1, PAGE_LIMIT, sortDesc)
      .then((res) => {
        if (!active) return
        setTopicId(res.topic_id)
        setComments(res.comments || [])
        setHasMore((res.comments || []).length >= PAGE_LIMIT)
      })
      .finally(() => {
        if (active) setLoading(false)
      })

    return () => {
      active = false
    }
  }, [animeId, sortDesc])

  const handleLoadMore = async () => {
    if (loadingMore || !hasMore) return
    const nextPage = page + 1
    setLoadingMore(true)
    try {
      const res = await fetchAnimeComments(
        animeId,
        nextPage,
        PAGE_LIMIT,
        sortDesc
      )
      const incoming = res.comments || []
      setComments((prev) => {
        const seen = new Set(prev.map((c) => c.id))
        return [...prev, ...incoming.filter((c) => !seen.has(c.id))]
      })
      setPage(nextPage)
      setHasMore(incoming.length >= PAGE_LIMIT)
    } finally {
      setLoadingMore(false)
    }
  }

  const handleSubmit = async (e: React.FormEvent) => {
    e.preventDefault()
    const body = commentText.trim()
    if (!body || !topicId || submitting) return
    setSubmitting(true)
    try {
      const created = await postTopicComment(topicId, body)
      setComments((prev) =>
        sortDesc ? [created, ...prev] : [...prev, created]
      )
      setCommentText('')
      showToast('Комментарий опубликован', 'success')
    } catch (err: unknown) {
      showToast(
        err instanceof Error ? err.message : 'Не удалось отправить комментарий',
        'error'
      )
    } finally {
      setSubmitting(false)
    }
  }

  return (
    <section className="mx-anime-comments-card" aria-label="Комментарии">
      <div className="mx-anime-comments-head">
        <SectionLabel icon="ti ti-messages" style={{ marginBottom: 0 }}>
          Комментарии
        </SectionLabel>
        <div
          className="mx-anime-comments-sort"
          role="group"
          aria-label="Сортировка комментариев"
        >
          <button
            type="button"
            className={`mx-wo-tab ${sortDesc ? 'active' : ''}`}
            onClick={() => setSortDesc(true)}
          >
            Новые
          </button>
          <button
            type="button"
            className={`mx-wo-tab ${!sortDesc ? 'active' : ''}`}
            onClick={() => setSortDesc(false)}
          >
            Старые
          </button>
        </div>
      </div>

      {isAuthorized && topicId && (
        <form className="mx-anime-comment-form" onSubmit={handleSubmit}>
          <textarea
            value={commentText}
            onChange={(e) => setCommentText(e.target.value)}
            placeholder="Написать комментарий..."
            rows={1}
            className="mx-anime-comment-input"
          />
          <button
            type="submit"
            disabled={submitting || !commentText.trim()}
            className="mx-enrich-cta"
            style={{ flexShrink: 0, height: 42, padding: '0 16px' }}
          >
            <i
              className={
                submitting ? 'ti ti-loader-2 mx-spin-icon' : 'ti ti-send'
              }
            />
            <span>{submitting ? 'Отправка…' : 'Отправить'}</span>
          </button>
        </form>
      )}

      {loading ? (
        <div className="mx-ondemand-status">
          <i className="ti ti-loader-2 mx-spin-icon" />
          <span>Загружаем комментарии…</span>
        </div>
      ) : comments.length === 0 ? (
        <div className="mx-ondemand-status">
          <i className="ti ti-message-off" />
          <span>Комментариев пока нет</span>
        </div>
      ) : (
        <div className="mx-anime-comments-list">
          {comments.map((c) => {
            const dt = formatCommentDate(c.created_at)
            return (
              <article key={c.id} className="mx-anime-comment-item">
                {c.user ? (
                  <button
                    type="button"
                    className="mx-anime-comment-avatar-btn"
                    onClick={() => openUser(c.user!.id)}
                    aria-label={c.user.nickname}
                  >
                    <SafeImage
                      src={c.user.avatar || AVATAR_PLACEHOLDER}
                      fallbackSrc={AVATAR_PLACEHOLDER}
                      alt=""
                      className="mx-anime-comment-avatar"
                    />
                  </button>
                ) : (
                  <span className="mx-anime-comment-avatar-btn">
                    <SafeImage
                      src={AVATAR_PLACEHOLDER}
                      alt=""
                      className="mx-anime-comment-avatar"
                    />
                  </span>
                )}
                <div className="mx-anime-comment-content">
                  <div className="mx-anime-comment-meta">
                    {c.user ? (
                      <button
                        type="button"
                        className="mx-anime-comment-author"
                        onClick={() => openUser(c.user!.id)}
                      >
                        {c.user.nickname}
                      </button>
                    ) : (
                      <span className="mx-anime-comment-author">
                        Пользователь
                      </span>
                    )}
                    {dt.label && (
                      <span className="mx-anime-comment-date" title={dt.title}>
                        {dt.label}
                      </span>
                    )}
                    {c.is_offtopic && (
                      <span className="mx-enrich-pill">Оффтоп</span>
                    )}
                  </div>
                  <div className="mx-anime-comment-body">
                    <RichHtmlContent html={c.body_html} />
                  </div>
                </div>
              </article>
            )
          })}
        </div>
      )}

      {hasMore && !loading && (
        <button
          type="button"
          className="mx-themes-more-btn"
          onClick={handleLoadMore}
          disabled={loadingMore}
        >
          {loadingMore ? (
            <>
              <i className="ti ti-loader-2 mx-spin-icon" />
              <span>Загрузка…</span>
            </>
          ) : (
            <>
              <span>Показать ещё комментарии</span>
              <i className="ti ti-chevron-down" />
            </>
          )}
        </button>
      )}
    </section>
  )
}
