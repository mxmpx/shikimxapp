import React, {
  createContext,
  useCallback,
  useContext,
  useEffect,
  useMemo,
  useRef,
  useState,
} from 'react'

export type EntityModalEntry =
  | { type: 'character'; id: number }
  | { type: 'person'; id: number }
  | { type: 'user'; id: number }
  | { type: 'club'; id: number }
  | { type: 'topic'; id: number; badge?: string }

export function entityEntryToPath(entry: EntityModalEntry): string {
  switch (entry.type) {
    case 'character':
      return `/characters/${entry.id}`
    case 'person':
      return `/people/${entry.id}`
    case 'user':
      return `/users/${entry.id}`
    case 'club':
      return `/clubs/${entry.id}`
    case 'topic':
      return `/topics/${entry.id}`
  }
}

export function parseEntityFromPathname(
  pathname: string
): EntityModalEntry | null {
  const m = pathname.match(
    /^\/(characters|people|users|clubs|topics)\/(\d+)\/?$/
  )
  if (!m) return null
  const id = Number(m[2])
  if (!Number.isFinite(id) || id <= 0) return null
  switch (m[1]) {
    case 'characters':
      return { type: 'character', id }
    case 'people':
      return { type: 'person', id }
    case 'users':
      return { type: 'user', id }
    case 'clubs':
      return { type: 'club', id }
    case 'topics':
      return { type: 'topic', id }
    default:
      return null
  }
}

interface ModalStackContextValue {
  stack: EntityModalEntry[]
  current: EntityModalEntry | null
  canGoBack: boolean
  openCharacter: (id: number) => void
  openPerson: (id: number) => void
  openUser: (id: number) => void
  openClub: (id: number) => void
  openTopic: (id: number, badge?: string) => void
  openAnime: (id: number) => void
  openManga: (id: number) => void
  goBack: () => void
  closeAll: () => void
}

const ModalStackContext = createContext<ModalStackContextValue | null>(null)

interface ModalStackProviderProps {
  onOpenAnime: (id: number) => void
  onOpenManga: (id: number) => void
  closeSignal?: number
  children: React.ReactNode
}

function safePushUrl(path: string) {
  try {
    if (typeof window !== 'undefined' && window.location.pathname !== path) {
      window.history.pushState({ entityModalPath: path }, '', path)
    }
  } catch {
    // ignore in restricted environments
  }
}

function safeReplaceUrl(path: string) {
  try {
    if (typeof window !== 'undefined' && window.location.pathname !== path) {
      window.history.replaceState({}, '', path)
    }
  } catch {
    // ignore in restricted environments
  }
}

export function ModalStackProvider({
  onOpenAnime,
  onOpenManga,
  closeSignal = 0,
  children,
}: ModalStackProviderProps) {
  const [stack, setStack] = useState<EntityModalEntry[]>(() => {
    if (typeof window === 'undefined') return []
    const initial = parseEntityFromPathname(window.location.pathname)
    return initial ? [initial] : []
  })

  // Close entity modals whenever top-level navigation occurs (e.g. clicking header tabs / logo)
  useEffect(() => {
    if (closeSignal > 0) {
      setStack([])
    }
  }, [closeSignal])

  const baseUrlRef = useRef<string>(
    typeof window !== 'undefined' &&
      !parseEntityFromPathname(window.location.pathname)
      ? `${window.location.pathname}${window.location.hash}` || '/'
      : '/'
  )

  // Keep stack in sync with browser Back / Forward buttons
  useEffect(() => {
    const onPopState = () => {
      const parsed = parseEntityFromPathname(window.location.pathname)
      if (!parsed) {
        setStack([])
        return
      }
      setStack((prev) => {
        const idx = prev.findIndex(
          (e) => e.type === parsed.type && e.id === parsed.id
        )
        if (idx >= 0) return prev.slice(0, idx + 1)
        return [...prev.slice(-14), parsed]
      })
    }
    window.addEventListener('popstate', onPopState)
    return () => window.removeEventListener('popstate', onPopState)
  }, [])

  const pushEntry = useCallback((entry: EntityModalEntry) => {
    setStack((prev) => {
      if (prev.length === 0 && typeof window !== 'undefined') {
        const curPath = window.location.pathname
        if (!parseEntityFromPathname(curPath)) {
          baseUrlRef.current = `${curPath}${window.location.hash}` || '/'
        }
      }
      const top = prev[prev.length - 1]
      if (top && top.type === entry.type && top.id === entry.id) {
        return prev
      }
      safePushUrl(entityEntryToPath(entry))
      return [...prev.slice(-14), entry]
    })
  }, [])

  const openCharacter = useCallback(
    (id: number) => {
      if (id > 0) pushEntry({ type: 'character', id })
    },
    [pushEntry]
  )

  const openPerson = useCallback(
    (id: number) => {
      if (id > 0) pushEntry({ type: 'person', id })
    },
    [pushEntry]
  )

  const openUser = useCallback(
    (id: number) => {
      if (id > 0) pushEntry({ type: 'user', id })
    },
    [pushEntry]
  )

  const openClub = useCallback(
    (id: number) => {
      if (id > 0) pushEntry({ type: 'club', id })
    },
    [pushEntry]
  )

  const openTopic = useCallback(
    (id: number, badge?: string) => {
      if (id > 0) pushEntry({ type: 'topic', id, badge })
    },
    [pushEntry]
  )

  const goBack = useCallback(() => {
    setStack((prev) => {
      const next = prev.slice(0, -1)
      if (next.length > 0) {
        safeReplaceUrl(entityEntryToPath(next[next.length - 1]))
      } else {
        safeReplaceUrl(baseUrlRef.current || '/')
      }
      return next
    })
  }, [])

  const closeAll = useCallback(() => {
    setStack([])
    safeReplaceUrl(baseUrlRef.current || '/')
  }, [])

  const openAnime = useCallback(
    (id: number) => {
      setStack([])
      onOpenAnime(id)
    },
    [onOpenAnime]
  )

  const openManga = useCallback(
    (id: number) => {
      setStack([])
      onOpenManga(id)
    },
    [onOpenManga]
  )

  const value = useMemo<ModalStackContextValue>(
    () => ({
      stack,
      current: stack.length > 0 ? stack[stack.length - 1] : null,
      canGoBack: stack.length > 1,
      openCharacter,
      openPerson,
      openUser,
      openClub,
      openTopic,
      openAnime,
      openManga,
      goBack,
      closeAll,
    }),
    [
      stack,
      openCharacter,
      openPerson,
      openUser,
      openClub,
      openTopic,
      openAnime,
      openManga,
      goBack,
      closeAll,
    ]
  )

  return (
    <ModalStackContext.Provider value={value}>
      {children}
    </ModalStackContext.Provider>
  )
}

export function useEntityModal(): ModalStackContextValue {
  const ctx = useContext(ModalStackContext)
  if (!ctx) {
    return {
      stack: [],
      current: null,
      canGoBack: false,
      openCharacter: () => {},
      openPerson: () => {},
      openUser: () => {},
      openClub: () => {},
      openTopic: () => {},
      openAnime: () => {},
      openManga: () => {},
      goBack: () => {},
      closeAll: () => {},
    }
  }
  return ctx
}
