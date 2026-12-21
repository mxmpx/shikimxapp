# Руководство по разработке Shiki MX App

Актуальное описание архитектуры, структуры кодовой базы, скриптов разработки, тестирования и кэширования проекта.

---

## 1. Архитектура и структура проекта

**Shiki MX App** — клиент-серверное веб-приложение на **Python 3.13 / Flask 3.x** (Backend) и **React 19 / TypeScript 5.7 / Vite 8 / Tailwind CSS v4** (Frontend SPA). Production-сборка фронтенда кладётся в `static/dist/` и раздаётся Flask напрямую на `http://127.0.0.1:5000`.

```text
shikimxapp/
├── app.py                      # Фабрика Flask, CSP, регистрация 19 Blueprints, инициализация БД
├── run.py                      # Локальный запуск сервера (HOST/PORT из .env, по умолчанию 127.0.0.1:5000)
├── wsgi.py / gunicorn.conf.py  # Точка входа и конфигурация Gunicorn для production/Docker
├── database.py                 # SQLite WAL (таблицы users, user_settings, api_cache)
├── security.py                 # Валидация параметров, CSRF и защита от SSRF
├── errors.py                   # Централизованная обработка ошибок и декоратор @api_route
├── logging_config.py           # Логирование в консоль и с ротацией в logs/shikimxapp.log
├── utils.py                    # Реэкспорт хелперов, Shikimori GraphQL/REST, кэша и пула потоков
├── app_info.txt                # Единый источник правды для версии, списка возможностей и чейнджлога
├── translations.txt            # Словарь переводов (раздаётся через /translations.txt)
├── package.json                # Корневые npm-алиасы (dev, build, lint, format)
│
├── routes/                     # 19 Flask Blueprints
│   ├── about.py                # /api/about (читает и кэширует app_info.txt)
│   ├── anime.py                # Карточка аниме, потоки, /api/video/proxy, /api/video/download*
│   ├── auth.py                 # Shikimori OAuth 2.0 (/login, /auth/callback, /logout)
│   ├── calendar.py             # Календарь онгоингов
│   ├── catalog.py              # Каталоги аниме/манги/ранобэ и Топ-100
│   ├── enrich.py               # OP/ED, AniSkip, сакуга, баннер, тропы, порядок франшизы
│   ├── explore.py              # Главная витрина (/api/tab/explore)
│   ├── favourites.py           # Избранное пользователя
│   ├── forum.py                # Форум, клубы, коллекции, рецензии, статьи, пользователи
│   ├── friends.py              # Друзья пользователя
│   ├── history.py              # История активности
│   ├── manga.py                # Карточки манги и ранобэ (GraphQL + fallback)
│   ├── manga_reader.py         # Читалка манги: источники, поиск, главы, прокси страниц
│   ├── media.py                # Кэширование и проксирование изображений (/cache/img)
│   ├── news.py                 # Новости и ленты
│   ├── profile.py              # Профиль, статистика и раздача React SPA из static/dist/
│   ├── rates.py                # Списки User Rates v2 и синхронная инвалидация кэша
│   ├── search.py               # Быстрый поиск
│   └── settings.py             # Пользовательские настройки (background, appearance, player, interface, continue_watching)
│
├── services/                   # Сервисный слой бэкенда (14 модулей)
│   ├── anime_enrich_service.py # Метаданные карточки: Fribb, Ani.zip, AniSkip, Sakugabooru, VNDB
│   ├── anilibria_client.py     # Клиент AniLibria API v1 (HLS-потоки и таймкоды OP/ED)
│   ├── api_client.py           # HTTP-клиент Shikimori REST/GraphQL с ретраями и rate limit
│   ├── cache_utils.py          # Потокобезопасный LRU-кэш BoundedDict
│   ├── external_scores.py      # Внешние рейтинги тайтлов
│   ├── formatters.py           # Нормализация данных и дат
│   ├── manga_bridge.py         # Клиент JVM-моста kotatsu-parsers-redo (127.0.0.1:8091)
│   ├── op_ed_service.py        # Датасет OP/ED и поиск треков по исполнителю или композитору
│   ├── poster_resolver.py      # Пакетное обогащение постеров через GraphQL
│   ├── rates_cache.py          # Кэш пользовательских списков и его инвалидация
│   ├── stream_resolver.py      # Проверка доступности потоков, SSRF-валидация, прокси-сессия и переписывание m3u8
│   ├── tiered_cache.py         # Двухуровневый SWR-кэш (RAM + SQLite)
│   ├── video_aggregator.py     # Агрегатор озвучек и зеркал (Kodik, AnimeGo, AniLibria, YummyAnime)
│   └── video_download.py       # Менеджер фоновых загрузок серий (AES-128 через cryptography, ремукс в MP4 через FFmpeg)
│
├── frontend/                   # React 19 + TypeScript + Vite 8 SPA
│   ├── package.json            # Зависимости и скрипты сборки/линтинга
│   ├── tsconfig.json           # Конфигурация TypeScript (strict)
│   ├── vite.config.ts          # Сборка в ../static/dist и dev-прокси /api, /static
│   └── src/
│       ├── main.tsx            # Точка входа React 19 (DownloadManagerProvider, ToastProvider)
│       ├── App.tsx             # Маршрутизация вкладок, deep-linking, глобальные шорткаты (Ctrl+K, ?)
│       ├── index.css           # Дизайн-токены, Tailwind CSS v4, адаптив и стили компонентов
│       ├── api/client.ts       # Типизированный клиент API
│       ├── context/            # DownloadManagerContext, ToastContext
│       ├── hooks/              # useAnimeStreams
│       ├── utils/              # userSettings, backgroundTheme, playerPreferences, sanitizeHtml, formatters
│       ├── components/         # AppHeader, AppFooter, AnimeModal, MangaModal, SettingsModal, AboutModal, ShikiPlayer, ui/
│       └── views/              # 17 экранов разделов (ExploreView, CatalogView, CalendarView, RatesView...)
│
├── static/                     # Статические ассеты и собранный бандл
│   ├── dist/                   # Production-сборка Vite (обязательно пересобирать после правок frontend/)
│   ├── css/                    # Локальные fonts.css и tabler-icons.min.css
│   ├── fonts/                  # Локальные WOFF2-шрифты
│   ├── icons/                  # Иконки PWA
│   ├── manifest.json           # PWA-манифест
│   └── sw.js                   # Service Worker
│
└── tests/                      # Набор автоматических тестов Pytest (67 тестов)
```

