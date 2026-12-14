import React, {
  createContext,
  useCallback,
  useContext,
  useEffect,
  useRef,
  useState,
} from 'react'
import {
  cancelDownloadJob,
  DownloadJobStage,
  DownloadJobStatus,
  fetchDownloadJobStatus,
  getDownloadJobFileUrl,
  HlsEpisode,
  HlsQualitySource,
  startEpisodeDownloadJob,
} from '../api/client'
import { useToast } from './ToastContext'

export type ManagedDownloadStage = DownloadJobStage | 'queued'

export interface ManagedDownload {
  id: string
  animeTitle: string
  episodeOrdinal: number
  qualityLabel: string
  subtitle?: string
  filename: string
  stage: ManagedDownloadStage
  progress: number
  doneSegments: number
  totalSegments: number
  bytesDownloaded: number
  totalBytes: number
  fileSize: number
  speedBps: number
  etaSec: number | null
  error: string | null
  ready: boolean
  autoSaved: boolean
  _queuedSource?: HlsQualitySource
  _queuedEpisode?: HlsEpisode
  _startedAt?: number
  _blobUrl?: string
}

export interface ClipDownloadRequest {
  title: string
  subtitle: string
  proxyUrl: string
  filename: string
}

interface DownloadManagerContextValue {
  downloads: ManagedDownload[]
  isOpen: boolean
  setIsOpen: (open: boolean) => void
  toggleOpen: () => void
  startDownload: (
    source: HlsQualitySource,
    animeTitle: string,
    episode: HlsEpisode
  ) => Promise<void>
  startClipDownload: (req: ClipDownloadRequest) => Promise<void>
  enqueueBatchDownload: (
    items: { source: HlsQualitySource; episode: HlsEpisode }[],
    animeTitle: string
  ) => void
  cancelDownload: (id: string) => void
  removeDownload: (id: string) => void
  clearCompleted: () => void
  saveDownloadFile: (id: string) => void
}

const MAX_CONCURRENT_DOWNLOADS = 2

const DownloadManagerContext =
  createContext<DownloadManagerContextValue | null>(null)

function triggerBrowserSave(url: string, filename = ''): void {
  const link = document.createElement('a')
  link.href = url
  link.download = filename
  link.rel = 'noopener'
  link.style.display = 'none'
  document.body.appendChild(link)
  link.click()
  document.body.removeChild(link)
}

function mapStatusPatch(
  prev: ManagedDownload,
  st: DownloadJobStatus,
  nowMs: number
): ManagedDownload {
  const startedAt = prev._startedAt || nowMs
  const elapsedSec = Math.max(0.5, (nowMs - startedAt) / 1000)
  const speedBps =
    st.stage === 'downloading' && st.bytes_downloaded > 0
      ? st.bytes_downloaded / elapsedSec
      : 0

  let etaSec: number | null = null
  if (st.stage === 'downloading' && elapsedSec >= 1) {
    if (st.total_segments > 0 && st.done_segments > 0) {
      const remaining = st.total_segments - st.done_segments
      etaSec = Math.max(
        1,
        Math.round((remaining * elapsedSec) / st.done_segments)
      )
    } else if (st.total_bytes > 0 && st.bytes_downloaded > 0 && speedBps > 0) {
      etaSec = Math.max(
        1,
        Math.round((st.total_bytes - st.bytes_downloaded) / speedBps)
      )
    }
  }

  return {
    ...prev,
    filename: st.filename || prev.filename,
    stage: st.stage,
    progress: st.progress,
    doneSegments: st.done_segments,
    totalSegments: st.total_segments,
    bytesDownloaded: st.bytes_downloaded,
    totalBytes: st.total_bytes,
    fileSize: st.file_size,
    speedBps,
    etaSec,
    error: st.error,
    ready: st.ready,
    _startedAt: startedAt,
  }
}

