import React, { useState } from 'react'
import { MxSelect, MxSelectOption } from '../MxSelect'
import { SectionLabel, StarIcon } from '../AnimeModalIcons'

const MANGA_STATUS_OPTIONS: MxSelectOption[] = [
  { value: 'watching', label: 'Читаю', dotColor: 'var(--info)' },
  { value: 'planned', label: 'В планах', dotColor: 'var(--accent)' },
  { value: 'completed', label: 'Прочитано', dotColor: 'var(--success)' },
  { value: 'on_hold', label: 'Отложено', dotColor: '#eab308' },
  { value: 'dropped', label: 'Брошено', dotColor: 'var(--danger)' },
  { value: 'rereading', label: 'Перечитываю', dotColor: 'var(--accent)' },
]

interface MangaRateFormProps {
  status: string
  setStatus: (val: string) => void
  chapters: number
  setChapters: (val: number) => void
  totalChapters?: number
  volumes: number
  setVolumes: (val: number) => void
  totalVolumes?: number
  score: number
  setScore: (val: number) => void
  note: string
  setNote: (val: string) => void
  saving: boolean
  saved: boolean
  saveError: string | null
  hasRate: boolean
  isRanobe?: boolean
  onSave: () => void
  onDelete: () => void
}

export const MangaRateForm: React.FC<MangaRateFormProps> = ({
  status,
  setStatus,
  chapters,
  setChapters,
  totalChapters = 0,
  volumes,
  setVolumes,
  totalVolumes = 0,
  score,
  setScore,
  note,
  setNote,
  saving,
  saved,
  saveError,
  hasRate,
  isRanobe = false,
  onSave,
  onDelete,
}) => {
  const [hoverRating, setHoverRating] = useState(0)
  const [expanded, setExpanded] = useState(false)

  const stepChapters = (delta: number) => {
    const next = Math.max(0, chapters + delta)
    setChapters(totalChapters > 0 ? Math.min(totalChapters, next) : next)
  }

  const stepVolumes = (delta: number) => {
    const next = Math.max(0, volumes + delta)
    setVolumes(totalVolumes > 0 ? Math.min(totalVolumes, next) : next)
  }

  return (
    <div
      style={{
        background: 'var(--card-bg)',
        border: '1px solid var(--card-border)',
        borderRadius: 16,
        padding: '14px 14px',
        display: 'flex',
        flexDirection: 'column',
        gap: 10,
      }}
    >
      <div
        style={{
          display: 'flex',
          alignItems: 'center',
          justifyContent: 'space-between',
          gap: 8,
        }}
      >
        <SectionLabel icon="ti ti-bookmark" style={{ marginBottom: 0 }}>
          МОЙ СПИСОК
        </SectionLabel>
        <button
          type="button"
          className="mx-tracker-expand-btn"
          onClick={() => setExpanded((v) => !v)}
          aria-expanded={expanded}
          title="Тома, оценка и личная заметка"
        >
          {score > 0 && (
            <span style={{ color: 'var(--score-color)', fontWeight: 700 }}>
              ★ {score}
            </span>
          )}
          <span>{expanded ? 'Скрыть' : 'Тома и оценка'}</span>
          <i
            className={`ti ${expanded ? 'ti-chevron-up' : 'ti-chevron-down'}`}
          />
        </button>
      </div>

      {/* Status Dropdown */}
      <MxSelect
        label="Статус чтения"
        icon="ti ti-bookmark"
        value={status}
        onChange={(v) => setStatus(String(v))}
        options={MANGA_STATUS_OPTIONS}
        flex="0 0 auto"
        minWidth="100%"
      />

      {/* Chapters Stepper */}
      <div>
        <div
          style={{
            color: 'var(--text-dim)',
            fontSize: 11,
            marginBottom: 6,
            fontWeight: 500,
          }}
        >
          Прогресс глав
        </div>
        <div style={{ display: 'flex', alignItems: 'center', gap: 6 }}>
          <button
            type="button"
            onClick={() => stepChapters(-1)}
            disabled={chapters <= 0}
            aria-label="Уменьшить прочитанные главы"
            style={stepperBtnStyle(chapters <= 0)}
          >
            <i className="ti ti-minus" />
          </button>
          <div style={counterBoxStyle}>
            <i
              className="ti ti-book-2"
              style={{ fontSize: 13, color: 'var(--accent)' }}
            />
            <input
              id="manga-chapters-input"
              aria-label="Глав прочитано"
              type="number"
              min={0}
              max={totalChapters || undefined}
              value={chapters}
              onChange={(e) =>
                setChapters(Math.max(0, Number(e.target.value) || 0))
              }
              style={inlineNumberInputStyle}
            />
            <span style={{ color: 'var(--text-dim)', fontSize: 11 }}>
              / {totalChapters || '?'} гл.
            </span>
          </div>
          <button
            type="button"
            onClick={() => stepChapters(1)}
            disabled={totalChapters > 0 && chapters >= totalChapters}
            aria-label="Увеличить прочитанные главы"
            style={stepperBtnStyle(
              totalChapters > 0 && chapters >= totalChapters
            )}
          >
            <i className="ti ti-plus" />
          </button>
        </div>
      </div>

      {/* Collapsible Volumes + 10 Stars Rating + Personal Note */}
      {expanded && (
        <>
          <div>
            <div
              style={{
                color: 'var(--text-dim)',
                fontSize: 11,
                marginBottom: 6,
                fontWeight: 500,
              }}
            >
              Прогресс томов
            </div>
            <div style={{ display: 'flex', alignItems: 'center', gap: 6 }}>
              <button
                type="button"
                onClick={() => stepVolumes(-1)}
                disabled={volumes <= 0}
                aria-label="Уменьшить прочитанные тома"
                style={stepperBtnStyle(volumes <= 0)}
              >
                <i className="ti ti-minus" />
              </button>
              <div style={counterBoxStyle}>
                <i
                  className="ti ti-books"
                  style={{ fontSize: 13, color: 'var(--accent)' }}
                />
                <input
                  id="manga-volumes-input"
                  aria-label="Томов прочитано"
                  type="number"
                  min={0}
                  max={totalVolumes || undefined}
                  value={volumes}
                  onChange={(e) =>
                    setVolumes(Math.max(0, Number(e.target.value) || 0))
                  }
                  style={inlineNumberInputStyle}
                />
                <span style={{ color: 'var(--text-dim)', fontSize: 11 }}>
                  / {totalVolumes || '?'} том.
                </span>
              </div>
              <button
                type="button"
                onClick={() => stepVolumes(1)}
                disabled={totalVolumes > 0 && volumes >= totalVolumes}
                aria-label="Увеличить прочитанные тома"
                style={stepperBtnStyle(
                  totalVolumes > 0 && volumes >= totalVolumes
                )}
              >
                <i className="ti ti-plus" />
              </button>
            </div>
          </div>

          {/* 10 Stars Rating */}
          <div>
            <div
              style={{
                display: 'flex',
                justifyContent: 'space-between',
                alignItems: 'center',
                marginBottom: 8,
              }}
            >
              <span
                style={{
                  color: 'var(--text-dim)',
                  fontSize: 11,
                  fontWeight: 500,
                }}
              >
                Моя оценка
              </span>
              <span
                style={{
                  color: 'var(--score-color)',
                  fontSize: 12,
                  fontWeight: 700,
                  display: 'flex',
                  alignItems: 'center',
                  gap: 5,
                }}
              >
                <StarIcon filled={true} size={14} />
                {hoverRating || score || '—'} / 10
              </span>
            </div>
            <div
              style={{
                display: 'flex',
                gap: 2,
                justifyContent: 'space-between',
              }}
            >
              {Array.from({ length: 10 }, (_, i) => i + 1).map((n) => {
                const isStarFilled = n <= (hoverRating || score)
                return (
                  <button
                    key={n}
                    type="button"
                    onMouseEnter={() => setHoverRating(n)}
                    onMouseLeave={() => setHoverRating(0)}
                    onClick={() => setScore(n === score ? 0 : n)}
                    aria-label={`Оценить на ${n} из 10`}
                    style={{
                      flex: 1,
                      border: 'none',
                      background: 'none',
                      cursor: 'pointer',
                      padding: '4px 0',
                      transition: 'transform 0.15s ease',
                      transform:
                        n === (hoverRating || score)
                          ? 'scale(1.25)'
                          : 'scale(1)',
                      display: 'flex',
                      alignItems: 'center',
                      justifyContent: 'center',
                    }}
                  >
                    <StarIcon filled={isStarFilled} size={18} />
                  </button>
                )
              })}
            </div>
          </div>

          {/* Personal Note */}
          <div>
            <div
              style={{
                display: 'flex',
                justifyContent: 'space-between',
                alignItems: 'center',
                marginBottom: 6,
              }}
            >
              <span
                style={{
                  color: 'var(--text-dim)',
                  fontSize: 11,
                  fontWeight: 500,
                }}
              >
                Личная заметка
              </span>
              <span style={{ color: 'var(--text-dim)', fontSize: 10 }}>
                ↕ можно растягивать
              </span>
            </div>
            <textarea
              id="manga-note-textarea"
              name="note"
              aria-label={
                isRanobe ? 'Личная заметка о ранобэ' : 'Личная заметка о манге'
              }
              value={note}
              onChange={(e) => setNote(e.target.value)}
              placeholder="Заметка или отзыв..."
              rows={2}
              style={{
                width: '100%',
                borderRadius: 10,
                background: 'var(--input-bg)',
                border: '1px solid var(--input-border)',
                color: 'var(--text-primary)',
                padding: '8px 10px',
                fontSize: 12,
                resize: 'vertical',
                boxSizing: 'border-box',
                outline: 'none',
              }}
            />
          </div>
        </>
      )}

      {saveError && (
        <div style={{ color: 'var(--danger)', fontSize: 11.5 }}>
          {saveError}
        </div>
      )}

      <div style={{ display: 'flex', alignItems: 'center', gap: 8 }}>
        <button
          type="button"
          onClick={onSave}
          disabled={saving}
          style={{
            flex: 1,
            height: 36,
            borderRadius: 10,
            border: 'none',
            background: saved ? 'var(--success)' : 'var(--accent)',
            color: '#090a10',
            fontWeight: 700,
            fontSize: 12.5,
            cursor: saving ? 'default' : 'pointer',
            opacity: saving ? 0.7 : 1,
            display: 'inline-flex',
            alignItems: 'center',
            justifyContent: 'center',
            gap: 6,
          }}
        >
          <i
            className={
              saving
                ? 'ti ti-loader animate-spin'
                : saved
                  ? 'ti ti-check'
                  : 'ti ti-device-floppy'
            }
          />
          <span>
            {saving ? 'Сохранение...' : saved ? 'Сохранено' : 'Сохранить'}
          </span>
        </button>

        {hasRate && (
          <button
            type="button"
            onClick={onDelete}
            disabled={saving}
            aria-label={
              isRanobe ? 'Удалить ранобэ из списка' : 'Удалить мангу из списка'
            }
            title="Удалить из списка"
            style={{
              width: 36,
              height: 36,
              borderRadius: 10,
              border: '1px solid rgba(var(--danger-rgb), 0.35)',
              background: 'rgba(var(--danger-rgb), 0.1)',
              color: 'var(--danger)',
              cursor: saving ? 'default' : 'pointer',
              display: 'inline-flex',
              alignItems: 'center',
              justifyContent: 'center',
              fontSize: 15,
              flexShrink: 0,
            }}
          >
            <i className="ti ti-trash" />
          </button>
        )}
      </div>
    </div>
  )
}

