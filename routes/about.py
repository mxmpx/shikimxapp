import os
import time
import logging
import threading
from concurrent.futures import ThreadPoolExecutor, as_completed
from datetime import datetime, timezone
import requests
from flask import Blueprint, jsonify, Response, request, current_app
from errors import api_route
from database import get_connection
from utils import APP_NAME

logger = logging.getLogger("shikimxapp.about")

about_bp = Blueprint('about', __name__)

INFO_FILE = os.path.join(os.path.dirname(os.path.dirname(os.path.abspath(__file__))), "app_info.txt")

_INFO_LOCK = threading.Lock()
_INFO_CACHE = {"data": None, "mtime": None, "checked_at": 0.0}


def _parse_info_file():
    """Parse app_info.txt and return structured data."""
    info = {
        "app_name": "Shiki MX App",
        "version": "1.0.0",
        "description": "",
        "author": "Shiki MX Team",
        "stack": [],
        "features": [],
        "changelog": [],
        "shikimori_status": "Подключено",
    }

    if not os.path.exists(INFO_FILE):
        logger.error("App info file not found: %s", INFO_FILE)
        return info

    try:
        with open(INFO_FILE, "r", encoding="utf-8") as f:
            lines = f.read().splitlines()
    except OSError as exc:
        logger.error("Failed to read app info file %s: %s", INFO_FILE, exc)
        return info

    section = None
    current_entry = None

    for raw_line in lines:
        line = raw_line.strip()
        if not line or (line.startswith("#") and not line.startswith("###")):
            continue

        # Section headers
        if line.startswith("[") and line.endswith("]"):
            section = line[1:-1].strip().upper()
            continue

        # CHANGELOG section
        if section == "CHANGELOG":
            if line.startswith("###"):
                parts = [p.strip() for p in line.lstrip("#").strip().split("|", 2)]
                if len(parts) >= 2:
                    current_entry = {
                        "version": parts[0],
                        "date": parts[1],
                        "title": parts[2] if len(parts) > 2 else "",
                        "changes": [],
                    }
                    info["changelog"].append(current_entry)
                else:
                    current_entry = None
            elif line.startswith("-") and current_entry is not None:
                current_entry["changes"].append(line.lstrip("-").strip())
            continue

        # FEATURES section
        if section == "FEATURES":
            info["features"].append(line)
            continue

        # Key=value pairs (before any section)
        if "=" in line:
            key, value = line.split("=", 1)
            key, value = key.strip().upper(), value.strip()
            if key == "VERSION":
                info["version"] = value
            elif key == "APP_NAME":
                info["app_name"] = value
            elif key == "DESCRIPTION":
                info["description"] = value
            elif key == "AUTHOR":
                info["author"] = value
            elif key == "STACK":
                info["stack"] = [s.strip() for s in value.split(";") if s.strip()]
            elif key == "SHIKIMORI_STATUS":
                info["shikimori_status"] = value

    return info


def load_app_info():
    """Load app info with mtime-based caching and disk I/O rate limiting."""
    now = time.time()
    with _INFO_LOCK:
        if _INFO_CACHE["data"] is not None and (now - _INFO_CACHE["checked_at"] < 60):
            return _INFO_CACHE["data"]

        _INFO_CACHE["checked_at"] = now
        try:
            mtime = os.path.getmtime(INFO_FILE)
        except OSError:
            mtime = None

        if _INFO_CACHE["data"] is not None and _INFO_CACHE["mtime"] == mtime:
            return _INFO_CACHE["data"]

        data = _parse_info_file()
        _INFO_CACHE["data"] = data
        _INFO_CACHE["mtime"] = mtime
        return data


@about_bp.route("/about", methods=["GET"])
@about_bp.route("/api/about", methods=["GET"])
@api_route
def get_about_info():
    info = load_app_info()
    return jsonify(info)


_STATUS_LOCK = threading.Lock()
_STATUS_CACHE = {"data": None, "expires_at": 0.0}
_STATUS_CACHE_TTL = 60.0

