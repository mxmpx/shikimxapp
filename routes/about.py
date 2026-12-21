import os
import time
import logging
import threading
from flask import Blueprint, jsonify, Response
from errors import api_route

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
    <h2>3. Google Календарь</h2>
    <p>При явном подключении Google Календаря используется доступ <code>calendar.events</code> исключительно для создания напоминаний о выходе новых серий выбранных вами аниме.</p>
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
