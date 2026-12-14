import React, { useEffect } from 'react'
import { createPortal } from 'react-dom'

interface ShortcutsModalProps {
  open: boolean
  onClose: () => void
}

const GROUPS = [
  {
    title: 'Навигация',
    items: [
      {
        keys: ['Ctrl', 'K'],
        desc: 'Открыть командную палитру и быстрый поиск',
      },
      { keys: ['?'], desc: 'Показать эту шпаргалку горячих клавиш' },
      { keys: ['Esc'], desc: 'Закрыть открытое окно или меню' },
    ],
  },
  {
    title: 'Плеер ShikiPlayer',
    items: [
      { keys: ['Space', 'K'], desc: 'Пауза / Воспроизведение' },
      { keys: ['←', '→'], desc: 'Перемотка на ±5 секунд' },
      { keys: ['J', 'L'], desc: 'Перемотка на ±10 секунд' },
      { keys: ['F'], desc: 'Во весь экран' },
      { keys: ['M'], desc: 'Выключить / включить звук' },
    ],
  },
]

export const ShortcutsModal: React.FC<ShortcutsModalProps> = ({
  open,
  onClose,
}) => {
  useEffect(() => {
    if (!open) return
    const onKey = (e: KeyboardEvent) => {
      if (e.key === 'Escape') onClose()
    }
    window.addEventListener('keydown', onKey)
    return () => window.removeEventListener('keydown', onKey)
  }, [open, onClose])

  if (!open) return null

  return createPortal(
    <div
      className="mx-cmd-backdrop"
      role="dialog"
      aria-modal="true"
      aria-label="Горячие клавиши"
      onClick={onClose}
    >
      <div
        className="mx-cmd-dialog mx-shortcuts-dialog"
        onClick={(e) => e.stopPropagation()}
      >
        <div className="mx-shortcuts-header">
          <span className="mx-shortcuts-title">Горячие клавиши</span>
          <button
            type="button"
            className="mx-toast-close"
            onClick={onClose}
            aria-label="Закрыть"
          >
            <i className="ti ti-x" aria-hidden="true" />
          </button>
        </div>

        <div className="mx-shortcuts-body">
          {GROUPS.map((g) => (
            <div key={g.title} className="mx-shortcuts-group">
              <div className="mx-cmd-section-title">{g.title}</div>
              {g.items.map((item) => (
                <div key={item.desc} className="mx-shortcut-row">
                  <span className="mx-shortcut-desc">{item.desc}</span>
                  <span className="mx-shortcut-keys">
                    {item.keys.map((k) => (
                      <kbd key={k} className="mx-kbd">
                        {k}
                      </kbd>
                    ))}
                  </span>
                </div>
              ))}
            </div>
          ))}
        </div>
      </div>
    </div>,
    document.body
  )
}
