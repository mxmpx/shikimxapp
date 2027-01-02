import React, { useEffect, useState } from 'react'
import {
  clearEpisodeProgress,
  clearPreferredDubs,
} from '../../utils/playerPreferences'
import {
  clearLocalContinueWatching,
  clearSeenAlerts,
} from '../../utils/userSettings'
import {
  GoogleIntegrationsStatus,
  backupToGoogleDrive,
  disconnectGoogleDrive,
  exportListsToGoogleSheets,
  fetchGoogleIntegrationsStatus,
  restoreFromGoogleDrive,
} from '../../api/googleWorkspace'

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
  const [gStatus, setGStatus] = useState<GoogleIntegrationsStatus | null>(null)
  const [driveBusy, setDriveBusy] = useState(false)
  const [sheetsBusy, setSheetsBusy] = useState(false)

  useEffect(() => {
    let active = true
    fetchGoogleIntegrationsStatus()
      .then((s) => {
        if (active) setGStatus(s)
      })
      .catch(() => {})
    return () => {
      active = false
    }
  }, [])

  const handleDriveBackup = async () => {
    if (driveBusy) return
    setDriveBusy(true)
    try {
      const res = await backupToGoogleDrive()
      if (res.needs_connect && res.connect_url) {
        window.location.href = res.connect_url
        return
      }
      setGStatus((prev) =>
        prev
          ? {
              ...prev,
              drive_connected: true,
              last_drive_backup_at:
                res.last_drive_backup_at || prev.last_drive_backup_at,
            }
          : prev
      )
      showToast('Копия сохранена в Google Диск', 'success')
    } catch (err) {
      showToast(
        err instanceof Error
          ? err.message
          : 'Не удалось сохранить копию в Google Диск',
        'error'
      )
    } finally {
      setDriveBusy(false)
    }
  }

  const handleDriveRestore = async () => {
    if (driveBusy) return
    setDriveBusy(true)
    try {
      const res = await restoreFromGoogleDrive()
      if (res.needs_connect && res.connect_url) {
        window.location.href = res.connect_url
        return
      }
      const c = res.counts
      showToast(
        c
          ? `Восстановлено из Google Диска: списков ${c.rates}, избранного ${c.favourites}, истории ${c.continue_watching}`
          : 'Данные восстановлены из Google Диска',
        'success'
      )
      refreshStats()
    } catch (err) {
      showToast(
        err instanceof Error ? err.message : 'Ошибка восстановления из Диска',
        'error'
      )
    } finally {
      setDriveBusy(false)
    }
  }

  const handleDriveDisconnect = async () => {
    if (driveBusy) return
    setDriveBusy(true)
    try {
      await disconnectGoogleDrive()
      setGStatus((prev) =>
        prev
          ? {
              ...prev,
              drive_connected: false,
              calendar_connected: false,
              sheets_connected: false,
              tasks_connected: false,
              last_drive_backup_at: '',
            }
          : prev
      )
      showToast('Интеграции Google отключены', 'info')
    } catch (err) {
      showToast(
        err instanceof Error ? err.message : 'Не удалось отключить Google',
        'error'
      )
    } finally {
      setDriveBusy(false)
    }
  }

  const handleSheetsExport = async () => {
    if (sheetsBusy) return
    setSheetsBusy(true)
    try {
      const res = await exportListsToGoogleSheets()
      if (res.needs_connect && res.connect_url) {
        window.location.href = res.connect_url
        return
      }
      setGStatus((prev) => (prev ? { ...prev, sheets_connected: true } : prev))
      showToast(
        `Таблица создана: аниме ${res.anime_count ?? 0}, манга ${res.manga_count ?? 0}`,
        'success'
      )
      if (res.spreadsheet_url) {
        window.open(res.spreadsheet_url, '_blank', 'noopener,noreferrer')
      }
    } catch (err) {
      showToast(
        err instanceof Error ? err.message : 'Ошибка экспорта в Google Таблицы',
        'error'
      )
    } finally {
      setSheetsBusy(false)
    }
  }

  const lastBackupText = gStatus?.last_drive_backup_at
    ? new Date(gStatus.last_drive_backup_at).toLocaleString('ru-RU', {
        day: '2-digit',
        month: 'short',
        hour: '2-digit',
        minute: '2-digit',
      })
    : ''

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
                Список последних открытых серий на этом устройстве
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

      {/* Google Drive Cloud Backup */}
      <div className="mx-set-card">
        <div className="mx-set-row">
          <div className="mx-set-row-info">
            <div className="mx-set-row-title">
              <span>Резервная копия в Google Диске</span>
              {gStatus?.drive_connected && (
                <span className="mx-set-badge">Подключён</span>
              )}
            </div>
            <div className="mx-set-row-desc">
              {!gStatus?.enabled
                ? 'Интеграция с Google временно недоступна'
                : !gStatus?.authenticated
                  ? 'Войдите в аккаунт, чтобы сохранять списки, настройки и историю в скрытой папке Google Диска'
                  : lastBackupText
                    ? `Списки, избранное, настройки и «Продолжить просмотр» хранятся в скрытой папке приложения. Последнее сохранение: ${lastBackupText}`
                    : 'Сохраняет списки, избранное, настройки и «Продолжить просмотр» в скрытой папке Google Диска'}
            </div>
          </div>
          <div className="mx-set-actions-inline">
            {gStatus?.drive_connected ? (
              <>
                <button
                  type="button"
                  className="mx-set-btn-secondary"
                  disabled={driveBusy}
                  onClick={handleDriveBackup}
                >
                  <i className="ti ti-cloud-upload" />
                  <span>{driveBusy ? 'Загрузка…' : 'Сохранить'}</span>
                </button>
                <button
                  type="button"
                  className="mx-set-btn-ghost"
                  disabled={driveBusy}
                  onClick={handleDriveRestore}
                >
                  <i className="ti ti-cloud-download" />
                  <span>Восстановить</span>
                </button>
                <button
                  type="button"
                  className="mx-set-btn-ghost"
                  disabled={driveBusy}
                  title="Отключить Google Диск и Календарь"
                  onClick={handleDriveDisconnect}
                >
                  <i className="ti ti-unlink" />
                </button>
              </>
            ) : (
              <a
                href="/auth/google/connect?scope=drive&next=/settings"
                className="mx-set-btn-secondary"
                style={{
                  textDecoration: 'none',
                  pointerEvents:
                    !gStatus?.enabled || !gStatus?.authenticated
                      ? 'none'
                      : 'auto',
                  opacity:
                    !gStatus?.enabled || !gStatus?.authenticated ? 0.45 : 1,
                }}
              >
                <i className="ti ti-brand-google-drive" />
                <span>Подключить Диск</span>
              </a>
            )}
          </div>
        </div>
      </div>

      {/* Google Sheets List Export */}
      <div className="mx-set-card">
        <div className="mx-set-row">
          <div className="mx-set-row-info">
            <div className="mx-set-row-title">
              <span>Экспорт списков в Google Таблицы</span>
              {gStatus?.sheets_connected && (
                <span className="mx-set-badge">Подключён</span>
              )}
            </div>
            <div className="mx-set-row-desc">
              {!gStatus?.enabled
                ? 'Интеграция с Google временно недоступна'
                : !gStatus?.authenticated
                  ? 'Войдите в аккаунт, чтобы выгрузить ваши списки аниме и манги в Google Таблицу'
                  : 'Создаёт аккуратную Google Таблицу с вкладками «Аниме» и «Манга», оценками, прогрессом и заметками'}
            </div>
          </div>
          <div className="mx-set-actions-inline">
            <button
              type="button"
              className="mx-set-btn-secondary"
              disabled={
                sheetsBusy || !gStatus?.enabled || !gStatus?.authenticated
              }
              onClick={handleSheetsExport}
            >
              <i className="ti ti-table-export" />
              <span>{sheetsBusy ? 'Создание…' : 'Выгрузить в Таблицу'}</span>
            </button>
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
