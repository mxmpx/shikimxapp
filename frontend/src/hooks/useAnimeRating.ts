import { useCallback } from 'react'
import { getAutoMarkWatchedEnabled } from '../utils/playerPreferences'
import { useToast } from '../context/ToastContext'
import { deleteUserRate, updateUserRate } from '../api/client'
import type { useAnimeDetails } from './useAnimeDetails'
export function useAnimeRating(
  animeId: number,
  totalEpisodes: number,
  authorized: boolean,
  details: ReturnType<typeof useAnimeDetails>
) {
  const { showToast } = useToast()
  const {
    anime,
    setAnime,
    userStatus,
    setUserStatus,
    userEpisode,
    setUserEpisode,
    userRating,
    setUserRating,
    userNote,
    setUserNote,
    setSavedSuccess,
  } = details
  // Save / Delete User Rate Handlers
  const handleSaveRate = async () => {
    try {
      const ok = await updateUserRate(
        animeId,
        userStatus,
        userEpisode,
        userRating,
        userNote,
        'Anime'
      )
      if (ok) {
        setSavedSuccess(true)
        showToast('Изменения в списке сохранены', 'success')
        setTimeout(() => setSavedSuccess(false), 3000)
      }
    } catch (err) {
      console.error('Ошибка сохранения:', err)
    }
  }

  const handleDeleteRate = async () => {
    try {
      const ok = await deleteUserRate(animeId, 'Anime', anime?.user_rate?.id)
      if (ok) {
        setUserStatus('planned')
        setUserEpisode(0)
        setUserRating(0)
        setUserNote('')
        setAnime((prev) => (prev ? { ...prev, user_rate: null } : prev))
      }
    } catch (err) {
      console.error('Ошибка удаления из списка:', err)
    }
  }

  // Auto-mark episode watched on Shikimori when user finishes >= 85%
  const handleEpisodeWatched = useCallback(
    async (episodeOrdinal: number) => {
      if (!getAutoMarkWatchedEnabled()) return
      if (!authorized) return
      if (episodeOrdinal <= userEpisode) return
      const nextStatus =
        totalEpisodes > 0 && episodeOrdinal >= totalEpisodes
          ? 'completed'
          : userStatus === 'planned'
            ? 'watching'
            : userStatus
      try {
        const ok = await updateUserRate(
          animeId,
          nextStatus,
          episodeOrdinal,
          userRating,
          userNote,
          'Anime'
        )
        if (ok) {
          setUserEpisode(episodeOrdinal)
          setUserStatus(nextStatus)
          setSavedSuccess(true)
          showToast(`Серия ${episodeOrdinal} отмечена просмотренной`, 'success')
          setTimeout(() => setSavedSuccess(false), 3000)
        }
      } catch {
        // ignore background auto-mark errors
      }
    },
    [
      animeId,
      authorized,
      totalEpisodes,
      userEpisode,
      userNote,
      userRating,
      userStatus,
    ]
  )

  return { handleSaveRate, handleDeleteRate, handleEpisodeWatched }
}
