import gzip
import os
import sys
import time
import logging
import secrets
from datetime import timedelta

from flask import Flask, jsonify, request, send_file, Response, session, g
from flask_compress import Compress
from utils import parse_shikimori_bbcode, fix_image_url, APP_NAME, CLIENT_ID
from logging_config import setup_logging
from errors import register_error_handlers, register_request_logging
from database import init_db, DB_PATH, close_request_db, get_connection
from security import InboundRateLimiter, verify_csrf_protection

from routes.auth import auth_bp
from routes.media import media_bp
from routes.profile import profile_bp
from routes.rates import rates_bp
from routes.favourites import favourites_bp
from routes.friends import friends_bp
from routes.history import history_bp
from routes.explore import explore_bp
from routes.search import search_bp
from routes.catalog import catalog_bp
from routes.calendar import calendar_bp
from routes.news import news_bp
from routes.forum import forum_bp
from routes.anime import anime_bp
from routes.manga import manga_bp
from routes.manga_reader import manga_reader_bp
from routes.about import about_bp
from routes.settings import settings_bp
from routes.enrich import enrich_bp
from routes.push import push_bp
from routes.google_integrations import google_integrations_bp

def _env_flag(name, default=False):
    """Parse a boolean environment variable robustly."""
    raw = os.getenv(name)
    if raw is None:
        return default
    return raw.strip().lower() in ("1", "true", "yes", "on")


# Initialize comprehensive logger immediately
if not _env_flag("DISABLE_CUSTOM_LOGGING", default=False):
    _debug_logging = (
        _env_flag("FLASK_DEBUG", default=False)
        or os.getenv("LOG_LEVEL", "").strip().upper() == "DEBUG"
    )
    logger = setup_logging(debug=_debug_logging)
else:
    logger = logging.getLogger("shikimxapp")

app = Flask(__name__)

# Compress configuration: ensure large JSON API responses and assets are gzipped
app.config['COMPRESS_MIMETYPES'] = [
    'text/html', 'text/css', 'text/xml', 'application/json', 'application/javascript'
]
app.config['COMPRESS_LEVEL'] = 6
app.config['COMPRESS_MIN_SIZE'] = 500
Compress(app)

_startup_time = time.time()

# Session Secret Key & Cookie Configuration:
app.config['SESSION_COOKIE_HTTPONLY'] = True
app.config['SESSION_COOKIE_SAMESITE'] = 'Lax'
app.config['SESSION_COOKIE_PATH'] = '/'
app.config['PERMANENT_SESSION_LIFETIME'] = timedelta(days=365)
app.config['SESSION_REFRESH_EACH_REQUEST'] = True
_default_secure_cookie = os.getenv("SHIKIMORI_REDIRECT_URI", "").strip().lower().startswith("https://")
app.config['SESSION_COOKIE_SECURE'] = _env_flag("SESSION_COOKIE_SECURE", default=_default_secure_cookie)
# Never accept default placeholder strings which permit session forgery
_env_secret = os.getenv("FLASK_SECRET_KEY")
if _env_secret and _env_secret.strip() not in ("", "change_this_to_a_random_secret_string"):
    app.secret_key = _env_secret
elif os.getenv("VERCEL") and os.getenv("SHIKIMORI_CLIENT_SECRET"):
    # Serverless: every instance must share one key or sessions break on each cold start.
    # Derive a stable key from a secret that is already configured. Prefer setting FLASK_SECRET_KEY.
    import hashlib as _hashlib
    app.secret_key = _hashlib.sha256(
        ("shikimx-session:" + os.environ["SHIKIMORI_CLIENT_SECRET"]).encode("utf-8")
    ).hexdigest()
    logger.warning("FLASK_SECRET_KEY not set on Vercel; deriving session key from SHIKIMORI_CLIENT_SECRET.")
