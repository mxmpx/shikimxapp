import React from 'react'

export interface SwitchRowProps {
  title: string
  description: string
  checked: boolean
  onChange: (next: boolean) => void
  badge?: string
}

export function SwitchRow({
  title,
  description,
  checked,
  onChange,
  badge,
}: SwitchRowProps) {
  return (
    <div className="mx-set-row">
      <div className="mx-set-row-info">
        <div className="mx-set-row-title">
          <span>{title}</span>
          {badge && <span className="mx-set-badge">{badge}</span>}
        </div>
        <div className="mx-set-row-desc">{description}</div>
      </div>
      <button
        type="button"
        role="switch"
        aria-checked={checked}
        aria-label={title}
        className={`mx-switch ${checked ? 'is-on' : ''}`}
        onClick={() => onChange(!checked)}
      >
        <span className="mx-switch-thumb" />
      </button>
    </div>
  )
}
