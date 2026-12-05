/**
 * Static catalog filters and dictionary data
 */

export const ANIME_GENRES = [
  { id: 1, name: 'Action', russian: 'Экшен' },
  { id: 2, name: 'Adventure', russian: 'Приключения' },
  { id: 4, name: 'Comedy', russian: 'Комедия' },
  { id: 8, name: 'Drama', russian: 'Драма' },
  { id: 10, name: 'Fantasy', russian: 'Фэнтези' },
  { id: 14, name: 'Horror', russian: 'Ужасы' },
  { id: 7, name: 'Mystery', russian: 'Детектив' },
  { id: 22, name: 'Romance', russian: 'Романтика' },
  { id: 24, name: 'Sci-Fi', russian: 'Фантастика' },
  { id: 36, name: 'Slice of Life', russian: 'Повседневность' },
  { id: 30, name: 'Sports', russian: 'Спорт' },
  { id: 37, name: 'Supernatural', russian: 'Сверхъестественное' },
  { id: 40, name: 'Psychological', russian: 'Психологическое' },
  { id: 19, name: 'Music', russian: 'Музыка' },
]

export const ANIME_TYPES = [
  { id: 'all', label: 'Все типы' },
  { id: 'tv', label: 'ТВ Сериал' },
  { id: 'movie', label: 'Фильм' },
  { id: 'ova', label: 'OVA' },
  { id: 'ona', label: 'ONA' },
  { id: 'special', label: 'Спешл' },
]

export const ANIME_STATUSES = [
  { id: 'all', label: 'Все статусы' },
  { id: 'ongoing', label: 'Онгоинг' },
  { id: 'released', label: 'Вышло' },
  { id: 'anons', label: 'Анонс' },
]

export const ANIME_SORT_ORDERS = [
  { id: 'ranked', label: 'По рейтингу' },
  { id: 'popularity', label: 'По популярности' },
  { id: 'name', label: 'По алфавиту' },
  { id: 'aired_on', label: 'По дате выхода' },
  { id: 'episodes', label: 'По сериям' },
  { id: 'random', label: 'Случайно' },
]

export const ANIME_RATINGS = [
  { id: 'all', label: 'Все возрасты' },
  { id: 'none', label: 'Без рейтинга' },
  { id: 'g', label: 'G (Для всех)' },
  { id: 'pg', label: 'PG (Детям)' },
  { id: 'pg_13', label: 'PG-13 (13+)' },
  { id: 'r', label: 'R (17+)' },
  { id: 'r_plus', label: 'R+ (Жестокость)' },
  { id: 'rx', label: 'Rx (Хентай)' },
]

export const MANGA_TYPES = [
  { id: 'all', label: 'Все типы' },
  { id: 'manga', label: 'Манга' },
  { id: 'manhwa', label: 'Манхва' },
  { id: 'manhua', label: 'Маньхуа' },
  { id: 'one_shot', label: 'Ваншот' },
  { id: 'doujin', label: 'Додзинси' },
]

export const MANGA_STATUSES = [
  { id: 'all', label: 'Все статусы' },
  { id: 'ongoing', label: 'Выходит' },
  { id: 'released', label: 'Издано' },
  { id: 'anons', label: 'Анонс' },
  { id: 'paused', label: 'Приостановлено' },
  { id: 'discontinued', label: 'Прекращено' },
]

export const RANOBE_TYPES = [
  { id: 'all', label: 'Все форматы' },
  { id: 'light_novel', label: 'Ранобэ' },
  { id: 'novel', label: 'Новелла' },
]

export const CALENDAR_DAYS = [
  { id: 'monday', name: 'Понедельник', shortName: 'Пн' },
  { id: 'tuesday', name: 'Вторник', shortName: 'Вт' },
  { id: 'wednesday', name: 'Среда', shortName: 'Ср' },
  { id: 'thursday', name: 'Четверг', shortName: 'Чт' },
  { id: 'friday', name: 'Пятница', shortName: 'Пт' },
  { id: 'saturday', name: 'Суббота', shortName: 'Сб' },
  { id: 'sunday', name: 'Воскресенье', shortName: 'Вс' },
]
