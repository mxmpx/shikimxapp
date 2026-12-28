# Shiki MX App

Веб-клиент для [Shikimori](https://shikimori.one) со встроенным HLS/MP4-плеером `ShikiPlayer` (включая режимы TV и кинотеатра), встроенной читалкой манги на базе `kotatsu-parsers-redo` (990+ источников), менеджером загрузок серий (FFmpeg), синхронизацией списков через OAuth 2.0, уведомлениями о новых сериях онгоингов и 12 разделами базы и сообщества.

[![CI](https://github.com/mxmpx/shikimxapp/actions/workflows/ci.yml/badge.svg)](https://github.com/mxmpx/shikimxapp/actions/workflows/ci.yml)
[![Python 3.12 | 3.13](https://img.shields.io/badge/Python-3.12%20%7C%203.13-3776AB)](https://www.python.org/)
[![React 19](https://img.shields.io/badge/React-19-149ECA)](https://react.dev/)
[![Docker](https://img.shields.io/badge/Docker-Compose-2496ED)](docker-compose.yml)
[![License: MIT](https://img.shields.io/badge/License-MIT-64748b)](LICENSE)

---

## 🆕 Последние изменения

### v2.17.0 — Anime4K WebGPU, умный поиск с русскими названиями, неубиваемые постеры и вечные сессии *(28.12.2026)*
- В `ShikiPlayer` встроен апскейл в реальном времени **Anime4K (WebGPU)** с ленивой загрузкой шейдеров (`anime4k-webgpu`), 4 режимами (`Выкл`, `Лёгкий Mode C`, `Качество Mode A`, `Ультра Mode A+A`), бейджем `4K` и автоматическим откатом при отсутствии WebGPU или CORS.
- Полностью переработан поиск (`/api/search`, `/api/catalog`): 1-й сезон всегда выдаётся первым, далее сезоны идут в хронологическом порядке (включая многочастные `Сезон 3` → `Сезон 3. Часть 2`); игнорируется пунктуация, исправляются опечатки и неверная раскладка клавиатуры (`fnfrf nbnfyjd`, `fbfrf nbn`, `,kbx`, `yfhenj`), добавлена группировка по франшизам и быстрый бюджет времени без зависаний.
- Подключён **5-уровневый резолвер русских названий** (SQLite-кэш `anime_ru_titles` + оффлайн-дамп AniDB/Fribb + Wikidata `P4086` + AniLiberty v1 + локализатор сиквелов) и строгие exact-ID резервные источники (**AniList + Jikan/MAL**) для карточки аниме, манги/ранобэ, персонажей/сэйю, главной, каталога, Топ-100, календаря, поиска манги и «Моих списков».
- Починена стабильность загрузки постеров и картинок по всему сайту: поднят лимит `/cache/img` (`1500/мин`), исправлена колонка SQLite-кэша, включён общий пул соединений и singleflight-блокировка, а в `SafeImage` все домены Shikimori автоматически идут через `/cache/img` с ретраем и фоллбэком (включая результаты поиска).
- Авторизация больше не сбрасывается случайно: включены постоянные сессии (`PERMANENT_SESSION_LIFETIME = 365 дней`, скользящее продление), сохранение `refresh_token` в SQLite с защитой от гонки параллельных запросов и локальный фоллбэк профиля при сбое Shikimori.
- Улучшения UI: объединены дублирующие бейджи оценок **Shikimori + MAL** в одну кнопку (`[Shiki | MAL  8.62]`), «Новости индустрии», «Темы дня» и «Материалы сообщества» на главной теперь открываются во встроенной модалке `TopicReaderModal` с русскими названиями, а из блока сезонных онгоингов убрана реклама и обрезаны длинные списки студий.

> Полная история изменений: [app_info.txt](app_info.txt) и [GitHub Tags](https://github.com/mxmpx/shikimxapp/tags).

---

## Быстрый старт

### Требования
- **Python 3.12 / 3.13**
- **Node.js 20+** и **npm**
- **FFmpeg** (в `PATH`, нужен для сборки скачиваемых HLS-серий в MP4)
- **Java 21 (JDK/JRE)** (опционально — для встроенной читалки манги `manga-bridge` на базе `kotatsu-parsers-redo`)

### 1. Клонирование и Python-окружение
```bash
git clone https://github.com/mxmpx/shikimxapp.git
cd shikimxapp
python -m venv .venv
```

Активация окружения и установка зависимостей:
```powershell
# Windows (PowerShell)
.\.venv\Scripts\Activate.ps1
pip install -r requirements.txt
```
```bash
# Linux / macOS
source .venv/bin/activate
pip install -r requirements.txt
```

### 2. Переменные окружения (`.env`)
Создайте `.env` в корне проекта по шаблону [.env.example](.env.example):
```env
FLASK_SECRET_KEY=generate-a-strong-random-key-here
SHIKIMORI_CLIENT_ID=your-shikimori-oauth-client-id
SHIKIMORI_CLIENT_SECRET=your-shikimori-oauth-client-secret
SHIKIMORI_REDIRECT_URI=http://127.0.0.1:5000/auth/callback
SHIKIMORI_APP_NAME=ShikiMXApp/1.0
HOST=127.0.0.1
PORT=5000
```

> Ключи OAuth создаются в [OAuth Applications на Shikimori](https://shikimori.one/oauth/applications) с Redirect URI `http://127.0.0.1:5000/auth/callback` и правами `user_rates`, `comments`, `topics`. Без OAuth приложение работает в гостевом режиме (каталоги, плеер, загрузки и локальные настройки).

### 3. Сборка фронтенда и запуск
```bash
npm --prefix frontend install
npm --prefix frontend run build
python run.py
```

Приложение доступно по адресу [http://127.0.0.1:5000](http://127.0.0.1:5000).

### 4. Сборка моста читалки манги (опционально, требуется Java 21)
```powershell
# Windows (PowerShell)
cd manga-bridge
.\gradlew.bat shadowJar
```
```bash
# Linux / macOS
cd manga-bridge
./gradlew shadowJar
```
После сборки `manga-bridge/build/libs/manga-bridge-all.jar` Flask автоматически поднимает локальный JVM-мост (`127.0.0.1:8091`) при первом открытии читалки манги.

### Запуск в Docker
```bash
docker-compose up -d --build
```
Многостадийный контейнер собирает React-бандл (Node 24) и JVM-мост `manga-bridge` (Java 21), включает `FFmpeg` и `Java 21 JRE` и запускает Flask через Gunicorn — загрузка серий и встроенная читалка манги работают из коробки.

---

## Ключевые возможности

### Плеер ShikiPlayer и агрегатор потоков
- Воспроизведение HLS и MP4 (`hls.js`) с переключением качества, расширенной скоростью (`0.5×–2.5×`), Picture-in-Picture, **режимом кинотеатра (`T`)** и **режимом TV** с навигацией с пульта/клавиатуры.
- Сбор потоков из AniLiberty (с резервным зеркалом `anilibria.top` и вкладкой торрентов), Dream Cast, SameBand, AnimeVost, Kodik, AnimeGo и YummyAnime с серверной проверкой доступности качеств (отсев 404) и автоматическим fallback.
- Выдвижная панель эпизодов с превью-кадрами, пропуск и автопропуск опенингов/эндингов, 5-секундный Auto-Next и память точного таймкода, озвучки и качества для каждого тайтла.
- Автоматическая отметка просмотренной серии в Shikimori при просмотре ≥ 85%.

### Встроенная читалка манги (`kotatsu-parsers-redo`)
- Подключение **990+ источников манги** (включая **70+ RU/multi**: Senkuro, Реманга, Manga Ball, Desu, MangaBuff, ReadManga, MangaLib, MangaDex и др.) через локальный JVM-мост `manga-bridge` с проксированием страниц.
- Автопоиск оригинала при открытии карточки манги с ранжированием по русскому и английскому названиям, переключение между найденными источниками, фильтр и сортировка глав.
- Полноэкранная читалка с режимами **вертикальной ленты (вебтун)** и **постраничного чтения** (`←` / `→`), пресетами ширины (`720px` / `920px` / `1120px` / `100%`) и сохранением прочитанной главы в Shikimori.

### Менеджер загрузок серий
- Скачивание отдельных серий и пакетная очередь диапазона эпизодов прямо из шапки сайта.
- Отображение прогресса, скорости (МБ/с), оставшегося времени (ETA) и автоматический ремукс HLS-потока в готовый `.mp4` через FFmpeg.

### Личный кабинет, списки и уведомления
- Авторизация через Shikimori OAuth 2.0, смена статусов, быстрый инкремент серий (`+1`), оценки (1–10), заметки и мгновенное обновление локального кэша.
- Колокольчик новых серий онгоингов: сверяет ваш список «Смотрю» с календарём выхода эпизодов.
- Блок «Продолжить просмотр» с синхронизацией в БД, локальным резервом и автоматическим fallback обложек через AniList / MyAnimeList, если Shikimori не отдаёт постер.

### Центр настроек и быстрая навигация
- **Настройки (4 раздела):** 6 акцентных палитр, фон сайта (цвет или фото-обои с ползунком затемнения), плотность сетки карточек, режим уменьшения анимаций, все параметры `ShikiPlayer`, выбор стартовой страницы, управление локальной памятью и экспорт/импорт настроек в JSON.
- **Горячие клавиши:** командная палитра и быстрый поиск по `Ctrl+K`, шпаргалка клавиш по `?`, управление плеером с клавиатуры (`Space`/`K`, `←`/`→`, `J`/`L`, `F`, `M`).
- **12 разделов базы и сообщества:** Каталог аниме, Топ-100, Календарь онгоингов, Манга, Ранобэ, Рекомендации, Форум, Клубы, Коллекции, Рецензии, Статьи и Пользователи.

---

## Стек технологий

| Слой | Технологии |
|---|---|
| **Frontend** | React 19, TypeScript 5.7, Vite 8, Tailwind CSS v4, `hls.js`, Tabler Icons |
| **Backend** | Python 3.12 / 3.13, Flask 3.x (19 Blueprints), Gunicorn, Shikimori GraphQL & REST |
| **Читалка манги** | Kotlin / JVM 21, Javalin 6, `Kotatsu-Redo/kotatsu-parsers-redo` (991 источник) |
| **Данные и кэш** | SQLite 3 (WAL mode), многоуровневый RAM SWR-кэш + дисковый кэш |
| **Медиа** | FFmpeg (ремукс HLS → MP4), проксирование потоков, страниц манги и обложек (AniList / MAL fallback) |
| **Качество и CI** | Pytest (73 теста), Vitest (13 тестов), TypeScript (`tsc --noEmit`), Stylelint, Prettier, GitHub Actions + CodeQL |

---

## Разработка и тестирование

Подробная документация для разработчиков вынесена в [DEVELOPMENT.md](DEVELOPMENT.md).

### Режим разработки (HMR)
```bash
# Терминал 1 — Flask API на :5000
python run.py

# Терминал 2 — Vite Dev Server на :5173 с прокси /api и /static
npm --prefix frontend run dev
```

### Обязательные проверки
```bash
# Frontend: проверка типов, Stylelint, Vitest и сборка в static/dist
npm --prefix frontend run lint
npm --prefix frontend run test
npm --prefix frontend run build

# Backend: тесты (Pytest)
pytest -v
```

---

## Архитектура и безопасность

```text
shikimxapp/
├── app.py / run.py / wsgi.py   # Flask-приложение, CSP, точки входа
├── database.py / security.py   # SQLite WAL, миграции, валидация
├── app_info.txt                # Единый источник версии и истории изменений
├── routes/                     # 21 Flask Blueprint (auth, push, google_integrations, anime, enrich, manga_reader, catalog, settings...)
├── services/                   # GraphQL/REST клиенты, SWR-кэш, агрегатор потоков, клиент manga-bridge
├── manga-bridge/               # Kotlin/JVM-мост для kotatsu-parsers-redo (Gradle + Javalin)
├── frontend/src/               # React 19 + TypeScript SPA (components, views, hooks, utils)
├── static/dist/                # Собранный production-бандл фронтенда
└── tests/                      # Набор тестов Pytest
```

- **CSP и защита заголовков:** политика Content Security Policy в `app.py`, запрет `object-src`, санитизация пользовательского HTML и URL обоев/потоков.
- **Сессии и API:** `HttpOnly` / `SameSite=Lax` cookies, валидация параметров и обработка лимитов Shikimori API (`429`) с ретраями и кэшированием.

---

## Лицензия

Распространяется под лицензией [MIT](LICENSE).
