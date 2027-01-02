import React, { useState, useEffect } from 'react'
import { CatalogItem } from '../types/anime'
import { fetchRecommendations } from '../api/client'
import {
  AiRecommendationItem,
  recommendWithGemini,
} from '../api/googleWorkspace'
import { AnimeCard } from '../components/AnimeCard'

interface RecommendationsViewProps {
  onOpenAnime: (id: number) => void
}

export function RecommendationsView({ onOpenAnime }: RecommendationsViewProps) {
  const [items, setItems] = useState<CatalogItem[]>([])
  const [loading, setLoading] = useState(true)
  const [loadingMore, setLoadingMore] = useState(false)
  const [error, setError] = useState<string | null>(null)
  const [page, setPage] = useState(1)
  const [hasMore, setHasMore] = useState(true)
  const [aiPrompt, setAiPrompt] = useState('')
  const [aiLoading, setAiLoading] = useState(false)
  const [aiError, setAiError] = useState<string | null>(null)
  const [aiResults, setAiResults] = useState<AiRecommendationItem[]>([])

  const runAiRecommend = async (customPrompt?: string) => {
    const q = (customPrompt ?? aiPrompt).trim()
    if (!q || aiLoading) return
    if (customPrompt) setAiPrompt(customPrompt)
    setAiLoading(true)
    setAiError(null)
    try {
      const list = await recommendWithGemini(q, 6)
      setAiResults(list)
    } catch (err) {
      setAiError(
        err instanceof Error ? err.message : 'Не удалось получить подборку ИИ'
      )
    } finally {
      setAiLoading(false)
    }
  }

  const loadRecommendations = async (pageNum = 1, append = false) => {
    if (append) {
      setLoadingMore(true)
    } else {
      setLoading(true)
      setError(null)
    }

    try {
      const data = await fetchRecommendations(pageNum, 36)
      if (append) {
        setItems((prev) => {
          const existingIds = new Set(prev.map((a) => a.id))
          const fresh = data.filter((a) => !existingIds.has(a.id))
          return [...prev, ...fresh]
        })
      } else {
        setItems(data)
      }
      setHasMore(data.length >= 18)
    } catch (err: any) {
      if (!append) {
        setItems([])
        setError(err?.message || 'Не удалось загрузить рекомендации')
      }
      setHasMore(false)
    } finally {
      if (append) {
        setLoadingMore(false)
      } else {
        setLoading(false)
      }
    }
  }

  useEffect(() => {
    loadRecommendations(1, false)
  }, [])

  const handleLoadMore = () => {
    const nextPage = page + 1
    setPage(nextPage)
    loadRecommendations(nextPage, true)
  }

  return (
    <div className="page-container">
      {/* Header */}
      <div
        style={{
          display: 'flex',
          alignItems: 'center',
          gap: 12,
          marginBottom: 28,
        }}
      >
        <div
          style={{
            width: 40,
            height: 40,
            borderRadius: 10,
            background: 'var(--sub-bg)',
            border: '1px solid var(--border-subtle)',
            display: 'flex',
            alignItems: 'center',
            justifyContent: 'center',
            color: 'var(--accent)',
            fontSize: 20,
          }}
        >
          <i className="ti ti-thumb-up" />
        </div>
        <div>
          <h2
            style={{
              fontSize: 24,
              fontWeight: 700,
              color: 'var(--text-primary)',
              margin: 0,
              letterSpacing: '-0.01em',
            }}
          >
            Рекомендации аниме
          </h2>
          <div style={{ fontSize: 13, color: 'var(--text-dim)', marginTop: 2 }}>
            Подборки по вашим оценкам и умный поиск по описанию
          </div>
        </div>
      </div>

      {/* AI Recommendations & Plot Search */}
      <div
        className="mx-set-card"
        style={{ marginBottom: 24, padding: '16px 18px' }}
      >
        <div
          style={{
            display: 'flex',
            alignItems: 'center',
            gap: 8,
            marginBottom: 10,
            fontSize: 14,
            fontWeight: 700,
            color: 'var(--text-primary)',
          }}
        >
          <i className="ti ti-sparkles" style={{ color: 'var(--accent)' }} />
          <span>Подбор по настроению и поиск по сюжету</span>
        </div>
        <form
          onSubmit={(e) => {
            e.preventDefault()
            void runAiRecommend()
          }}
          style={{ display: 'flex', gap: 8, flexWrap: 'wrap' }}
        >
          <input
            type="text"
            className="mx2-input"
            style={{ flex: '1 1 260px' }}
            placeholder="Например: мрачное аниме до 24 серий как Атака титанов, или опишите сюжет…"
            value={aiPrompt}
            onChange={(e) => setAiPrompt(e.target.value)}
            maxLength={400}
          />
          <button
            type="submit"
            className="mx-set-btn-secondary"
            disabled={aiLoading || !aiPrompt.trim()}
          >
            <i
              className={`ti ${aiLoading ? 'ti-loader animate-spin' : 'ti-wand'}`}
            />
            <span>{aiLoading ? 'Подбираем…' : 'Подобрать'}</span>
          </button>
        </form>
        <div
          style={{
            display: 'flex',
            gap: 6,
            flexWrap: 'wrap',
            marginTop: 10,
          }}
        >
          {[
            'Похожее на мои лучшие аниме',
            'Короткое аниме до 12 серий с сильным сюжетом',
            'Тёмное фэнтези без лишнего фансервиса',
          ].map((preset) => (
            <button
              key={preset}
              type="button"
              className="mx-set-btn-ghost"
              style={{ fontSize: 11.5, padding: '4px 10px' }}
              disabled={aiLoading}
              onClick={() => void runAiRecommend(preset)}
            >
              {preset}
            </button>
          ))}
        </div>

        {aiError && (
          <div
            style={{ marginTop: 10, fontSize: 12.5, color: 'var(--danger)' }}
          >
            {aiError}
          </div>
        )}

        {aiResults.length > 0 && (
          <div style={{ marginTop: 16 }}>
            <div className="responsive-card-grid">
              {aiResults.map((rec, idx) => (
                <div
                  key={`${rec.title_en}-${idx}`}
                  style={{ display: 'flex', flexDirection: 'column', gap: 6 }}
                >
                  {rec.anime ? (
                    <AnimeCard
                      anime={rec.anime as CatalogItem}
                      onSelect={onOpenAnime}
                    />
                  ) : (
                    <div
                      style={{
                        padding: 14,
                        borderRadius: 12,
                        background: 'var(--subtle-bg)',
                        border: '1px solid var(--card-border)',
                        fontWeight: 600,
                        fontSize: 13.5,
                      }}
                    >
                      {rec.title_ru}
                    </div>
                  )}
                  {rec.reason && (
                    <div
                      style={{
                        fontSize: 11.5,
                        lineHeight: 1.4,
                        color: 'var(--text-dim)',
                        padding: '0 2px',
                      }}
                    >
                      {rec.reason}
                    </div>
                  )}
                </div>
              ))}
            </div>
          </div>
        )}
      </div>

      {loading ? (
        <div
          style={{
            display: 'flex',
            alignItems: 'center',
            justifyContent: 'center',
            height: 260,
            color: 'var(--text-dim)',
          }}
        >
          <i
            className="ti ti-loader animate-spin"
            style={{ fontSize: 24, marginRight: 10, color: 'var(--accent)' }}
          />{' '}
          Подбор рекомендаций...
        </div>
      ) : error ? (
        <div
          style={{
            textAlign: 'center',
            padding: '60px 0',
            color: 'var(--text-dim)',
          }}
        >
          <div
            style={{ color: 'var(--danger)', marginBottom: 12, fontSize: 14 }}
          >
            {error}
          </div>
          <button
            onClick={() => loadRecommendations(1, false)}
            style={{
              padding: '8px 16px',
              borderRadius: 8,
              border: '1px solid var(--border-subtle)',
              background: 'var(--sub-bg)',
              color: 'var(--text-primary)',
              cursor: 'pointer',
              fontSize: 13,
            }}
          >
            Повторить попытку
          </button>
        </div>
      ) : items.length === 0 ? (
        <div
          style={{
            textAlign: 'center',
            padding: '60px 0',
            color: 'var(--text-dim)',
          }}
        >
          <i
            className="ti ti-thumb-up"
            style={{
              fontSize: 36,
              opacity: 0.3,
              marginBottom: 12,
              display: 'block',
            }}
          />
          <div>Рекомендации пока не найдены</div>
        </div>
      ) : (
        <>
          <div className="responsive-card-grid">
            {items.map((anime) => (
              <AnimeCard key={anime.id} anime={anime} onSelect={onOpenAnime} />
            ))}
          </div>

          {/* Load More Button */}
          {hasMore && (
            <div style={{ textAlign: 'center', marginTop: 36 }}>
              <button
                onClick={handleLoadMore}
                disabled={loadingMore}
                style={{
                  padding: '10px 24px',
                  borderRadius: 8,
                  background: 'var(--sub-bg)',
                  border: '1px solid var(--border-subtle)',
                  color: 'var(--text-primary)',
                  fontSize: 13,
                  fontWeight: 500,
                  cursor: loadingMore ? 'not-allowed' : 'pointer',
                  display: 'inline-flex',
                  alignItems: 'center',
                  gap: 8,
                  transition:
                    'background-color 0.18s ease, border-color 0.18s ease',
                }}
                onMouseEnter={(e) => {
                  if (!loadingMore) {
                    e.currentTarget.style.borderColor = 'var(--accent)'
                  }
                }}
                onMouseLeave={(e) => {
                  e.currentTarget.style.borderColor = 'var(--border-subtle)'
                }}
              >
                {loadingMore ? (
                  <>
                    <i
                      className="ti ti-loader animate-spin"
                      style={{ color: 'var(--accent)' }}
                    />
                    Загрузка...
                  </>
                ) : (
                  <>
                    <i
                      className="ti ti-plus"
                      style={{ color: 'var(--accent)' }}
                    />
                    Загрузить ещё
                  </>
                )}
              </button>
            </div>
          )}
        </>
      )}
    </div>
  )
}
