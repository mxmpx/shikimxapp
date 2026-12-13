import React from 'react'

const MANGA_STATUSES = [
  { status: 'watching', label: 'Читаю' },
  { status: 'planned', label: 'В планах' },
  { status: 'completed', label: 'Прочитано' },
  { status: 'on_hold', label: 'Отложено' },
  { status: 'dropped', label: 'Брошено' },
  { status: 'rereading', label: 'Перечитываю' },
]

const inputStyle: React.CSSProperties = {
  height: 34,
  borderRadius: 8,
  background: 'var(--input-bg)',
  border: '1px solid var(--input-border)',
  color: 'var(--text-primary)',
  padding: '0 8px',
  fontSize: 12.5,
  outline: 'none',
}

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
  onSave: () => void
  onDelete: () => void
}

export const MangaRateForm: React.FC<MangaRateFormProps> = ({
  status,
  setStatus,
  chapters,
  setChapters,
  totalChapters,
  volumes,
  setVolumes,
  totalVolumes,
  score,
  setScore,
  note,
  setNote,
  saving,
  saved,
  saveError,
  onSave,
  onDelete,
}) => {
  return (
    <div
      style={{
        background: 'var(--card-bg)',
        border: '1px solid var(--card-border)',
        borderRadius: 14,
        padding: '16px',
        marginBottom: 20,
      }}
    >
      <div
        style={{
          display: 'flex',
          alignItems: 'center',
          gap: 8,
          marginBottom: 12,
          fontWeight: 600,
          color: 'var(--text-primary)',
          fontSize: 14,
        }}
      >
        <i className="ti ti-checklist" style={{ color: 'var(--accent)' }} /> Мой
        прогресс
      </div>
      <div
        style={{
          display: 'grid',
          gridTemplateColumns: 'repeat(auto-fit, minmax(140px, 1fr))',
          gap: 10,
        }}
      >
        <label
          style={{
            display: 'flex',
            flexDirection: 'column',
            gap: 4,
            fontSize: 11,
            color: 'var(--text-dim)',
          }}
        >
          Статус
          <select
            id="manga-status-select"
            name="manga_status"
            value={status}
            onChange={(e) => setStatus(e.target.value)}
            style={inputStyle}
          >
            {MANGA_STATUSES.map((s) => (
              <option key={s.status} value={s.status}>
                {s.label}
              </option>
            ))}
          </select>
        </label>
        <label
          htmlFor="manga-chapters-input"
          style={{
            display: 'flex',
            flexDirection: 'column',
            gap: 4,
            fontSize: 11,
            color: 'var(--text-dim)',
          }}
        >
          Глав прочитано
          <input
            id="manga-chapters-input"
            name="chapters_read"
            type="number"
            min={0}
            max={totalChapters || undefined}
            value={chapters}
            onChange={(e) => setChapters(Number(e.target.value) || 0)}
            style={inputStyle}
          />
        </label>
        <label
          htmlFor="manga-volumes-input"
          style={{
            display: 'flex',
            flexDirection: 'column',
            gap: 4,
            fontSize: 11,
            color: 'var(--text-dim)',
          }}
        >
          Томов прочитано
          <input
            id="manga-volumes-input"
            name="volumes_read"
            type="number"
            min={0}
            max={totalVolumes || undefined}
            value={volumes}
            onChange={(e) => setVolumes(Number(e.target.value) || 0)}
            style={inputStyle}
          />
        </label>
        <label
          htmlFor="manga-score-input"
          style={{
            display: 'flex',
            flexDirection: 'column',
            gap: 4,
            fontSize: 11,
            color: 'var(--text-dim)',
          }}
        >
          Оценка (0–10)
          <input
            id="manga-score-input"
            name="score"
            type="number"
            min={0}
            max={10}
            value={score}
            onChange={(e) => setScore(Number(e.target.value) || 0)}
            style={inputStyle}
          />
        </label>
      </div>
      <textarea
        id="manga-note-textarea"
        name="note"
        aria-label="Заметка или отзыв о манге"
        value={note}
        onChange={(e) => setNote(e.target.value)}
        placeholder="Заметка или отзыв..."
        rows={3}
        style={{
          ...inputStyle,
          width: '100%',
          height: 'auto',
          marginTop: 10,
          padding: '8px 10px',
          resize: 'vertical',
          boxSizing: 'border-box',
        }}
      />
      <div
        style={{
          display: 'flex',
          alignItems: 'center',
          gap: 12,
          marginTop: 12,
        }}
      >
        <button
          onClick={onSave}
          disabled={saving}
          style={{
            padding: '8px 18px',
            borderRadius: 8,
            border: 'none',
            background: 'var(--accent-btn-bg)',
            color: '#ffffff',
            fontWeight: 600,
            fontSize: 12.5,
            cursor: saving ? 'default' : 'pointer',
            opacity: saving ? 0.7 : 1,
            display: 'flex',
            alignItems: 'center',
            gap: 6,
            boxShadow: 'var(--accent-btn-shadow)',
          }}
        >
          <i
            className={
              saving ? 'ti ti-loader animate-spin' : 'ti ti-device-floppy'
            }
          />
          {saving ? 'Сохранение...' : 'Сохранить'}
        </button>
        <button
          type="button"
          onClick={onDelete}
          disabled={saving}
          aria-label="Удалить мангу из списка"
          title="Удалить из списка"
          style={{
            padding: '8px 12px',
            borderRadius: 8,
            border: '1px solid rgba(239, 68, 68, 0.35)',
            background: 'rgba(239, 68, 68, 0.12)',
            color: '#f87171',
            fontWeight: 600,
            fontSize: 12.5,
            cursor: saving ? 'default' : 'pointer',
            display: 'flex',
            alignItems: 'center',
            gap: 6,
          }}
        >
          <i className="ti ti-trash" />
          Удалить
        </button>
        {saved && (
          <span
            style={{
              color: 'var(--success, #4ade80)',
              fontSize: 12.5,
              fontWeight: 500,
            }}
          >
            Сохранено
          </span>
        )}
        {saveError && (
          <span
            style={{
              color: 'var(--danger, #f87171)',
              fontSize: 12,
            }}
          >
            {saveError}
          </span>
        )}
      </div>
    </div>
  )
}