---

## 2. Скрипты и команды разработки

Из корня репозитория доступны сокращённые команды (`package.json`):

```bash
npm run dev       # Vite dev server с HMR на http://127.0.0.1:5173 (проксирует /api и /static на :5000)
npm run build     # Production-сборка фронтенда в static/dist/
npm run test:e2e  # Проверка плеера в Chromium на ширине 390 и 1366 px
npm run lint      # Проверка типов (tsc --noEmit) + Stylelint для CSS
npm run format    # Форматирование Prettier (src/**/*.{ts,tsx,css,json})
```

Для браузерных тестов установите зависимости в корне и в `frontend`, затем выполните `npx playwright install chromium`. Для установленного Google Chrome можно задать `$env:MX_BROWSER='chrome'` в PowerShell. Тест поднимает временный Vite, подменяет API и события видео. Он проверяет восстановление времени, смену потока после ошибки, сохранение при паузе и переход в каталог с мини-плеером. Для проверки реальных CDN и декодирования нужен отдельный запуск с доступным источником.

Сборка ограничивает размер отдельного JS-файла до сжатия до 280 КиБ, для hls.js действует лимит 700 КиБ. В журнале запросов Shikimori REST и GraphQL поле `elapsed_ms` показывает время получения ответа в миллисекундах.

