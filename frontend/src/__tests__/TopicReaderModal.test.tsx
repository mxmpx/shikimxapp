import { fireEvent, render, screen } from '@testing-library/react'
import { beforeEach, describe, expect, it, vi } from 'vitest'
import { ModalStackProvider } from '../context/ModalStackContext'
import { TopicReaderModal } from '../components/modals/TopicReaderModal'
import { fetchTopicComments, fetchTopicDetails } from '../api/entities'

vi.mock('../api/entities', () => ({
  fetchTopicDetails: vi.fn(),
  fetchTopicComments: vi.fn(),
}))

describe('TopicReaderModal', () => {
  beforeEach(() => {
    vi.clearAllMocks()
    vi.mocked(fetchTopicDetails).mockResolvedValue({
      id: 5001,
      title: 'Обзор осеннего сезона',
      body_html: '<p>Подробный разбор главных премьер.</p>',
      created_at: '2026-12-13',
      comments_count: 1,
      forum_name: 'Статьи',
      user: { id: 77, nickname: 'ShikiFan' },
      linked: {
        id: 33,
        media_type: 'anime',
        name: 'Берсерк',
        kind: 'TV',
        score: '8.6',
      },
      shikimori_url: 'https://shikimori.io/forum/articles/5001',
    })
    vi.mocked(fetchTopicComments).mockResolvedValue([
      {
        id: 9001,
        body_html: '<p>Спасибо за статью!</p>',
        created_at: '2026-12-13',
        user: { id: 88, nickname: 'ReaderOne' },
      },
    ])
  })

  it('renders topic body, comments, and opens linked anime on click', async () => {
    const onOpenAnime = vi.fn()
    render(
      <ModalStackProvider onOpenAnime={onOpenAnime} onOpenManga={vi.fn()}>
        <TopicReaderModal topicId={5001} badgeLabel="Статья" />
      </ModalStackProvider>
    )

    expect(
      await screen.findByText('Подробный разбор главных премьер.')
    ).toBeInTheDocument()
    expect(await screen.findByText('Спасибо за статью!')).toBeInTheDocument()
    expect(screen.getByText('ReaderOne')).toBeInTheDocument()

    fireEvent.click(screen.getByRole('button', { name: /Берсерк/i }))
    expect(onOpenAnime).toHaveBeenCalledWith(33)
  })
})
