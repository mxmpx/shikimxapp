import React from 'react'
import { ContinueWatchingItem } from '../../types/anime'
import { SafeImage } from '../SafeImage'

interface ContinueWatchingBannerProps {
  onResume: (item: ContinueWatchingItem) => void
  continueList: ContinueWatchingItem[]
  onOpenAnime: (id: number) => void
  onDeleteContinue: (id: number, e: React.MouseEvent) => void
}

export function ContinueWatchingBanner({
  onResume,
  continueList,
  onOpenAnime,
  onDeleteContinue,
}: ContinueWatchingBannerProps) {
  if (continueList.length === 0) return null

  return (
    <section className="reveal-pop" style={{ marginBottom: 36 }}>
      <div
        style={{
          display: 'flex',
          alignItems: 'center',
          justifyContent: 'space-between',
          marginBottom: 16,
        }}
      >
        <div style={{ display: 'flex', alignItems: 'center', gap: 10 }}>
          <div
            style={{
              width: 32,
              height: 32,
              borderRadius: 8,
              background: 'rgba(var(--accent-rgb), 0.2)',
              display: 'flex',
              alignItems: 'center',
              justifyContent: 'center',
              color: 'var(--accent)',
            }}
          >
            <i className="ti ti-player-play-filled" style={{ fontSize: 16 }} />
          </div>
          <h2
            style={{
              fontSize: 18,
              fontWeight: 600,
              color: 'var(--text-primary)',
              margin: 0,
            }}
          >
            Продолжить просмотр
          </h2>
        </div>
      </div>

      <div
        style={{
          display: 'grid',
          gridTemplateColumns:
            'repeat(auto-fill, minmax(min(260px, 100%), 1fr))',
          gap: 12,
        }}
      >
        {continueList.map((item) => (
          <div
            key={item.id}
            onClick={() => onOpenAnime(item.id)}
            style={{
              background: 'var(--card-bg)',
              border: '1px solid var(--card-border)',
              borderRadius: 14,
              padding: '12px 14px',
              display: 'flex',
              alignItems: 'center',
              gap: 14,
              cursor: 'pointer',
              position: 'relative',
              overflow: 'hidden',
              transition:
                'background-color 0.16s ease, border-color 0.16s ease, color 0.16s ease, opacity 0.16s ease',
            }}
            onMouseEnter={(e) => {
              e.currentTarget.style.borderColor = 'rgba(var(--accent-rgb), 0.5)'
              e.currentTarget.style.transform = 'translateY(-2px)'
            }}
            onMouseLeave={(e) => {
              e.currentTarget.style.borderColor = 'var(--card-border)'
              e.currentTarget.style.transform = 'none'
            }}
          >
            <SafeImage
              src={
                !item.image || /missing_(?:original|preview)/i.test(item.image)
                  ? `/api/poster_fallback/anime/${item.id}`
                  : item.image
              }
              fallbackSrc={`/api/poster_fallback/anime/${item.id}`}
              alt={item.title}
              loading="lazy"
              style={{
                width: 44,
                height: 60,
                borderRadius: 8,
                objectFit: 'cover',
                flexShrink: 0,
              }}
            />

            <div style={{ flex: 1, minWidth: 0 }}>
              <button
                type="button"
                onClick={(e) => {
                  e.stopPropagation()
                  onOpenAnime(item.id)
                }}
                style={{
                  display: 'block',
                  textAlign: 'left',
                  maxWidth: '100%',
                  cursor: 'pointer',
                  fontSize: 13.5,
                  fontWeight: 700,
                  color: 'var(--text-primary)',
                  overflow: 'hidden',
                  textOverflow: 'ellipsis',
                  whiteSpace: 'nowrap',
                }}
              >
                {item.title}
              </button>
              <div
                style={{
                  fontSize: 11.5,
                  color: 'var(--accent)',
                  fontWeight: 600,
                  marginTop: 4,
                }}
              >
                Серия {item.episode || 1}
                {item.total_episodes ? ` из ${item.total_episodes}` : ''}
                {item.translation && ` • ${item.translation}`}
              </div>
              {item.total_episodes && item.total_episodes > 0 ? (
                <div
                  style={{
                    marginTop: 5,
                    height: 3,
                    borderRadius: 2,
                    background: 'rgba(255,255,255,0.08)',
                    overflow: 'hidden',
                  }}
                >
                  <div
                    style={{
                      width: `${Math.min(100, Math.round(((item.episode || 1) / item.total_episodes) * 100))}%`,
                      height: '100%',
                      background: 'var(--accent)',
                    }}
                  />
                </div>
              ) : item.duration && item.time ? (
                <div
                  style={{
                    fontSize: 10.5,
                    color: 'var(--text-dim)',
                    marginTop: 2,
                  }}
                >
                  {Math.floor(item.time / 60)} мин. /{' '}
                  {Math.floor(item.duration / 60)} мин.
                </div>
              ) : null}
            </div>

            <button
              className="mx-action"
              aria-label={'Продолжить ' + item.title}
              onClick={(e) => {
                e.stopPropagation()
                onResume(item)
              }}
            >
              ▶{' '}
              {item.time
                ? Math.floor(item.time / 60) +
                  ':' +
                  String(item.time % 60).padStart(2, '0')
                : ''}
            </button>
            <button
              onClick={(e) => onDeleteContinue(item.id, e)}
              aria-label="Удалить из продолжения просмотра"
              style={{
                background: 'none',
                border: 'none',
                color: 'var(--text-dim)',
                cursor: 'pointer',
                padding: 4,
              }}
              title="Удалить из списка"
            >
              <i className="ti ti-x" style={{ fontSize: 14 }} />
            </button>
          </div>
        ))}
      </div>
    </section>
  )
}
