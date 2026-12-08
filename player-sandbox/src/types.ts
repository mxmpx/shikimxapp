export interface SkipRange {
  start: number | null
  stop: number | null
}

export interface PlayerQualitySource {
  label: string // e.g. '1080p', '720p', '480p'
  url: string
}

export interface PlayerEpisode {
  id: string | number
  ordinal: number
  title?: string | null
  duration?: number | null
  opening?: SkipRange | null
  ending?: SkipRange | null
  sources: PlayerQualitySource[]
}

export interface AniLibriaReleaseSummary {
  id: number
  year?: number
  name: {
    main: string
    english?: string | null
  }
  poster?: {
    src?: string | null
    optimized?: { src?: string | null }
  }
}