else:
    # Use/generate a persistent random secret key file to prevent session forgery across restarts.
    # The file is created atomically (O_EXCL) so concurrent Gunicorn workers agree on one key.
    _secret_file = os.path.join(os.path.dirname(os.path.abspath(__file__)), ".flask_secret")

    def _read_secret_file(path):
        with open(path, "r", encoding="utf-8") as _f:
            value = _f.read().strip()
        if value:
            return value
        raise ValueError("empty secret file")

    try:
        app.secret_key = _read_secret_file(_secret_file)
    except (FileNotFoundError, ValueError, OSError):
        _new_secret = secrets.token_hex(32)
        try:
            _fd = os.open(_secret_file, os.O_CREAT | os.O_EXCL | os.O_WRONLY, 0o600)
            with os.fdopen(_fd, "w", encoding="utf-8") as _f:
                _f.write(_new_secret)
            app.secret_key = _new_secret
        except FileExistsError:
            # Another worker won the race; use the key it wrote.
            try:
                app.secret_key = _read_secret_file(_secret_file)
            except Exception as exc:
                logger.warning("Failed to read concurrent .flask_secret file: %s", exc)
                app.secret_key = _new_secret
        except Exception as exc:
            logger.warning("Failed to persist .flask_secret file: %s", exc)
            app.secret_key = _new_secret
    logger.info("FLASK_SECRET_KEY not set or placeholder; using secure persistent local key.")

app.jinja_env.filters['bbcode'] = parse_shikimori_bbcode
app.jinja_env.filters['img_url'] = fix_image_url

# Initialize Inbound Rate Limiter
inbound_limiter = InboundRateLimiter(default_limit=120, window_sec=60)


@app.before_request
def security_checks():
    """Apply rate limiting and CSRF protection to inbound HTTP requests."""
    # 1. Rate limiting check
    allowed, retry_after = inbound_limiter.check_rate_limit()
    if not allowed:
        res = jsonify({"error": "Too Many Requests", "retry_after": retry_after})
        res.status_code = 429
        res.headers["Retry-After"] = str(retry_after)
        return res

    # 2. CSRF / Origin verification on state-changing requests
    csrf_ok, csrf_reason = verify_csrf_protection()
    if not csrf_ok:
        logger.warning("CSRF check blocked request to %s: %s", request.path, csrf_reason)
        return jsonify({"error": "Forbidden", "message": csrf_reason}), 403

    # 3. Stateless Bearer token hydration for Android / Desktop clients
    auth_header = (request.headers.get("Authorization") or "").strip()
    if auth_header.startswith("Bearer smx_"):
        from services.mobile_auth_service import resolve_bearer_token

        raw_token = auth_header[7:].strip()
        resolved = resolve_bearer_token(raw_token)
        if resolved:
            g._bearer_auth = True
            g._bearer_token = raw_token
            session["db_user_id"] = resolved["db_user_id"]
            session["auth_provider"] = resolved["auth_provider"]
            if resolved["auth_provider"] == "google" and resolved["google_id"]:
                session["google_id"] = resolved["google_id"]
                session.pop("user_id", None)
                session.pop("access_token", None)
            elif resolved["auth_provider"] in ("anilist", "mal"):
                session.pop("user_id", None)
                session.pop("google_id", None)
                if resolved["access_token"]:
                    session["access_token"] = resolved["access_token"]
                if resolved.get("refresh_token"):
                    session["refresh_token"] = resolved["refresh_token"]
                if resolved.get("token_expires_at") is not None:
                    session["token_expires_at"] = resolved["token_expires_at"]
            elif resolved["shikimori_id"]:
                session["user_id"] = resolved["shikimori_id"]
                if resolved["access_token"]:
                    session["access_token"] = resolved["access_token"]
            session.modified = False
    elif session.get("db_user_id") or session.get("user_id") or session.get("google_id"):
        # Ensure logged-in browser sessions stay persistent (rolling 365-day cookie)
        # so logins never reset when closing the browser/PWA until explicit logout.
        if not session.permanent:
            session.permanent = True


