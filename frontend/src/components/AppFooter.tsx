import React, { useEffect, useRef, useState } from 'react'
import { createPortal } from 'react-dom'
import { TabKey } from './AppHeader'
import { searchAnime } from '../api/client'

// 7 white keys E4..D5 so "Katyusha" in A minor plays naturally without sharps/flats
const PIANO_NOTES = [
  { char: 'S', note: 'E4', label: 'Ми', freq: 329.63 },
  { char: 'H', note: 'F4', label: 'Фа', freq: 349.23 },
  { char: 'I', note: 'G4', label: 'Соль', freq: 392.0 },
  { char: 'K', note: 'A4', label: 'Ля', freq: 440.0 },
  { char: 'I', note: 'B4', label: 'Си', freq: 493.88 },
  { char: 'M', note: 'C5', label: 'До', freq: 523.25 },
  { char: 'X', note: 'D5', label: 'Ре', freq: 587.33 },
] as const

// «Катюша» — популярные варианты и транспозиции (1-я и 2-я строчки, с повтором и без)
const KATYUSHA_SEQUENCES = [
  // Ля-минор (от K = A4): «Рас-цве-та-ли яб-ло-ни и гру-ши»
  [3, 4, 5, 3, 5, 5, 4, 3, 4, 0],
  [3, 4, 5, 3, 5, 4, 3, 4, 0],
  [3, 4, 5, 3, 5, 5, 4, 3, 4, 1],
  [3, 4, 5, 3, 5, 5, 4, 3, 4, 2],
  // Вторая фраза («По-плы-ли ту-ма-ны над ре-кой»)
  [4, 5, 6, 4, 6, 6, 5, 4, 3],
  [4, 5, 6, 4, 6, 5, 4, 3],
  // Транспозиции на слух от S (0), H (1) и I₁ (2)
  [0, 1, 2, 0, 2, 2, 1, 0, 1],
  [0, 1, 2, 0, 2, 1, 0, 1],
  [1, 2, 3, 1, 3, 3, 2, 1, 2, 0],
  [1, 2, 3, 1, 3, 2, 1, 2, 0],
  [2, 3, 4, 2, 4, 4, 3, 2, 3, 0],
  [2, 3, 4, 2, 4, 3, 2, 3, 0],
]

// «Jingle Bells» — популярные варианты и транспозиции от разных клавиш
const JINGLE_BELLS_SEQUENCES = [
  // Соль-мажор от I₂ (B4): B B B · B B B · B D G A B
  [4, 4, 4, 4, 4, 4, 4, 6, 2, 3, 4],
  [4, 4, 4, 4, 4, 4, 4, 6, 2, 3],
  // От I₁ (G4): G G G · G G G · G B E F G
  [2, 2, 2, 2, 2, 2, 2, 4, 0, 1, 2],
  [2, 2, 2, 2, 2, 2, 2, 4, 0, 1],
  // От K (A4): A A A · A A A · A C F G A
  [3, 3, 3, 3, 3, 3, 3, 5, 1, 2, 3],
  [3, 3, 3, 3, 3, 3, 3, 5, 0, 1, 3],
  // От S (E4) и M (C5)
  [0, 0, 0, 0, 0, 0, 0, 2, 5, 6, 0],
  [0, 0, 0, 0, 0, 0, 0, 2, 0, 1, 2],
  [5, 5, 5, 5, 5, 5, 5, 6, 3, 4, 5],
]

const MAX_SEQ_LEN = Math.max(
  ...KATYUSHA_SEQUENCES.map((s) => s.length),
  ...JINGLE_BELLS_SEQUENCES.map((s) => s.length)
)

const SNOWFLAKES = Array.from({ length: 42 }, (_, i) => ({
  id: i,
  left: `${(i * 37 + (i % 5) * 7) % 100}%`,
  size: 4 + (i % 5) * 2,
  duration: 6 + (i % 7) * 1.4,
  delay: -((i * 1.3) % 10),
  opacity: 0.35 + (i % 5) * 0.13,
}))

const GARLAND_BULBS = Array.from({ length: 24 }, (_, i) => ({
  id: i,
  color: [
    'var(--danger)',
    'var(--warning)',
    'var(--success)',
    '#38bdf8',
    'var(--accent)',
  ][i % 5],
  delay: `${(i % 5) * 0.35}s`,
}))

interface AppFooterProps {
  setActiveTab: (tab: TabKey) => void
  onOpenAnime: (id: number) => void
  onOpenAbout: () => void
  onOpenSettings: () => void
  onOpenStats: () => void
}

