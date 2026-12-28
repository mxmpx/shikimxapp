import { useSyncExternalStore } from 'react'
export function readLocal<T>(key: string, fallback: T): T {
  try {
    return JSON.parse(localStorage.getItem(key) || 'null') ?? fallback
  } catch {
    return fallback
  }
}
export function storeLocal(key: string, value: unknown) {
  try {
    localStorage.setItem(key, JSON.stringify(value))
  } catch {
    return
  }
  window.dispatchEvent(new Event(key))
}
export const blocks = [
  'Обложка',
  'Продолжить просмотр',
  'Новые серии',
  'Сегодня',
  'Рекомендации',
  'Продолжить чтение',
  'Отложено',
  'Новости',
  'Онгоинги',
  'Каталог',
  'Профиль',
]
const defaults = {
  oled: false,
  size: 0,
  compact: false,
  shortcut: 'forum',
  order: blocks,
  hidden: [] as string[],
  preview: false,
  prefetch: false,
}
const savedDevice = readLocal<Partial<typeof defaults>>('mx.device', {})
let prefs = {
  ...defaults,
  ...savedDevice,
  order: (savedDevice.order || blocks).filter(
    (b) => b !== 'Топ недели на устройстве'
  ),
}
export function device() {
  return prefs
}
function apply() {
  const root = document.documentElement
  root.classList.toggle('mx-oled', prefs.oled)
  root.classList.toggle('mx-compact', prefs.compact)
  if (prefs.size) root.style.setProperty('--mx-width', prefs.size + 'px')
  else root.style.removeProperty('--mx-width')
}
apply()
export function updateDevice(value: Partial<typeof defaults>) {
  prefs = { ...prefs, ...value }
  apply()
  storeLocal('mx.device', prefs)
}
function subscribe(fn: () => void) {
  window.addEventListener('mx.device', fn)
  return () => window.removeEventListener('mx.device', fn)
}
export function useDevice() {
  return useSyncExternalStore(subscribe, device)
}
export type Bookmark = { id: number; title: string }
export function bookmark(key: string, item: Bookmark, toggle = false) {
  const list = readLocal<Bookmark[]>(key, [])
  const rest = list.filter((x) => x.id !== item.id)
  storeLocal(
    key,
    toggle && rest.length !== list.length ? rest : [item, ...rest].slice(0, 60)
  )
}
