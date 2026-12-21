import { useEffect, useId } from 'react'

const BASE_TITLE = 'Shiki MX App'

interface TitleEntry {
  id: string
  title: string
  priority: number
  seq: number
}

let seqCounter = 0
const entries = new Map<string, TitleEntry>()

function syncDocumentTitle() {
  if (typeof document === 'undefined') return
  let best: TitleEntry | null = null
  for (const entry of entries.values()) {
    if (
      !best ||
      entry.priority > best.priority ||
      (entry.priority === best.priority && entry.seq > best.seq)
    ) {
      best = entry
    }
  }
  document.title = best ? `${best.title} — ${BASE_TITLE}` : BASE_TITLE
}

/**
 * Sets document.title using a priority-ordered stack so nested modals,
 * video player, and manga reader always display the topmost title and
 * cleanly restore the previous title on unmount.
 */
export function useDocumentTitle(
  title: string | null | undefined,
  priority = 10
) {
  const id = useId()

  useEffect(() => {
    const clean = (title || '').trim()
    if (!clean) {
      if (entries.delete(id)) {
        syncDocumentTitle()
      }
      return
    }
    const existing = entries.get(id)
    entries.set(id, {
      id,
      title: clean,
      priority,
      seq: existing ? existing.seq : ++seqCounter,
    })
    syncDocumentTitle()
    return () => {
      if (entries.delete(id)) {
        syncDocumentTitle()
      }
    }
  }, [id, title, priority])
}