const stepperBtnStyle = (disabled: boolean): React.CSSProperties => ({
  width: 34,
  height: 34,
  borderRadius: 9,
  border: '1px solid rgba(var(--accent-rgb), 0.28)',
  background: 'rgba(var(--accent-rgb), 0.1)',
  color: disabled ? 'var(--text-dim)' : 'var(--accent)',
  opacity: disabled ? 0.5 : 1,
  fontWeight: 700,
  cursor: disabled ? 'not-allowed' : 'pointer',
  display: 'flex',
  alignItems: 'center',
  justifyContent: 'center',
  flexShrink: 0,
})

const counterBoxStyle: React.CSSProperties = {
  flex: 1,
  minWidth: 0,
  display: 'flex',
  alignItems: 'center',
  justifyContent: 'center',
  gap: 6,
  padding: '6px 10px',
  borderRadius: 9,
  background: 'var(--input-bg)',
  border: '1px solid var(--input-border)',
  color: 'var(--text-primary)',
  fontSize: 12.5,
  fontWeight: 600,
}

const inlineNumberInputStyle: React.CSSProperties = {
  width: 44,
  border: 'none',
  background: 'transparent',
  color: 'var(--text-primary)',
  textAlign: 'center',
  fontSize: 12.5,
  fontWeight: 700,
  fontFamily: 'ui-monospace, SFMono-Regular, monospace',
  outline: 'none',
}
