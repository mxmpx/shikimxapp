import { useDevice, updateDevice, blocks } from '../utils/device'
import { TAB_CONFIG } from './header/NavigationTabs'
import { useState, useEffect } from 'react'
let promptInstall: (Event & { prompt: () => Promise<void> }) | undefined
window.addEventListener('beforeinstallprompt', (e) => {
  e.preventDefault()
  promptInstall = e as typeof promptInstall
  window.dispatchEvent(new Event('mx-install'))
})
export function DeviceSettings() {
  const p = useDevice()
  const [install, setInstall] = useState(!!promptInstall)
  useEffect(() => {
    const ready = () => setInstall(true)
    window.addEventListener('mx-install', ready)
    return () => window.removeEventListener('mx-install', ready)
  }, [])
  return (
    <details className="mx-set-card mx-device">
      <summary>На этом устройстве</summary>
      {install && (
        <button
          className="mx-action"
          onClick={() => {
            void promptInstall?.prompt()
            promptInstall = undefined
            setInstall(false)
          }}
        >
          Установить Shiki MX
        </button>
      )}
      {(
        [
          ['oled', 'Чёрный фон OLED'],
          ['compact', 'Компактный каталог'],
          ['preview', 'Кадры при наведении на шкалу MP4'],
          ['prefetch', 'Подгружать следующую серию AniLibria'],
        ] as const
      ).map(([k, title]) => (
        <label key={k}>
          {title}
          <input
            type="checkbox"
            checked={p[k]}
            onChange={() => updateDevice({ [k]: !p[k] })}
          />
        </label>
      ))}
      <label>
        Ширина карточек
        <select
          className="mx-action"
          value={p.size}
          onChange={(e) => updateDevice({ size: Number(e.target.value) })}
        >
          {[0, 120, 150, 180, 210].map((n) => (
            <option key={n} value={n}>
              {n ? n + ' px' : 'Авто'}
            </option>
          ))}
        </select>
      </label>
      <label>
        Четвёртая кнопка внизу
        <select
          className="mx-action"
          value={p.shortcut}
          onChange={(e) => updateDevice({ shortcut: e.target.value })}
        >
          {Object.entries(TAB_CONFIG)
            .filter(
              ([id]) => !['profile', 'catalog-anime', 'rates'].includes(id)
            )
            .map(([key, t]) => (
              <option key={key} value={key}>
                {t.label}
              </option>
            ))}
        </select>
      </label>
      <strong>Разделы главной</strong>
      {p.order.map((title, i) => (
        <div className="mx-tools" key={title}>
          <label>
            <input
              type="checkbox"
              checked={!p.hidden.includes(title)}
              onChange={(e) =>
                updateDevice({
                  hidden: e.target.checked
                    ? p.hidden.filter((x) => x !== title)
                    : [...p.hidden, title],
                })
              }
            />
            {title}
          </label>
          {[-1, 1].map((d) => (
            <button
              key={d}
              className="mx-action"
              aria-label={title + (d < 0 ? ' выше' : ' ниже')}
              disabled={!p.order[i + d]}
              onClick={() => {
                const order = [...p.order]
                order.splice(i + d, 0, ...order.splice(i, 1))
                updateDevice({ order })
              }}
            >
              {d < 0 ? '↑' : '↓'}
            </button>
          ))}
        </div>
      ))}
      <button
        className="mx-action"
        onClick={() => updateDevice({ order: blocks, hidden: [] })}
      >
        Сбросить порядок и видимость
      </button>
    </details>
  )
}
