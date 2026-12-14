import React from 'react'
import { AllUserSettings } from '../../utils/userSettings'
import { SwitchRow } from './SettingsSwitchRow'

const QUALITY_OPTIONS = [
  { value: '', label: 'Авто (лучшее)' },
  { value: '1080p', label: '1080p Full HD' },
  { value: '720p', label: '720p HD' },
  { value: '480p', label: '480p SD' },
  { value: '360p', label: '360p' },
]

const SPEED_OPTIONS = [0.5, 0.75, 1, 1.25, 1.5, 1.75, 2, 2.25, 2.5]

interface SettingsPlayerTabProps {
  player: AllUserSettings['player']
  updatePlayer: (patch: Partial<AllUserSettings['player']>) => void
}

export function SettingsPlayerTab({
  player,
  updatePlayer,
}: SettingsPlayerTabProps) {
  return (
    <div className="mx-set-stack">
      <div className="mx-set-card">
        <SwitchRow
          title="Автопереход к следующей серии (Auto-Next)"
          description="Запускает 5-секундный таймер перехода к следующему эпизоду в конце серии"
          checked={player.autoNext}
          onChange={(v) => updatePlayer({ autoNext: v })}
        />

        <div className="mx-set-divider" />

        <SwitchRow
          title="Авто-отметка просмотренной серии в Shikimori"
          description="Автоматически увеличивает счётчик серий в списке при просмотре ≥ 85%"
          badge="OAuth"
          checked={player.autoMarkWatched}
          onChange={(v) => updatePlayer({ autoMarkWatched: v })}
        />

        <div className="mx-set-divider" />

        <SwitchRow
          title="Автопропуск опенинга"
          description="Мгновенно перематывает вступительную заставку, если доступны таймкоды AniLibria"
          checked={player.autoSkipOpening}
          onChange={(v) => updatePlayer({ autoSkipOpening: v })}
        />

        <div className="mx-set-divider" />

        <SwitchRow
          title="Автопропуск эндинга"
          description="Автоматически пропускает финальные титры при наличии меток эндинга"
          checked={player.autoSkipEnding}
          onChange={(v) => updatePlayer({ autoSkipEnding: v })}
        />

        <div className="mx-set-divider" />

        <SwitchRow
          title="Режим TV"
          description="Крупный интерфейс плеера для пульта и дивана: боковая панель настроек и навигация стрелками"
          checked={player.tvMode}
          onChange={(v) => updatePlayer({ tvMode: v })}
        />

        <div className="mx-set-divider" />

        <SwitchRow
          title="Заполнить экран"
          description="Масштабирует видео на весь кадр без чёрных полос по краям"
          checked={player.fillScreen}
          onChange={(v) => updatePlayer({ fillScreen: v })}
        />

        <div className="mx-set-divider" />

        <SwitchRow
          title="Сразу на весь экран"
          description="Автоматически разворачивает плеер на весь экран при запуске серии"
          checked={player.autoFullscreen}
          onChange={(v) => updatePlayer({ autoFullscreen: v })}
        />
      </div>

      <div className="mx-set-card">
        <div className="mx-set-row">
          <div className="mx-set-row-info">
            <div className="mx-set-row-title">
              Предпочитаемое качество видео
            </div>
            <div className="mx-set-row-desc">
              Выбирается автоматически при запуске новой серии
            </div>
          </div>
          <select
            aria-label="Предпочитаемое качество видео"
            className="mx2-input mx-set-select"
            value={player.preferredQuality}
            onChange={(e) => updatePlayer({ preferredQuality: e.target.value })}
          >
            {QUALITY_OPTIONS.map((q) => (
              <option key={q.value || 'auto'} value={q.value}>
                {q.label}
              </option>
            ))}
          </select>
        </div>

        <div className="mx-set-divider" />

        <div className="mx-set-row">
          <div className="mx-set-row-info">
            <div className="mx-set-row-title">
              Скорость воспроизведения по умолчанию
            </div>
            <div className="mx-set-row-desc">
              Применяется при открытии плеера
            </div>
          </div>
          <div className="mx-set-speed-pills">
            {SPEED_OPTIONS.map((sp) => (
              <button
                key={sp}
                type="button"
                aria-pressed={player.defaultSpeed === sp}
                className={`mx-set-pill ${player.defaultSpeed === sp ? 'active' : ''}`}
                onClick={() => updatePlayer({ defaultSpeed: sp })}
              >
                {sp}×
              </button>
            ))}
          </div>
        </div>

        <div className="mx-set-divider" />

        <div className="mx-set-slider-row">
          <div className="mx-set-slider-head">
            <div>
              <div className="mx-set-row-title">Громкость по умолчанию</div>
              <div className="mx-set-row-desc">
                Стартовый уровень звука при открытии серии
              </div>
            </div>
            <span className="mx-set-slider-val">
              {Math.round(player.defaultVolume * 100)}%
            </span>
          </div>
          <input
            type="range"
            min={0}
            max={100}
            step={5}
            value={Math.round(player.defaultVolume * 100)}
            aria-label="Громкость плеера по умолчанию"
            className="mx-set-range"
            onChange={(e) =>
              updatePlayer({
                defaultVolume: Number(e.target.value) / 100,
              })
            }
          />
        </div>
      </div>
    </div>
  )
}
