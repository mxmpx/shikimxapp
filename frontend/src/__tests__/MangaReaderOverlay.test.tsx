import { fireEvent, render, screen, waitFor } from '@testing-library/react'
import { beforeEach, describe, expect, it, vi } from 'vitest'
import { MangaReaderOverlay } from '../components/manga_modal/MangaReaderOverlay'
import { fetchMangaPages } from '../api/mangaReader'

vi.mock('../api/mangaReader', () => ({
  fetchMangaPages: vi.fn(),
  buildMangaPageImageUrl: vi.fn(
    (source: string, url: string) =>
      `/api/manga_reader/image?source=${source}&url=${encodeURIComponent(url)}`
  ),
}))

const SAMPLE_CHAPTERS = [
  {
    id: 101,
    number: 1,
    volume: 1,
    title: 'Начало пути',
    name: 'Глава 1',
    url: '/ch/1',
    scanlator: 'TestTeam',
    upload_date: 0,
    branch: null,
  },
  {
    id: 102,
    number: 2,
    volume: 1,
    title: 'Встреча',
    name: 'Глава 2',
    url: '/ch/2',
    scanlator: 'TestTeam',
    upload_date: 0,
    branch: null,
  },
]

describe('MangaReaderOverlay', () => {
  beforeEach(() => {
    localStorage.clear()
    vi.clearAllMocks()
    vi.mocked(fetchMangaPages).mockResolvedValue({
      pages: [
        { index: 0, url: 'https://img.example/1.jpg', source: 'MANGADEX' },
        { index: 1, url: 'https://img.example/2.jpg', source: 'MANGADEX' },
      ],
    })
  })

  it('loads and displays chapter pages in webtoon mode', async () => {
    const onClose = vi.fn()
    render(
      <MangaReaderOverlay
        mangaTitle="Берсерк"
        source="MANGADEX"
        sourceTitle="MangaDex"
        chapters={SAMPLE_CHAPTERS}
        initialChapterIndex={0}
        onClose={onClose}
      />
    )

    expect(screen.getByText('Берсерк')).toBeInTheDocument()

    await waitFor(() => {
      expect(fetchMangaPages).toHaveBeenCalledWith(
        'MANGADEX',
        SAMPLE_CHAPTERS[0].url
      )
    })

    const images = await screen.findAllByRole('img')
    expect(images).toHaveLength(2)
    expect(images[0].getAttribute('src')).toContain('/api/manga_reader/image')
  })

  it('switches to paged mode and closes on Escape key', async () => {
    const onClose = vi.fn()
    render(
      <MangaReaderOverlay
        mangaTitle="Берсерк"
        source="MANGADEX"
        sourceTitle="MangaDex"
        chapters={SAMPLE_CHAPTERS}
        initialChapterIndex={0}
        onClose={onClose}
      />
    )

    await screen.findAllByRole('img')

    fireEvent.click(screen.getByRole('button', { name: /Страницы/i }))
    expect(localStorage.getItem('mx_manga_read_mode')).toBe('paged')

    fireEvent.keyDown(window, { key: 'Escape' })
    expect(onClose).toHaveBeenCalledTimes(1)
  })

  it('calls onMarkChapterRead when marking chapter read', async () => {
    const onMarkChapterRead = vi.fn()
    render(
      <MangaReaderOverlay
        mangaTitle="Берсерк"
        source="MANGADEX"
        sourceTitle="MangaDex"
        chapters={SAMPLE_CHAPTERS}
        initialChapterIndex={0}
        onClose={vi.fn()}
        onMarkChapterRead={onMarkChapterRead}
      />
    )

    await screen.findAllByRole('img')

    const markBtn = screen.getByRole('button', { name: /Отметить гл\./i })
    fireEvent.click(markBtn)
    expect(onMarkChapterRead).toHaveBeenCalledWith(1)
  })
})
