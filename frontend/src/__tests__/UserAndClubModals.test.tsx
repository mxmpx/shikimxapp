import { fireEvent, render, screen } from '@testing-library/react'
import { beforeEach, describe, expect, it, vi } from 'vitest'
import {
  ModalStackProvider,
  useEntityModal,
} from '../context/ModalStackContext'
import { UserModal } from '../components/modals/UserModal'
import { ClubModal } from '../components/modals/ClubModal'
import {
  fetchClubContent,
  fetchClubModalDetails,
  fetchUserDetails,
  fetchUserFavouritesPublic,
  fetchUserHistoryPublic,
  fetchUserRatesPublic,
} from '../api/entities'

vi.mock('../api/entities', () => ({
  fetchUserDetails: vi.fn(),
  fetchUserFavouritesPublic: vi.fn(),
  fetchUserRatesPublic: vi.fn(),
  fetchUserHistoryPublic: vi.fn(),
  fetchClubModalDetails: vi.fn(),
  fetchClubContent: vi.fn(),
}))

function UserClubHarness() {
  const { current, openClub } = useEntityModal()
  return (
    <div>
      <button type="button" onClick={() => openClub(55)}>
        Открыть клуб
      </button>
      {current?.type === 'club' && <ClubModal clubId={current.id} />}
      {current?.type === 'user' && <UserModal userId={current.id} />}
    </div>
  )
}

describe('ClubModal and UserModal navigation', () => {
  beforeEach(() => {
    vi.clearAllMocks()
    vi.mocked(fetchClubModalDetails).mockResolvedValue({
      id: 55,
      name: 'Berserk Club',
      is_private: false,
      members_count: 1,
      members: [{ id: 77, nickname: 'ShikiFan' }],
      description: '<p>Описание клуба</p>',
      shikimori_url: 'https://shikimori.io/clubs/55',
    })
    vi.mocked(fetchClubContent).mockResolvedValue({
      animes: [{ id: 33, name: 'Берсерк', kind: 'TV', score: '8.6' }],
      mangas: [],
      characters: [{ id: 42, name: 'Гатс' }],
    })
    vi.mocked(fetchUserDetails).mockResolvedValue({
      id: 77,
      nickname: 'ShikiFan',
      name: 'ShikiFan',
      completed_anime: 50,
      watching_anime: 5,
      planned_anime: 10,
      on_hold_anime: 0,
      dropped_anime: 0,
      total_anime: 65,
      completed_manga: 12,
      reading_manga: 2,
      planned_manga: 0,
      on_hold_manga: 0,
      dropped_manga: 0,
      total_manga: 14,
      about_html: '<p>Привет!</p>',
      shikimori_url: 'https://shikimori.io/ShikiFan',
    })
    vi.mocked(fetchUserFavouritesPublic).mockResolvedValue({
      animes: [{ id: 33, name: 'Берсерк' }],
      mangas: [],
      characters: [],
      people: [],
    })
    vi.mocked(fetchUserRatesPublic).mockResolvedValue([])
    vi.mocked(fetchUserHistoryPublic).mockResolvedValue([])
  })

  it('opens ClubModal, navigates to member UserModal, and loads favourites tab', async () => {
    const onOpenAnime = vi.fn()
    render(
      <ModalStackProvider onOpenAnime={onOpenAnime} onOpenManga={vi.fn()}>
        <UserClubHarness />
      </ModalStackProvider>
    )

    fireEvent.click(screen.getByRole('button', { name: 'Открыть клуб' }))
    expect(await screen.findByText('Описание клуба')).toBeInTheDocument()

    // Switch to members tab and open user profile
    fireEvent.click(screen.getByRole('button', { name: /Участники/i }))
    const memberBtns = await screen.findAllByRole('button', {
      name: /ShikiFan/i,
    })
    fireEvent.click(memberBtns[0])

    expect(await screen.findByText('Привет!')).toBeInTheDocument()
    expect(screen.getByRole('button', { name: 'Назад' })).toBeInTheDocument()

    // Switch to favourites tab and click favourite anime
    fireEvent.click(screen.getByRole('button', { name: /Избранное/i }))
    fireEvent.click(await screen.findByRole('button', { name: /Берсерк/i }))
    expect(onOpenAnime).toHaveBeenCalledWith(33)
  })
})
