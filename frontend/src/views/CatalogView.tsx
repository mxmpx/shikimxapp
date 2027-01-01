import { FilterPresets } from '../components/FilterPresets'
import React, { useState, useEffect } from 'react'
import { CatalogItem } from '../types/anime'
import { fetchCatalog } from '../api/client'
import { AnimeCard } from '../components/AnimeCard'

export interface CatalogInitialFilter {
  genre?: string
  season?: string
  label?: string
  tick?: number
}

interface CatalogViewProps {
  onOpenAnime: (id: number) => void
  initialFilter?: CatalogInitialFilter | null
}

const GENRES = [
  { id: '', label: 'Все жанры' },
  { id: '1', label: 'Экшен' },
  { id: '2', label: 'Приключения' },
  { id: '4', label: 'Комедия' },
  { id: '8', label: 'Драма' },
  { id: '10', label: 'Фэнтези' },
  { id: '22', label: 'Романтика' },
  { id: '24', label: 'Фантастика' },
  { id: '27', label: 'Сёнен' },
  { id: '37', label: 'Сверхъестественное' },
]

export function CatalogView({ onOpenAnime, initialFilter }: CatalogViewProps) {
  const [items, setItems] = useState<CatalogItem[]>([])
  const [loading, setLoading] = useState(true)
  const [error, setError] = useState<string | null>(null)
  const [selectedGenre, setSelectedGenre] = useState(initialFilter?.genre || '')
  const [selectedSeason, setSelectedSeason] = useState(
    initialFilter?.season || ''
  )
  const [customFilterLabel, setCustomFilterLabel] = useState(
    initialFilter?.label || ''
  )
  const [order, setOrder] = useState('popularity')
  const [page, setPage] = useState(1)
  const [reloadTick, setReloadTick] = useState(0)

  useEffect(() => {
    if (!initialFilter) return
    setSelectedGenre(initialFilter.genre || '')
    setSelectedSeason(initialFilter.season || '')
    setCustomFilterLabel(initialFilter.label || '')
    setPage(1)
  }, [
    initialFilter?.genre,
    initialFilter?.season,
    initialFilter?.label,
    initialFilter?.tick,
  ])

  useEffect(() => {
    const controller = new AbortController()
    let cancelled = false
    setLoading(true)
    setError(null)
    fetchCatalog({
      signal: controller.signal,
      page,
      genre: selectedGenre,
      season: selectedSeason,
      order,
    })
      .then((data) => {
        if (!cancelled) setItems(data)
      })
      .catch((err) => {
        if (!cancelled) {
          setItems([])
          setError(err?.message || 'Не удалось загрузить каталог')
        }
      })
      .finally(() => {
        if (!cancelled) setLoading(false)
      })
    return () => {
      controller.abort()
      cancelled = true
    }
  }, [page, selectedGenre, selectedSeason, order, reloadTick])

  return (
    <div className="page-container">
      <FilterPresets
        id="catalog"
        values={[selectedGenre, selectedSeason, order]}
        apply={([g, s, o]) => {
          setSelectedGenre(g)
          setSelectedSeason(s)
          setOrder(o)
          setPage(1)
          setCustomFilterLabel('')
        }}
      />
      {/* Header and Controls */}
      <div
        style={{
          display: 'flex',
          justifyContent: 'space-between',
          alignItems: 'center',
          marginBottom: 24,
          flexWrap: 'wrap',
          gap: 16,
        }}
      >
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
            Каталог аниме
          </h2>
          <div style={{ fontSize: 13, color: 'var(--text-dim)', marginTop: 4 }}>
            Поиск и фильтрация по жанрам и рейтингу
          </div>
        </div>

        {/* Sort Order Selector */}
        <div style={{ display: 'flex', alignItems: 'center', gap: 8 }}>
          <label
            htmlFor="catalog-sort-order"
            style={{ fontSize: 12, color: 'var(--text-muted)' }}
          >
            Сортировка:
          </label>
          <select
            id="catalog-sort-order"
            aria-label="Сортировка аниме"
            value={order}
            onChange={(e) => {
              setOrder(e.target.value)
              setPage(1)
            }}
            style={{
              padding: '6px 12px',
              borderRadius: 8,
              background: 'var(--input-bg)',
              border: '1px solid var(--input-border)',
              color: 'var(--text-primary)',
              fontSize: 12.5,
              fontWeight: 500,
              cursor: 'pointer',
              outline: 'none',
              transition: 'border-color 0.15s ease',
            }}
            onFocus={(e) => {
              e.currentTarget.style.borderColor = 'var(--accent)'
            }}
            onBlur={(e) => {
              e.currentTarget.style.borderColor = 'var(--input-border)'
            }}
          >
            <option value="popularity">По популярности</option>
            <option value="ranked">По рейтингу</option>
            <option value="aired_on">По дате выхода</option>
            <option value="name">По алфавиту</option>
          </select>
        </div>
      </div>

      {/* Active Season / Custom Genre Filter Pill */}
      {(selectedSeason ||
        (selectedGenre && !GENRES.some((g) => g.id === selectedGenre))) && (
        <div
          style={{
            display: 'flex',
            alignItems: 'center',
            gap: 8,
            marginBottom: 14,
            flexWrap: 'wrap',
          }}
        >
          <span style={{ fontSize: 12, color: 'var(--text-dim)' }}>
            Активный фильтр:
          </span>
          <button
            type="button"
            onClick={() => {
              setSelectedSeason('')
              if (
                selectedGenre &&
                !GENRES.some((g) => g.id === selectedGenre)
              ) {
                setSelectedGenre('')
              }
              setCustomFilterLabel('')
              setPage(1)
            }}
            style={{
              display: 'inline-flex',
              alignItems: 'center',
              gap: 6,
              padding: '4px 10px',
              borderRadius: 8,
              border: '1px solid rgba(var(--accent-rgb), 0.45)',
              background: 'rgba(var(--accent-rgb), 0.16)',
              color: 'var(--text-primary)',
              fontSize: 12.5,
              fontWeight: 600,
              cursor: 'pointer',
            }}
          >
            <span>{customFilterLabel || selectedSeason || selectedGenre}</span>
            <i className="ti ti-x" style={{ fontSize: 13 }} />
          </button>
        </div>
      )}

      {/* Genre Pills Bar */}
      <div
        style={{
          display: 'flex',
          gap: 8,
          overflowX: 'auto',
          paddingBottom: 12,
          marginBottom: 24,
        }}
      >
        {GENRES.map((g) => {
          const isActive = selectedGenre === g.id
          return (
            <button
              className="mx-touch-target"
              key={g.id}
              onClick={() => {
                setSelectedGenre(g.id)
                setPage(1)
              }}
              style={{
                padding: '6px 14px',
                borderRadius: 8,
                fontSize: 12.5,
                fontWeight: 500,
                cursor: 'pointer',
                whiteSpace: 'nowrap',
                minHeight: 44,
                display: 'inline-flex',
                alignItems: 'center',
                background: isActive
                  ? 'var(--primary-container)'
                  : 'var(--sub-bg)',
                color: isActive
                  ? 'var(--on-primary-container, #e0e7ff)'
                  : 'var(--text-muted)',
                border: isActive
                  ? '1px solid rgba(var(--accent-rgb), 0.5)'
                  : '1px solid var(--border-subtle)',
                transition:
                  'background-color 0.15s ease, border-color 0.15s ease, color 0.15s ease',
              }}
            >
              {g.label}
            </button>
          )
        })}
      </div>

      {/* Grid of Items */}
      {loading ? (
        <div
          style={{
            display: 'flex',
            alignItems: 'center',
            justifyContent: 'center',
            height: 300,
            color: 'var(--text-dim)',
          }}
        >
          <i
            className="ti ti-loader animate-spin"
            style={{ fontSize: 24, marginRight: 10, color: 'var(--accent)' }}
          />{' '}
          Загрузка каталога...
        </div>
      ) : error ? (
        <div
          style={{
            textAlign: 'center',
            padding: '60px 0',
            color: 'var(--text-dim)',
          }}
        >
          <div style={{ color: '#f87171', marginBottom: 12, fontSize: 14 }}>
            {error}
          </div>
          <button
            onClick={() => setReloadTick((t) => t + 1)}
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
          По выбранным фильтрам ничего не найдено
        </div>
      ) : (
        <div className="responsive-card-grid">
          {items.map((item) => (
            <AnimeCard key={item.id} anime={item} onSelect={onOpenAnime} />
          ))}
        </div>
      )}

      {/* Pagination Controls */}
      <div
        style={{
          display: 'flex',
          justifyContent: 'center',
          alignItems: 'center',
          gap: 12,
          marginTop: 36,
        }}
      >
        <button
          className="mx-touch-target"
          type="button"
          disabled={page <= 1}
          onClick={() => setPage(page - 1)}
          aria-label="Предыдущая страница"
          title="Предыдущая страница"
          style={{
            width: 38,
            height: 38,
            borderRadius: 10,
            border: '1px solid var(--border-subtle)',
            background: 'var(--sub-bg)',
            color: page <= 1 ? 'var(--text-dim)' : 'var(--text-primary)',
            cursor: page <= 1 ? 'not-allowed' : 'pointer',
            display: 'inline-flex',
            alignItems: 'center',
            justifyContent: 'center',
            fontSize: 18,
            transition: 'background-color 0.15s ease',
          }}
        >
          <i className="ti ti-chevron-left" aria-hidden="true" />
        </button>
        <span
          aria-label={`Страница ${page}`}
          style={{
            minWidth: 32,
            textAlign: 'center',
            fontSize: 14,
            color: 'var(--text-primary)',
            fontWeight: 600,
            fontFamily: 'ui-monospace, SFMono-Regular, monospace',
            fontVariantNumeric: 'tabular-nums',
          }}
        >
          {page}
        </span>
        <button
          type="button"
          className="mx-touch-target"
          onClick={() => setPage(page + 1)}
          aria-label="Следующая страница"
          title="Следующая страница"
          style={{
            width: 38,
            height: 38,
            borderRadius: 10,
            border: '1px solid var(--border-subtle)',
            background: 'var(--sub-bg)',
            color: 'var(--text-primary)',
            cursor: 'pointer',
            display: 'inline-flex',
            alignItems: 'center',
            justifyContent: 'center',
            fontSize: 18,
            transition: 'background-color 0.15s ease',
          }}
        >
          <i className="ti ti-chevron-right" aria-hidden="true" />
        </button>
      </div>
    </div>
  )
}