_EXTERNAL_PROBES = [
    # Основные базы и метаданные
    {
        "id": "shikimori_graphql",
        "name": "Shikimori API",
        "category": "Базы аниме и манги",
        "role": "Каталог, карточки тайтлов, комментарии, форум, OAuth и списки",
        "host": "shikimori.io",
        "method": "POST",
        "url": "https://shikimori.io/api/graphql",
        "json": {"query": "{ animes(limit: 1) { id } }"},
    },
    {
        "id": "anilist",
        "name": "AniList GraphQL",
        "category": "Базы аниме и манги",
        "role": "Резервная база, постеры, баннеры, OAuth и синк списков",
        "host": "graphql.anilist.co",
        "method": "POST",
        "url": "https://graphql.anilist.co",
        "json": {"query": "{ Page(perPage: 1) { media(type: ANIME) { id } } }"},
    },
    {
        "id": "myanimelist",
        "name": "MyAnimeList",
        "category": "Базы аниме и манги",
        "role": "OAuth-вход, синк списков, оценки и логотипы студий",
        "host": "myanimelist.net",
        "method": "GET",
        "url": "https://myanimelist.net/anime/1",
    },
    {
        "id": "jikan",
        "name": "Jikan API (MAL v4)",
        "category": "Базы аниме и манги",
        "role": "Дополнительный фоллбэк метаданных, кадров и обложек",
        "host": "api.jikan.moe",
        "method": "GET",
        "url": "https://api.jikan.moe/v4/anime/1",
    },
    {
        "id": "kitsu",
        "name": "Kitsu API",
        "category": "Базы аниме и манги",
        "role": "Резервный источник обложек и кадров из серий",
        "host": "kitsu.io",
        "method": "GET",
        "url": "https://kitsu.io/api/edge/anime/1",
    },
    # Видеоплеер и озвучки
    {
        "id": "aniliberty",
        "name": "AniLiberty (AniLibria v1)",
        "category": "Видеоплеер и озвучки",
        "role": "Прямые HLS-потоки 1080p, торренты и русские названия",
        "host": "aniliberty.top",
        "method": "GET",
        "url": "https://aniliberty.top/api/v1/anime/releases/latest?limit=1",
    },
    {
        "id": "kodik",
        "name": "Kodik",
        "category": "Видеоплеер и озвучки",
        "role": "Основной видеоплеер и база озвучек / субтитров",
        "host": "kodik.info",
        "method": "GET",
        "url": "https://kodik.info",
    },
    {
        "id": "aniskip",
        "name": "AniSkip API",
        "category": "Видеоплеер и озвучки",
        "role": "Таймкоды для автопропуска опенингов и эндингов",
        "host": "api.aniskip.com",
        "method": "GET",
        "url": "https://api.aniskip.com/v2/skip-times/1/1?types=op",
    },
    # Медиа, логотипы и обогащение
    {
        "id": "anizip",
        "name": "Ani.zip",
        "category": "Медиа и обогащение",
        "role": "Hero-баннеры, прозрачные clearlogo и метаданные эпизодов",
        "host": "api.ani.zip",
        "method": "GET",
        "url": "https://api.ani.zip/mappings?mal_id=1",
    },
    {
        "id": "wikidata",
        "name": "Wikidata / Wikimedia",
        "category": "Медиа и обогащение",
        "role": "Русские названия аниме (P4086) и логотипы студий (P154)",
        "host": "www.wikidata.org",
        "method": "GET",
        "url": "https://www.wikidata.org/w/api.php?action=wbsearchentities&search=ufotable&language=en&limit=1&format=json",
    },
    {
        "id": "animethemes",
        "name": "AnimeThemes",
        "category": "Медиа и обогащение",
        "role": "Опенинги, эндинги и OST-ролики в карточке аниме",
        "host": "api.animethemes.moe",
        "method": "GET",
        "url": "https://api.animethemes.moe/anime?page[size]=1",
    },
    {
        "id": "sakugabooru",
        "name": "Sakugabooru",
        "category": "Медиа и обогащение",
        "role": "Подборки лучших сцен анимации (сакуга)",
        "host": "www.sakugabooru.com",
        "method": "GET",
        "url": "https://www.sakugabooru.com/post.json?limit=1",
    },
]


