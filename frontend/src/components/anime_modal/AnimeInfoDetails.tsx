import React, { useMemo, useState } from 'react'
import { AnimeDetail } from '../../types/anime'
import { StudioLogosStrip } from './StudioBadge'
import { useToast } from '../../context/ToastContext'
import { SectionLabel, Pill } from '../AnimeModalIcons'
import { sanitizeHtml } from '../../utils/sanitizeHtml'
import {
  addAnimeToGoogleTasks,
  addEpisodeToGoogleCalendar,
  translateWithGemini,
} from '../../api/googleWorkspace'
import {
  formatFranchise,
  formatKind,
  formatRating,
  formatReleasePeriod,
  formatSeason,
  formatSource,
  formatStatus,
} from '../../utils/formatters'

const GENRE_NAME_TO_ID: Record<string, string> = {
  экшен: '1',
  приключения: '2',
  комедия: '4',
  тайна: '7',
  детектив: '7',
  драма: '8',
  этти: '9',
  фэнтези: '10',
  игры: '11',
  исторический: '13',
  ужасы: '14',
  меха: '18',
  музыка: '19',
  пародия: '20',
  самураи: '21',
  романтика: '22',
  школа: '23',
  фантастика: '24',
  сёдзё: '25',
  сёнен: '27',
  спорт: '30',
  повседневность: '36',
  сверхъестественное: '37',
  военное: '38',
  психологическое: '40',
  триллер: '41',
  сэйнэн: '42',
  дзёсэй: '43',
  исэкай: '130',
  гурман: '543',
}

function dispatchCatalogFilter(detail: {
  genre?: string
  season?: string
  label?: string
}) {
  window.dispatchEvent(new CustomEvent('mx:open-catalog-filter', { detail }))
}

interface AnimeInfoDetailsProps {
  anime: AnimeDetail
}

const STATUS_DIST_LABELS: Record<string, { label: string; color: string }> = {
  planned: { label: 'Запланировано', color: 'var(--accent)' },
  watching: { label: 'Смотрю', color: '#38bdf8' },
  completed: { label: 'Просмотрено', color: 'var(--success)' },
  on_hold: { label: 'Отложено', color: 'var(--warning)' },
  dropped: { label: 'Брошено', color: 'var(--danger)' },
  rewatching: { label: 'Пересматриваю', color: '#a78bfa' },
  Запланировано: { label: 'Запланировано', color: 'var(--accent)' },
  Смотрю: { label: 'Смотрю', color: '#38bdf8' },
  Просмотрено: { label: 'Просмотрено', color: 'var(--success)' },
  Отложено: { label: 'Отложено', color: 'var(--warning)' },
  Брошено: { label: 'Брошено', color: 'var(--danger)' },
}

