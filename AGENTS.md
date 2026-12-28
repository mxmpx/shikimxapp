---
description: Полные правила разработки, архитектуры, UI/UX, пасхалок, Git-соавторства и деплоя для Shiki MX App
---

# Shiki MX App — Workspace Rules

## 1. Общие стандарты, Git и проверки
- Всегда соблюдай `AGENT_PROMPT.md`: пользовательский интерфейс, статусы, роли, чейнджлоги и ответы — на **русском языке**; в `README.md` в разделе «Последние изменения» всегда оставляй **только последний релиз** (1-в-1 с верхним блоком `app_info.txt`, старые релизы убирай — полная история хранится в `app_info.txt`; после правок `app_info.txt` перезапускай локальный Flask).
- Во **всех** коммитах, сделанных ИИ-агентом, обязательно добавляй трейлер соавторства в конец сообщения коммита:
  ```text
  Co-authored-by: gemini-code-assist[bot] <176961590+gemini-code-assist[bot]@users.noreply.github.com>
  ```
- Перед завершением изменений проверяй:
  - Фронтенд: `npm --prefix frontend run format:check`, `npm --prefix frontend run lint`, `npm --prefix frontend test -- --run`, `npm --prefix frontend run build` (при правках плеера/навигации также `$env:MX_BROWSER = "msedge"; npm run test:e2e`).
  - Бэкенд: `& .\.venv\Scripts\pytest.exe -q`.
- Не добавляй корневой `package-lock.json` в `.gitignore` — он нужен для `npm ci` в CI/CD шаге Playwright E2E.
- Никогда не выводи и не логируй секреты (`.env`, `GOOGLE_CLIENT_SECRET`, `firebase-service-account.json`).

## 2. Хостинг и деплой (`shiki` / `shikimxapp.online`)
- Сайт хостится на обычном хостинге с **ISPmanager** (`https://shikimxapp.online`, SSH-алиас `shiki`), **не Vercel** (Vercel не используется для прода).
- **Никогда не деплой на сервер `shiki`**, пока пользователь явно не попросит («обнови сервер»). По умолчанию изменения делаются локально и пушатся в `origin/main`.
- Каталог приложения на сервере: `/var/www/s0966/data/www/shikimxapp.online`. Не трогай серверные `server.py`, `ecosystem.config.js`, `app.db`, `manga-bridge-all.jar`.
- Загружай `static/dist` только через временный `.tar.gz` и `scp` (PowerShell 5.1 портит бинарные потоки при передаче через `stdin`).
- При перезапуске PM2 с `--update-env` **обязательно** указывай `PATH` с `.venv/bin` на первом месте и перезапускай точечно `shikimxapp.online` (чтобы `pm2` нашёл `node`, Gunicorn нашёл `.venv/bin/python`, а соседние приложения в PM2 не пострадали):
  ```bash
  export PATH="/var/www/s0966/data/www/shikimxapp.online/.venv/bin:/usr/lib/ispnodejs/bin:$PATH"
  pm2 restart shikimxapp.online --update-env && pm2 save
  ```

## 3. Брендинг, PWA, медиа и плеер
- Официальный логотип проекта — жёлтый **シキ MX** (`static/icons/icon-192.png`, `icon-512.png`, `og-cover.png`): использовать везде (шапка, «О приложении», фавиконка, PWA, Web Push), не возвращать старые заглушки.
- При обновлении критических ассетов или обработчиков SW повышай `CACHE_NAME` в `static/sw.js` (для автоматического сброса кэша у клиентов).
- Сохраняй динамические заголовки вкладок (`useDocumentTitle`) для всех разделов, карточек, плеера (серия + название) и читалки манги (том/глава + название), а также **Media Session API** в `ShikiPlayer` (кадр серии / постер / прогресс / кнопки в шторке телефона).
- Медиа-отказоустойчивость: обложки, портреты, баннеры, `clearlogo` и кадры кэшируются на диске (`/cache/img`, `static/img_cache/`) с приоритетным многоуровневым фоллбэком (**AniList → Ani.zip → Kitsu → Jikan/MAL → Shikimori**).
- В `ShikiPlayer` сохраняй быструю перемотку на произвольный тайминг (`stopLoad` + `startLoad`, приоритетная отдача запрошенного сегмента чанками по 64 КБ до фоновой предзагрузки).
- Горячие клавиши плеера не должны перехватывать ввод текста в `input`, `textarea`, `contenteditable` и оверлеях.