def _run_external_probe(spec: dict) -> dict:
    started = time.perf_counter()
    headers = {
        "User-Agent": "Mozilla/5.0 (Windows NT 10.0; Win64; x64) ShikiMXApp/2.17"
        if spec["id"] in ("myanimelist", "kodik")
        else APP_NAME,
        "Accept": "application/json, text/html;q=0.9, */*;q=0.8",
    }
    status = "down"
    http_status = None
    detail = ""
    try:
        if spec.get("method") == "POST":
            r = requests.post(spec["url"], json=spec.get("json"), headers=headers, timeout=4.0)
        else:
            r = requests.get(spec["url"], headers=headers, timeout=4.0, allow_redirects=True)
        http_status = int(r.status_code)
        elapsed_ms = int((time.perf_counter() - started) * 1000)

        if 200 <= http_status < 400 or (spec["id"] == "aniskip" and http_status == 404):
            if elapsed_ms >= 2500:
                status = "degraded"
                detail = f"Медленный ответ ({http_status})"
            else:
                status = "operational"
                detail = "Работает"
        elif http_status == 429:
            status = "degraded"
            detail = "Ограничение запросов (429)"
        elif http_status in (401, 403):
            status = "degraded"
            detail = f"Доступ ограничен ({http_status})"
        else:
            status = "down"
            detail = f"Ошибка HTTP {http_status}"
    except requests.Timeout:
        elapsed_ms = int((time.perf_counter() - started) * 1000)
        status = "down"
        detail = "Таймаут (>4 с)"
    except requests.RequestException:
        elapsed_ms = int((time.perf_counter() - started) * 1000)
        status = "down"
        detail = "Нет соединения"

    return {
        "id": spec["id"],
        "name": spec["name"],
        "category": spec["category"],
        "role": spec["role"],
        "host": spec["host"],
        "status": status,
        "latency_ms": elapsed_ms,
        "http_status": http_status,
        "detail": detail,
    }


def _check_local_services(root_path: str) -> list[dict]:
    results = []

    # 1. SQLite DB
    t0 = time.perf_counter()
    try:
        conn = get_connection()
        try:
            conn.execute("SELECT 1").fetchone()
        finally:
            conn.close()
        ms = int((time.perf_counter() - t0) * 1000)
        results.append({
            "id": "local_sqlite",
            "name": "База данных SQLite",
            "category": "Сервисы Shiki MX",
            "role": "Аккаунты, локальные списки, настройки и кэш API/названий",
            "host": "local",
            "status": "operational",
            "latency_ms": ms,
            "http_status": None,
            "detail": "Работает",
        })
    except Exception:
        results.append({
            "id": "local_sqlite",
            "name": "База данных SQLite",
            "category": "Сервисы Shiki MX",
            "role": "Аккаунты, локальные списки, настройки и кэш API/названий",
            "host": "local",
            "status": "down",
            "latency_ms": None,
            "http_status": None,
            "detail": "Ошибка подключения",
        })

    # 2. Image disk cache
    cache_dir = os.getenv("IMG_CACHE_DIR") or os.path.join(root_path, "static", "img_cache")
    try:
        if os.path.isdir(cache_dir):
            count = sum(1 for _ in os.scandir(cache_dir))
            results.append({
                "id": "local_img_cache",
                "name": "Дисковый кэш изображений",
                "category": "Сервисы Shiki MX",
                "role": "Постеры, баннеры, логотипы студий и кадры (/cache/img)",
                "host": "local",
                "status": "operational",
                "latency_ms": 1,
                "http_status": None,
                "detail": f"Файлов в кэше: {count}",
            })
        else:
            results.append({
                "id": "local_img_cache",
                "name": "Дисковый кэш изображений",
                "category": "Сервисы Shiki MX",
                "role": "Постеры, баннеры, логотипы студий и кадры (/cache/img)",
                "host": "local",
                "status": "standby",
                "latency_ms": 0,
                "http_status": None,
                "detail": "Пустой (создастся при первом запросе)",
            })
    except OSError:
        results.append({
            "id": "local_img_cache",
            "name": "Дисковый кэш изображений",
            "category": "Сервисы Shiki MX",
            "role": "Постеры, баннеры, логотипы студий и кадры (/cache/img)",
            "host": "local",
            "status": "degraded",
            "latency_ms": None,
            "http_status": None,
            "detail": "Не удалось прочитать каталог",
        })

    # 3. Manga Bridge JVM
    t1 = time.perf_counter()
    bridge_url = (os.getenv("MANGA_BRIDGE_URL") or "http://127.0.0.1:8091").rstrip("/")
    try:
        r = requests.get(f"{bridge_url}/health", timeout=1.5)
        ms = int((time.perf_counter() - t1) * 1000)
        if r.status_code == 200:
            results.append({
                "id": "manga_bridge",
                "name": "Читалка манги (manga-bridge)",
                "category": "Сервисы Shiki MX",
                "role": "JVM-мост парсеров манги и ранобэ (990+ источников)",
                "host": "127.0.0.1:8091",
                "status": "operational",
                "latency_ms": ms,
                "http_status": 200,
                "detail": "Активен",
            })
        else:
            results.append({
                "id": "manga_bridge",
                "name": "Читалка манги (manga-bridge)",
                "category": "Сервисы Shiki MX",
                "role": "JVM-мост парсеров манги и ранобэ (990+ источников)",
                "host": "127.0.0.1:8091",
                "status": "degraded",
                "latency_ms": ms,
                "http_status": r.status_code,
                "detail": f"HTTP {r.status_code}",
            })
    except requests.RequestException:
        results.append({
            "id": "manga_bridge",
            "name": "Читалка манги (manga-bridge)",
            "category": "Сервисы Shiki MX",
            "role": "JVM-мост парсеров манги и ранобэ (990+ источников)",
            "host": "127.0.0.1:8091",
            "status": "standby",
            "latency_ms": None,
            "http_status": None,
            "detail": "Режим ожидания (запустится при открытии манги)",
        })

    return results


