import { DeviceSettings } from '../DeviceSettings'
import React from 'react'
import { AllUserSettings, StartTabId } from '../../utils/userSettings'
import { SwitchRow } from './SettingsSwitchRow'

const START_TAB_OPTIONS: { value: StartTabId; label: string }[] = [
  { value: 'profile', label: 'Обзор (главная)' },
  { value: 'catalog-anime', label: 'Каталог аниме' },
  { value: 'rates', label: 'Мои списки' },
  { value: 'calendar', label: 'Календарь онгоингов' },
  { value: 'top100', label: 'Топ-100' },
]

interface SettingsInterfaceTabProps {
  interfaceSettings: AllUserSettings['interface']
  updateInterface: (patch: Partial<AllUserSettings['interface']>) => void
  onOpenShortcuts?: () => void
  onCloseModal: () => void
}

export function SettingsInterfaceTab({
  interfaceSettings,
  updateInterface,
  onOpenShortcuts,
  onCloseModal,
}: SettingsInterfaceTabProps) {
  return (
    <div className="mx-set-stack">
      <DeviceSettings />
      <div className="mx-set-card">
        <div className="mx-set-row">
          <div className="mx-set-row-info">
            <div className="mx-set-row-title">Стартовая страница</div>
            <div className="mx-set-row-desc">
              Какой раздел открывать при переходе на главную (/)
            </div>
          </div>
          <select
            aria-label="Стартовая страница"
            className="mx2-input mx-set-select"
            value={interfaceSettings.startTab}
            onChange={(e) =>
              updateInterface({
                startTab: e.target.value as StartTabId,
              })
            }
          >
            {START_TAB_OPTIONS.map((t) => (
              <option key={t.value} value={t.value}>
                {t.label}
              </option>
            ))}
          </select>
        </div>

        <div className="mx-set-divider" />

        <SwitchRow
          title="Уведомления о новых сериях онгоингов"
          description="Показывать колокольчик в шапке при выходе новых серий из вашего списка «Смотрю»"
          checked={interfaceSettings.episodeAlerts}
          onChange={(v) => updateInterface({ episodeAlerts: v })}
        />

        <div className="mx-set-divider" />

        <SwitchRow
          title="Блок «Продолжить просмотр» на главной"
          description="Отображает последние просмотренные тайтлы в верхней части вкладки Обзор"
          checked={interfaceSettings.showContinueWatching}
          onChange={(v) => updateInterface({ showContinueWatching: v })}
        />
      </div>

      <div className="mx-set-card">
        <div className="mx-set-row">
          <div className="mx-set-row-info">
            <div className="mx-set-row-title">
              Командная палитра и горячие клавиши
            </div>
            <div className="mx-set-row-desc">
              Быстрый поиск по разделам и тайтлам —{' '}
              <kbd className="mx-kbd">Ctrl</kbd> +{' '}
              <kbd className="mx-kbd">K</kbd>, шпаргалка —{' '}
              <kbd className="mx-kbd">?</kbd>
            </div>
          </div>
          {onOpenShortcuts && (
            <button
              type="button"
              className="mx-set-btn-secondary"
              onClick={() => {
                onCloseModal()
                onOpenShortcuts()
              }}
            >
              Открыть список
            </button>
          )}
        </div>
      </div>
    </div>
  )
}
