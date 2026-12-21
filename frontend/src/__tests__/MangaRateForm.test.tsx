import { fireEvent, render, screen } from '@testing-library/react'
import { describe, expect, it, vi } from 'vitest'
import { MangaRateForm } from '../components/manga_modal/MangaRateForm'

describe('MangaRateForm', () => {
  it('renders current progress and clamps chapter increment to totalChapters', () => {
    const setChapters = vi.fn()
    const setVolumes = vi.fn()
    const onSave = vi.fn()
    const onDelete = vi.fn()

    render(
      <MangaRateForm
        status="watching"
        setStatus={vi.fn()}
        chapters={9}
        setChapters={setChapters}
        totalChapters={10}
        volumes={1}
        setVolumes={setVolumes}
        totalVolumes={5}
        score={8}
        setScore={vi.fn()}
        note=""
        setNote={vi.fn()}
        saving={false}
        saved={false}
        saveError={null}
        hasRate={true}
        onSave={onSave}
        onDelete={onDelete}
      />
    )

    expect(screen.getByText('МОЙ СПИСОК')).toBeInTheDocument()

    fireEvent.click(
      screen.getByRole('button', { name: 'Увеличить прочитанные главы' })
    )
    expect(setChapters).toHaveBeenCalledWith(10)
    fireEvent.click(screen.getByRole('button', { name: /Тома и оценка/ }))

    fireEvent.click(
      screen.getByRole('button', { name: 'Увеличить прочитанные тома' })
    )
    expect(setVolumes).toHaveBeenCalledWith(2)

    fireEvent.click(screen.getByRole('button', { name: /Сохранить/i }))
    expect(onSave).toHaveBeenCalledTimes(1)
  })

  it('displays saveError when provided', () => {
    render(
      <MangaRateForm
        status="planned"
        setStatus={vi.fn()}
        chapters={0}
        setChapters={vi.fn()}
        volumes={0}
        setVolumes={vi.fn()}
        score={0}
        setScore={vi.fn()}
        note=""
        setNote={vi.fn()}
        saving={false}
        saved={false}
        saveError="Ошибка сохранения"
        hasRate={false}
        onSave={vi.fn()}
        onDelete={vi.fn()}
      />
    )

    expect(screen.getByText('Ошибка сохранения')).toBeInTheDocument()
  })
})
