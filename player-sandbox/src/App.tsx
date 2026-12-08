import React, { useEffect, useState } from 'react'
import { ShikiPlayer } from './ShikiPlayer'
import { AniLibriaReleaseSummary, PlayerEpisode } from './types'

const ACCENT_PRESETS = [
  { name: 'Indigo', color: '#818cf8' },
  { name: 'Violet', color: '#a855f7' },
  { name: 'Crimson', color: '#f43f5e' },
  { name: 'Amber', color: '#f59e0b' },
  { name: 'Emerald', color: '#10b981' },
  { name: 'Cyan', color: '#06b6d4' },
]

function mapReleaseEpisodes(rawEpisodes: any[]): PlayerEpisode[] {
  return (rawEpisodes || []).map((ep, idx) => {
    const sources = []
    if (ep.hls_1080) sources.push({ label: '1080p', url: ep.hls_1080 })
    if (ep.hls_720) sources.push({ label: '720p', url: ep.hls_720 })
    if (ep.hls_480) sources.push({ label: '480p', url: ep.hls_480 })
    return {
      id: ep.id ?? idx,
      ordinal: Number(ep.ordinal ?? idx + 1),
      title: ep.name || null,
      duration: ep.duration ?? null,
      opening: ep.opening || null,
      ending: ep.ending || null,
      sources,
    }
  })
}

