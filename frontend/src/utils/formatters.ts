/**
 * Shared Russian localization, pluralization and HTML entity helpers.
 */

const KIND_LABELS: Record<string, string> = {
  tv: 'ТВ',
  tv_13: 'ТВ',
  tv_24: 'ТВ',
  tv_48: 'ТВ',
  movie: 'Фильм',
  ova: 'OVA',
  ona: 'ONA',
  special: 'Спешл',
  tv_special: 'ТВ-спешл',
  music: 'Клип',
  pv: 'Промо',
  cm: 'Реклама',
  manga: 'Манга',
  manhwa: 'Манхва',
  manhua: 'Маньхуа',
  light_novel: 'Ранобэ',
  novel: 'Новелла',
  one_shot: 'Ваншот',
  doujin: 'Додзинси',
}

const STATUS_LABELS: Record<string, string> = {
  ongoing: 'Онгоинг',
  released: 'Вышло',
  anons: 'Анонс',
  latest: 'Недавно вышло',
  paused: 'Приостановлено',
  discontinued: 'Прекращено',
  watching: 'Смотрю',
  planned: 'В планах',
  completed: 'Просмотрено',
  rewatching: 'Пересматриваю',
  on_hold: 'Отложено',
  dropped: 'Брошено',
}

/**
 * Russian pluralization: pluralize(21, 'ответ', 'ответа', 'ответов') => '21 ответ'
 */
export function pluralize(
  count: number,
  one: string,
  few: string,
  many: string
): string {
  const n = Math.abs(Math.trunc(count))
  const mod100 = n % 100
  const mod10 = n % 10
  let word = many
  if (mod100 < 11 || mod100 > 19) {
    if (mod10 === 1) word = one
    else if (mod10 >= 2 && mod10 <= 4) word = few
  }
  return `${count} ${word}`
}

/**
 * Translate Shikimori kind enum (tv, movie, one_shot, light_novel, ...) to Russian.
 */
export function formatKind(kind?: string | null, fallback = ''): string {
  if (!kind) return fallback
  const trimmed = String(kind).trim()
  if (!trimmed) return fallback
  const key = trimmed.toLowerCase().replace(/[\s-]+/g, '_')
  return KIND_LABELS[key] ?? trimmed
}

/**
 * Translate Shikimori status enum (ongoing, released, anons, ...) to Russian.
 */
export function formatStatus(status?: string | null, fallback = ''): string {
  if (!status) return fallback
  const trimmed = String(status).trim()
  if (!trimmed) return fallback
  const key = trimmed.toLowerCase().replace(/[\s-]+/g, '_')
  return STATUS_LABELS[key] ?? trimmed
}

const NAMED_ENTITIES: Record<string, string> = {
  nbsp: ' ',
  amp: '&',
  quot: '"',
  apos: "'",
  lt: '<',
  gt: '>',
  mdash: '—',
  ndash: '–',
  laquo: '«',
  raquo: '»',
  hellip: '…',
}

/**
 * Decode common HTML entities (including &nbsp;) into plain readable text.
 */
export function decodeHtmlEntities(text?: string | null): string {
  if (!text) return ''
  return String(text)
    .replace(/&([a-zA-Z]+);/g, (match, name) => {
      const rep = NAMED_ENTITIES[name.toLowerCase()]
      return rep !== undefined ? rep : match
    })
    .replace(/&#(\d+);/g, (_, dec) => {
      const code = Number(dec)
      return Number.isFinite(code) ? String.fromCodePoint(code) : ''
    })
    .replace(/&#x([0-9a-fA-F]+);/g, (_, hex) => {
      const code = parseInt(hex, 16)
      return Number.isFinite(code) ? String.fromCodePoint(code) : ''
    })
    .replace(/\u00A0/g, ' ')
}