export function AnimeInfoDetails({ anime }: AnimeInfoDetailsProps) {
  const { showToast } = useToast()
  const [showFullDesc, setShowFullDesc] = useState(false)
  const [showAllAltNames, setShowAllAltNames] = useState(false)
  const [calendarBusy, setCalendarBusy] = useState(false)
  const [calendarAdded, setCalendarAdded] = useState(false)
  const [tasksBusy, setTasksBusy] = useState(false)
  const [tasksAdded, setTasksAdded] = useState(false)
  const [aiTranslation, setAiTranslation] = useState<string | null>(null)
  const [translating, setTranslating] = useState(false)
  const [showTranslated, setShowTranslated] = useState(true)

  const handleAddToGoogleTasks = async () => {
    if (tasksBusy) return
    setTasksBusy(true)
    try {
      const nextEp =
        typeof anime.episodes_aired === 'number' && anime.episodes_aired > 0
          ? anime.episodes_aired + 1
          : undefined
      const res = await addAnimeToGoogleTasks({
        anime_id: anime.id,
        title: anime.russian || anime.name || 'Аниме',
        next_episode_at: anime.next_episode_at || '',
        episode: isOngoingAnime ? nextEp : undefined,
      })
      if (res.needs_connect && res.connect_url) {
        window.location.href = res.connect_url
        return
      }
      setTasksAdded(true)
      showToast('Добавлено в Google Задачи', 'success')
    } catch (err) {
      showToast(
        err instanceof Error
          ? err.message
          : 'Не удалось добавить в Google Задачи',
        'error'
      )
    } finally {
      setTasksBusy(false)
    }
  }

  const isMostlyNonRussian = useMemo(() => {
    const plain = (anime.description || '').replace(/<[^>]+>/g, ' ').trim()
    if (plain.length < 30) return false
    const latinCount = (plain.match(/[a-zA-Z]/g) || []).length
    const cyrCount = (plain.match(/[а-яА-ЯёЁ]/g) || []).length
    return (
      latinCount > 25 && cyrCount / Math.max(1, latinCount + cyrCount) < 0.2
    )
  }, [anime.description])

  const handleTranslateDescription = async () => {
    if (translating) return
    if (aiTranslation) {
      setShowTranslated((v) => !v)
      return
    }
    setTranslating(true)
    try {
      const res = await translateWithGemini(anime.description || '', 'ru')
      setAiTranslation(res.translated)
      setShowTranslated(true)
      setShowFullDesc(true)
      showToast('Описание переведено', 'success')
    } catch (err) {
      showToast(
        err instanceof Error ? err.message : 'Не удалось перевести описание',
        'error'
      )
    } finally {
      setTranslating(false)
    }
  }

  const isOngoingAnime =
    String(anime.status || '').toLowerCase() === 'ongoing' ||
    Boolean(anime.next_episode_at)

  const handleAddToGoogleCalendar = async () => {
    if (calendarBusy) return
    setCalendarBusy(true)
    try {
      const nextEp =
        typeof anime.episodes_aired === 'number' && anime.episodes_aired > 0
          ? anime.episodes_aired + 1
          : undefined
      const res = await addEpisodeToGoogleCalendar({
        anime_id: anime.id,
        title: anime.russian || anime.name || 'Аниме',
        next_episode_at: anime.next_episode_at || '',
        episode: nextEp,
        recurring_weekly: true,
      })
      if (res.needs_connect && res.connect_url) {
        window.location.href = res.connect_url
        return
      }
      if (!res.success && res.html_link) {
        window.open(res.html_link, '_blank', 'noopener,noreferrer')
        return
      }
      setCalendarAdded(true)
      showToast('Выход серий добавлен в Google Календарь', 'success')
    } catch (err) {
      showToast(
        err instanceof Error
          ? err.message
          : 'Не удалось добавить в Google Календарь',
        'error'
      )
    } finally {
      setCalendarBusy(false)
    }
  }
  const safeDescription = useMemo(
    () => sanitizeHtml(anime.description || ''),
    [anime.description]
  )

  const altNames = useMemo(() => {
    const raw: string[] = []
    const pushVal = (v?: string | string[]) => {
      if (!v) return
      if (Array.isArray(v)) {
        v.forEach((s) => s && s.trim() && raw.push(s.trim()))
      } else if (v.trim()) {
        raw.push(v.trim())
      }
    }
    pushVal(anime.english)
    pushVal(anime.japanese)
    pushVal(anime.synonyms)
    const seen = new Set<string>([
      (anime.russian || '').toLowerCase(),
      (anime.name || '').toLowerCase(),
    ])
    return raw.filter((s) => {
      const k = s.toLowerCase()
      if (seen.has(k)) return false
      seen.add(k)
      return true
    })
  }, [anime.english, anime.japanese, anime.synonyms, anime.russian, anime.name])

  const scoreBars = useMemo(() => {
    const raw = anime.scores_stats || []
    const items = raw
      .map((s) => ({
        score: Number(s.score ?? 0),
        count: Number(s.count ?? 0),
      }))
      .filter((s) => s.score >= 1 && s.score <= 10 && s.count > 0)
      .sort((a, b) => b.score - a.score)
    const total = items.reduce((acc, s) => acc + s.count, 0)
    const max = items.reduce((acc, s) => Math.max(acc, s.count), 0)
    return { items, total, max }
  }, [anime.scores_stats])

  const statusBars = useMemo(() => {
    const raw = anime.statuses_stats || []
    const items = raw
      .map((s) => {
        const key = String(s.status ?? '')
        const meta = STATUS_DIST_LABELS[key] || {
          label: key,
          color: 'var(--accent)',
        }
        return {
          key,
          label: meta.label,
          color: meta.color,
          count: Number(s.count ?? 0),
        }
      })
      .filter((s) => s.label && s.count > 0)
      .sort((a, b) => b.count - a.count)
    const total = items.reduce((acc, s) => acc + s.count, 0)
    const max = items.reduce((acc, s) => Math.max(acc, s.count), 0)
    return { items, total, max }
  }, [anime.statuses_stats])

  const ageRatingText = formatRating(anime.rating)
  const isStrictRating = /^(R-17|R\+|Rx|18\+)/i.test(ageRatingText)

  return (
    <>
      {/* ── Metadata / Specs Grid (ИНФОРМАЦИЯ О ТАЙТЛЕ) ── */}
      <div
        id="info-section"
        className="reveal-on-scroll stagger-3"
        style={{
          background: 'var(--card-bg)',
          border: '1px solid var(--card-border)',
          borderRadius: 16,
          padding: 'clamp(14px, 3vw, 20px) clamp(12px, 3vw, 24px)',
          maxWidth: '100%',
          minWidth: 0,
          boxSizing: 'border-box',
        }}
      >
        {/* Header with Title, Studio Badge and Status */}
        <div
          style={{
            display: 'flex',
            justifyContent: 'space-between',
            alignItems: 'center',
            marginBottom: 16,
            paddingBottom: 12,
            borderBottom: '1px solid rgba(255,255,255,0.06)',
            flexWrap: 'wrap',
            gap: 12,
          }}
        >
          <div
            style={{
              display: 'flex',
              alignItems: 'center',
              gap: 12,
              flexWrap: 'wrap',
            }}
          >
            <SectionLabel icon="ti ti-info-circle" style={{ marginBottom: 0 }}>
              Информация о тайтле
            </SectionLabel>
          </div>
          <div
            style={{
              display: 'flex',
              alignItems: 'center',
              gap: 8,
              flexWrap: 'wrap',
            }}
          >
            {isOngoingAnime && (
              <button
                type="button"
                className="mx-set-btn-secondary"
                disabled={calendarBusy}
                onClick={handleAddToGoogleCalendar}
                title="Добавить напоминание о выходе новых серий в Google Календарь"
              >
                <i
                  className={`ti ${calendarAdded ? 'ti-calendar-check' : 'ti-calendar-plus'}`}
                />
                <span>
                  {calendarBusy
                    ? 'Добавление…'
                    : calendarAdded
                      ? 'В календаре'
                      : 'В Google Календарь'}
                </span>
              </button>
            )}
            <button
              type="button"
              className="mx-set-btn-secondary"
              disabled={tasksBusy}
              onClick={handleAddToGoogleTasks}
              title="Добавить тайтл в Google Задачи (посмотреть позже)"
            >
              <i
                className={`ti ${tasksAdded ? 'ti-checkbox' : 'ti-list-check'}`}
              />
              <span>
                {tasksBusy
                  ? 'Добавление…'
                  : tasksAdded
                    ? 'В задачах'
                    : 'В Google Задачи'}
              </span>
            </button>
          </div>
        </div>

        {/* 2-Column Responsive Specs Grid */}
        <div
          style={{
            display: 'grid',
            gridTemplateColumns:
              'repeat(auto-fit, minmax(min(220px, 100%), 1fr))',
            gap: '4px 36px',
            maxWidth: '100%',
            minWidth: 0,
          }}
        >
          {/* Column 1 */}
          <div style={{ display: 'flex', flexDirection: 'column' }}>
            <div className="info-table-row reveal-item">
              <span className="info-key">Тип:</span>
              <span className="info-val">
                {formatKind(anime.kind, 'ТВ-сериал')}
              </span>
            </div>
            <div className="info-table-row reveal-item">
              <span className="info-key">Эпизоды:</span>
              <span className="info-val">
                {anime.episodes || anime.episodes_aired || '?'} эп.
                {anime.duration ? ` (по ${anime.duration} мин.)` : ''}
              </span>
            </div>
            <div className="info-table-row reveal-item">
              <span className="info-key">Статус:</span>
              <span className="info-val">{formatStatus(anime.status)}</span>
            </div>
            {anime.season && (
              <div className="info-table-row reveal-item">
                <span className="info-key">Сезон:</span>
                <button
                  type="button"
                  className="info-val"
                  onClick={() =>
                    dispatchCatalogFilter({
                      season: anime.season,
                      label: formatSeason(anime.season),
                    })
                  }
                  title={`Открыть каталог: ${formatSeason(anime.season)}`}
                  style={{
                    border: 0,
                    padding: 0,
                    background: 'transparent',
                    color: 'var(--accent)',
                    fontWeight: 600,
                    cursor: 'pointer',
                    textAlign: 'left',
                  }}
                >
                  {formatSeason(anime.season)}
                </button>
              </div>
            )}
            <div className="info-table-row reveal-item">
              <span className="info-key">Выпуск:</span>
              {anime.aired_on && /^\d{4}/.test(anime.aired_on) ? (
                <button
                  type="button"
                  className="info-val"
                  onClick={() => {
                    const yr = anime.aired_on!.slice(0, 4)
                    dispatchCatalogFilter({
                      season: yr,
                      label: `${yr} год`,
                    })
                  }}
                  title={`Открыть каталог за ${anime.aired_on.slice(0, 4)} год`}
                  style={{
                    border: 0,
                    padding: 0,
                    background: 'transparent',
                    color: 'var(--accent)',
                    fontWeight: 600,
                    cursor: 'pointer',
                    textAlign: 'left',
                  }}
                >
                  {formatReleasePeriod(anime.aired_on, anime.released_on)}
                </button>
              ) : (
                <span className="info-val">
                  {formatReleasePeriod(anime.aired_on, anime.released_on)}
                </span>
              )}
            </div>
          </div>

          {/* Column 2 */}
          <div style={{ display: 'flex', flexDirection: 'column' }}>
            <div className="info-table-row reveal-item">
              <span className="info-key">Студия:</span>
              <span
                className="info-val"
                style={{ color: 'var(--accent)', fontWeight: 600 }}
              >
                {anime.studios && anime.studios.length > 0
                  ? anime.studios.join(', ')
                  : '—'}
              </span>
            </div>
            {anime.source && (
              <div className="info-table-row reveal-item">
                <span className="info-key">Первоисточник:</span>
                <span className="info-val">{formatSource(anime.source)}</span>
              </div>
            )}
            <div className="info-table-row reveal-item">
              <span className="info-key">Рейтинг:</span>
              <span
                className="info-val"
                style={{ color: 'var(--warning)', fontWeight: 700 }}
              >
                {formatRating(anime.rating)}
              </span>
            </div>
            <div className="info-table-row reveal-item">
              <span className="info-key">Длительность:</span>
              <span className="info-val">
                {anime.duration ? `${anime.duration} мин.` : '—'}
              </span>
            </div>
            {anime.franchise && (
              <div className="info-table-row reveal-item">
                <span className="info-key">Франшиза:</span>
                <span
                  className="info-val"
                  style={{ color: 'var(--text-muted)' }}
                >
                  {formatFranchise(anime.franchise)}
                </span>
              </div>
            )}
          </div>
        </div>

        {/* Studio Logos + Genres & Themes side-by-side (zero empty row) */}
        <div
          style={{
            marginTop: 16,
            paddingTop: 14,
            borderTop: '1px solid rgba(255,255,255,0.06)',
            display: 'flex',
            flexWrap: 'wrap',
            alignItems: 'flex-start',
            gap: '16px 28px',
          }}
        >
          <StudioLogosStrip
            inline
            studios={
              anime.studio_details && anime.studio_details.length > 0
                ? anime.studio_details
                : (anime.studios || []).map((name) => ({ name }))
            }
          />

          {((anime.genres && anime.genres.length > 0) ||
            (anime.themes && anime.themes.length > 0) ||
            (ageRatingText && ageRatingText !== '—')) && (
            <div style={{ flex: '1 1 280px', minWidth: 0 }}>
              <div
                style={{
                  color: 'var(--text-dim)',
                  fontSize: 12,
                  marginBottom: 8,
                  fontWeight: 600,
                }}
              >
                Жанры и тематика
              </div>
              <div style={{ display: 'flex', flexWrap: 'wrap', gap: 6 }}>
                {ageRatingText && ageRatingText !== '—' && (
                  <span
                    className={`mx-age-badge ${isStrictRating ? 'is-strict' : ''}`}
                    title="Возрастной рейтинг"
                  >
                    {ageRatingText}
                  </span>
                )}
                {(anime.genres || []).map((g) => {
                  const genreId = GENRE_NAME_TO_ID[g.trim().toLowerCase()]
                  if (genreId) {
                    return (
                      <button
                        className="mx-touch-target"
                        key={`g-${g}`}
                        type="button"
                        onClick={() =>
                          dispatchCatalogFilter({ genre: genreId, label: g })
                        }
                        title={`Открыть каталог: ${g}`}
                        style={{
                          border: 0,
                          padding: 0,
                          background: 'transparent',
                          cursor: 'pointer',
                        }}
                      >
                        <Pill>{g}</Pill>
                      </button>
                    )
                  }
                  return <Pill key={`g-${g}`}>{g}</Pill>
                })}
                {(anime.themes || []).map((t) => {
                  const themeId = GENRE_NAME_TO_ID[t.trim().toLowerCase()]
                  if (themeId) {
                    return (
                      <button
                        key={`t-${t}`}
                        type="button"
                        className="mx-theme-pill"
                        onClick={() =>
                          dispatchCatalogFilter({ genre: themeId, label: t })
                        }
                        title={`Открыть каталог: #${t}`}
                      >
                        # {t}
                      </button>
                    )
                  }
                  return (
                    <span key={`t-${t}`} className="mx-theme-pill">
                      # {t}
                    </span>
                  )
                })}
              </div>
            </div>
          )}
        </div>

        {/* Alternative Names with 1-click copy (fills row naturally, inline expand chip) */}
        {altNames.length > 0 && (
          <div className="mx-alt-names-box">
            <div className="mx-alt-names-head">
              <span>Альтернативные названия</span>
            </div>
            <div className="mx-alt-names-list">
              {(showAllAltNames ? altNames : altNames.slice(0, 6)).map(
                (name) => (
                  <button
                    key={name}
                    type="button"
                    className="mx-alt-name-chip"
                    title="Нажмите, чтобы скопировать"
                    onClick={() => {
                      navigator.clipboard?.writeText(name).catch(() => {})
                      showToast(`Скопировано: ${name}`, 'success')
                    }}
                  >
                    <span>{name}</span>
                    <i className="ti ti-copy" />
                  </button>
                )
              )}
              {altNames.length > 6 && (
                <button
                  type="button"
                  className="mx-alt-name-chip"
                  style={{
                    color: 'var(--text-secondary)',
                    background: 'rgba(255, 255, 255, 0.06)',
                  }}
                  onClick={() => setShowAllAltNames((v) => !v)}
                >
                  <span>
                    {showAllAltNames
                      ? 'Свернуть'
                      : `+${altNames.length - 6} ещё`}
                  </span>
                </button>
              )}
            </div>
          </div>
        )}
      </div>

      {/* ── Synopsis / Description ── */}
      {anime.description && (
        <div
          className="reveal-on-scroll"
          style={{
            background: 'var(--card-bg)',
            border: '1px solid var(--card-border)',
            borderRadius: 16,
            padding: '20px 24px',
          }}
        >
          <div
            style={{
              display: 'flex',
              alignItems: 'center',
              justifyContent: 'space-between',
              gap: 10,
              flexWrap: 'wrap',
              marginBottom: 10,
            }}
          >
            <SectionLabel icon="ti ti-align-left" style={{ marginBottom: 0 }}>
              Описание сюжета
            </SectionLabel>
            <div style={{ display: 'flex', alignItems: 'center', gap: 8 }}>
              {(isMostlyNonRussian || aiTranslation) && (
                <button
                  type="button"
                  className="mx-section-link"
                  disabled={translating}
                  onClick={handleTranslateDescription}
                >
                  <i
                    className={`ti ${translating ? 'ti-loader animate-spin' : 'ti-language'}`}
                    aria-hidden="true"
                  />
                  <span>
                    {translating
                      ? 'Перевод…'
                      : aiTranslation
                        ? showTranslated
                          ? 'Оригинал'
                          : 'Перевод'
                        : 'Перевести'}
                  </span>
                </button>
              )}
              {!(aiTranslation && showTranslated) && (
                <button
                  type="button"
                  onClick={() => setShowFullDesc(!showFullDesc)}
                  className="mx-section-link"
                  aria-expanded={showFullDesc}
                >
                  <span>{showFullDesc ? 'Свернуть' : 'Читать полностью'}</span>
                  <i
                    className="ti ti-chevron-down mx-section-link-icon"
                    aria-hidden="true"
                    style={{
                      transform: showFullDesc ? 'rotate(180deg)' : 'none',
                    }}
                  />
                </button>
              )}
            </div>
          </div>
          {aiTranslation && showTranslated ? (
            <div
              style={{
                color: 'var(--text-muted)',
                fontSize: 14.5,
                lineHeight: 1.88,
                whiteSpace: 'pre-line',
              }}
            >
              {aiTranslation}
            </div>
          ) : (
            <div
              style={{
                color: 'var(--text-muted)',
                fontSize: 14.5,
                lineHeight: 1.88,
                maxHeight: showFullDesc ? 'none' : 128,
                overflow: 'hidden',
                position: 'relative',
                maskImage: showFullDesc
                  ? 'none'
                  : 'linear-gradient(to bottom, #000 52%, transparent 100%)',
                WebkitMaskImage: showFullDesc
                  ? 'none'
                  : 'linear-gradient(to bottom, #000 52%, transparent 100%)',
              }}
              dangerouslySetInnerHTML={{ __html: safeDescription }}
            />
          )}
        </div>
      )}

      {/* ── Dual Analytics Card: Color-Coded Score Histogram + List Distribution ── */}
      {(scoreBars.items.length > 0 || statusBars.items.length > 0) && (
        <div className="mx-anime-analytics-grid reveal-on-scroll">
          {scoreBars.items.length > 0 && (
            <div className="mx-analytics-card">
              <SectionLabel icon="ti ti-chart-bar">
                {`Оценки пользователей (${scoreBars.total.toLocaleString('ru-RU')})`}
              </SectionLabel>
              <div className="mx-score-hist">
                {scoreBars.items.map((s) => {
                  const pct =
                    scoreBars.total > 0
                      ? Math.round((s.count / scoreBars.total) * 100)
                      : 0
                  const barPct =
                    scoreBars.max > 0
                      ? Math.max(3, Math.round((s.count / scoreBars.max) * 100))
                      : 0
                  const tone =
                    s.score >= 8
                      ? 'is-high'
                      : s.score >= 4
                        ? 'is-mid'
                        : 'is-low'
                  return (
                    <div key={s.score} className="mx-score-hist-row">
                      <span className="mx-score-hist-num">{s.score}</span>
                      <div className="mx-score-hist-track">
                        <div
                          className={`mx-score-hist-fill ${tone}`}
                          style={{ width: `${barPct}%` }}
                        />
                      </div>
                      <span className="mx-score-hist-pct">{pct}%</span>
                      <span className="mx-score-hist-cnt">
                        {s.count.toLocaleString('ru-RU')}
                      </span>
                    </div>
                  )
                })}
              </div>
            </div>
          )}

          {statusBars.items.length > 0 && (
            <div
              className="mx-analytics-card"
              style={{ display: 'flex', flexDirection: 'column' }}
            >
              <SectionLabel icon="ti ti-list-check">
                {`В списках у ${statusBars.total.toLocaleString('ru-RU')} человек`}
              </SectionLabel>
              <div className="mx-status-hist">
                {statusBars.items.map((s) => {
                  const pct =
                    statusBars.total > 0
                      ? Math.round((s.count / statusBars.total) * 100)
                      : 0
                  const barPct =
                    statusBars.max > 0
                      ? Math.max(
                          3,
                          Math.round((s.count / statusBars.max) * 100)
                        )
                      : 0
                  return (
                    <div key={s.key} className="mx-status-hist-row">
                      <span className="mx-status-hist-label">{s.label}</span>
                      <div className="mx-score-hist-track">
                        <div
                          className="mx-score-hist-fill"
                          style={{
                            width: `${barPct}%`,
                            background: s.color,
                          }}
                        />
                      </div>
                      <span className="mx-score-hist-pct">{pct}%</span>
                      <span className="mx-score-hist-cnt">
                        {s.count.toLocaleString('ru-RU')}
                      </span>
                    </div>
                  )
                })}
              </div>

              <div
                style={{
                  marginTop: 'auto',
                  paddingTop: 14,
                  borderTop: '1px solid rgba(255, 255, 255, 0.06)',
                  display: 'flex',
                  flexDirection: 'column',
                  gap: 10,
                }}
              >
                <div
                  style={{
                    height: 6,
                    borderRadius: 3,
                    background: 'rgba(255, 255, 255, 0.06)',
                    overflow: 'hidden',
                    display: 'flex',
                  }}
                >
                  {statusBars.items.map((s) => {
                    const widthPct =
                      statusBars.total > 0
                        ? (s.count / statusBars.total) * 100
                        : 0
                    if (widthPct <= 0) return null
                    return (
                      <div
                        key={`seg-${s.key}`}
                        style={{ width: `${widthPct}%`, background: s.color }}
                        title={`${s.label}: ${s.count.toLocaleString('ru-RU')}`}
                      />
                    )
                  })}
                </div>
                <div
                  style={{
                    display: 'grid',
                    gridTemplateColumns: 'repeat(3, minmax(0, 1fr))',
                    gap: 8,
                  }}
                >
                  {statusBars.items.slice(0, 3).map((s) => {
                    const pct =
                      statusBars.total > 0
                        ? Math.round((s.count / statusBars.total) * 100)
                        : 0
                    return (
                      <div
                        key={`sum-${s.key}`}
                        style={{
                          padding: '8px 10px',
                          borderRadius: 8,
                          background: 'var(--surface-bar, #14151b)',
                          border: '1px solid rgba(255, 255, 255, 0.06)',
                        }}
                      >
                        <div
                          style={{
                            fontSize: 11.5,
                            color: 'var(--text-dim)',
                            display: 'flex',
                            alignItems: 'center',
                            gap: 5,
                            whiteSpace: 'nowrap',
                            overflow: 'hidden',
                            textOverflow: 'ellipsis',
                          }}
                        >
                          <span
                            style={{
                              width: 6,
                              height: 6,
                              borderRadius: '50%',
                              background: s.color,
                              flexShrink: 0,
                            }}
                          />
                          <span>{s.label}</span>
                        </div>
                        <div
                          style={{
                            fontSize: 14,
                            fontWeight: 600,
                            color: 'var(--text-primary)',
                            marginTop: 2,
                            fontVariantNumeric: 'tabular-nums',
                          }}
                        >
                          {pct}%
                        </div>
                      </div>
                    )
                  })}
                </div>
              </div>
            </div>
          )}
        </div>
      )}
    </>
  )
}
