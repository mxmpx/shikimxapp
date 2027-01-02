import React, { useEffect, useState } from 'react'
import { createPortal } from 'react-dom'
import {
  AnimeTooltipData,
  fetchAnimeTooltip,
  getCachedAnimeTooltip,
  invalidateAnimeTooltipCache,
} from '../api/anime'
import { updateUserRate } from '../api/user'
import { useToast } from '../context/ToastContext'
import { formatKind, formatStatus } from '../utils/formatters'

export interface HoverTooltipItem {
  id: number
  name: string
  russian?: string | null
  kind?: string | null
  status?: string | null
  score?: number | string | null
  year?: number | string | null
  episodes?: number | null
  chapters?: number | null
  volumes?: number | null
}

interface AnimeHoverTooltipProps {
  anime: HoverTooltipItem
  mediaType?: 'anime' | 'manga'
  anchorRect: DOMRect
  zIndex?: number
  onSelect: (id: number) => void
  onMouseEnter: () => void
  onMouseLeave: () => void
  onClose: () => void
}

const RATE_STATUS_OPTIONS: { key: string; label: string; color: string }[] = [
  { key: 'planned', label: 'В планах', color: 'var(--accent)' },
  { key: 'watching', label: 'Смотрю', color: '#38bdf8' },
  { key: 'completed', label: 'Просмотрено', color: 'var(--success)' },
  { key: 'on_hold', label: 'Отложено', color: 'var(--warning)' },
  { key: 'dropped', label: 'Брошено', color: 'var(--danger)' },
]

const STATUS_LABEL_MAP: Record<string, string> = {
  planned: 'В планах',
  watching: 'Смотрю',
  rewatching: 'Пересматриваю',
  completed: 'Просмотрено',
  on_hold: 'Отложено',
  dropped: 'Брошено',
}

const POPOVER_WIDTH = 296
const POPOVER_GAP = 10

