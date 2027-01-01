import { describe, it, expect, vi, beforeEach, afterEach } from 'vitest'
import { render, screen, fireEvent, waitFor } from '@testing-library/react'
import { isUnreleasedAnime } from '../hooks/useAnimeStreams'
import { AnimeCard } from '../components/AnimeCard'
import { LoginModal } from '../components/LoginModal'
import { FilterPresets } from '../components/FilterPresets'
import { ToastProvider } from '../context/ToastContext'
import { StatusView } from '../views/StatusView'
import { AnimeDetail } from '../types/anime'

describe('isUnreleasedAnime', () => {
  it('returns true for announced or future unreleased anime', () => {
    expect(
      isUnreleasedAnime({
        id: 65815,
        name: 'Future Anime',
        status: 'Анонс',
      } as AnimeDetail)
    ).toBe(true)

    expect(
      isUnreleasedAnime({
        id: 65816,
        name: 'Anons Raw',
        status: 'anons',
      } as AnimeDetail)
    ).toBe(true)

    expect(
      isUnreleasedAnime({
        id: 65817,
        name: 'Future Date Zero Aired',
        status: 'ongoing',
        episodes_aired: 0,
        aired_on: '2099-10-01',
      } as AnimeDetail)
    ).toBe(true)
  })

  it('returns false for ongoing or released anime', () => {
    expect(isUnreleasedAnime(null)).toBe(false)
    expect(
      isUnreleasedAnime({
        id: 1,
        name: 'Cowboy Bebop',
        status: 'Вышло',
        episodes_aired: 26,
      } as AnimeDetail)
    ).toBe(false)
    expect(
      isUnreleasedAnime({
        id: 21,
        name: 'One Piece',
        status: 'Онгоинг',
        episodes_aired: 1120,
      } as AnimeDetail)
    ).toBe(false)
  })
})

describe('LoginModal', () => {
  it('renders all 4 OAuth providers when open and closes on Escape', () => {
    const onClose = vi.fn()
    const { rerender } = render(<LoginModal open={false} onClose={onClose} />)
    expect(screen.queryByRole('dialog')).not.toBeInTheDocument()

    rerender(<LoginModal open={true} onClose={onClose} />)
    expect(screen.getByRole('dialog')).toBeInTheDocument()

    const shikiLink = screen.getByRole('link', {
      name: /Войти через Shikimori/i,
    })
    const googleLink = screen.getByRole('link', { name: /Войти через Google/i })
    const anilistLink = screen.getByRole('link', {
      name: /Войти через AniList/i,
    })
    const malLink = screen.getByRole('link', {
      name: /Войти через MyAnimeList/i,
    })

    expect(shikiLink).toHaveAttribute('href', '/api/auth/login')
    expect(googleLink).toHaveAttribute('href', '/api/auth/google/login')
    expect(anilistLink).toHaveAttribute('href', '/api/auth/anilist/login')
    expect(malLink).toHaveAttribute('href', '/api/auth/mal/login')

    fireEvent.keyDown(window, { key: 'Escape' })
    expect(onClose).toHaveBeenCalledTimes(1)
  })
})

describe('FilterPresets', () => {
  beforeEach(() => {
    localStorage.clear()
  })

  it('auto-names preset when input is empty, applies and deletes preset', () => {
    const apply = vi.fn()
    render(
      <ToastProvider>
        <FilterPresets
          id="unit-catalog"
          values={['tv', 'ongoing']}
          apply={apply}
        />
      </ToastProvider>
    )

    fireEvent.click(screen.getByRole('button', { name: /Мои фильтры/i }))
    fireEvent.click(screen.getByRole('button', { name: /Сохранить/i }))

    const presetBtn = screen.getByRole('button', { name: 'Набор #1' })
    expect(presetBtn).toBeInTheDocument()
    expect(presetBtn.closest('.mx-presets-chip')).toHaveClass('is-active')

    fireEvent.click(presetBtn)
    expect(apply).toHaveBeenCalledWith(['tv', 'ongoing'])

    fireEvent.click(screen.getByRole('button', { name: 'Удалить Набор #1' }))
    expect(
      screen.queryByRole('button', { name: 'Набор #1' })
    ).not.toBeInTheDocument()
  })
})

describe('StatusView', () => {
  const originalFetch = globalThis.fetch

  afterEach(() => {
    globalThis.fetch = originalFetch
  })

  it('renders service status payload and triggers refresh=1 on manual check', async () => {
    const mockPayload = {
      overall: 'operational',
      checked_at: '2026-12-30T12:00:00Z',
      cached: false,
      counts: {
        operational: 2,
        degraded: 0,
        down: 0,
        standby: 0,
        total: 2,
      },
      services: [
        {
          id: 'shikimori_graphql',
          name: 'Shikimori API',
          category: 'Базы аниме и манги',
          role: 'Каталог и OAuth',
          host: 'shikimori.io',
          status: 'operational',
          latency_ms: 140,
          http_status: 200,
          detail: 'Работает',
        },
        {
          id: 'local_sqlite',
          name: 'База данных SQLite',
          category: 'Сервисы Shiki MX',
          role: 'Локальная БД',
          host: 'local',
          status: 'operational',
          latency_ms: 1,
          http_status: null,
          detail: 'Работает',
        },
      ],
    }

    const fetchMock = vi.fn().mockResolvedValue({
      ok: true,
      status: 200,
      json: async () => mockPayload,
    })
    globalThis.fetch = fetchMock as unknown as typeof fetch

    render(<StatusView />)

    await waitFor(() => {
      expect(
        screen.getByText('Все сервисы работают стабильно')
      ).toBeInTheDocument()
    })
    expect(screen.getByText('Shikimori API')).toBeInTheDocument()
    expect(screen.getByText('База данных SQLite')).toBeInTheDocument()
    expect(fetchMock).toHaveBeenCalledWith('/api/system/status')

    fireEvent.click(screen.getByRole('button', { name: /Проверить сейчас/i }))
    await waitFor(() => {
      expect(fetchMock).toHaveBeenCalledWith('/api/system/status?refresh=1')
    })
  })
})

it('кнопка отложенного просмотра в расписании не открывает карточку', () => {
  const select = vi.fn()
  render(
    <AnimeCard
      anime={{ id: 1024, name: 'Test', russian: 'Тест', image: '' }}
      onSelect={select}
      scheduleBadge="12:00"
    />
  )
  const later = screen.getByRole('button', {
    name: 'Отложить на этом устройстве',
  })
  expect(later).toHaveClass('mx-later', 'mx-later--right')
  fireEvent.click(later)
  expect(later).toHaveAttribute('aria-pressed', 'true')
  fireEvent.click(later)
  expect(later).toHaveAttribute('aria-pressed', 'false')
  expect(select).not.toHaveBeenCalled()
  fireEvent.click(screen.getByRole('button', { name: 'Тест' }))
  expect(select).toHaveBeenCalledWith(1024)
})