Дополнительные команды в `frontend/package.json`:

```bash
npm --prefix frontend run typecheck     # Только проверка типов TypeScript
npm --prefix frontend run lint:css      # Только Stylelint
npm --prefix frontend run format:check  # Проверка форматирования без изменений
```

Backend и тесты:

```powershell
# Локальный запуск Flask-сервера (Windows PowerShell)
.\.venv\Scripts\python.exe .\run.py

# Полный прогон тестов Pytest
.\.venv\Scripts\pytest.exe -v
```

> После любых изменений в `frontend/` обязательно пересобирайте `static/dist/` (`npm run build`), а после правок `app_info.txt` — перезапускайте Flask-сервер, так как `/api/about` кэширует файл в памяти.

---

## 3. Кэширование, параллелизм и SWR

1. **Двухуровневый SWR-кэш (`services/tiered_cache.py`):**
   - Основные разделы (`/api/tab/explore`, `/api/calendar`, `/api/tab/rates`, `/api/tab/favourites`, `/api/tab/friends`, `/api/tab/history`) отдают данные из RAM/SQLite мгновенно, а обновление выполняется в фоне через `background_executor`.
2. **Параллельные запросы (`ThreadPoolExecutor`):**
   - `routes/rates.py` — пакетная загрузка чанков GraphQL в несколько потоков.
   - `routes/favourites.py` и `routes/friends.py` — параллельная выборка категорий и списков.
   - `routes/manga.py` — единый GraphQL-запрос деталей, персонажей и связей с fallback на REST.
3. **Синхронная инвалидация (`services/rates_cache.py`):**
   - Изменения списков (`POST /api/rate`, `POST /api/rate/increment`, `DELETE /api/rate`) сразу сбрасывают кэш пользователя в памяти и SQLite.

---

## 4. Видеоплеер, резолвер и загрузки

- **Агрегатор (`services/video_aggregator.py`, `services/anilibria_client.py`):** собирает потоки из Kodik, AnimeGo, AniLibria и YummyAnime с нормализацией озвучек и дедупликацией зеркал.
- **Резолвер (`services/stream_resolver.py`):** валидирует публичные URL (защита от SSRF), отсеивает битые качества (404), проксирует и переписывает HLS-плейлисты (`.m3u8`).
- **Загрузки (`services/video_download.py`):** скачивает сегменты в несколько потоков, расшифровывает AES-128 внутри Python (`cryptography`) и ремуксит локальный файл в `.mp4` через `ffmpeg` (`shell=False`).
- **Клиент (`ShikiPlayer.tsx` + `playerPreferences.ts`):** запоминает таймкоды, озвучку, качество, скорость и громкость, поддерживает Auto-Next, автопропуск OP/ED, PiP и авто-отметку просмотренных серий в Shikimori (≥ 85%).
- **Обогащение карточки (`routes/enrich.py`, `services/anime_enrich_service.py`, `services/op_ed_service.py`):** баннер и clearlogo, таймкоды AniSkip, превью серий Ani.zip, сакуга, OP/ED и поиск треков.
- **Читалка манги (`routes/manga_reader.py`, `services/manga_bridge.py`):** ленивый запуск JVM-моста и прокси источников, поиска, глав и страниц.

---

## 5. Настройки и логирование

- **Центр настроек (`SettingsModal.tsx` + `userSettings.ts` + `routes/settings.py`):** хранит оформление (`appearance`, `background`), параметры плеера (`player`) и интерфейса (`interface`) в `localStorage` с синхронизацией через `/api/settings` и экспортом/импортом JSON.
- **Логирование (`logging_config.py`):** вывод в консоль и ротируемый файл `logs/shikimxapp.log`; запросы API логируют статус, размер и длительность (с пометкой `[SLOW_REQ]` при > 1.0с). Отключается флагом `DISABLE_CUSTOM_LOGGING=true` в `.env`.
