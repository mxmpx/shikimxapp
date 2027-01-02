import React, { useEffect } from 'react'
import { createPortal } from 'react-dom'

interface ShortcutsModalProps {
  open: boolean
  onClose: () => void
}

interface ShortcutItem {
  keys: string[]
  joiner?: '+' | '/'
  desc: string
}

const GROUPS: Array<{ title: string; items: ShortcutItem[] }> = [
  {
    title: 'Навигация',
    items: [
      { keys: ['Ctrl', 'K'], joiner: '+', desc: 'Быстрый поиск' },
      { keys: ['?'], desc: 'Список горячих клавиш' },
      { keys: ['Esc'], desc: 'Закрыть окно или меню' },
    ],
  },
  {
    title: 'Плеер',
    items: [
      { keys: ['Space', 'K'], joiner: '/', desc: 'Пауза и воспроизведение' },
      { keys: ['←', '→'], joiner: '/', desc: 'Перемотка на ±5 секунд' },
      { keys: ['J', 'L'], joiner: '/', desc: 'Перемотка на ±10 секунд' },
      { keys: ['F'], desc: 'На весь экран' },
      { keys: ['M'], desc: 'Включить или выключить звук' },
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
      className="mx-shortcuts-backdrop"
      role="dialog"
      aria-modal="true"
      aria-labelledby="shortcuts-modal-title"
      onClick={onClose}
    >
      <div className="mx-shortcuts-dialog" onClick={(e) => e.stopPropagation()}>
        <div className="mx-shortcuts-header">
          <div className="mx-shortcuts-header-left">
            <div className="mx-shortcuts-header-icon" aria-hidden="true">
              <i className="ti ti-keyboard" />
            </div>
            <div>
              <h2 id="shortcuts-modal-title" className="mx-shortcuts-title">
                Горячие клавиши
              </h2>
              <div className="mx-shortcuts-subtitle">
                Управление сайтом и плеером с клавиатуры
              </div>
            </div>
          </div>
          <button
            type="button"
            className="mx-shortcuts-close-btn"
            onClick={onClose}
            aria-label="Закрыть окно горячих клавиш"
          >
            <i className="ti ti-x" aria-hidden="true" />
          </button>
        </div>

        <div className="mx-shortcuts-body custom-scroll">
          {GROUPS.map((g) => (
            <div key={g.title} className="mx-shortcuts-group">
              <div className="mx-shortcuts-group-title">{g.title}</div>
              <div className="mx-shortcuts-card">
                {g.items.map((item) => (
                  <div key={item.desc} className="mx-shortcut-row">
                    <span className="mx-shortcut-desc">{item.desc}</span>
                    <span className="mx-shortcut-keys">
                      {item.keys.map((k, idx) => (
                        <React.Fragment key={k}>
                          {idx > 0 && item.joiner && (
                            <span
                              className="mx-shortcut-sep"
                              aria-hidden="true"
                            >
                              {item.joiner}
                            </span>
                          )}
                          <kbd className="mx-kbd">{k}</kbd>
                        </React.Fragment>
                      ))}
                    </span>
                  </div>
                ))}
              </div>
            </div>
          ))}
        </div>
      </div>
    </div>,
    document.body
  )
}
