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

const FRANCHISE_LOWER_WORDS = new Set([
  'no',
  'wa',
  'to',
  'ni',
  'de',
  'wo',
  'ga',
  'kara',
  'of',
  'the',
  'and',
  'in',
  'on',
  'at',
  'for',
  'a',
  'an',
  'vs',
])

const ROMAN_NUMERALS = new Set([
  'ii',
  'iii',
  'iv',
  'v',
  'vi',
  'vii',
  'viii',
  'ix',
  'x',
])

/**
 * Format raw Shikimori franchise slug (e.g. "[oshi_no_ko]", "shingeki_no_kyojin")
 * into a clean human-readable title ("Oshi no Ko", "Shingeki no Kyojin").
 */
export function formatFranchise(franchise?: string | null): string {
  if (!franchise) return ''
  const cleaned = String(franchise)
    .trim()
    .replace(/^\[+|\]+$/g, '')
    .replace(/[_-]+/g, ' ')
    .replace(/\s+/g, ' ')
    .trim()
  if (!cleaned) return ''

  return cleaned
    .split(' ')
    .map((word, idx) => {
      const lower = word.toLowerCase()
      if (ROMAN_NUMERALS.has(lower)) return lower.toUpperCase()
      if (idx > 0 && FRANCHISE_LOWER_WORDS.has(lower)) return lower
      return lower.charAt(0).toUpperCase() + lower.slice(1)
    })
    .join(' ')
}

const RU_MONTHS_GEN = [
  'января',
  'февраля',
  'марта',
  'апреля',
  'мая',
  'июня',
  'июля',
  'августа',
  'сентября',
  'октября',
  'ноября',
  'декабря',
]

/**
 * Format ISO date ("2023-04-12", "2023-04", "2023") into readable Russian date ("12 апреля 2023 г.").
 */
export function formatRuDate(raw?: string | null): string {
  if (!raw) return ''
  const s = String(raw).trim()
  if (!s) return ''

  const full = /^(\d{4})-(\d{1,2})-(\d{1,2})/.exec(s)
  if (full) {
    const year = Number(full[1])
    const month = Number(full[2])
    const day = Number(full[3])
    if (month >= 1 && month <= 12 && day >= 1 && day <= 31) {
      return `${day} ${RU_MONTHS_GEN[month - 1]} ${year} г.`
    }
  }

  const ym = /^(\d{4})-(\d{1,2})$/.exec(s)
  if (ym) {
    const year = Number(ym[1])
    const month = Number(ym[2])
    if (month >= 1 && month <= 12) {
      return `${RU_MONTHS_GEN[month - 1]} ${year} г.`
    }
  }

  if (/^\d{4}$/.test(s)) {
    return `${s} г.`
  }

  return s
}

/**
 * Format anime/manga release period from aired_on and optional released_on.
 */
export function formatReleasePeriod(
  airedOn?: string | null,
  releasedOn?: string | null
): string {
  const start = formatRuDate(airedOn)
  const end = formatRuDate(releasedOn)
  if (start && end && start !== end) {
    return `с ${start} по ${end}`
  }
  if (start && end && start === end) {
    return start
  }
  if (start) {
    return `с ${start}`
  }
  if (end) {
    return end
  }
  return '—'
}

const RATING_LABELS: Record<string, string> = {
  g: 'G (0+)',
  pg: 'PG (6+)',
  pg_13: 'PG-13 (13+)',
  r: 'R-17 (17+)',
  r_plus: 'R+ (17+)',
  rx: 'Rx (18+)',
  none: 'Без рейтинга',
}

/**
 * Format age rating enum ("PG_13", "R_PLUS", ...) into readable label ("PG-13 (13+)").
 */
export function formatRating(rating?: string | null, fallback = '—'): string {
  if (!rating) return fallback
  const key = String(rating)
    .trim()
    .toLowerCase()
    .replace(/[\s-]+/g, '_')
  if (!key) return fallback
  return RATING_LABELS[key] ?? String(rating).replace(/_/g, '-')
}

const SOURCE_LABELS: Record<string, string> = {
  manga: 'Манга',
  light_novel: 'Ранобэ',
  novel: 'Новелла',
  original: 'Оригинал',
  visual_novel: 'Визуальная новелла',
  game: 'Игра',
  web_manga: 'Веб-манга',
  web_novel: 'Веб-новелла',
  other: 'Другое',
}

export function formatSource(source?: string | null): string {
  if (!source) return ''
  const key = String(source)
    .trim()
    .toLowerCase()
    .replace(/[\s-]+/g, '_')
  return SOURCE_LABELS[key] ?? source
}

const SEASON_LABELS: Record<string, string> = {
  winter: 'Зима',
  spring: 'Весна',
  summer: 'Лето',
  fall: 'Осень',
  autumn: 'Осень',
}

export function formatSeason(season?: string | null): string {
  if (!season) return ''
  const m = /^([a-z]+)[_\s-]+(\d{4})$/i.exec(String(season).trim())
  if (!m) return season
  const ru = SEASON_LABELS[m[1].toLowerCase()]
  return ru ? `${ru} ${m[2]}` : season
}

const ROLE_LABELS: Record<string, string> = {
  main: 'Главный',
  supporting: 'Второстепенный',
  background: 'Фоновый',
}

/**
 * Translate character role ("Main", "Supporting", "Main, Supporting") into Russian.
 */
export function formatCharacterRole(role?: string | null): string {
  if (!role) return ''
  return String(role)
    .split(',')
    .map((part) => {
      const trimmed = part.trim()
      const mapped = ROLE_LABELS[trimmed.toLowerCase()]
      return mapped ?? trimmed
    })
    .filter(Boolean)
    .join(', ')
}
