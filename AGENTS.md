---
description: Правила разработки, Git-соавторства, UI-стандартов и деплоя для Shiki MX App
---

# Shiki MX App — Workspace Rules

## 1. Общие стандарты и Git
- Всегда соблюдай `AGENT_PROMPT.md`: пользовательский интерфейс, статусы, роли и чейнджлоги — на **русском языке**; `app_info.txt` и `README.md` синхронизируются 1-в-1.
- Во **всех** коммитах, сделанных ИИ-агентом, обязательно добавляй трейлер соавторства в конец сообщения коммита:
  ```text
  Co-authored-by: gemini-code-assist[bot] <176961590+gemini-code-assist[bot]@users.noreply.github.com>
  ```
- Перед завершением изменений во фронтенде проверяй: `npm --prefix frontend run format:check`, `npm --prefix frontend run lint`, `npm --prefix frontend test -- --run`, `npm --prefix frontend run build`; в бэкенде — `& .\.venv\Scripts\pytest.exe -q`.
- Никогда не выводи и не логируй секреты (`.env`, `GOOGLE_CLIENT_SECRET`, `firebase-service-account.json`).

## 2. Деплой на продакшен (`shiki` / `shikimxapp.online`)
- **Никогда не деплой на сервер `shiki`**, пока пользователь явно не попросит («обнови сервер»).
- Каталог приложения на сервере: `/var/www/s0966/data/www/shikimxapp.online`. Не трогай серверные `server.py`, `ecosystem.config.js`, `app.db`, `manga-bridge-all.jar`.
- Загружай `static/dist` только через временный `.tar.gz` и `scp` (PowerShell 5.1 портит бинарные потоки при передаче через `stdin`).
- При перезапуске PM2 с `--update-env` **обязательно** указывай `PATH` с `.venv/bin` на первом месте и перезапускай точечно `shikimxapp.online` (чтобы `pm2` нашёл `node`, Gunicorn нашёл `.venv/bin/python`, а соседние приложения в PM2 не пострадали):
  ```bash
  export PATH="/var/www/s0966/data/www/shikimxapp.online/.venv/bin:/usr/lib/ispnodejs/bin:$PATH"
  pm2 restart shikimxapp.online --update-env && pm2 save
  ```

## 3. UI/UX и безопасность (уроки из ревью и CodeQL)
- Новые настройки и фильтры оформляй в едином стиле `SettingsModal` (`SwitchRow`, `.mx-set-card`, `.mx2-input`, иконки Tabler) — без сырых браузерных `<details>` и нативных чекбоксов.
- Не приглушай `opacity` у всей строки с переключателем (скрытые/неактивные пункты выглядят как `disabled`); приглушай только цвет подписи, оставляя сам свитч на 100% яркости.
- Для карточек с `.reveal-on-scroll`, содержащих `MxSelect`, сохраняй поднятие `z-index` через `:has(.mx2-dropdown-trigger[aria-expanded='true'])`, чтобы списки не уходили под соседние карточки.
- На постере `AnimeCard` кнопка `.mx-later` не должна перекрывать `scheduleBadge` (при наличии расписания сдвигается в `.mx-later--right`).
- При канонических OAuth-редиректах бери домен строго из `os.getenv("GOOGLE_REDIRECT_URI")` (никогда из `request.host` / `X-Forwarded-Proto`) и не логируй пользовательские URL/домены, чтобы не вызывать предупреждения CodeQL; в тестах проверяй `urlparse(url).hostname == "..."` вместо подстроки.
