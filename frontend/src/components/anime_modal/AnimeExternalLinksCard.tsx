import React from 'react'
import { ExternalSiteIcon } from '../AnimeModalIcons'

interface AnimeExternalLinksCardProps {
  animeName?: string
  title: string
  officialSite?: string
  wikiUrl?: string
  aniDbDirect?: string
  crDirect?: string
  ytUrl: string
}

export const AnimeExternalLinksCard: React.FC<AnimeExternalLinksCardProps> = ({
  animeName,
  title,
  officialSite,
  wikiUrl,
  aniDbDirect,
  crDirect,
  ytUrl,
}) => {
  const seen = new Set<string>()
  const links = [
    officialSite
      ? { id: 'official', name: 'Оф. сайт', url: officialSite }
      : null,
    wikiUrl ? { id: 'wiki', name: 'Википедия', url: wikiUrl } : null,
    aniDbDirect ? { id: 'anidb', name: 'AniDB', url: aniDbDirect } : null,
    {
      id: 'cr',
      name: 'Crunchyroll',
      url:
        crDirect ||
        `https://www.crunchyroll.com/search?q=${encodeURIComponent(animeName || title)}`,
    },
    { id: 'yt', name: 'YouTube', url: ytUrl },
  ].filter((link): link is { id: string; name: string; url: string } => {
    if (!link || !link.url) return false
    const key = `${link.id}:${link.url}`
    if (seen.has(key)) return false
    seen.add(key)
    return true
  })

  return (
    <div
      className="reveal-on-scroll"
      style={{
        background: 'var(--card-bg)',
        border: '1px solid var(--card-border)',
        borderRadius: 16,
        padding: '12px 14px',
        display: 'flex',
        flexDirection: 'column',
        gap: 8,
      }}
    >
      <div
        style={{
          color: '#9ca3af',
          fontWeight: 600,
          fontSize: 11.5,
          letterSpacing: '0.04em',
        }}
      >
        НА ДРУГИХ САЙТАХ
      </div>
      <div className="mx-ext-links-chips">
        {links.map((link) => (
          <a
            key={link.id}
            href={link.url}
            target="_blank"
            rel="noreferrer"
            className="mx-ext-link-chip"
          >
            <ExternalSiteIcon name={link.name} />
            <span>{link.name}</span>
          </a>
        ))}
      </div>
    </div>
  )
}