export const DownloadManagerProvider: React.FC<{
  children: React.ReactNode
}> = ({ children }) => {
  const [downloads, setDownloads] = useState<ManagedDownload[]>([])
  const [isOpen, setIsOpen] = useState(false)
  const autoSavedIdsRef = useRef<Set<string>>(new Set())
  const launchingIdsRef = useRef<Set<string>>(new Set())
  const clipControllersRef = useRef<Map<string, AbortController>>(new Map())
  const { showToast } = useToast()

  const toggleOpen = useCallback(() => {
    setIsOpen((prev) => !prev)
  }, [])

  const saveDownloadFile = useCallback((id: string) => {
    const item = downloadsRef.current.find((d) => d.id === id)
    if (item?._blobUrl) {
      triggerBrowserSave(item._blobUrl, item.filename)
      return
    }
    triggerBrowserSave(getDownloadJobFileUrl(id))
  }, [])

  const launchQueuedItem = useCallback(async (item: ManagedDownload) => {
    if (!item._queuedSource || !item._queuedEpisode) return
    if (launchingIdsRef.current.has(item.id)) return
    launchingIdsRef.current.add(item.id)

    const tempId = item.id
    setDownloads((prev) =>
      prev.map((d) =>
        d.id === tempId
          ? { ...d, stage: 'preparing', _startedAt: Date.now() }
          : d
      )
    )

    try {
      const job = await startEpisodeDownloadJob(
        item._queuedSource,
        item.animeTitle,
        item._queuedEpisode
      )
      setDownloads((prev) =>
        prev.map((d) =>
          d.id === tempId
            ? {
                ...mapStatusPatch(d, job, Date.now()),
                id: job.id,
                _queuedSource: undefined,
                _queuedEpisode: undefined,
              }
            : d
        )
      )
    } catch (err) {
      const msg =
        err instanceof Error ? err.message : 'Не удалось запустить загрузку'
      setDownloads((prev) =>
        prev.map((d) =>
          d.id === tempId
            ? {
                ...d,
                stage: 'error',
                error: msg,
                _queuedSource: undefined,
                _queuedEpisode: undefined,
              }
            : d
        )
      )
    } finally {
      launchingIdsRef.current.delete(tempId)
    }
  }, [])

  const enqueueBatchDownload = useCallback(
    (
      items: { source: HlsQualitySource; episode: HlsEpisode }[],
      animeTitle: string
    ) => {
      if (!items.length) return
      const safeTitle = (animeTitle || 'Аниме').trim()
      const now = Date.now()
      const created: ManagedDownload[] = items.map((entry, idx) => {
        const epNum = entry.episode.ordinal ?? idx + 1
        const quality = (entry.source.label || 'HD').trim()
        return {
          id: `queued-${now}-${idx}-${Math.random().toString(36).slice(2, 6)}`,
          animeTitle: safeTitle,
          episodeOrdinal: epNum,
          qualityLabel: quality,
          filename: `${safeTitle} - Серия ${epNum} [${quality}].mp4`,
          stage: 'queued',
          progress: 0,
          doneSegments: 0,
          totalSegments: 0,
          bytesDownloaded: 0,
          totalBytes: 0,
          fileSize: 0,
          speedBps: 0,
          etaSec: null,
          error: null,
          ready: false,
          autoSaved: false,
          _queuedSource: entry.source,
          _queuedEpisode: entry.episode,
        }
      })
      setDownloads((prev) => [...created, ...prev])
      setIsOpen(true)
    },
    []
  )

  const startDownload = useCallback(
    async (
      source: HlsQualitySource,
      animeTitle: string,
      episode: HlsEpisode
    ) => {
      enqueueBatchDownload([{ source, episode }], animeTitle)
    },
    [enqueueBatchDownload]
  )

  const startClipDownload = useCallback(
    async (req: ClipDownloadRequest) => {
      const id = `clip-${Date.now()}-${Math.random().toString(36).slice(2, 6)}`
      const startedAt = Date.now()
      const controller = new AbortController()
      clipControllersRef.current.set(id, controller)

      const initial: ManagedDownload = {
        id,
        animeTitle: req.title.trim() || 'Клип',
        episodeOrdinal: 0,
        qualityLabel: 'Клип',
        subtitle: req.subtitle,
        filename: req.filename,
        stage: 'downloading',
        progress: 0,
        doneSegments: 0,
        totalSegments: 0,
        bytesDownloaded: 0,
        totalBytes: 0,
        fileSize: 0,
        speedBps: 0,
        etaSec: null,
        error: null,
        ready: false,
        autoSaved: false,
        _startedAt: startedAt,
      }
      setDownloads((prev) => [initial, ...prev])
      setIsOpen(true)

      try {
        const res = await fetch(req.proxyUrl, { signal: controller.signal })
        if (!res.ok) {
          throw new Error(`Ошибка загрузки (${res.status})`)
        }
        const totalBytes = Number(res.headers.get('Content-Length') || 0)
        const contentType =
          res.headers.get('Content-Type') || 'application/octet-stream'

        const chunks: BlobPart[] = []
        let received = 0
        let lastUiUpdate = 0

        if (res.body && typeof res.body.getReader === 'function') {
          const reader = res.body.getReader()
          while (true) {
            const { done, value } = await reader.read()
            if (done) break
            if (value) {
              chunks.push(value)
              received += value.byteLength
              const now = Date.now()
              if (now - lastUiUpdate >= 140) {
                lastUiUpdate = now
                const elapsed = Math.max(0.3, (now - startedAt) / 1000)
                const speedBps = received / elapsed
                const progress =
                  totalBytes > 0
                    ? Math.min(99, Math.round((received / totalBytes) * 100))
                    : 50
                const etaSec =
                  totalBytes > 0 && speedBps > 0
                    ? Math.max(
                        1,
                        Math.round((totalBytes - received) / speedBps)
                      )
                    : null
                setDownloads((prev) =>
                  prev.map((d) =>
                    d.id === id
                      ? {
                          ...d,
                          bytesDownloaded: received,
                          totalBytes,
                          progress,
                          speedBps,
                          etaSec,
                        }
                      : d
                  )
                )
              }
            }
          }
        } else {
          const buf = await res.arrayBuffer()
          chunks.push(buf)
          received = buf.byteLength
        }

        const blob = new Blob(chunks, { type: contentType })
        const blobUrl = URL.createObjectURL(blob)
        triggerBrowserSave(blobUrl, req.filename)

        setDownloads((prev) =>
          prev.map((d) =>
            d.id === id
              ? {
                  ...d,
                  stage: 'ready',
                  progress: 100,
                  bytesDownloaded: received,
                  totalBytes: totalBytes || received,
                  fileSize: received,
                  speedBps: 0,
                  etaSec: null,
                  ready: true,
                  autoSaved: true,
                  _blobUrl: blobUrl,
                }
              : d
          )
        )
        showToast(`Готово: ${req.title} — ${req.subtitle}`, 'success')
      } catch (err) {
        if (controller.signal.aborted) return
        const msg =
          err instanceof Error ? err.message : 'Не удалось скачать файл'
        setDownloads((prev) =>
          prev.map((d) =>
            d.id === id
              ? {
                  ...d,
                  stage: 'error',
                  speedBps: 0,
                  etaSec: null,
                  error: msg,
                }
              : d
          )
        )
      } finally {
        clipControllersRef.current.delete(id)
      }
    },
    [showToast]
  )

  // Queue dispatcher: keep up to MAX_CONCURRENT_DOWNLOADS running
  useEffect(() => {
    const runningCount = downloads.filter(
      (d) =>
        d.stage === 'preparing' ||
        d.stage === 'downloading' ||
        d.stage === 'remuxing'
    ).length
    const freeSlots = MAX_CONCURRENT_DOWNLOADS - runningCount
    if (freeSlots <= 0) return

    const queued = downloads.filter(
      (d) => d.stage === 'queued' && !launchingIdsRef.current.has(d.id)
    )
    if (queued.length === 0) return

    // Launch oldest queued items first (tail of array since newest prepended)
    const toLaunch = queued.slice(-freeSlots).reverse()
    for (const item of toLaunch) {
      void launchQueuedItem(item)
    }
  }, [downloads, launchQueuedItem])

  const cancelDownload = useCallback((id: string) => {
    const clipCtrl = clipControllersRef.current.get(id)
    if (clipCtrl) {
      clipCtrl.abort()
      clipControllersRef.current.delete(id)
    }
    setDownloads((prev) =>
      prev.map((item) =>
        item.id === id
          ? {
              ...item,
              stage: 'cancelled',
              ready: false,
              speedBps: 0,
              etaSec: null,
              _queuedSource: undefined,
              _queuedEpisode: undefined,
            }
          : item
      )
    )
    if (!id.startsWith('queued-') && !id.startsWith('clip-')) {
      void cancelDownloadJob(id)
    }
  }, [])

  const removeDownload = useCallback((id: string) => {
    const clipCtrl = clipControllersRef.current.get(id)
    if (clipCtrl) {
      clipCtrl.abort()
      clipControllersRef.current.delete(id)
    }
    const existing = downloadsRef.current.find((d) => d.id === id)
    if (existing?._blobUrl) {
      URL.revokeObjectURL(existing._blobUrl)
    }
    setDownloads((prev) => prev.filter((item) => item.id !== id))
    if (!id.startsWith('queued-') && !id.startsWith('clip-')) {
      void cancelDownloadJob(id)
    }
  }, [])

  const clearCompleted = useCallback(() => {
    setDownloads((prev) => {
      const toRemove = prev.filter(
        (d) =>
          d.stage === 'ready' || d.stage === 'error' || d.stage === 'cancelled'
      )
      for (const item of toRemove) {
        if (item._blobUrl) {
          URL.revokeObjectURL(item._blobUrl)
        }
        if (!item.id.startsWith('queued-') && !item.id.startsWith('clip-')) {
          void cancelDownloadJob(item.id)
        }
      }
      return prev.filter(
        (d) =>
          d.stage === 'queued' ||
          d.stage === 'preparing' ||
          d.stage === 'downloading' ||
          d.stage === 'remuxing'
      )
    })
  }, [])

  // Poll active jobs every 600ms
  const hasActive = downloads.some(
    (d) =>
      !d.id.startsWith('queued-') &&
      !d.id.startsWith('clip-') &&
      (d.stage === 'preparing' ||
        d.stage === 'downloading' ||
        d.stage === 'remuxing')
  )

  const downloadsRef = useRef(downloads)
  downloadsRef.current = downloads

  useEffect(() => {
    if (!hasActive) return
    let stopped = false

    const poll = async () => {
      const activeJobs = downloadsRef.current.filter(
        (d) =>
          !d.id.startsWith('queued-') &&
          !d.id.startsWith('clip-') &&
          (d.stage === 'preparing' ||
            d.stage === 'downloading' ||
            d.stage === 'remuxing')
      )
      if (activeJobs.length === 0) return

      const updates = await Promise.all(
        activeJobs.map(async (job) => {
          try {
            const st = await fetchDownloadJobStatus(job.id)
            return { id: job.id, status: st, lost: false }
          } catch {
            return { id: job.id, status: null, lost: true }
          }
        })
      )
      if (stopped) return

      const nowMs = Date.now()
      const readyToSave: string[] = []
      setDownloads((prev) =>
        prev.map((item) => {
          const upd = updates.find((u) => u.id === item.id)
          if (!upd) return item
          if (upd.lost || !upd.status) {
            return {
              ...item,
              stage: 'error',
              speedBps: 0,
              etaSec: null,
              error: 'Потеряна связь с задачей загрузки',
            }
          }
          const next = mapStatusPatch(item, upd.status, nowMs)
          if (next.ready && !autoSavedIdsRef.current.has(next.id)) {
            autoSavedIdsRef.current.add(next.id)
            next.autoSaved = true
            readyToSave.push(next.id)
          }
          return next
        })
      )

      for (const jid of readyToSave) {
        triggerBrowserSave(getDownloadJobFileUrl(jid))
        const finished = downloadsRef.current.find((d) => d.id === jid)
        showToast(
          finished
            ? `Готово: ${finished.animeTitle} — Серия ${finished.episodeOrdinal}`
            : 'Серия готова и сохраняется',
          'success'
        )
      }
    }

    const timer = window.setInterval(() => {
      void poll()
    }, 600)
    void poll()

    return () => {
      stopped = true
      window.clearInterval(timer)
    }
  }, [hasActive])

  return (
    <DownloadManagerContext.Provider
      value={{
        downloads,
        isOpen,
        setIsOpen,
        toggleOpen,
        startDownload,
        startClipDownload,
        enqueueBatchDownload,
        cancelDownload,
        removeDownload,
        clearCompleted,
        saveDownloadFile,
      }}
    >
      {children}
    </DownloadManagerContext.Provider>
  )
}

export function useDownloadManager(): DownloadManagerContextValue {
  const ctx = useContext(DownloadManagerContext)
  if (!ctx) {
    throw new Error(
      'useDownloadManager must be used inside DownloadManagerProvider'
    )
  }
  return ctx
}
