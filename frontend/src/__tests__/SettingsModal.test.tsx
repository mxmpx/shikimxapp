import React from 'react'
import { fireEvent, render, screen } from '@testing-library/react'
import { beforeEach, describe, expect, it, vi } from 'vitest'
import { SettingsModal } from '../components/SettingsModal'
import { ToastProvider } from '../context/ToastContext'

vi.mock('../api/client', () => ({
  fetchSettings: vi.fn().mockResolvedValue({}),
  saveSettings: vi.fn().mockResolvedValue(true),
}))

describe('SettingsModal', () => {
  beforeEach(() => {
    localStorage.clear()
  })

  it('switches between sections and toggles player settings', () => {
    const onClose = vi.fn()
    const onOpenAbout = vi.fn()

    render(
      <ToastProvider>
        <SettingsModal onClose={onClose} onOpenAbout={onOpenAbout} />
      </ToastProvider>
    )

    expect(
      screen.getByRole('heading', { name: 'Настройки' })
    ).toBeInTheDocument()
    expect(screen.getByText('Акцентный цвет')).toBeInTheDocument()

    // Switch to Player tab
    fireEvent.click(screen.getByRole('tab', { name: 'Плеер' }))
    const autoSkipOpSwitch = screen.getByRole('switch', {
      name: 'Автопропуск опенинга',
    })
    expect(autoSkipOpSwitch).toHaveAttribute('aria-checked', 'false')
    fireEvent.click(autoSkipOpSwitch)
    expect(autoSkipOpSwitch).toHaveAttribute('aria-checked', 'true')

    // Switch to Data tab and test two-step reset confirmation
    fireEvent.click(screen.getByRole('tab', { name: 'Данные' }))
    fireEvent.click(screen.getByRole('button', { name: /Сбросить всё/i }))
    expect(
      screen.getByRole('button', { name: 'Подтвердить сброс' })
    ).toBeInTheDocument()
  })
})
