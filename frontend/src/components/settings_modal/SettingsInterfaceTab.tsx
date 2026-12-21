import { DeviceSettings } from '../DeviceSettings'
import React, { useEffect, useState } from 'react'
import { AllUserSettings, StartTabId } from '../../utils/userSettings'
import { SwitchRow } from './SettingsSwitchRow'
import {
  FcmPublicConfig,
  fetchPushConfig,
  isWebPushSupported,
  sendTestWebPush,
  subscribeWebPush,
  unsubscribeWebPush,
} from '../../utils/fcmPush'
import { useToast } from '../../context/ToastContext'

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
  const { showToast } = useToast()
  const [pushCfg, setPushCfg] = useState<FcmPublicConfig | null>(null)
  const [pushBusy, setPushBusy] = useState(false)
  const pushSupported = isWebPushSupported()

  useEffect(() => {
    let active = true
    fetchPushConfig()
      .then((cfg) => {
        if (active) setPushCfg(cfg)
      })
      .catch(() => {})
    return () => {
      active = false
    }
  }, [])

  const handleTogglePush = async () => {
    if (!pushCfg || pushBusy) return
    setPushBusy(true)
    try {
      if (pushCfg.subscribed) {
        await unsubscribeWebPush()
        setPushCfg((prev) =>
          prev ? { ...prev, subscribed: false, devices_count: 0 } : prev
        )
        showToast('Push-уведомления отключены', 'info')
      } else {
        const res = await subscribeWebPush(pushCfg)
        setPushCfg((prev) =>
          prev
            ? { ...prev, subscribed: true, devices_count: res.devices_count }
            : prev
        )
        showToast('Push-уведомления включены на этом устройстве!', 'success')
      }
    } catch (err) {
      showToast(
        err instanceof Error ? err.message : 'Ошибка настройки Push',
        'error'
      )
    } finally {
      setPushBusy(false)
    }
  }

  const handleTestPush = async () => {
    if (pushBusy) return
    setPushBusy(true)
    try {
      await sendTestWebPush()
      showToast('Тестовое push-уведомление отправлено', 'success')
    } catch (err) {
      showToast(
        err instanceof Error ? err.message : 'Не удалось отправить тест',
        'error'
      )
    } finally {
      setPushBusy(false)
    }
  }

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

        <div className="mx-set-row">
          <div className="mx-set-row-info">
            <div className="mx-set-row-title">
              <span>Push-уведомления (телефон и ПК)</span>
              {pushCfg?.subscribed && (
                <span className="mx-set-badge">Активно</span>
              )}
            </div>
            <div className="mx-set-row-desc">
              {!pushSupported
                ? 'Ваш браузер не поддерживает Web Push уведомления'
                : pushCfg && !pushCfg.enabled
                  ? 'Ожидает настройки Firebase Cloud Messaging (FCM) на сервере'
                  : pushCfg && !pushCfg.authenticated
                    ? 'Войдите через Shikimori или Google, чтобы получать push о новых сериях'
                    : 'Присылает системное уведомление о выходе новой серии из списка «Смотрю», даже если сайт закрыт'}
            </div>
          </div>
          <div className="mx-set-actions-inline">
            {pushCfg?.subscribed && pushCfg.sender_ready && (
              <button
                type="button"
                className="mx-set-btn-ghost"
                disabled={pushBusy}
                onClick={handleTestPush}
              >
                <i className="ti ti-bell-ringing" />
                <span>Тест</span>
              </button>
            )}
            <button
              type="button"
              className={
                pushCfg?.subscribed
                  ? 'mx-set-btn-ghost'
                  : 'mx-set-btn-secondary'
              }
              disabled={
                pushBusy ||
                !pushSupported ||
                !pushCfg?.enabled ||
                !pushCfg?.authenticated
              }
              onClick={handleTogglePush}
            >
              <i
                className={`ti ${pushCfg?.subscribed ? 'ti-bell-off' : 'ti-bell-plus'}`}
              />
              <span>
                {pushBusy
                  ? 'Подождите…'
                  : pushCfg?.subscribed
                    ? 'Отключить'
                    : 'Включить'}
              </span>
            </button>
          </div>
        </div>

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
