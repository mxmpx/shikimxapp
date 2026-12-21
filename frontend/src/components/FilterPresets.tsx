import { useState } from 'react'
import { readLocal, storeLocal } from '../utils/device'

type Preset = { name: string; values: string[] }

export function FilterPresets({
  id,
  values,
  apply,
}: {
  id: string
  values: string[]
  apply: (values: string[]) => void
}) {
  const key = 'mx.filters.' + id
  const [sets, setSets] = useState(() => readLocal<Preset[]>(key, []))
  const [name, setName] = useState('')
  const [open, setOpen] = useState(false)

  function save(next: Preset[]) {
    setSets(next)
    storeLocal(key, next)
  }

  return (
    <div className={`mx-presets-card ${open ? 'is-open' : ''}`}>
      <button
        type="button"
        className="mx-presets-trigger"
        aria-expanded={open}
        onClick={() => setOpen((v) => !v)}
      >
        <span className="mx-presets-trigger-left">
          <i className="ti ti-bookmarks mx-presets-icon" aria-hidden="true" />
          <span className="mx-presets-title">Мои фильтры</span>
          {sets.length > 0 && (
            <span className="mx-presets-count">{sets.length}</span>
          )}
        </span>
        <i
          className={`ti ti-chevron-down mx-presets-chevron ${open ? 'is-open' : ''}`}
          aria-hidden="true"
        />
      </button>

      {open && (
        <div className="mx-presets-body">
          <form
            className="mx-presets-form"
            onSubmit={(e) => {
              e.preventDefault()
              const trimmed = name.trim()
              if (trimmed) {
                save(
                  [
                    { name: trimmed, values },
                    ...sets.filter((s) => s.name !== trimmed),
                  ].slice(0, 20)
                )
                setName('')
              }
            }}
          >
            <input
              className="mx2-input mx-presets-input"
              aria-label="Название набора"
              placeholder="Название набора фильтров..."
              maxLength={36}
              value={name}
              onChange={(e) => setName(e.target.value)}
            />
            <button
              type="submit"
              className="mx-presets-save-btn"
              disabled={!name.trim()}
            >
              <i className="ti ti-device-floppy" aria-hidden="true" />
              <span>Сохранить</span>
            </button>
          </form>

          {sets.length > 0 ? (
            <div className="mx-presets-chips">
              {sets.map((s) => (
                <div className="mx-presets-chip" key={s.name}>
                  <button
                    type="button"
                    className="mx-presets-chip-apply"
                    onClick={() => apply(s.values)}
                    title={`Применить набор «${s.name}»`}
                  >
                    <i className="ti ti-filter" aria-hidden="true" />
                    <span>{s.name}</span>
                  </button>
                  <button
                    type="button"
                    className="mx-presets-chip-del"
                    aria-label={'Удалить ' + s.name}
                    title={`Удалить «${s.name}»`}
                    onClick={() => save(sets.filter((x) => x !== s))}
                  >
                    <i className="ti ti-x" aria-hidden="true" />
                  </button>
                </div>
              ))}
            </div>
          ) : (
            <p className="mx-presets-empty">
              Сохраните текущие фильтры, чтобы быстро возвращаться к любимым
              подборкам.
            </p>
          )}
        </div>
      )}
    </div>
  )
}