## 4. Авторизация, Google Cloud / Firebase и Mobile API
- Поддерживаются два провайдера входа: **Shikimori OAuth 2.0** и **Google OAuth 2.0 + Google One Tap**.
- Для Google-аккаунтов списки аниме/манги, избранное, история, статистика, настройки и «Продолжить просмотр» хранятся в локальной SQLite (`local_user_*`) 1-в-1 с Shikimori; раздел «Друзья» для Google-аккаунтов отключён с понятным пояснением.
- Сохраняй и не ломай интеграции: **FCM Web Push** (`routes/push.py`, `static/sw.js`), **Google Диск (`drive.appdata`)** и **Google Календарь (`calendar.events`)** (`routes/google_integrations.py`), а также **Mobile / Desktop Bearer Token API** (`Authorization: Bearer smx_...`, `/login/mobile`, `/api/mobile/auth/*`) для Android и ПК клиентов.
- Не удаляй маршруты `/privacy`, `/terms` и `/googlec8f21ab541ec6828.html` (нужны для Google Search Console и статуса OAuth Production).

## 5. UI/UX, компактность, пасхалки и безопасность (CodeQL)
- Карточки аниме, манги и ранобэ должны оставаться компактными: тяжёлые блоки (**«Опенинги/эндинги/OST»**, **«Где читать мангу»**, **«Тропы»**, **«Порядок просмотра»**, **«Сакуга»**) открываются **по отдельной кнопке** и не грузятся сразу при открытии тайтла.
- Сайдбар на странице тайтла листается вместе со всей страницей (не липнет отдельно). Кнопка зума на постере — компактная круглая иконка.
- Мобильная версия (`≤ 768px`) должна оставаться удобной: без вылетов за экран, без залипающих hover-тултипов на тач-экранах, с отступами под `BottomNav`.
- Настройки и фильтры (`DeviceSettings`, `FilterPresets`) оформляй в едином стиле `SettingsModal` (`SwitchRow`, `.mx-set-card`, `.mx2-input`, иконки Tabler) — без сырых браузерных `<details>` и нативных чекбоксов.
- Не приглушай `opacity` у всей строки с переключателем (выглядит как `disabled`); приглушай только цвет подписи, оставляя сам свитч на 100% яркости.
- Для карточек с `.reveal-on-scroll` / `.modal-sidebar > *`, содержащих `MxSelect`, сохраняй поднятие `z-index` через `:has(.mx2-dropdown-trigger[aria-expanded='true'])`.
- На постере `AnimeCard` кнопка `.mx-later` (`+`) не должна перекрывать `scheduleBadge` (при наличии расписания сдвигается в `.mx-later--right`).
- Всплывающие превью-тултипы (`AnimeHoverTooltip`, `CharacterHoverTooltip`, `PersonHoverTooltip`) поддерживают вложенный стек поверх предыдущего меню (аниме/сэйю поверх карточки персонажа) и работают на связанных тайтлах.
- Интерактивный логотип-пианино в `AppFooter`: при наведении буквы **не увеличиваются** (чтобы не выдавать пасхалку), при нажатии затемняются до максимума; сохранять обе пасхалки с вариациями — «Катюша» (`static/vid/pasxalko.mp4`) и новогодний режим (Jingle Bells).
- CodeQL: при канонических OAuth-редиректах бери домен строго из `os.getenv("GOOGLE_REDIRECT_URI")` (никогда из `request.host` / `X-Forwarded-Proto`) и не логируй пользовательские URL/домены; в тестах проверяй `urlparse(url).hostname == "..."` вместо подстроки.
