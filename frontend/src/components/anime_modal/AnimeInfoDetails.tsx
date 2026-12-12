import React, { useMemo, useState } from 'react'
import { AnimeDetail } from '../../types/anime'
import { SectionLabel, Pill } from '../AnimeModalIcons'
import { sanitizeHtml } from '../../utils/sanitizeHtml'
import {
  formatFranchise,
  formatKind,
  formatRating,
  formatReleasePeriod,
  formatSeason,
  formatSource,
  formatStatus,
} from '../../utils/formatters'

interface AnimeInfoDetailsProps {
  anime: AnimeDetail
}

export function AnimeInfoDetails({ anime }: AnimeInfoDetailsProps) {
  const [showFullDesc, setShowFullDesc] = useState(false)
  const safeDescription = useMemo(
    () => sanitizeHtml(anime.description || ''),
    [anime.description]
  )

  return (
    <>
      {/* ── Metadata / Specs Grid (ИНФОРМАЦИЯ О ТАЙТЛЕ) ── */}
      <div
        id="info-section"
        className="reveal-on-scroll stagger-3"
        style={{
          background: 'var(--card-bg)',
          border: '1px solid var(--card-border)',
          borderRadius: 16,
          padding: 'clamp(14px, 3vw, 20px) clamp(12px, 3vw, 24px)',
          maxWidth: '100%',
          minWidth: 0,
          boxSizing: 'border-box',
        }}
      >
        {/* Header with Title, Studio Badge and Status */}
        <div
          style={{
            display: 'flex',
            justifyContent: 'space-between',
            alignItems: 'center',
            marginBottom: 16,
            paddingBottom: 12,
            borderBottom: '1px solid rgba(255,255,255,0.06)',
            flexWrap: 'wrap',
            gap: 12,
          }}
        >
          <div
            style={{
              display: 'flex',
              alignItems: 'center',
              gap: 12,
              flexWrap: 'wrap',
            }}
          >
            <SectionLabel icon="ti ti-info-circle" style={{ marginBottom: 0 }}>
              ИНФОРМАЦИЯ О ТАЙТЛЕ
            </SectionLabel>
          </div>
        </div>

        {/* 2-Column Responsive Specs Grid */}
        <div
          style={{
            display: 'grid',
            gridTemplateColumns:
              'repeat(auto-fit, minmax(min(220px, 100%), 1fr))',
            gap: '4px 36px',
            maxWidth: '100%',
            minWidth: 0,
          }}
        >
          {/* Column 1 */}
          <div style={{ display: 'flex', flexDirection: 'column' }}>
            <div className="info-table-row reveal-item">
              <span className="info-key">Тип:</span>
              <span className="info-val">{formatKind(anime.kind, 'ТВ-сериал')}</span>
            </div>
            <div className="info-table-row reveal-item">
              <span className="info-key">Эпизоды:</span>
              <span className="info-val">
                {anime.episodes || anime.episodes_aired || '?'} эп.
                {anime.duration ? ` (по ${anime.duration} мин.)` : ''}
              </span>
            </div>
            <div className="info-table-row reveal-item">
              <span className="info-key">Статус:</span>
              <span className="info-val">{formatStatus(anime.status)}</span>
            </div>
            {anime.season && (
              <div className="info-table-row reveal-item">
                <span className="info-key">Сезон:</span>
                <span className="info-val">{formatSeason(anime.season)}</span>
              </div>
            )}
            <div className="info-table-row reveal-item">
              <span className="info-key">Выпуск:</span>
              <span className="info-val">
                {formatReleasePeriod(anime.aired_on, anime.released_on)}
              </span>
            </div>
          </div>

          {/* Column 2 */}
          <div style={{ display: 'flex', flexDirection: 'column' }}>
            <div className="info-table-row reveal-item">
              <span className="info-key">Студия:</span>
              <span
                className="info-val"
                style={{ color: 'var(--accent)', fontWeight: 600 }}
              >
                {anime.studios && anime.studios.length > 0
                  ? anime.studios.join(', ')
                  : '—'}
              </span>
            </div>
            {anime.source && (
              <div className="info-table-row reveal-item">
                <span className="info-key">Первоисточник:</span>
                <span className="info-val">{formatSource(anime.source)}</span>
              </div>
            )}
            <div className="info-table-row reveal-item">
              <span className="info-key">Рейтинг:</span>
              <span
                className="info-val"
                style={{ color: '#fbbf24', fontWeight: 700 }}
              >
                {formatRating(anime.rating)}
              </span>
            </div>
            <div className="info-table-row reveal-item">
              <span className="info-key">Длительность:</span>
              <span className="info-val">
                {anime.duration ? `${anime.duration} мин.` : '—'}
              </span>
            </div>
            {anime.franchise && (
              <div className="info-table-row reveal-item">
                <span className="info-key">Франшиза:</span>
                <span
                  className="info-val"
                  style={{ color: 'var(--text-muted)' }}
                >
                  {formatFranchise(anime.franchise)}
                </span>
              </div>
            )}
          </div>
        </div>

        {/* Genres & Themes */}
        {anime.genres && anime.genres.length > 0 && (
          <div
            style={{
              marginTop: 16,
              paddingTop: 14,
              borderTop: '1px solid rgba(255,255,255,0.06)',
            }}
          >
            <div
              style={{
                color: 'var(--text-dim)',
                fontSize: 11,
                marginBottom: 8,
                fontWeight: 600,
              }}
            >
              Жанры и тематика
            </div>
            <div style={{ display: 'flex', flexWrap: 'wrap', gap: 6 }}>
              {anime.genres.map((g) => (
                <Pill key={g}>{g}</Pill>
              ))}
            </div>
          </div>
        )}
      </div>

      {/* ── Synopsis / Description ── */}
      {anime.description && (
        <div
          className="reveal-on-scroll"
          style={{
            background: 'var(--card-bg)',
            border: '1px solid var(--card-border)',
            borderRadius: 16,
            padding: '20px 24px',
          }}
        >
          <SectionLabel icon="ti ti-align-left">ОПИСАНИЕ СЮЖЕТА</SectionLabel>
          <div
            style={{
              color: 'var(--text-muted)',
              fontSize: 14.5,
              lineHeight: 1.88,
              maxHeight: showFullDesc ? 'none' : 128,
              overflow: 'hidden',
              position: 'relative',
              maskImage: showFullDesc
                ? 'none'
                : 'linear-gradient(to bottom, #000 52%, transparent 100%)',
              WebkitMaskImage: showFullDesc
                ? 'none'
                : 'linear-gradient(to bottom, #000 52%, transparent 100%)',
            }}
            dangerouslySetInnerHTML={{ __html: safeDescription }}
          />
          <button
            onClick={() => setShowFullDesc(!showFullDesc)}
            className="touch-btn"
            style={{
              marginTop: 10,
              background: 'rgba(var(--accent-rgb), 0.08)',
              border: '1px solid rgba(var(--accent-rgb), 0.2)',
              borderRadius: 8,
              color: 'var(--accent)',
              fontSize: 12.5,
              fontWeight: 700,
              cursor: 'pointer',
              padding: '7px 14px',
              minHeight: 36,
              display: 'inline-flex',
              alignItems: 'center',
            }}
          >
            {showFullDesc ? '▲ Свернуть описание' : '▼ Читать полностью'}
          </button>
        </div>
      )}
    </>
  )
}