export function AnimeHoverTooltip({
  anime,
  mediaType = 'anime',
  anchorRect,
  zIndex = 98,
  onSelect,
  onMouseEnter,
  onMouseLeave,
  onClose,
}: AnimeHoverTooltipProps) {
  const isManga = mediaType === 'manga'
  const { showToast } = useToast()
  const [detail, setDetail] = useState<AnimeTooltipData | null>(() =>
    getCachedAnimeTooltip(anime.id, mediaType)
  )
  const [loading, setLoading] = useState<boolean>(
    () => !getCachedAnimeTooltip(anime.id, mediaType)
  )
  const [menuOpen, setMenuOpen] = useState(false)
  const [savingStatus, setSavingStatus] = useState(false)
  const [localStatus, setLocalStatus] = useState<string | null>(
    () => getCachedAnimeTooltip(anime.id, mediaType)?.user_rate?.status ?? null
  )

  useEffect(() => {
    let active = true
    const cached = getCachedAnimeTooltip(anime.id, mediaType)
    if (cached) {
      setDetail(cached)
      setLocalStatus(cached.user_rate?.status ?? null)
      setLoading(false)
      return
    }
    setLoading(true)
    fetchAnimeTooltip(anime.id, mediaType)
      .then((res) => {
        if (!active) return
        setDetail(res)
        setLocalStatus(res.user_rate?.status ?? null)
      })
      .catch(() => {
        // Fallback gracefully to card metadata
      })
      .finally(() => {
        if (active) setLoading(false)
      })
    return () => {
      active = false
    }
  }, [anime.id, mediaType])

  const vw = typeof window !== 'undefined' ? window.innerWidth : 1280
  const vh = typeof window !== 'undefined' ? window.innerHeight : 800

  const fitsRight = anchorRect.right + POPOVER_GAP + POPOVER_WIDTH <= vw - 12
  const side: 'right' | 'left' = fitsRight ? 'right' : 'left'
  const left = fitsRight
    ? anchorRect.right + POPOVER_GAP
    : Math.max(12, anchorRect.left - POPOVER_WIDTH - POPOVER_GAP)

  const estimatedHeight = 360
  const top = Math.max(
    64,
    Math.min(anchorRect.top - 4, vh - estimatedHeight - 12)
  )

  const title = detail?.title || anime.russian || anime.name
  const kindLabel = formatKind(detail?.kind || anime.kind || '')
  const yearVal = detail?.year || anime.year || ''
  const statusRaw = (detail?.status || anime.status || '').toLowerCase()
  const statusLabel = formatStatus(statusRaw)
  const scoreVal = detail?.score || Number(anime.score) || 0

  const episodesTotal = detail?.episodes ?? anime.episodes ?? 0
  const episodesAired = detail?.episodes_aired ?? 0
  const chaptersTotal = detail?.chapters ?? anime.chapters ?? 0
  const volumesTotal = detail?.volumes ?? anime.volumes ?? 0

  let progressText = ''
  if (isManga) {
    const parts: string[] = []
    if (volumesTotal > 0) parts.push(`${volumesTotal} т.`)
    if (chaptersTotal > 0) parts.push(`${chaptersTotal} гл.`)
    progressText = parts.join(' · ')
  } else if (statusRaw === 'ongoing' && episodesAired > 0) {
    progressText = `${episodesAired} / ${episodesTotal || '?'}`
  } else if (episodesTotal > 0) {
    progressText = String(episodesTotal)
  }

  const rateOptions = isManga
    ? RATE_STATUS_OPTIONS.map((opt) =>
        opt.key === 'watching'
          ? { ...opt, label: 'Читаю' }
          : opt.key === 'completed'
            ? { ...opt, label: 'Прочитано' }
            : opt
      )
    : RATE_STATUS_OPTIONS

  const statusLabelFor = (key: string) => {
    if (isManga) {
      if (key === 'watching') return 'Читаю'
      if (key === 'completed') return 'Прочитано'
      if (key === 'rewatching') return 'Перечитываю'
    }
    return STATUS_LABEL_MAP[key] || key
  }

  const handleQuickSave = async (statusKey: string) => {
    if (savingStatus) return
    setSavingStatus(true)
    setMenuOpen(false)
    const prevEpisodes = detail?.user_rate?.episodes ?? 0
    const prevScore = detail?.user_rate?.score ?? 0
    const prevChapters = detail?.user_rate?.chapters ?? 0
    const prevVolumes = detail?.user_rate?.volumes ?? 0
    const ok = await updateUserRate(
      anime.id,
      statusKey,
      isManga ? 0 : prevEpisodes,
      prevScore,
      '',
      isManga ? 'Manga' : 'Anime',
      isManga ? prevChapters : 0,
      isManga ? prevVolumes : 0
    )
    setSavingStatus(false)
    if (ok) {
      setLocalStatus(statusKey)
      invalidateAnimeTooltipCache(anime.id, mediaType)
      showToast(`«${title}» — ${statusLabelFor(statusKey)}`, 'success')
    } else {
      showToast('Войдите через Shikimori, чтобы менять списки', 'error')
    }
  }

  useEffect(() => {
    const dismiss = (event: KeyboardEvent) => {
      if (event.key !== 'Escape') return
      const previews = document.querySelectorAll('.mx-hover-tooltip')
      if (previews[previews.length - 1] !== preview.current) return
      event.stopImmediatePropagation()
      onClose()
    }
    window.addEventListener('keydown', dismiss, true)
    return () => window.removeEventListener('keydown', dismiss, true)
  }, [onClose])
  const preview = React.useRef<HTMLDivElement>(null)
  const activeStatusLabel = localStatus ? statusLabelFor(localStatus) : null

  return createPortal(
    <div
      ref={preview}
      role="region"
      aria-label={title}
      className={`mx-hover-tooltip is-${side}`}
      style={{ top, left, width: POPOVER_WIDTH, zIndex }}
      onMouseEnter={onMouseEnter}
      onMouseLeave={onMouseLeave}
      onClick={(e) => e.stopPropagation()}
    >
      {/* Header */}
      <div className="mx-hover-tooltip-head">
        <button
          type="button"
          className="mx-hover-tooltip-title"
          onClick={() => {
            onClose()
            onSelect(anime.id)
          }}
        >
          {title}
        </button>
        <button
          type="button"
          className="mx-hover-tooltip-close"
          aria-label="Закрыть подсказку"
          onClick={onClose}
        >
          <i className="ti ti-x" />
        </button>
      </div>

      {/* Description */}
      {loading && !detail ? (
        <div className="mx-hover-tooltip-skeleton">
          <span />
          <span />
          <span style={{ width: '70%' }} />
        </div>
      ) : detail?.description ? (
        <p className="mx-hover-tooltip-desc">{detail.description}</p>
      ) : null}

      {/* Metadata rows */}
      <div className="mx-hover-tooltip-meta">
        {(kindLabel || yearVal || detail?.rating || statusLabel) && (
          <div className="mx-hover-tooltip-row">
            <span className="mx-hover-tooltip-key">Тип:</span>
            <div className="mx-hover-tooltip-tags">
              {kindLabel && <span className="mx-ht-tag">{kindLabel}</span>}
              {yearVal && <span className="mx-ht-tag">{yearVal} год</span>}
              {detail?.rating && (
                <span className="mx-ht-tag">{detail.rating}</span>
              )}
              {statusLabel && (
                <span className={`mx-ht-status is-${statusRaw}`}>
                  {statusLabel}
                </span>
              )}
            </div>
          </div>
        )}

        {detail && detail.studios.length > 0 && (
          <div className="mx-hover-tooltip-row">
            <span className="mx-hover-tooltip-key">
              {isManga ? 'Издатель:' : 'Студия:'}
            </span>
            <div className="mx-hover-tooltip-tags">
              {detail.studios.map((s) => (
                <span key={s} className="mx-ht-tag">
                  {s}
                </span>
              ))}
            </div>
          </div>
        )}

        {progressText && (
          <div className="mx-hover-tooltip-row">
            <span className="mx-hover-tooltip-key">
              {isManga ? 'Объём:' : 'Эпизоды:'}
            </span>
            <span className="mx-hover-tooltip-val">{progressText}</span>
          </div>
        )}

        {detail && detail.genres.length > 0 && (
          <div className="mx-hover-tooltip-row">
            <span className="mx-hover-tooltip-key">Жанры:</span>
            <div className="mx-hover-tooltip-tags">
              {detail.genres.map((g) => (
                <span key={g} className="mx-ht-tag">
                  {g}
                </span>
              ))}
            </div>
          </div>
        )}

        {detail && detail.themes.length > 0 && (
          <div className="mx-hover-tooltip-row">
            <span className="mx-hover-tooltip-key">Темы:</span>
            <div className="mx-hover-tooltip-tags">
              {detail.themes.map((t) => (
                <span key={t} className="mx-ht-tag">
                  {t}
                </span>
              ))}
            </div>
          </div>
        )}
      </div>

      {/* Footer: quick-add split button + rating */}
      <div className="mx-hover-tooltip-footer">
        <div className="mx-ht-split-wrap">
          <div className="mx-ht-split-btn">
            <button
              type="button"
              className={`mx-ht-add-main ${activeStatusLabel ? 'has-status' : ''}`}
              disabled={savingStatus}
              onClick={() =>
                activeStatusLabel
                  ? setMenuOpen((v) => !v)
                  : handleQuickSave('planned')
              }
            >
              <i className={activeStatusLabel ? 'ti ti-check' : 'ti ti-plus'} />
              <span>
                {savingStatus
                  ? 'Сохранение…'
                  : activeStatusLabel || 'Добавить в список'}
              </span>
            </button>
            <button
              type="button"
              className="mx-ht-add-caret"
              aria-label="Выбрать статус списка"
              disabled={savingStatus}
              onClick={() => setMenuOpen((v) => !v)}
            >
              <i className="ti ti-chevron-down" />
            </button>
          </div>

          {menuOpen && (
            <div className="mx-ht-status-menu">
              {rateOptions.map((opt) => (
                <button
                  key={opt.key}
                  type="button"
                  className={`mx-ht-status-option ${localStatus === opt.key ? 'is-active' : ''}`}
                  onClick={() => handleQuickSave(opt.key)}
                >
                  <span
                    className="mx-ht-status-dot"
                    style={{ background: opt.color }}
                  />
                  <span>{opt.label}</span>
                </button>
              ))}
            </div>
          )}
        </div>

        {scoreVal > 0 && (
          <div className="mx-hover-tooltip-score">
            <span className="mx-ht-score-label">рейтинг</span>
            <span className="mx-ht-score-num">{scoreVal.toFixed(2)}</span>
          </div>
        )}
      </div>
    </div>,
    document.body
  )
}