@about_bp.route("/api/system/status", methods=["GET"])
@api_route
def get_system_status():
    """Probe all external APIs and local Shiki MX services in parallel (cached 60s)."""
    force_refresh = request.args.get("refresh") in ("1", "true", "yes")
    now = time.time()

    if not force_refresh:
        with _STATUS_LOCK:
            if _STATUS_CACHE["data"] is not None and now < _STATUS_CACHE["expires_at"]:
                cached_payload = dict(_STATUS_CACHE["data"])
                cached_payload["cached"] = True
                return jsonify(cached_payload)

    local_services = _check_local_services(current_app.root_path)

    ext_by_id = {}
    with ThreadPoolExecutor(max_workers=10) as pool:
        futures = {pool.submit(_run_external_probe, spec): spec["id"] for spec in _EXTERNAL_PROBES}
        for fut in as_completed(futures):
            sid = futures[fut]
            try:
                ext_by_id[sid] = fut.result()
            except Exception:
                ext_by_id[sid] = {
                    "id": sid,
                    "name": sid,
                    "category": "Базы аниме и манги",
                    "role": "",
                    "host": "",
                    "status": "down",
                    "latency_ms": None,
                    "http_status": None,
                    "detail": "Ошибка проверки",
                }

    ordered_external = [ext_by_id[spec["id"]] for spec in _EXTERNAL_PROBES if spec["id"] in ext_by_id]
    services = local_services + ordered_external

    counts = {"operational": 0, "degraded": 0, "down": 0, "standby": 0, "total": len(services)}
    for s in services:
        st = s.get("status")
        if st in counts:
            counts[st] += 1

    # Core services determine outage vs partial degradation
    core_down = any(
        s["status"] == "down" and s["id"] in ("local_sqlite", "shikimori_graphql")
        for s in services
    )
    if core_down:
        overall = "outage"
    elif counts["down"] > 0 or counts["degraded"] > 0:
        overall = "degraded"
    else:
        overall = "operational"

    payload = {
        "overall": overall,
        "checked_at": datetime.now(timezone.utc).isoformat(),
        "counts": counts,
        "services": services,
        "cached": False,
    }

    with _STATUS_LOCK:
        _STATUS_CACHE["data"] = payload
        _STATUS_CACHE["expires_at"] = time.time() + _STATUS_CACHE_TTL

    return jsonify(payload)


@about_bp.route("/api/system/pagespeed", methods=["GET"])
@api_route
def get_system_pagespeed():
    """Run Google PageSpeed Insights audit for https://shikimxapp.online."""
    from services.google_cloud_ai_service import fetch_pagespeed_insights

    strategy = (request.args.get("strategy") or "mobile").strip().lower()
    force_refresh = request.args.get("refresh") in ("1", "true", "yes")
    return jsonify(fetch_pagespeed_insights(strategy=strategy, force_refresh=force_refresh))


@about_bp.route("/api/remote_config", methods=["GET"])
@api_route
def get_client_remote_config():
    """Return live Remote Config for Web, Android, and Desktop clients."""
    from services.google_cloud_ai_service import get_remote_config

    info = load_app_info()
    resp = jsonify(get_remote_config(info.get("version") or "2.19.0"))
    resp.headers["Cache-Control"] = "public, max-age=300"
    return resp


