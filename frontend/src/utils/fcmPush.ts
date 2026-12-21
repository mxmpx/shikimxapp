export interface FcmPublicConfig {
  enabled: boolean
  sender_ready: boolean
  authenticated: boolean
  subscribed: boolean
  devices_count: number
  vapid_key: string
  config: {
    apiKey: string
    authDomain: string
    projectId: string
    storageBucket: string
    messagingSenderId: string
    appId: string
  } | null
}

interface FirebaseCompatGlobal {
  apps?: unknown[]
  initializeApp: (config: Record<string, string>) => unknown
  messaging: () => {
    getToken: (opts: {
      vapidKey: string
      serviceWorkerRegistration?: ServiceWorkerRegistration
    }) => Promise<string>
    deleteToken?: () => Promise<boolean>
  }
}

declare global {
  interface Window {
    firebase?: FirebaseCompatGlobal
  }
}

const FB_VERSION = '10.14.1'
const LOCAL_TOKEN_KEY = 'shikimx_fcm_token_v1'

function loadScriptOnce(id: string, src: string): Promise<void> {
  return new Promise((resolve, reject) => {
    const existing = document.getElementById(id) as HTMLScriptElement | null
    if (existing) {
      if (existing.dataset.loaded === '1') {
        resolve()
        return
      }
      existing.addEventListener('load', () => resolve(), { once: true })
      existing.addEventListener('error', () => reject(new Error('load fail')), {
        once: true,
      })
      return
    }
    const script = document.createElement('script')
    script.id = id
    script.src = src
    script.async = true
    script.onload = () => {
      script.dataset.loaded = '1'
      resolve()
    }
    script.onerror = () => reject(new Error(`Failed to load ${src}`))
    document.head.appendChild(script)
  })
}

export function isWebPushSupported(): boolean {
  return (
    typeof window !== 'undefined' &&
    'Notification' in window &&
    'serviceWorker' in navigator &&
    'PushManager' in window
  )
}

export async function fetchPushConfig(): Promise<FcmPublicConfig> {
  const res = await fetch('/api/push/config', { credentials: 'same-origin' })
  if (!res.ok) {
    throw new Error('Не удалось загрузить настройки Push')
  }
  return (await res.json()) as FcmPublicConfig
}

export async function subscribeWebPush(
  pub: FcmPublicConfig
): Promise<{ token: string; devices_count: number }> {
  if (!isWebPushSupported()) {
    throw new Error('Браузер не поддерживает Web Push уведомления')
  }
  if (!pub.enabled || !pub.config || !pub.vapid_key) {
    throw new Error('Firebase Cloud Messaging ещё не настроен на сервере')
  }

  const permission = await Notification.requestPermission()
  if (permission !== 'granted') {
    throw new Error('Разрешение на уведомления отклонено в браузере')
  }

  await loadScriptOnce(
    'mx-fb-app-sdk',
    `https://www.gstatic.com/firebasejs/${FB_VERSION}/firebase-app-compat.js`
  )
  await loadScriptOnce(
    'mx-fb-msg-sdk',
    `https://www.gstatic.com/firebasejs/${FB_VERSION}/firebase-messaging-compat.js`
  )

  if (!window.firebase) {
    throw new Error('Не удалось загрузить Firebase SDK')
  }

  if (!window.firebase.apps || window.firebase.apps.length === 0) {
    window.firebase.initializeApp(pub.config)
  }

  const registration = await navigator.serviceWorker.ready
  const messaging = window.firebase.messaging()
  const token = await messaging.getToken({
    vapidKey: pub.vapid_key,
    serviceWorkerRegistration: registration,
  })

  if (!token) {
    throw new Error('Не удалось получить токен устройства от Firebase')
  }

  const res = await fetch('/api/push/subscribe', {
    method: 'POST',
    credentials: 'same-origin',
    headers: {
      'Content-Type': 'application/json',
      'X-Requested-With': 'XMLHttpRequest',
    },
    body: JSON.stringify({ token }),
  })
  if (!res.ok) {
    const err = (await res.json().catch(() => ({}))) as { message?: string }
    throw new Error(err.message || 'Не удалось сохранить подписку на сервере')
  }

  try {
    localStorage.setItem(LOCAL_TOKEN_KEY, token)
  } catch {
    // Ignore storage errors
  }

  const data = (await res.json()) as { devices_count?: number }
  return { token, devices_count: data.devices_count ?? 1 }
}

export async function unsubscribeWebPush(): Promise<void> {
  let token = ''
  try {
    token = localStorage.getItem(LOCAL_TOKEN_KEY) || ''
    localStorage.removeItem(LOCAL_TOKEN_KEY)
  } catch {
    // Ignore
  }

  try {
    if (window.firebase?.apps?.length) {
      await window.firebase.messaging().deleteToken?.()
    }
  } catch {
    // Ignore client delete failures
  }

  await fetch('/api/push/unsubscribe', {
    method: 'POST',
    credentials: 'same-origin',
    headers: {
      'Content-Type': 'application/json',
      'X-Requested-With': 'XMLHttpRequest',
    },
    body: JSON.stringify({ token }),
  })
}

export async function sendTestWebPush(): Promise<void> {
  const res = await fetch('/api/push/test', {
    method: 'POST',
    credentials: 'same-origin',
    headers: {
      'Content-Type': 'application/json',
      'X-Requested-With': 'XMLHttpRequest',
    },
    body: JSON.stringify({}),
  })
  if (!res.ok) {
    const err = (await res.json().catch(() => ({}))) as { message?: string }
    throw new Error(err.message || 'Не удалось отправить тестовый Push')
  }
}