export default function App() {
  const [releases, setReleases] = useState<AniLibriaReleaseSummary[]>([])
  const [searchQuery, setSearchQuery] = useState('')
  const [selectedTitle, setSelectedTitle] = useState('Загрузка...')
  const [episodes, setEpisodes] = useState<PlayerEpisode[]>([])
  const [epIndex, setEpIndex] = useState(0)
  const [loadingRelease, setLoadingRelease] = useState(false)
  const [customUrl, setCustomUrl] = useState('')
  const [accentColor, setAccentColor] = useState('#818cf8')

  const loadReleaseById = async (id: number, fallbackTitle?: string) => {
    setLoadingRelease(true)
    try {
      const r = await fetch(`/anilibria-api/anime/releases/${id}`)
      const data = await r.json()
      const eps = mapReleaseEpisodes(data.episodes || [])
      setSelectedTitle(data?.name?.main || fallbackTitle || `Релиз #${id}`)
      setEpisodes(eps)
      setEpIndex(0)
    } catch {
      setSelectedTitle('Ошибка загрузки релиза')
    } finally {
      setLoadingRelease(false)
    }
  }

  useEffect(() => {
    fetch('/anilibria-api/anime/releases/latest?limit=12')
      .then((r) => r.json())
      .then((list: AniLibriaReleaseSummary[]) => {
        if (Array.isArray(list) && list.length > 0) {
          setReleases(list)
          loadReleaseById(list[0].id, list[0].name?.main)
        }
      })
      .catch(() => setSelectedTitle('AniLibria API недоступен'))
  }, [])

  const handleSearch = async (e: React.FormEvent) => {
    e.preventDefault()
    const q = searchQuery.trim()
    if (!q) return
    try {
      const r = await fetch(
        `/anilibria-api/app/search/releases?query=${encodeURIComponent(q)}`
      )
      const list = await r.json()
      if (Array.isArray(list) && list.length > 0) {
        setReleases(list)
        loadReleaseById(list[0].id, list[0].name?.main)
      }
    } catch {
      // ignore
    }
  }

  const handleLoadCustomUrl = (e: React.FormEvent) => {
    e.preventDefault()
    const u = customUrl.trim()
    if (!u) return
    setSelectedTitle('Пользовательский поток')
    setEpisodes([
      {
        id: `custom-${Date.now()}`,
        ordinal: 1,
        title: u.slice(0, 60),
        opening: { start: 5, stop: 30 },
        ending: null,
        sources: [{ label: 'Direct', url: u }],
      },
    ])
    setEpIndex(0)
  }

  const activeEpisode = episodes[epIndex] || null

  return (
    <div className="lab-shell">
      <header className="lab-header">
        <div className="lab-brand">
          <span className="lab-dot" style={{ background: accentColor }} />
          <strong>Shiki MX</strong>
          <span className="lab-badge">Player Lab</span>
        </div>

        <div className="lab-accents">
          {ACCENT_PRESETS.map((p) => (
            <button
              key={p.name}
              type="button"
              title={`Акцент: ${p.name}`}
              onClick={() => setAccentColor(p.color)}
              className={`lab-swatch ${accentColor === p.color ? 'active' : ''}`}
              style={{ background: p.color }}
            />
          ))}
        </div>
      </header>

      <main className="lab-grid">
        <section className="lab-stage">
          <ShikiPlayer
            title={selectedTitle}
            episode={activeEpisode}
            hasPrev={epIndex > 0}
            hasNext={epIndex < episodes.length - 1}
            onPrev={() => setEpIndex((i) => Math.max(0, i - 1))}
            onNext={() => setEpIndex((i) => Math.min(episodes.length - 1, i + 1))}
            accentColor={accentColor}
          />

          <div className="lab-hints">
            <span>Space / K — пауза</span>
            <span>← / → — ±5с</span>
            <span>J / L — ±10с</span>
            <span>M — звук</span>
            <span>F — полный экран</span>
          </div>

          {episodes.length > 0 && (
            <div className="lab-episodes-card">
              <div className="lab-section-title">
                Серии ({episodes.length})
                {loadingRelease && <span className="lab-muted"> · загрузка…</span>}
              </div>
              <div className="lab-episodes-grid">
                {episodes.map((ep, idx) => (
                  <button
                    key={ep.id}
                    type="button"
                    onClick={() => setEpIndex(idx)}
                    className={`lab-ep-btn ${idx === epIndex ? 'active' : ''}`}
                    style={
                      idx === epIndex
                        ? { borderColor: accentColor, background: `${accentColor}22` }
                        : undefined
                    }
                  >
                    <span>Серия {ep.ordinal}</span>
                    {ep.opening?.start != null && (
                      <small title="Есть таймкоды опенинга">OP</small>
                    )}
                  </button>
                ))}
              </div>
            </div>
          )}
        </section>

        <aside className="lab-sidebar">
          <form className="lab-card" onSubmit={handleSearch}>
            <div className="lab-section-title">Поиск по AniLibria</div>
            <div className="lab-input-row">
              <input
                type="text"
                value={searchQuery}
                onChange={(e) => setSearchQuery(e.target.value)}
                placeholder="Название аниме..."
                className="lab-input"
              />
              <button
                type="submit"
                className="lab-btn"
                style={{ background: accentColor }}
              >
                Найти
              </button>
            </div>
            <div className="lab-release-list">
              {releases.map((rel) => (
                <button
                  key={rel.id}
                  type="button"
                  onClick={() => loadReleaseById(rel.id, rel.name?.main)}
                  className={`lab-release-item ${selectedTitle === rel.name?.main ? 'active' : ''}`}
                >
                  <span className="lab-release-name">{rel.name?.main}</span>
                  {rel.year && <span className="lab-release-year">{rel.year}</span>}
                </button>
              ))}
            </div>
          </form>

          <form className="lab-card" onSubmit={handleLoadCustomUrl}>
            <div className="lab-section-title">Свой .m3u8 / .mp4 URL</div>
            <div className="lab-input-row">
              <input
                type="url"
                value={customUrl}
                onChange={(e) => setCustomUrl(e.target.value)}
                placeholder="https://.../playlist.m3u8"
                className="lab-input"
              />
              <button
                type="submit"
                className="lab-btn"
                style={{ background: accentColor }}
              >
                Открыть
              </button>
            </div>
          </form>
        </aside>
      </main>
    </div>
  )
}
