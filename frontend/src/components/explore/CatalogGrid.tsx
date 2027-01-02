import React from 'react'
import { CatalogItem } from '../../types/anime'
import { AnimeCard } from '../AnimeCard'

interface CatalogGridProps {
  catalogLoading: boolean
  catalogItems: CatalogItem[]
  catalogPage: number
  hasMore?: boolean
  onLoadMore: () => void
  onOpenAnime: (id: number) => void
}

export function CatalogGrid({
  catalogLoading,
  catalogItems,
  hasMore = true,
  onLoadMore,
  onOpenAnime,
}: CatalogGridProps) {
  if (catalogLoading && catalogItems.length === 0) {
    return (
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
          style={{ fontSize: 32, marginRight: 10 }}
        />{' '}
        Загрузка каталога...
      </div>
    )
  }

  if (!catalogLoading && catalogItems.length === 0) {
    return (
      <div
        style={{
          textAlign: 'center',
          padding: '48px 16px',
          color: 'var(--text-dim)',
          fontSize: 14,
        }}
      >
        По выбранным фильтрам ничего не найдено
      </div>
    )
  }

  return (
    <div>
      <div className="responsive-card-grid">
        {catalogItems.map((anime) => (
          <AnimeCard key={anime.id} anime={anime} onSelect={onOpenAnime} />
        ))}
      </div>

      <div
        style={{
          display: 'flex',
          justifyContent: 'center',
          marginTop: 24,
        }}
      >
        {hasMore ? (
          <button
            type="button"
            onClick={onLoadMore}
            disabled={catalogLoading}
            className="mx-load-more-btn"
          >
            {catalogLoading ? (
              <>
                <i className="ti ti-loader animate-spin" aria-hidden="true" />
                <span>Загрузка…</span>
              </>
            ) : (
              <>
                <i className="ti ti-chevron-down" aria-hidden="true" />
                <span>Загрузить ещё</span>
              </>
            )}
          </button>
        ) : (
          <span
            style={{
              fontSize: 12.5,
              color: 'var(--text-dim)',
            }}
          >
            Показаны все результаты ({catalogItems.length})
          </span>
        )}
      </div>
    </div>
  )
}