@app.after_request
def add_security_and_caching_headers(response):
    """Add defensive security headers, Content-Security-Policy, and HTTP caching directives."""
    response.headers["X-Content-Type-Options"] = "nosniff"
    response.headers["X-Frame-Options"] = "SAMEORIGIN"
    response.headers["Referrer-Policy"] = "strict-origin-when-cross-origin"
    response.headers.setdefault("Permissions-Policy", "camera=(), microphone=(), geolocation=()")
    response.headers.setdefault("Cross-Origin-Opener-Policy", "same-origin-allow-popups")

    # HSTS only over HTTPS so local HTTP development keeps working
    if (
        request.is_secure
        or (request.headers.get("X-Forwarded-Proto") or "").lower() == "https"
    ):
        response.headers.setdefault("Strict-Transport-Security", "max-age=86400")

    # Content-Security-Policy (CSP) protecting against XSS and injection while supporting embedded video players
    csp_directives = [
        "default-src 'self'",
        "script-src 'self' https://accounts.google.com/gsi/client https://www.gstatic.com/firebasejs/",
        "style-src 'self' 'unsafe-inline' https://fonts.googleapis.com https://accounts.google.com/gsi/style",
        "img-src 'self' data: blob: https:",
        "font-src 'self' data: https://fonts.gstatic.com",
        "connect-src 'self' blob: https://fonts.googleapis.com https://fonts.gstatic.com https://accounts.google.com/gsi/ https://fcmregistrations.googleapis.com https://firebaseinstallations.googleapis.com https://fcm.googleapis.com https://*.libria.fun https://*.anilibria.top https://*.anilibria.tv https://*.aniliberty.top https://*.anilibria.wtf",
        "frame-src 'self' https:",
        "media-src 'self' blob: https://*.libria.fun https://*.anilibria.top https://*.anilibria.tv https://*.aniliberty.top https://*.anilibria.wtf https://*.animemusicquiz.com https://*.animethemes.moe https://www.sakugabooru.com https://sakugabooru.com",
        "worker-src 'self' blob:",
        "object-src 'none'",
        "base-uri 'self'",
        "form-action 'self'",
        "frame-ancestors 'self'",
    ]
    response.headers["Content-Security-Policy"] = "; ".join(csp_directives)

    # Avoid overriding Service Worker no-cache policy
    if request.path == "/sw.js":
        return response

    # Long-term immutable caching for built/versioned dist assets
    if request.path.startswith("/static/dist/assets/") or request.path.startswith("/static/fonts/"):
        response.headers["Cache-Control"] = "public, max-age=31536000, immutable"
    elif request.path.startswith("/static/icons/"):
        response.headers["Cache-Control"] = "public, max-age=604800"
    elif request.path.startswith("/static/") and "Cache-Control" not in response.headers:
        response.headers["Cache-Control"] = "public, max-age=3600, stale-while-revalidate=86400"
    elif request.method == "GET" and "Cache-Control" not in response.headers:
        if (
            request.path.startswith("/api/catalog")
            or request.path.startswith("/api/tab/explore")
            or request.path.startswith("/api/calendar")
            or request.path.startswith("/api/top100")
            or request.path.startswith("/api/news")
            or request.path.startswith("/api/about")
        ):
            response.headers["Cache-Control"] = "public, max-age=60, stale-while-revalidate=300"
        elif (
            (request.path.startswith("/api/anime/") and not request.path.endswith("/anicli") and not request.path.endswith("/video"))
            or request.path.startswith("/api/manga/")
        ):
            # Responses include per-session user_rate / friends state
            response.headers["Cache-Control"] = "private, no-store"
        elif (
            request.path.startswith("/api/character/")
            or request.path.startswith("/api/person/")
            or request.path.startswith("/api/club/")
            or request.path.startswith("/api/user_info/")
            or request.path.startswith("/api/topic/")
            or request.path.startswith("/api/anime/")
        ):
            response.headers["Cache-Control"] = "public, max-age=60, stale-while-revalidate=300"

    # Gzip compress JSON/text/JS/CSS responses >= 1 KB when client accepts gzip
    if (
        response.status_code == 200
        and not response.direct_passthrough
        and "Content-Encoding" not in response.headers
        and "gzip" in (request.headers.get("Accept-Encoding") or "").lower()
    ):
        ctype = (response.content_type or "").lower()
        if ctype.startswith(("application/json", "text/", "application/javascript")):
            raw_body = response.get_data()
            if len(raw_body) >= 1024:
                compressed = gzip.compress(raw_body, compresslevel=5)
                if len(compressed) < len(raw_body):
                    response.set_data(compressed)
                    response.headers["Content-Encoding"] = "gzip"
                    response.headers["Content-Length"] = str(len(compressed))
                    vary = response.headers.get("Vary")
                    if not vary:
                        response.headers["Vary"] = "Accept-Encoding"
                    elif "accept-encoding" not in vary.lower():
                        response.headers["Vary"] = f"{vary}, Accept-Encoding"

    return response