_LEGAL_STYLE = """
<style>
  body { margin: 0; font-family: system-ui, -apple-system, 'Segoe UI', sans-serif; background: #0c0d14; color: #e2e8f0; line-height: 1.65; }
  main { max-width: 760px; margin: 40px auto; padding: 28px 24px; background: #131521; border: 1px solid rgba(255,255,255,.09); border-radius: 16px; }
  h1 { margin-top: 0; font-size: 24px; color: #fff; }
  h2 { margin-top: 24px; font-size: 16px; color: #c4b5fd; }
  p, li { color: #cbd5e1; font-size: 14.5px; }
  a { color: #a78bfa; text-decoration: none; }
  a:hover { text-decoration: underline; }
</style>
"""


@about_bp.route("/googlec8f21ab541ec6828.html", methods=["GET"])
def google_site_verification():
    return Response(
        "google-site-verification: googlec8f21ab541ec6828.html",
        mimetype="text/html; charset=utf-8",
    )


@about_bp.route("/privacy", methods=["GET"])
def privacy_policy():
    html = f"""<!doctype html>
<html lang="ru">
<head>
  <meta charset="utf-8" />
  <meta name="viewport" content="width=device-width,initial-scale=1" />
  <title>Политика конфиденциальности — Shiki MX App</title>
  {_LEGAL_STYLE}
</head>
<body>
  <main>
    <h1>Политика конфиденциальности Shiki MX App</h1>
    <p>Настоящая политика описывает, какие данные обрабатывает веб-приложение <strong>Shiki MX App</strong> (<a href="https://shikimxapp.online">shikimxapp.online</a>).</p>
    <h2>1. Авторизация через Google и Shikimori</h2>
    <p>При входе через Google мы получаем только базовый профиль (<code>openid</code>, <code>email</code>, <code>profile</code>: идентификатор аккаунта, имя, email и URL аватара) для создания локального профиля и хранения ваших списков аниме и манги.</p>
    <h2>2. Google Диск (резервное копирование)</h2>
    <p>При явном подключении Google Диска используется ограниченный доступ <code>drive.appdata</code> — приложение может читать и записывать только собственный файл резервной копии в скрытой папке приложения и не имеет доступа к другим файлам на вашем Диске.</p>
    <h2>3. Google Календарь, Таблицы и Задачи</h2>
    <p>При явном подключении используются ограниченные разрешения <code>calendar.events</code> (напоминания о выходе новых серий), <code>spreadsheets</code> (экспорт ваших списков аниме и манги в Google Таблицу) и <code>tasks</code> (добавление тайтлов в Google Задачи).</p>
    <h2>4. Push-уведомления (Firebase Cloud Messaging)</h2>
    <p>При включении Web Push сохраняется технический токен браузера для отправки уведомлений о выходе новых серий. Вы можете отключить уведомления в любой момент в настройках.</p>
    <h2>5. Хранение и удаление данных</h2>
    <p>Мы не продаём и не передаём персональные данные третьим лицам. Вы можете отключить интеграции Google в разделе «Настройки → Данные» или отозвать доступ в настройках своего аккаунта Google.</p>
    <p><a href="/">← Вернуться в Shiki MX App</a></p>
  </main>
</body>
</html>"""
    return Response(html, mimetype="text/html; charset=utf-8")


@about_bp.route("/terms", methods=["GET"])
def terms_of_service():
    html = f"""<!doctype html>
<html lang="ru">
<head>
  <meta charset="utf-8" />
  <meta name="viewport" content="width=device-width,initial-scale=1" />
  <title>Условия использования — Shiki MX App</title>
  {_LEGAL_STYLE}
</head>
<body>
  <main>
    <h1>Условия использования Shiki MX App</h1>
    <p>Используя <strong>Shiki MX App</strong> (<a href="https://shikimxapp.online">shikimxapp.online</a>), вы соглашаетесь с тем, что сервис предоставляется «как есть» в некоммерческих ознакомительных целях.</p>
    <h2>1. Аккаунты и данные</h2>
    <p>Вы самостоятельно отвечаете за сохранность доступа к своим аккаунтам Shikimori и Google. Подключение Google Диска, Google Календаря и Push-уведомлений является добровольным и может быть отключено в любой момент.</p>
    <h2>2. Контент третьих сторон</h2>
    <p>Метаданные, постеры и ссылки на внешние источники предоставляются открытыми API (Shikimori, AniList, Jikan и др.) и принадлежат их законным правообладателям.</p>
    <p><a href="/">← Вернуться в Shiki MX App</a></p>
  </main>
</body>
</html>"""
    return Response(html, mimetype="text/html; charset=utf-8")
