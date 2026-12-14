import { fireEvent, render, screen } from '@testing-library/react'
import { beforeEach, describe, expect, it, vi } from 'vitest'
import {
  ModalStackProvider,
  useEntityModal,
} from '../context/ModalStackContext'
import { CharacterModal } from '../components/modals/CharacterModal'
import { PersonModal } from '../components/modals/PersonModal'
import { RichHtmlContent } from '../components/modals/RichHtmlContent'
import { fetchCharacterDetails, fetchPersonDetails } from '../api/entities'

vi.mock('../api/entities', () => ({
  fetchCharacterDetails: vi.fn(),
  fetchPersonDetails: vi.fn(),
}))

function TestHarness() {
  const { current, openCharacter } = useEntityModal()
  return (
    <div>
      <button type="button" onClick={() => openCharacter(42)}>
        Открыть Гатса
      </button>
      {current?.type === 'character' && (
        <CharacterModal characterId={current.id} />
      )}
      {current?.type === 'person' && <PersonModal personId={current.id} />}
    </div>
  )
}

describe('Entity modals stack (CharacterModal + PersonModal)', () => {
  beforeEach(() => {
    vi.clearAllMocks()
    vi.mocked(fetchCharacterDetails).mockResolvedValue({
      id: 42,
      name: 'Guts',
      russian: 'Гатс',
      japanese: 'ガッツ',
      description:
        '<p>Главный герой <a href="https://shikimori.io/animes/33">Берсерка</a>.</p>',
      animes: [
        { id: 33, name: 'Берсерк', role: 'Main', kind: 'TV', score: '8.6' },
      ],
      mangas: [
        {
          id: 2,
          name: 'Берсерк (манга)',
          role: 'Main',
          kind: 'MANGA',
          score: '9.47',
        },
      ],
      seyu: [
        { id: 100, name: 'Нобутоси Канна', original_name: 'Nobutoshi Canna' },
      ],
      shikimori_url: 'https://shikimori.io/characters/42',
    })

    vi.mocked(fetchPersonDetails).mockResolvedValue({
      id: 100,
      name: 'Nobutoshi Canna',
      russian: 'Нобутоси Канна',
      job_title: 'Сэйю',
      birth_on: '10.06.1968',
      grouped_roles: [{ role: 'Сэйю', count: 95 }],
      roles: [
        {
          characters: [{ id: 42, name: 'Гатс', original_name: 'Guts' }],
          animes: [{ id: 33, name: 'Берсерк', kind: 'TV', score: '8.6' }],
        },
      ],
      works: [
        {
          id: 33,
          media_type: 'anime',
          name: 'Берсерк',
          kind: 'TV',
          score: '8.6',
          role: 'Voice Actor',
        },
      ],
      shikimori_url: 'https://shikimori.io/people/100',
    })
  })

  it('opens CharacterModal, navigates to PersonModal, and goes back via Back button', async () => {
    const onOpenAnime = vi.fn()
    const onOpenManga = vi.fn()

    render(
      <ModalStackProvider onOpenAnime={onOpenAnime} onOpenManga={onOpenManga}>
        <TestHarness />
      </ModalStackProvider>
    )

    fireEvent.click(screen.getByRole('button', { name: 'Открыть Гатса' }))

    expect(await screen.findByText('Гатс')).toBeInTheDocument()
    expect(screen.getByText('Нобутоси Канна')).toBeInTheDocument()

    // Navigate to seiyuu PersonModal
    fireEvent.click(screen.getByRole('button', { name: /Нобутоси Канна/i }))

    expect(await screen.findByText('10.06.1968')).toBeInTheDocument()
    expect(screen.getByRole('button', { name: 'Назад' })).toBeInTheDocument()

    // Navigate back to CharacterModal
    fireEvent.click(screen.getByRole('button', { name: 'Назад' }))
    expect(await screen.findByText('Гатс')).toBeInTheDocument()
  })

  it('intercepts internal Shikimori anime links in RichHtmlContent', () => {
    const onOpenAnime = vi.fn()
    render(
      <ModalStackProvider onOpenAnime={onOpenAnime} onOpenManga={vi.fn()}>
        <RichHtmlContent html='<p><a href="https://shikimori.one/animes/33-berserk">Берсерк</a></p>' />
      </ModalStackProvider>
    )

    fireEvent.click(screen.getByRole('link', { name: 'Берсерк' }))
    expect(onOpenAnime).toHaveBeenCalledWith(33)
  })
})
