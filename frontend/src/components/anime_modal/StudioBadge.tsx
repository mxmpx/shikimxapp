import React, { useEffect, useState } from 'react'

const logoCache = new Map<string, string>()
const inflight = new Map<string, Promise<string>>()

function fetchStudioLogo(
  id: number | null | undefined,
  name: string
): Promise<string> {
  const key = id ? `id:${id}` : `name:${name.toLowerCase()}`
  if (logoCache.has(key)) {
    return Promise.resolve(logoCache.get(key) || '')
  }
  const existing = inflight.get(key)
  if (existing) return existing

  const params = new URLSearchParams()
  if (id) params.set('id', String(id))
  if (name) params.set('name', name)

  const req = fetch(`/api/studio/logo?${params.toString()}`)
    .then((r) => (r.ok ? r.json() : { url: '' }))
    .then((d) => {
      const url = typeof d?.url === 'string' ? d.url : ''
      logoCache.set(key, url)
      return url
    })
    .catch(() => '')
    .finally(() => {
      inflight.delete(key)
    })

  inflight.set(key, req)
  return req
}

interface StudioBadgeProps {
  id?: number | null
  name: string
}

export function StudioBadge({ id, name }: StudioBadgeProps) {
  const key = id ? `id:${id}` : `name:${name.toLowerCase()}`
  const [logoUrl, setLogoUrl] = useState<string>(() => logoCache.get(key) || '')
  const [imgError, setImgError] = useState(false)

  useEffect(() => {
    let active = true
    setImgError(false)
    const cached = logoCache.get(key)
    if (cached !== undefined) {
      setLogoUrl(cached)
      return
    }
    fetchStudioLogo(id, name).then((url) => {
      if (active) setLogoUrl(url)
    })
    return () => {
      active = false
    }
  }, [id, name, key])

  return (
    <span
      style={{
        display: 'inline-flex',
        alignItems: 'center',
        gap: 8,
        verticalAlign: 'middle',
      }}
    >
      {logoUrl && !imgError && (
        <span
          style={{
            display: 'inline-flex',
            alignItems: 'center',
            justifyContent: 'center',
            height: 34,
            minWidth: 34,
            maxWidth: 112,
            padding: '2px 6px',
            borderRadius: 8,
            background: '#ffffff',
            border: '1px solid rgba(255, 255, 255, 0.16)',
            boxShadow: '0 2px 8px rgba(0, 0, 0, 0.28)',
            flexShrink: 0,
            overflow: 'hidden',
          }}
        >
          <img
            src={logoUrl}
            alt={name}
            loading="lazy"
            decoding="async"
            onError={() => setImgError(true)}
            style={{
              height: '100%',
              maxHeight: 30,
              width: 'auto',
              maxWidth: 100,
              objectFit: 'contain',
              display: 'block',
            }}
          />
        </span>
      )}
      <span>{name}</span>
    </span>
  )
}
