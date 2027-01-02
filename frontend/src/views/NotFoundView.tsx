import React from 'react'

interface NotFoundViewProps {
  path: string
  onGoHome: () => void
  onGoCatalog: () => void
}

export const NotFoundView: React.FC<NotFoundViewProps> = ({
  path,
  onGoHome,
  onGoCatalog,
}) => {
  return (
    <div
      className="page-container"
      style={{
        display: 'flex',
        alignItems: 'center',
        justifyContent: 'center',
        minHeight: 'calc(100vh - 160px)',
        padding: '32px 16px',
      }}
    >
      <section
        aria-labelledby="not-found-heading"
        style={{
          maxWidth: 480,
          width: '100%',
          textAlign: 'center',
          padding: '40px 28px',
          borderRadius: 16,
          background: 'var(--bg-surface, rgba(255, 255, 255, 0.03))',
          border: '1px solid var(--border-subtle, rgba(255, 255, 255, 0.08))',
        }}
      >
        <div
          aria-hidden="true"
          style={{
            fontSize: 56,
            fontWeight: 600,
            lineHeight: 1,
            letterSpacing: '-0.04em',
            color: 'var(--accent-primary, var(--accent))',
            marginBottom: 16,
          }}
        >
          404
        </div>
        <h2
          id="not-found-heading"
          style={{
            fontSize: 22,
            fontWeight: 600,
            color: 'var(--text-primary, #f3f4f6)',
            margin: '0 0 10px',
          }}
        >
          Страница не найдена
        </h2>
        <p
          style={{
            fontSize: 14,
            lineHeight: 1.55,
            color: 'var(--text-muted, #9ca3af)',
            margin: '0 0 24px',
            wordBreak: 'break-word',
          }}
        >
          Раздел{' '}
          <code
            style={{
              padding: '2px 6px',
              borderRadius: 6,
              background: 'rgba(255, 255, 255, 0.06)',
              color: 'var(--text-primary, #f3f4f6)',
              fontSize: 13,
            }}
          >
            {path}
          </code>{' '}
          не существует или был перемещён.
        </p>
        <div
          style={{
            display: 'flex',
            flexWrap: 'wrap',
            gap: 10,
            justifyContent: 'center',
          }}
        >
          <button
            type="button"
            onClick={onGoHome}
            style={{
              minHeight: 44,
              padding: '10px 20px',
              borderRadius: 10,
              border: 'none',
              background: 'var(--accent-primary, var(--accent))',
              color: '#0a0b0f',
              fontSize: 14,
              fontWeight: 600,
              cursor: 'pointer',
              display: 'inline-flex',
              alignItems: 'center',
              gap: 8,
            }}
          >
            <i className="ti ti-home" aria-hidden="true" />
            <span>На главную</span>
          </button>
          <button
            type="button"
            onClick={onGoCatalog}
            style={{
              minHeight: 44,
              padding: '10px 20px',
              borderRadius: 10,
              border:
                '1px solid var(--border-subtle, rgba(255, 255, 255, 0.14))',
              background: 'rgba(255, 255, 255, 0.04)',
              color: 'var(--text-primary, #f3f4f6)',
              fontSize: 14,
              fontWeight: 500,
              cursor: 'pointer',
              display: 'inline-flex',
              alignItems: 'center',
              gap: 8,
            }}
          >
            <i className="ti ti-compass" aria-hidden="true" />
            <span>Каталог аниме</span>
          </button>
        </div>
      </section>
    </div>
  )
}