# Database request teardown handler: cleans up request-scoped connection
app.teardown_appcontext(close_request_db)

# Register Blueprints
app.register_blueprint(auth_bp)
app.register_blueprint(media_bp)
app.register_blueprint(profile_bp)
app.register_blueprint(rates_bp)
app.register_blueprint(favourites_bp)
app.register_blueprint(friends_bp)
app.register_blueprint(history_bp)
app.register_blueprint(explore_bp)
app.register_blueprint(search_bp)
app.register_blueprint(catalog_bp)
app.register_blueprint(calendar_bp)
app.register_blueprint(news_bp)
app.register_blueprint(forum_bp)
app.register_blueprint(anime_bp)
app.register_blueprint(manga_bp)
app.register_blueprint(manga_reader_bp)
app.register_blueprint(about_bp)
app.register_blueprint(settings_bp)
app.register_blueprint(enrich_bp)
app.register_blueprint(push_bp)
app.register_blueprint(google_integrations_bp)


@app.route('/health', methods=["GET"])
@app.route('/api/health', methods=["GET"])
def health():
    """Health check endpoint for monitoring and container readiness probes."""
    db_connected = False
    try:
        conn = get_connection()
        conn.execute("PRAGMA journal_mode;").fetchone()
        db_connected = True
    except Exception as exc:
        logger.error("Health check DB failure: %s", exc)

    status = "ok" if db_connected else "degraded"
    code = 200 if db_connected else 503
    return jsonify({"status": status}), code


@app.route('/manifest.json', methods=["GET"])
def manifest():
    return app.send_static_file('manifest.json')


@app.route('/favicon.ico', methods=["GET"])
def favicon():
    return app.send_static_file('icons/icon-192.png')


@app.route('/apple-touch-icon.png', methods=["GET"])
@app.route('/apple-touch-icon-precomposed.png', methods=["GET"])
def apple_touch_icon():
    return app.send_static_file('icons/icon-192.png')


@app.route('/sw.js', methods=["GET"])
def service_worker():
    response = app.send_static_file('sw.js')
    response.headers['Service-Worker-Allowed'] = '/'
    response.headers['Content-Type'] = 'application/javascript'
    response.headers['Cache-Control'] = 'no-cache, no-store, must-revalidate'
    response.headers['Pragma'] = 'no-cache'
    response.headers['Expires'] = '0'
    return response


@app.route('/translations.txt', methods=["GET"])
def translations_txt():
    root_dir = os.path.dirname(os.path.abspath(__file__))
    txt_path = os.path.join(root_dir, 'translations.txt')
    if not os.path.exists(txt_path):
        return Response("Not found", status=404)
    stat = os.stat(txt_path)
    etag = f'"{int(stat.st_mtime)}-{stat.st_size}"'

    if request.headers.get('If-None-Match') == etag:
        res = Response(status=304)
        res.headers['ETag'] = etag
        res.headers['Cache-Control'] = 'public, max-age=3600'
        return res

    response = send_file(txt_path, mimetype='text/plain; charset=utf-8')
    response.headers['ETag'] = etag
    response.headers['Cache-Control'] = 'public, max-age=3600'
    return response


@app.route('/.well-known/appspecific/com.chrome.devtools.json', methods=["GET"])
def chrome_devtools_json():
    return jsonify({})


