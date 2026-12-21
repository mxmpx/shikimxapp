import { useDevice, updateDevice, blocks } from '../utils/device'
import { TAB_CONFIG } from './header/NavigationTabs'
import { SwitchRow } from './settings_modal/SettingsSwitchRow'
import { useState, useEffect } from 'react'

let promptInstall: (Event & { prompt: () => Promise<void> }) | undefined
window.addEventListener('beforeinstallprompt', (e) => {
  e.preventDefault()
  promptInstall = e as typeof promptInstall
  window.dispatchEvent(new Event('mx-install'))
})

const DEVICE_SWITCHES = [
  {
    key: 'oled',
    title: 'Чёрный фон OLED',
    description:
      'Глубокий чёрный фон (#000) для экономии заряда на AMOLED-экранах',
  },
  {
    key: 'compact',
    title: 'Компактный каталог',
    description: 'Уменьшает отступы и скрывает лишние подписи в сетке карточек',
  },
  {
    key: 'preview',
    title: 'Кадры при наведении на шкалу MP4',
    description: 'Показывает миниатюру кадра при наведении на таймлайн плеера',
  },
  {
    key: 'prefetch',
    title: 'Подгружать следующую серию AniLibria',
    description: 'Заранее готовит следующий эпизод для более быстрого перехода',
  },
] as const

export function DeviceSettings() {
  const p = useDevice()
  const [install, setInstall] = useState(!!promptInstall)
  const [open, setOpen] = useState(false)

  useEffect(() => {
    const ready = () => setInstall(true)
    window.addEventListener('mx-install', ready)
    return () => window.removeEventListener('mx-install', ready)
  }, [])

  const isDefaultLayout =
    p.hidden.length === 0 &&
    p.order.length === blocks.length &&
    p.order.every((item, idx) => item === blocks[idx])

  return (
    <div className={`mx-set-card mx-device-card ${open ? 'is-open' : ''}`}>
      <button
        type="button"
        className="mx-device-trigger"
        aria-expanded={open}
        onClick={() => setOpen((v) => !v)}
      >
        <span className="mx-device-trigger-left">
          <span className="mx-device-icon" aria-hidden="true">
            <i className="ti ti-devices" />
          </span>
          <span className="mx-device-trigger-text">
            <span className="mx-set-card-title">На этом устройстве</span>
            <span className="mx-set-card-desc">
              Локальные параметры браузера, сетки и разделов главной
            </span>
          </span>
        </span>
        <i
          className={`ti ti-chevron-down mx-device-chevron ${open ? 'is-open' : ''}`}
          aria-hidden="true"
        />
      </button>

      {open && (
        <div className="mx-device-body">
          {install && (
            <>
              <div className="mx-set-row">
                <div className="mx-set-row-info">
                  <div className="mx-set-row-title">Установить Shiki MX</div>
                  <div className="mx-set-row-desc">
                    Добавить приложение на рабочий стол для быстрого запуска
                  </div>
                </div>
                <button
                  type="button"
                  className="mx-set-btn-secondary"
                  onClick={() => {
                    void promptInstall?.prompt()
                    promptInstall = undefined
                    setInstall(false)
                  }}
                >
                  <i className="ti ti-download" />
                  <span>Установить</span>
                </button>
              </div>
              <div className="mx-set-divider" />
            </>
          )}

          {DEVICE_SWITCHES.map((item, idx) => (
            <div key={item.key}>
              {idx > 0 && <div className="mx-set-divider" />}
              <SwitchRow
                title={item.title}
                description={item.description}
                checked={p[item.key]}
                onChange={(next) => updateDevice({ [item.key]: next })}
              />
            </div>
          ))}

          <div className="mx-set-divider" />

          <div className="mx-set-row">
            <div className="mx-set-row-info">
              <div className="mx-set-row-title">Ширина карточек</div>
              <div className="mx-set-row-desc">
                Минимальная ширина постера в каталоге и списках
              </div>
            </div>
            <select
              aria-label="Ширина карточек"
              className="mx2-input mx-set-select"
              value={p.size}
              onChange={(e) => updateDevice({ size: Number(e.target.value) })}
            >
              {[0, 120, 150, 180, 210].map((n) => (
                <option key={n} value={n}>
                  {n ? `${n} px` : 'Авто'}
                </option>
              ))}
            </select>
          </div>

          <div className="mx-set-divider" />

          <div className="mx-set-row">
            <div className="mx-set-row-info">
              <div className="mx-set-row-title">Четвёртая кнопка внизу</div>
              <div className="mx-set-row-desc">
                Быстрая вкладка на нижней навигационной панели телефона
              </div>
            </div>
            <select
              aria-label="Четвёртая кнопка внизу"
              className="mx2-input mx-set-select"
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
          </div>

          <div className="mx-set-divider" />

          <div className="mx-device-blocks-section">
            <div className="mx-device-blocks-head">
              <div>
                <div className="mx-set-row-title">Разделы главной</div>
                <div className="mx-set-row-desc">
                  Управляйте видимостью и порядком блоков на вкладке Обзор
                </div>
              </div>
              <button
                type="button"
                className="mx-set-btn-ghost"
                disabled={isDefaultLayout}
                onClick={() => updateDevice({ order: blocks, hidden: [] })}
              >
                <i className="ti ti-rotate-2" />
                <span>Сбросить</span>
              </button>
            </div>

            <div className="mx-device-blocks-list">
              {p.order.map((title, i) => {
                const visible = !p.hidden.includes(title)
                return (
                  <div
                    className={`mx-device-block-row ${visible ? '' : 'is-hidden'}`}
                    key={title}
                  >
                    <div className="mx-device-block-left">
                      <button
                        type="button"
                        role="switch"
                        aria-checked={visible}
                        aria-label={`Показывать раздел «${title}»`}
                        className={`mx-switch mx-switch-sm ${visible ? 'is-on' : ''}`}
                        onClick={() =>
                          updateDevice({
                            hidden: visible
                              ? [...p.hidden, title]
                              : p.hidden.filter((x) => x !== title),
                          })
                        }
                      >
                        <span className="mx-switch-thumb" />
                      </button>
                      <span className="mx-device-block-title">{title}</span>
                    </div>

                    <div className="mx-device-block-actions">
                      {([-1, 1] as const).map((d) => (
                        <button
                          key={d}
                          type="button"
                          className="mx-device-order-btn"
                          aria-label={`${title} ${d < 0 ? 'выше' : 'ниже'}`}
                          title={d < 0 ? 'Поднять выше' : 'Опустить ниже'}
                          disabled={!p.order[i + d]}
                          onClick={() => {
                            const order = [...p.order]
                            order.splice(i + d, 0, ...order.splice(i, 1))
                            updateDevice({ order })
                          }}
                        >
                          <i
                            className={`ti ${d < 0 ? 'ti-chevron-up' : 'ti-chevron-down'}`}
                          />
                        </button>
                      ))}
                    </div>
                  </div>
                )
              })}
            </div>
          </div>
        </div>
      )}
    </div>
  )
}
