import React from 'react'
import {
  clearEpisodeProgress,
  clearPreferredDubs,
} from '../../utils/playerPreferences'
import {
  clearLocalContinueWatching,
  clearSeenAlerts,
} from '../../utils/userSettings'

export interface StorageStats {
  progress: number
  dubs: number
  continueWatching: number
  seenAlerts: number
}

interface SettingsDataTabProps {
  storageStats: StorageStats
  refreshStats: () => void
  showToast: (message: string, type?: 'success' | 'error' | 'info') => void
  fileInputRef: React.RefObject<HTMLInputElement | null>
  handleExportSettings: () => void
  handleImportSettings: (e: React.ChangeEvent<HTMLInputElement>) => void
  confirmReset: boolean
  setConfirmReset: (value: boolean) => void
  handleResetAll: () => void
}

export function SettingsDataTab({
  storageStats,
  refreshStats,
  showToast,
  fileInputRef,
  handleExportSettings,
  handleImportSettings,
  confirmReset,
  setConfirmReset,
  handleResetAll,
}: SettingsDataTabProps) {
  return (
    <div className="mx-set-stack">
      <div className="mx-set-card">
        <div className="mx-set-card-head">
          <div>
            <div className="mx-set-card-title">Локальная память браузера</div>
            <div className="mx-set-card-desc">
              Управление сохранёнными таймкодами, озвучками и историей
            </div>
          </div>
        </div>

        <div className="mx-set-storage-list">
          <div className="mx-set-storage-row">
            <div>
              <div className="mx-set-row-title">
                Таймкоды серий
                <span className="mx-set-count">{storageStats.progress}</span>
              </div>
              <div className="mx-set-row-desc">
                Точные позиции паузы для продолжения с того же места
              </div>
            </div>
            <button
              type="button"
              className="mx-set-btn-ghost"
              disabled={storageStats.progress === 0}
              onClick={() => {
                clearEpisodeProgress()
                refreshStats()
                showToast('Таймкоды серий очищены', 'info')
              }}
            >
              Очистить
            </button>
          </div>

          <div className="mx-set-storage-row">
            <div>
              <div className="mx-set-row-title">
                Запомненные озвучки
                <span className="mx-set-count">{storageStats.dubs}</span>
              </div>
              <div className="mx-set-row-desc">
                Выбранные студии озвучки для отдельных тайтлов
              </div>
            </div>
            <button
              type="button"
              className="mx-set-btn-ghost"
              disabled={storageStats.dubs === 0}
              onClick={() => {
                clearPreferredDubs()
                refreshStats()
                showToast('Память озвучек очищена', 'info')
              }}
            >
              Очистить
            </button>
          </div>

          <div className="mx-set-storage-row">
            <div>
              <div className="mx-set-row-title">
                Локальное «Продолжить просмотр»
                <span className="mx-set-count">
                  {storageStats.continueWatching}
                </span>
              </div>
              <div className="mx-set-row-desc">
                Локальный кэш последних открытых серий
              </div>
            </div>
            <button
              type="button"
              className="mx-set-btn-ghost"
              disabled={storageStats.continueWatching === 0}
              onClick={() => {
                clearLocalContinueWatching()
                refreshStats()
                showToast('Локальная история просмотров очищена', 'info')
              }}
            >
              Очистить
            </button>
          </div>

          <div className="mx-set-storage-row">
            <div>
              <div className="mx-set-row-title">
                Просмотренные уведомления
                <span className="mx-set-count">{storageStats.seenAlerts}</span>
              </div>
              <div className="mx-set-row-desc">
                Метки прочитанных новых серий в колокольчике
              </div>
            </div>
            <button
              type="button"
              className="mx-set-btn-ghost"
              disabled={storageStats.seenAlerts === 0}
              onClick={() => {
                clearSeenAlerts()
                refreshStats()
                showToast('Метки уведомлений сброшены', 'info')
              }}
            >
              Сбросить
            </button>
          </div>
        </div>
      </div>

      {/* Backup export/import */}
      <div className="mx-set-card">
        <div className="mx-set-row">
          <div className="mx-set-row-info">
            <div className="mx-set-row-title">Резервная копия настроек</div>
            <div className="mx-set-row-desc">
              Перенесите оформление и параметры плеера на другое устройство
            </div>
          </div>
          <div className="mx-set-actions-inline">
            <button
              type="button"
              className="mx-set-btn-secondary"
              onClick={handleExportSettings}
            >
              <i className="ti ti-download" /> Экспорт
            </button>
            <button
              type="button"
              className="mx-set-btn-secondary"
              onClick={() => fileInputRef.current?.click()}
            >
              <i className="ti ti-upload" /> Импорт
            </button>
            <input
              ref={fileInputRef}
              type="file"
              accept="application/json,.json"
              className="sr-only"
              onChange={handleImportSettings}
            />
          </div>
        </div>
      </div>

      {/* Reset all settings */}
      <div className="mx-set-card mx-set-danger-card">
        <div className="mx-set-row">
          <div className="mx-set-row-info">
            <div className="mx-set-row-title">Сбросить все настройки</div>
            <div className="mx-set-row-desc">
              Вернёт оформление, плеер и интерфейс к заводским значениям
              (таймкоды и списки Shikimori не затронутся)
            </div>
          </div>
          <div className="mx-set-actions-inline">
            {confirmReset ? (
              <>
                <button
                  type="button"
                  className="mx-set-btn-danger"
                  onClick={handleResetAll}
                >
                  Подтвердить сброс
                </button>
                <button
                  type="button"
                  className="mx-set-btn-ghost"
                  onClick={() => setConfirmReset(false)}
                >
                  Отмена
                </button>
              </>
            ) : (
              <button
                type="button"
                className="mx-set-btn-danger"
                onClick={() => setConfirmReset(true)}
              >
                <i className="ti ti-refresh" /> Сбросить всё
              </button>
            )}
          </div>
        </div>
      </div>
    </div>
  )
}
