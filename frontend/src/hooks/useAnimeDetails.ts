import { useEffect, useState } from 'react'
import { restoreProgress } from '../utils/playerPreferences'
import type { AnimeDetail, ContinueWatchingItem } from '../types/anime'
import {
  type AnimeArtworkResponse,
  type ExternalScoresData,
  fetchAnimeArtwork,
  fetchAnimeDetails,
  fetchExternalScores,
} from '../api/client'
export function useAnimeDetails(
  animeId: number,
  resume?: ContinueWatchingItem
) {
  const [anime, setAnime] = useState<AnimeDetail | null>(null)

  const [externalScores, setExternalScores] =
    useState<ExternalScoresData | null>(null)
  const [artwork, setArtwork] = useState<AnimeArtworkResponse | null>(null)
  const [backdropLoaded, setBackdropLoaded] = useState(false)
  const [logoLoaded, setLogoLoaded] = useState(false)

  const [loading, setLoading] = useState(true)
  const [error, setError] = useState<string | null>(null)

  // User Rate state
  const [userStatus, setUserStatus] = useState('planned')
  const [userEpisode, setUserEpisode] = useState(0)
  const [userRating, setUserRating] = useState(0)
  const [hoverRating, setHoverRating] = useState(0)
  const [userNote, setUserNote] = useState('')
  const [savedSuccess, setSavedSuccess] = useState(false)

  // Load Anime Data
  useEffect(() => {
    const controller = new AbortController()
    let isMounted = true
    setLoading(true)
    setError(null)

    fetchAnimeDetails(animeId)
      .then((data) => {
        if (!isMounted) return
        if (resume) restoreProgress(resume)
        setAnime(data)
        if (data.user_rate) {
          setUserStatus(data.user_rate.status || 'planned')
          setUserEpisode(data.user_rate.episodes || 0)
          setUserRating(data.user_rate.score || 0)
          setUserNote(data.user_rate.text || '')
        }
        setLoading(false)

        // Load external ratings (MAL, Kinopoisk, World-Art) asynchronously
        setExternalScores(null)
        fetchExternalScores(animeId, controller.signal)
          .then((scoresData) => {
            if (!isMounted) return
            setExternalScores(scoresData)
            if (
              scoresData.external_links &&
              scoresData.external_links.length > 0
            ) {
              setAnime((prev) =>
                prev &&
                (!prev.external_links || prev.external_links.length === 0)
                  ? { ...prev, external_links: scoresData.external_links }
                  : prev
              )
            }
          })
          .catch(() => {})
      })
      .catch((err) => {
        if (isMounted) {
          setError(err.message)
          setLoading(false)
        }
      })

    return () => {
      controller.abort()
      isMounted = false
    }
  }, [animeId, resume])

  // Fetch fast hero artwork (banner + clearlogo) immediately in parallel with anime details
  useEffect(() => {
    let active = true
    setArtwork(null)
    setBackdropLoaded(false)
    setLogoLoaded(false)
    fetchAnimeArtwork(animeId)
      .then((res) => {
        if (active) setArtwork(res)
      })
      .catch(() => {})
    return () => {
      active = false
    }
  }, [animeId])

  return {
    anime,
    setAnime,
    externalScores,
    artwork,
    backdropLoaded,
    setBackdropLoaded,
    logoLoaded,
    setLogoLoaded,
    loading,
    error,
    userStatus,
    setUserStatus,
    userEpisode,
    setUserEpisode,
    userRating,
    setUserRating,
    hoverRating,
    setHoverRating,
    userNote,
    setUserNote,
    savedSuccess,
    setSavedSuccess,
  }
}
