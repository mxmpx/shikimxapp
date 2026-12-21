import React from 'react'
import ReactDOM from 'react-dom/client'
import App from './App'
import './index.css'
import './styles/device.css'
import './components/DeviceSettings'
import { applyConfigToDOM } from './config/appConfig'
import { ToastProvider } from './context/ToastContext'
import { DownloadManagerProvider } from './context/DownloadManagerContext'

const DevAgentation =
  import.meta.env.DEV && import.meta.env.MODE !== 'smoke'
    ? React.lazy(() =>
        import('agentation').then((m) => ({ default: m.Agentation }))
      )
    : null

// Инициализация токенов, геометрии и глобального конфига в DOM
applyConfigToDOM()

// PWA: регистрируем service worker в production-сборке и автообновляем при новом релизе
if (
  'serviceWorker' in navigator &&
  (import.meta.env.PROD || process.env.NODE_ENV === 'production')
) {
  window.addEventListener('load', () => {
    const hadController = Boolean(navigator.serviceWorker.controller)
    let reloading = false
    navigator.serviceWorker.addEventListener('controllerchange', () => {
      if (!hadController || reloading) return
      reloading = true
      window.location.reload()
    })
    navigator.serviceWorker
      .register('/sw.js', { updateViaCache: 'none' })
      .then((reg) => {
        void reg.update().catch(() => {})
      })
      .catch((err) => {
        console.warn('Не удалось зарегистрировать service worker:', err)
      })
  })
}

ReactDOM.createRoot(document.getElementById('root')!).render(
  <React.StrictMode>
    <ToastProvider>
      <DownloadManagerProvider>
        <App />
      </DownloadManagerProvider>
    </ToastProvider>
    {DevAgentation && (
      <React.Suspense fallback={null}>
        <DevAgentation endpoint="http://localhost:4747" />
      </React.Suspense>
    )}
  </React.StrictMode>
)