export const AppFooter: React.FC<AppFooterProps> = ({
  setActiveTab,
  onOpenAnime,
  onOpenAbout,
  onOpenSettings,
  onOpenStats,
}) => {
  const [query, setQuery] = useState('')
  const [searching, setSearching] = useState(false)
  const [hint, setHint] = useState<string | null>(null)
  const [pressedIdx, setPressedIdx] = useState<number | null>(null)
  const [pasxalkoOpen, setPasxalkoOpen] = useState(false)
  const [newYearMode, setNewYearMode] = useState(false)
  const audioCtxRef = useRef<AudioContext | null>(null)
  const pressTimerRef = useRef<number | null>(null)
  const noteHistoryRef = useRef<number[]>([])
  const lastNoteAtRef = useRef<number>(0)

  useEffect(() => {
    if (!pasxalkoOpen) return
    const onKey = (e: KeyboardEvent) => {
      if (e.key === 'Escape') {
        e.preventDefault()
        e.stopPropagation()
        setPasxalkoOpen(false)
      }
    }
    window.addEventListener('keydown', onKey, true)
    return () => window.removeEventListener('keydown', onKey, true)
  }, [pasxalkoOpen])

  const playPianoNote = (idx: number) => {
    const item = PIANO_NOTES[idx]
    if (!item || typeof window === 'undefined') return

    setPressedIdx(idx)
    if (pressTimerRef.current !== null) {
      window.clearTimeout(pressTimerRef.current)
    }
    pressTimerRef.current = window.setTimeout(() => {
      setPressedIdx((cur) => (cur === idx ? null : cur))
    }, 240)

    const nowMs = Date.now()
    if (nowMs - lastNoteAtRef.current > 12000) {
      noteHistoryRef.current = []
    }
    lastNoteAtRef.current = nowMs
    const history = [...noteHistoryRef.current, idx].slice(-MAX_SEQ_LEN)
    noteHistoryRef.current = history
    const matchedKatyusha = KATYUSHA_SEQUENCES.some(
      (seq) =>
        history.length >= seq.length &&
        seq.every((n, i) => history[history.length - seq.length + i] === n)
    )
    if (matchedKatyusha) {
      noteHistoryRef.current = []
      setPasxalkoOpen(true)
    } else {
      const matchedJingle = JINGLE_BELLS_SEQUENCES.some(
        (seq) =>
          history.length >= seq.length &&
          seq.every((n, i) => history[history.length - seq.length + i] === n)
      )
      if (matchedJingle) {
        noteHistoryRef.current = []
        setNewYearMode((v) => !v)
      }
    }

    try {
      const AudioCtx =
        window.AudioContext ||
        (window as unknown as { webkitAudioContext?: typeof AudioContext })
          .webkitAudioContext
      if (!AudioCtx) return
      if (!audioCtxRef.current || audioCtxRef.current.state === 'closed') {
        audioCtxRef.current = new AudioCtx()
      }
      const ctx = audioCtxRef.current
      if (ctx.state === 'suspended') {
        void ctx.resume()
      }

      const now = ctx.currentTime
      const master = ctx.createGain()
      const filter = ctx.createBiquadFilter()
      filter.type = 'lowpass'
      filter.frequency.setValueAtTime(item.freq * 6, now)
      filter.frequency.exponentialRampToValueAtTime(
        Math.max(400, item.freq * 1.8),
        now + 0.9
      )

      master.gain.setValueAtTime(0.0001, now)
      master.gain.linearRampToValueAtTime(0.24, now + 0.012)
      master.gain.exponentialRampToValueAtTime(0.08, now + 0.28)
      master.gain.exponentialRampToValueAtTime(0.0001, now + 1.25)

      filter.connect(master)
      master.connect(ctx.destination)

      const partials: { type: OscillatorType; mult: number; gain: number }[] = [
        { type: 'triangle', mult: 1, gain: 0.72 },
        { type: 'sine', mult: 2, gain: 0.24 },
        { type: 'sine', mult: 3, gain: 0.09 },
      ]

      partials.forEach((p) => {
        const osc = ctx.createOscillator()
        const g = ctx.createGain()
        osc.type = p.type
        osc.frequency.setValueAtTime(item.freq * p.mult, now)
        g.gain.setValueAtTime(p.gain, now)
        osc.connect(g)
        g.connect(filter)
        osc.start(now)
        osc.stop(now + 1.3)
      })
    } catch {
      // Ignore audio errors if blocked by browser policy
    }
  }

  const navigateTab = (tab: TabKey) => {
    setActiveTab(tab)
    window.scrollTo({ top: 0, behavior: 'smooth' })
  }

  const handleQuickSearch = async (e: React.FormEvent) => {
    e.preventDefault()
    const q = query.trim()
    if (!q || searching) return
    setSearching(true)
    setHint(null)
    try {
      const results = await searchAnime(q)
      if (results.length > 0 && results[0].id) {
        setQuery('')
        onOpenAnime(results[0].id)
      } else {
        setHint(`По запросу «${q}» ничего не найдено`)
      }
    } catch {
      setHint('Не удалось выполнить поиск')
    } finally {
      setSearching(false)
    }
  }

  const year = new Date().getFullYear()

  return (
    <footer className="mx-footer" aria-label="Подвал сайта">
      <div className="mx-footer-inner">
        <div className="mx-footer-grid">
          {/* Left editorial column */}
          <div className="mx-footer-lead">
            <h2 className="mx-footer-heading">Найди свой тайтл</h2>
            <form className="mx-footer-form" onSubmit={handleQuickSearch}>
              <input
                type="text"
                className="mx-footer-input"
                value={query}
                onChange={(e) => {
                  setQuery(e.target.value)
                  if (hint) setHint(null)
                }}
                placeholder="Название аниме..."
                aria-label="Быстрый поиск аниме"
              />
              <button
                type="submit"
                className="mx-footer-submit"
                disabled={searching || !query.trim()}
                aria-label="Найти аниме"
                title="Найти"
              >
                {searching ? '…' : '→'}
              </button>
            </form>
            {hint && (
              <p className="mx-footer-sub" role="status">
                {hint}
              </p>
            )}
            <p
              className="mx-footer-sub"
              style={{
                marginTop: 14,
                fontSize: 13,
                lineHeight: 1.55,
                color: 'var(--text-dim)',
              }}
            >
              Смотрите аниме, читайте мангу и ведите списки с синхронизацией и
              быстрым поиском.
            </p>
            <div
              style={{
                display: 'flex',
                flexWrap: 'wrap',
                gap: 8,
                marginTop: 14,
              }}
            >
              <button
                type="button"
                className="mx-section-link"
                onClick={() => navigateTab('rates')}
              >
                <span>Мои списки</span>
              </button>
              <button
                type="button"
                className="mx-section-link"
                onClick={() => navigateTab('favourites')}
              >
                <span>Избранное</span>
              </button>
              <button
                type="button"
                className="mx-section-link"
                onClick={() => navigateTab('history')}
              >
                <span>История</span>
              </button>
              <button
                type="button"
                className="mx-section-link"
                onClick={() => navigateTab('status')}
              >
                <span>Статус</span>
              </button>
            </div>
          </div>

          {/* Column 1: Каталог */}
          <div className="mx-footer-col">
            <div className="mx-footer-col-title">Каталог</div>
            <ul className="mx-footer-list">
              <li>
                <button type="button" onClick={() => navigateTab('profile')}>
                  Главная
                </button>
              </li>
              <li>
                <button
                  type="button"
                  onClick={() => navigateTab('catalog-anime')}
                >
                  Каталог аниме
                </button>
              </li>
              <li>
                <button type="button" onClick={() => navigateTab('top100')}>
                  Топ-100
                </button>
              </li>
              <li>
                <button type="button" onClick={() => navigateTab('calendar')}>
                  Календарь онгоингов
                </button>
              </li>
              <li>
                <button
                  type="button"
                  onClick={() => navigateTab('recommendations')}
                >
                  Рекомендации
                </button>
              </li>
              <li>
                <button
                  type="button"
                  onClick={() => navigateTab('catalog-manga')}
                >
                  Манга
                </button>
              </li>
              <li>
                <button
                  type="button"
                  onClick={() => navigateTab('catalog-ranobe')}
                >
                  Ранобэ
                </button>
              </li>
            </ul>
          </div>

          {/* Column 2: Сообщество */}
          <div className="mx-footer-col">
            <div className="mx-footer-col-title">Сообщество</div>
            <ul className="mx-footer-list">
              <li>
                <button type="button" onClick={() => navigateTab('forum')}>
                  Форум
                </button>
              </li>
              <li>
                <button type="button" onClick={() => navigateTab('clubs')}>
                  Клубы
                </button>
              </li>
              <li>
                <button
                  type="button"
                  onClick={() => navigateTab('collections')}
                >
                  Коллекции
                </button>
              </li>
              <li>
                <button type="button" onClick={() => navigateTab('critiques')}>
                  Рецензии
                </button>
              </li>
              <li>
                <button type="button" onClick={() => navigateTab('articles')}>
                  Статьи
                </button>
              </li>
              <li>
                <button type="button" onClick={() => navigateTab('users')}>
                  Пользователи
                </button>
              </li>
            </ul>
          </div>

          {/* Column 3: Приложение */}
          <div className="mx-footer-col">
            <div className="mx-footer-col-title">Приложение</div>
            <ul className="mx-footer-list">
              <li>
                <button type="button" onClick={onOpenSettings}>
                  Настройки
                </button>
              </li>
              <li>
                <button type="button" onClick={onOpenStats}>
                  Статистика
                </button>
              </li>
              <li>
                <button type="button" onClick={onOpenAbout}>
                  Версия и изменения
                </button>
              </li>
              <li>
                <a
                  href="https://github.com/mxmpx/shikimxapp"
                  target="_blank"
                  rel="noreferrer"
                >
                  GitHub
                </a>
              </li>
              <li>
                <a href="https://shikimori.io" target="_blank" rel="noreferrer">
                  Shikimori
                </a>
              </li>
            </ul>
          </div>
        </div>
        <div className="mx-footer-meta">
          <span className="mx-footer-lang">RU</span>
          <button
            type="button"
            className="mx-footer-meta-link"
            onClick={() => {
              setActiveTab('status')
              window.scrollTo({ top: 0, behavior: 'smooth' })
            }}
            style={{ display: 'inline-flex', alignItems: 'center', gap: 6 }}
          >
            <span
              aria-hidden="true"
              style={{
                width: 7,
                height: 7,
                borderRadius: '50%',
                background: 'var(--success)',
                boxShadow: '0 0 8px rgba(var(--success-rgb), 0.7)',
                display: 'inline-block',
              }}
            />
            <span>Статус</span>
          </button>
          <button
            type="button"
            className="mx-footer-meta-link"
            onClick={onOpenAbout}
          >
            О проекте
          </button>
          <a className="mx-footer-meta-link" href="/privacy">
            Конфиденциальность
          </a>
          <a className="mx-footer-meta-link" href="/terms">
            Условия
          </a>
          <a
            className="mx-footer-meta-link"
            href="https://shikimori.io"
            target="_blank"
            rel="noreferrer"
          >
            Shikimori API
          </a>
          <span className="mx-footer-copy">
            © {year} Shiki MX App. Все права защищены.
          </span>
        </div>
      </div>

      {/* Giant interactive wordmark (each letter plays a piano note) */}
      <div className="mx-footer-wordmark-wrap">
        <div
          className="mx-footer-wordmark"
          role="group"
          aria-label="Пианино SHIKIMX"
        >
          {PIANO_NOTES.map((item, idx) => (
            <button
              key={`${item.char}-${idx}`}
              type="button"
              className={`mx-footer-letter mx-footer-letter-${idx} ${pressedIdx === idx ? 'is-pressed' : ''}`}
              onPointerDown={() => playPianoNote(idx)}
              onKeyDown={(e) => {
                if (e.key === 'Enter' || e.key === ' ') {
                  e.preventDefault()
                  playPianoNote(idx)
                }
              }}
              aria-label={`Нота ${item.label} (${item.note})`}
            >
              {item.char}
            </button>
          ))}
        </div>
      </div>

      {pasxalkoOpen &&
        typeof document !== 'undefined' &&
        createPortal(
          <div
            className="mx-pasxalko-overlay"
            role="dialog"
            aria-modal="true"
            aria-label="Секретное видео"
          >
            <button
              type="button"
              className="mx-pasxalko-close"
              onClick={() => setPasxalkoOpen(false)}
              aria-label="Закрыть видео"
              title="Закрыть (Esc)"
            >
              <i className="ti ti-x" />
            </button>
            <video
              src="/static/vid/pasxalko.mp4"
              className="mx-pasxalko-video"
              autoPlay
              playsInline
              controls
              onEnded={() => setPasxalkoOpen(false)}
            />
          </div>,
          document.body
        )}

      {newYearMode &&
        typeof document !== 'undefined' &&
        createPortal(
          <div className="mx-newyear-layer" aria-hidden="false">
            <div className="mx-newyear-garland" aria-hidden="true">
              {GARLAND_BULBS.map((bulb) => (
                <span
                  key={bulb.id}
                  className="mx-newyear-bulb"
                  style={{
                    backgroundColor: bulb.color,
                    boxShadow: `0 0 12px ${bulb.color}, 0 0 22px ${bulb.color}`,
                    animationDelay: bulb.delay,
                  }}
                />
              ))}
            </div>
            <div className="mx-newyear-snow" aria-hidden="true">
              {SNOWFLAKES.map((flake) => (
                <span
                  key={flake.id}
                  className="mx-newyear-flake"
                  style={{
                    left: flake.left,
                    width: flake.size,
                    height: flake.size,
                    opacity: flake.opacity,
                    animationDuration: `${flake.duration}s`,
                    animationDelay: `${flake.delay}s`,
                  }}
                />
              ))}
            </div>
            <div className="mx-newyear-banner" role="status">
              <span>🎄 С Новым годом!</span>
              <button
                type="button"
                className="mx-newyear-close"
                onClick={() => setNewYearMode(false)}
                aria-label="Выключить новогодний режим"
              >
                Выключить
              </button>
            </div>
          </div>,
          document.body
        )}
    </footer>
  )
}
