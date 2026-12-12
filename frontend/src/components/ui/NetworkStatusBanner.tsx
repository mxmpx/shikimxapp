import React, { useEffect, useState } from 'react'

export const NetworkStatusBanner: React.FC = () => {
  const [isOffline, setIsOffline] = useState(
    typeof navigator !== 'undefined' ? !navigator.onLine : false
  )
  const [reconnected, setReconnected] = useState(false)

  useEffect(() => {
    let timer: number | null = null
    const handleOffline = () => {
      setReconnected(false)
      setIsOffline(true)
    }
    const handleOnline = () => {
      setIsOffline(false)
      setReconnected(true)
      if (timer) window.clearTimeout(timer)
      timer = window.setTimeout(() => setReconnected(false), 2600)
    }
    window.addEventListener('offline', handleOffline)
    window.addEventListener('online', handleOnline)
    return () => {
      window.removeEventListener('offline', handleOffline)
      window.removeEventListener('online', handleOnline)
      if (timer) window.clearTimeout(timer)
    }
  }, [])

  if (!isOffline && !reconnected) return null

  return (
    <div
      className={`mx-net-banner ${isOffline ? 'is-offline' : 'is-online'}`}
      role="status"
      aria-live="assertive"
    >
      <span className="mx-net-dot" aria-hidden="true" />
      <span>
        {isOffline
          ? 'Нет подключения к сети — часть данных может быть недоступна'
          : 'Подключение восстановлено'}
      </span>
    </div>
  )
}
