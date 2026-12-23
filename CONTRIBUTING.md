# Как внести вклад в Shiki MX App

Спасибо за интерес к проекту **Shiki MX App**! Мы рады баг-репортам, предложениям и Pull Request'ам.

## 1. Локальный запуск для разработки

```bash
# Клонировать репозиторий
git clone https://github.com/mxmpx/shikimxapp.git
cd shikimxapp

# Python-окружение (Python 3.12+)
python -m venv .venv
# Windows PowerShell:
.\.venv\Scripts\Activate.ps1
# Linux / macOS:
# source .venv/bin/activate

pip install -r requirements-dev.txt
cp .env.example .env

# Установить зависимости фронтенда (Node 24+)
npm --prefix frontend ci
```

Запуск в режиме разработки:
- **Терминал 1 (Flask API на `:5000`):** `python run.py`
- **Терминал 2 (Vite Dev Server на `:5173`):** `npm --prefix frontend run dev`

## 2. Обязательные проверки перед Pull Request

Убедитесь, что все проверки проходят без ошибок:

```bash
# Фронтенд: форматирование, типы, CSS-линт, unit-тесты и сборка
npm --prefix frontend run format:check
npm --prefix frontend run lint
npm --prefix frontend test -- --run
npm --prefix frontend run build

# Бэкенд: Ruff и Pytest
ruff check --select E9,F63,F7,F82 .
pytest -q
```

При изменениях плеера или навигации рекомендуется также прогнать E2E smoke-тест:
```bash
npm run test:e2e
```

## 3. Стандарты оформления
- Весь пользовательский интерфейс, статусы, уведомления и чейнджлоги пишутся на **русском языке**.
- Используйте понятные сообщения коммитов в стиле Conventional Commits (`feat:`, `fix:`, `ui:`, `docs:`, `refactor:`, `test:`).
- Никогда не коммитьте `.env`, API-ключи, OAuth-секреты и `firebase-service-account.json`.
- При заметных пользовательских изменениях обновляйте `app_info.txt` и секцию последних изменений в `README.md`.

## 4. Pull Requests
1. Создайте отдельную ветку от `main`.
2. Опишите, какую проблему решает PR, и приложите скриншоты для изменений интерфейса.
3. Дождитесь зелёного статуса **CI/CD Pipeline** в GitHub Actions.
