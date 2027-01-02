# Shiki MX ASGI — экспериментальная ветка v2.19.2

Запускать из корня репозитория с Python 3.13. Нужны исходники проекта, собранный фронтенд, FFmpeg и Java 21 с собранным manga-bridge. Используются переменные проекта, включая DB_PATH. Не копируйте .env в контейнер.

```powershell
python -m venv backend_fastapi/.venv
backend_fastapi/.venv/Scripts/python.exe -m pip install -r backend_fastapi/requirements.txt
npm --prefix frontend run build
backend_fastapi/.venv/Scripts/python.exe -m backend_fastapi.run
```

В отдельном терминале запускайте Flask через .venv/Scripts/python.exe run.py. Сравнивайте 127.0.0.1:5000 и 127.0.0.1:5001, например через curl с -w "%{time_starttransfer} %{time_total}". Используйте отдельные браузерные профили (cookie общие между портами), одинаковый набор запросов и отдельно измеряйте холодный и прогретый кэш. Для локальных тестов задайте временный DB_PATH до запуска обоих процессов, отключите FCM через DISABLE_FCM_POLLER=1. При параллельном запуске не включайте два опросчика. Для OAuth зарегистрируйте адреса переадресации тестового стенда у провайдеров.

```bash
python -m pytest backend_fastapi/tests -v
docker build -f backend_fastapi/Dockerfile.fastapi -t shiki-asgi .
docker run --rm --env-file .env -p 127.0.0.1:5001:5001 -v shiki-asgi-data:/app/data shiki-asgi
gunicorn -c backend_fastapi/gunicorn.conf.py backend_fastapi.asgi:app
```

Docker по умолчанию использует собственный том. На хостинге настройте ASGI_BIND и права группы сокета, пути из nginx.conf и каталог ASGI_DOWNLOAD_DIR вне web-root. Только за Nginx включайте ASGI_X_ACCEL=1. Для скачиваний оставьте один процесс, поскольку таблица задач и их отмена хранятся в памяти. Для публичных данных используется общий файл SQLite рядом с базой, с суффиксом .asgi-cache, и ограниченный L1 на процесс.

## Граница переноса

Маршруты регистрируются в lifespan по карте Flask. При тестировании ASGITransport вручную входите в app.router.lifespan_context(app). app.state.contract показывает режим для каждого правила. Нативные обработчики используют исходные проверки сессий, CSRF и заголовков. Остальные вызовы проходят через a2wsgi с ограниченным пулом. Включая OAuth, Workspace, социальные функции и статику вне dist. Для маршрутов SPA и static/dist реализована раздача через ASGI. Для /cache/img и карточек при недоступности источника сохранён исходный резервный обработчик. Парсеры anicli и часть вспомогательных функций выполняются в потоках. Сервер пока зависит от Flask. Это стенд для сравнения, полная эквивалентность не подтверждена.
