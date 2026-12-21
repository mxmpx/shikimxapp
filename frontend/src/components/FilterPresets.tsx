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
  function save(next: Preset[]) {
    setSets(next)
    storeLocal(key, next)
  }
  return (
    <details className="mx-presets">
      <summary style={{ cursor: 'pointer' }}>Мои фильтры</summary>
      <form
        className="mx-tools"
        onSubmit={(e) => {
          e.preventDefault()
          if (name.trim()) {
            save(
              [
                { name: name.trim(), values },
                ...sets.filter((s) => s.name !== name.trim()),
              ].slice(0, 20)
            )
            setName('')
          }
        }}
      >
        <input
          className="mx-action"
          aria-label="Название набора"
          placeholder="Название набора"
          maxLength={36}
          value={name}
          onChange={(e) => setName(e.target.value)}
        />
        <button className="mx-action">Сохранить</button>
      </form>
      {sets.map((s) => (
        <div className="mx-tools" key={s.name}>
          <button className="mx-action" onClick={() => apply(s.values)}>
            {s.name}
          </button>
          <button
            className="mx-action"
            aria-label={'Удалить ' + s.name}
            onClick={() => save(sets.filter((x) => x !== s))}
          >
            ×
          </button>
        </div>
      ))}
    </details>
  )
}