# Register error handlers and detailed request logger
register_error_handlers(app)
register_request_logging(app)

# Initialize database
init_db()


# Log startup diagnostics
def _log_startup_diagnostics():
    logger.info("=" * 60)
    logger.info(" Shiki MX App — Diagnostic Info")
    logger.info(" Python: %s on %s", sys.version.split()[0], sys.platform)
    logger.info(" Database: %s (exists=%s)", DB_PATH, os.path.exists(DB_PATH))
    logger.info(" User-Agent: %s", APP_NAME)
    logger.info(" OAuth Client ID: %s", "Configured" if CLIENT_ID else "NOT CONFIGURED (Check .env)")
    logger.info(" Frontend: React 19 SPA (static/dist)")
    logger.info(" Registered Blueprints: %d", len(app.blueprints))
    logger.info("=" * 60)

_log_startup_diagnostics()


def _start_background_cache_warmup():
    """Gently pre-warm top public menu endpoints after startup so every menu opens in <1.5s."""
    if (
        "pytest" in sys.modules
        or os.getenv("PYTEST_CURRENT_TEST")
        or os.getenv("DISABLE_CACHE_WARMUP") == "1"
    ):
        return

    import threading
    import time as _time

    warmup_paths = [
        "/api/tab/explore",
        "/api/calendar",
        "/api/catalog?page=1&limit=48&order=popularity",
        "/api/manga/catalog?page=1&limit=48&order=ranked",
        "/api/ranobe/catalog?page=1&limit=48&order=ranked",
        "/api/forum/topics?limit=30",
        "/api/clubs/popular?limit=60",
        "/api/collections/catalog?limit=60",
        "/api/critiques/catalog?limit=30",
        "/api/articles/catalog?limit=30",
        "/api/top100?type=anime&limit=100",
        "/api/recommendations?limit=36",
        "/api/users/search?page=1&limit=30",
    ]

    def _worker():
        _time.sleep(2.0)
        try:
            with app.test_client() as c:
                for path in warmup_paths:
                    try:
                        c.get(path)
                    except Exception as exc:
                        logger.debug("Warmup skipped for %s: %s", path, exc)
                    _time.sleep(0.15)
            logger.info("Background cache warmup completed (%d menu endpoints)", len(warmup_paths))
            if os.getenv("DISABLE_MANGA_BRIDGE_WARMUP") != "1":
                try:
                    from services.manga_bridge import ensure_bridge_running
                    ok, msg = ensure_bridge_running()
                    logger.info("Background manga-bridge warmup: ok=%s (%s)", ok, msg)
                except Exception as exc:
                    logger.debug("Background manga-bridge warmup skipped: %s", exc)
        except Exception as exc:
            logger.debug("Background cache warmup failed: %s", exc)

    t = threading.Thread(target=_worker, name="cache-warmup", daemon=True)
    t.start()


_start_background_cache_warmup()


def _start_fcm_episode_poller():
    """Periodically check ongoing episodes and send FCM Web Push alerts when configured."""
    if (
        "pytest" in sys.modules
        or os.getenv("PYTEST_CURRENT_TEST")
        or os.getenv("DISABLE_FCM_POLLER") == "1"
    ):
        return

    from services.fcm_service import check_and_push_new_episodes, is_fcm_sender_configured

    if not is_fcm_sender_configured():
        return

    interval_min = max(10, int(os.getenv("FCM_POLL_INTERVAL_MIN") or "30"))

    def _loop():
        time.sleep(60)
        while True:
            try:
                res = check_and_push_new_episodes()
                if res.get("notifications_sent"):
                    logger.info("FCM episode poller sent %d notifications", res["notifications_sent"])
            except Exception as exc:
                logger.debug("FCM episode poller cycle error: %s", exc)
            time.sleep(interval_min * 60)

    import threading

    t = threading.Thread(target=_loop, name="fcm-episode-poller", daemon=True)
    t.start()


_start_fcm_episode_poller()

if __name__ == "__main__":
    logger.info("Starting Shiki MX App server on http://127.0.0.1:5000")
    app.run(port=5000, debug=False)
