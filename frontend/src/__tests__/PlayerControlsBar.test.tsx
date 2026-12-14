import { fireEvent, render, screen } from '@testing-library/react'
import { describe, expect, it, vi } from 'vitest'
import {
  PlayerControlsBar,
  formatTime,
} from '../components/anime_modal/PlayerControlsBar'

function createBaseProps() {
  const togglePlay = vi.fn()
  const seekBy = vi.fn()
  const onPrev = vi.fn()
  const onNext = vi.fn()
  const onToggleMute = vi.fn()
  const onVolumeChange = vi.fn()
  const setOpenMenu = vi.fn()
  const toggleFullscreen = vi.fn()
  const toggleTheaterMode = vi.fn()

  const props = {
    episode: {
      id: 'ep-1',
      ordinal: 1,
      name: 'Первая серия',
      sources: [
        {
          quality: '1080p',
          label: '1080p',
          url: 'https://example.com/1080.m3u8',
        },
      ],
    },
    sources: [
      {
        quality: '1080p',
        label: '1080p',
        url: 'https://example.com/1080.m3u8',
      },
    ],
    qualityIdx: 0,
    isPlaying: false,
    currentTime: 65,
    duration: 1440,
    progressPct: 4.5,
    bufferedPct: 20,
    op: { start: 90, stop: 180 },
    ed: { start: 1320, stop: 1410 },
    hoverTime: null,
    setHoverTime: vi.fn(),
    handleProgressSeek: vi.fn(),
    handleProgressHover: vi.fn(),
    togglePlay,
    seekBy,
    hasPrev: true,
    hasNext: true,
    nextEpisodeTitle: 'Вторая серия',
    onPrev,
    onNext,
    hasEpisodesList: true,
    volume: 0.8,
    muted: false,
    onToggleMute,
    onVolumeChange,
    openMenu: null as 'settings' | 'download' | 'episodes' | null,
    setOpenMenu,
    isDownloading: false,
    triggerDownload: vi.fn(),
    togglePiP: vi.fn(),
    theaterMode: false,
    toggleTheaterMode,
    toggleFullscreen,
    isFullscreen: false,
    tvMode: false,
    settingsPanelProps: {
      sources: [
        {
          quality: '1080p',
          label: '1080p',
          url: 'https://example.com/1080.m3u8',
        },
      ],
      qualityIdx: 0,
      onSelectQuality: vi.fn(),
      speed: 1,
      onSelectSpeed: vi.fn(),
      fillScreen: false,
      onToggleFillScreen: vi.fn(),
      autoSkipOpening: false,
      onToggleAutoSkipOpening: vi.fn(),
      autoSkipEnding: false,
      onToggleAutoSkipEnding: vi.fn(),
      autoNext: true,
      onToggleAutoNext: vi.fn(),
      autoFullscreen: false,
      onToggleAutoFullscreen: vi.fn(),
      onToggleTvMode: vi.fn(),
    },
  }

  return {
    props,
    togglePlay,
    seekBy,
    onPrev,
    onNext,
    onToggleMute,
    setOpenMenu,
    toggleFullscreen,
    toggleTheaterMode,
  }
}

describe('formatTime', () => {
  it('formats invalid and negative values as 0:00', () => {
    expect(formatTime(-5)).toBe('0:00')
    expect(formatTime(Number.NaN)).toBe('0:00')
    expect(formatTime(Number.POSITIVE_INFINITY)).toBe('0:00')
  })

  it('formats seconds, minutes, and hours cleanly', () => {
    expect(formatTime(0)).toBe('0:00')
    expect(formatTime(9)).toBe('0:09')
    expect(formatTime(125)).toBe('2:05')
    expect(formatTime(3661)).toBe('1:01:01')
  })
})

describe('PlayerControlsBar', () => {
  it('renders time display and triggers play/pause and episode navigation', () => {
    const { props, togglePlay, onPrev, onNext } = createBaseProps()
    render(<PlayerControlsBar {...props} />)

    expect(screen.getByText(/1:05/)).toBeInTheDocument()
    expect(screen.getByText(/24:00/)).toBeInTheDocument()

    fireEvent.click(screen.getByRole('button', { name: 'Воспроизвести' }))
    expect(togglePlay).toHaveBeenCalledTimes(1)

    fireEvent.click(screen.getByRole('button', { name: 'Предыдущая серия' }))
    expect(onPrev).toHaveBeenCalledTimes(1)

    fireEvent.click(screen.getByRole('button', { name: /Следующая серия/ }))
    expect(onNext).toHaveBeenCalledTimes(1)
  })

  it('triggers mute, theater mode, and fullscreen controls', () => {
    const { props, onToggleMute, toggleTheaterMode, toggleFullscreen } =
      createBaseProps()
    render(<PlayerControlsBar {...props} />)

    fireEvent.click(screen.getByRole('button', { name: 'Выключить звук' }))
    expect(onToggleMute).toHaveBeenCalledTimes(1)

    fireEvent.click(screen.getByRole('button', { name: 'Режим кинотеатра' }))
    expect(toggleTheaterMode).toHaveBeenCalledTimes(1)

    fireEvent.click(screen.getByRole('button', { name: 'Во весь экран' }))
    expect(toggleFullscreen).toHaveBeenCalledTimes(1)
  })
})
