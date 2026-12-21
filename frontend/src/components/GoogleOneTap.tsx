import { useEffect, useRef } from 'react'
import { useToast } from '../context/ToastContext'

interface GoogleOneTapProps {
  isAuthenticated: boolean
  profileLoading: boolean
  onSignedIn: () => void
}

interface GoogleCredentialResponse {
  credential?: string
  select_by?: string
}

interface GoogleIdApi {
  initialize: (config: {
    client_id: string
    callback: (response: GoogleCredentialResponse) => void
    auto_select?: boolean
    cancel_on_tap_outside?: boolean
    use_fedcm_for_prompt?: boolean
  }) => void
  prompt: (
    cb?: (notification: {
      isNotDisplayed?: () => boolean
      isSkippedMoment?: () => boolean
      isDismissedMoment?: () => boolean
    }) => void
  ) => void
  cancel: () => void
}

declare global {
  interface Window {
    google?: {
      accounts?: {
        id?: GoogleIdApi
      }
    }
  }
}

const GSI_SCRIPT_ID = 'mx-google-gsi-client'
const GSI_SRC = 'https://accounts.google.com/gsi/client'
const DISMISSED_KEY = 'shikimx_onetap_dismissed_v1'

function loadGsiScript(): Promise<void> {
  return new Promise((resolve, reject) => {
    if (window.google?.accounts?.id) {
      resolve()
      return
    }
    const existing = document.getElementById(
      GSI_SCRIPT_ID
    ) as HTMLScriptElement | null
    if (existing) {
      existing.addEventListener('load', () => resolve(), { once: true })
      existing.addEventListener('error', () => reject(new Error('GSI load')), {
        once: true,
      })
      return
    }
    const script = document.createElement('script')
    script.id = GSI_SCRIPT_ID
    script.src = GSI_SRC
    script.async = true
    script.defer = true
    script.onload = () => resolve()
    script.onerror = () => reject(new Error('GSI load failed'))
    document.head.appendChild(script)
  })
}

export function GoogleOneTap({
  isAuthenticated,
  profileLoading,
  onSignedIn,
}: GoogleOneTapProps) {
  const { showToast } = useToast()
  const promptedRef = useRef(false)

  useEffect(() => {
    if (profileLoading || isAuthenticated) {
      try {
        window.google?.accounts?.id?.cancel()
      } catch {
        // Ignore
      }
      return
    }
    if (promptedRef.current) return
    try {
      if (sessionStorage.getItem(DISMISSED_KEY) === '1') return
    } catch {
      // Ignore storage restrictions
    }

    let cancelled = false

    const initOneTap = async () => {
      try {
        const res = await fetch('/api/auth/status', {
          credentials: 'same-origin',
        })
        if (!res.ok || cancelled) return
        const data = (await res.json()) as {
          authenticated?: boolean
          google_enabled?: boolean
          google_client_id?: string
        }
        if (
          cancelled ||
          data.authenticated ||
          !data.google_enabled ||
          !data.google_client_id
        ) {
          return
        }

        await loadGsiScript()
        if (cancelled || !window.google?.accounts?.id) return

        promptedRef.current = true
        window.google.accounts.id.initialize({
          client_id: data.google_client_id,
          auto_select: false,
          cancel_on_tap_outside: true,
          use_fedcm_for_prompt: true,
          callback: async (response: GoogleCredentialResponse) => {
            if (!response.credential) return
            try {
              const authRes = await fetch('/api/auth/google/onetap', {
                method: 'POST',
                credentials: 'same-origin',
                headers: {
                  'Content-Type': 'application/json',
                  'X-Requested-With': 'XMLHttpRequest',
                },
                body: JSON.stringify({ credential: response.credential }),
              })
              if (!authRes.ok) {
                showToast('Не удалось войти через Google One Tap', 'error')
                return
              }
              showToast('Вход через Google выполнен!', 'success')
              onSignedIn()
            } catch {
              showToast('Ошибка сети при входе через Google', 'error')
            }
          },
        })

        window.google.accounts.id.prompt((notification) => {
          if (notification.isDismissedMoment?.()) {
            try {
              sessionStorage.setItem(DISMISSED_KEY, '1')
            } catch {
              // Ignore
            }
          }
        })
      } catch {
        // Non-critical enhancement; ignore network or CSP/adblock errors silently
      }
    }

    const timer = window.setTimeout(() => {
      void initOneTap()
    }, 900)

    return () => {
      cancelled = true
      window.clearTimeout(timer)
      try {
        window.google?.accounts?.id?.cancel()
      } catch {
        // Ignore
      }
    }
  }, [isAuthenticated, profileLoading, onSignedIn, showToast])

  return null
}
