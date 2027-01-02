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

export interface StudioEntry {
  id?: number | null
  name: string
}

export function StudioLogosStrip({
  studios,
  inline = false,
}: {
  studios: StudioEntry[]
  inline?: boolean
}) {
  const [logos, setLogos] = useState<Record<string, string>>({})
  const [failed, setFailed] = useState<Record<string, boolean>>({})

  const sig = studios.map((s) => `${s.id ?? ''}:${s.name}`).join('|')

  useEffect(() => {
    let active = true
    setFailed({})
    const next: Record<string, string> = {}
    const pending: Promise<void>[] = []

    for (const st of studios) {
      const key = st.id ? `id:${st.id}` : `name:${st.name.toLowerCase()}`
      if (logoCache.has(key)) {
        next[key] = logoCache.get(key) || ''
      } else {
        pending.push(
          fetchStudioLogo(st.id, st.name).then((url) => {
            if (active && url) {
              setLogos((prev) => ({ ...prev, [key]: url }))
            }
          })
        )
      }
    }
    setLogos(next)
    if (pending.length > 0) {
      Promise.all(pending).catch(() => {})
    }
    return () => {
      active = false
    }
  }, [sig])

  const visible = studios.filter((st) => {
    const key = st.id ? `id:${st.id}` : `name:${st.name.toLowerCase()}`
    return Boolean(logos[key]) && !failed[key]
  })

  if (visible.length === 0) return null

  return (
    <div
      style={
        inline
          ? { flexShrink: 0 }
          : {
              marginTop: 14,
              paddingTop: 14,
              borderTop: '1px solid rgba(255,255,255,0.06)',
            }
      }
    >
      <div
        style={{
          color: 'var(--text-dim)',
          fontSize: 12,
          marginBottom: 8,
          fontWeight: 600,
        }}
      >
        {visible.length > 1 ? 'Студии производства' : 'Студия производства'}
      </div>
      <div style={{ display: 'flex', flexWrap: 'wrap', gap: 8 }}>
        {visible.map((st, idx) => {
          const key = st.id ? `id:${st.id}` : `name:${st.name.toLowerCase()}`
          const url = logos[key]
          return (
            <div
              key={`${key}-${idx}`}
              style={{
                display: 'inline-flex',
                alignItems: 'center',
                gap: inline ? 8 : 10,
                height: inline ? 32 : undefined,
                padding: inline ? '0 10px 0 4px' : '6px 12px 6px 6px',
                boxSizing: 'border-box',
                borderRadius: inline ? 8 : 12,
                background: 'rgba(255, 255, 255, 0.04)',
                border: '1px solid rgba(255, 255, 255, 0.08)',
              }}
            >
              <span
                style={{
                  display: 'inline-flex',
                  alignItems: 'center',
                  justifyContent: 'center',
                  height: inline ? 24 : 46,
                  minWidth: inline ? 24 : 46,
                  maxWidth: inline ? 68 : 132,
                  padding: inline ? '2px 5px' : '3px 6px',
                  borderRadius: inline ? 5 : 9,
                  background: '#ffffff',
                  flexShrink: 0,
                  overflow: 'hidden',
                }}
              >
                <img
                  src={url}
                  alt={st.name}
                  loading="lazy"
                  decoding="async"
                  onError={() =>
                    setFailed((prev) => ({ ...prev, [key]: true }))
                  }
                  style={{
                    height: '100%',
                    maxHeight: inline ? 20 : 40,
                    width: 'auto',
                    maxWidth: inline ? 58 : 120,
                    objectFit: 'contain',
                    display: 'block',
                  }}
                />
              </span>
              <span
                style={{
                  fontSize: inline ? 12.5 : 13,
                  fontWeight: inline ? 500 : 600,
                  lineHeight: 1,
                  color: 'var(--text-primary)',
                }}
              >
                {st.name}
              </span>
            </div>
          )
        })}
      </div>
    </div>
  )
}
