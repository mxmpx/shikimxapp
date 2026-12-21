import os
import logging
import threading
import time
import secrets
from urllib.parse import urlparse
import requests
from flask import Blueprint, redirect, request, session, url_for, jsonify, current_app
from utils import CLIENT_ID, CLIENT_SECRET, REDIRECT_URI, APP_NAME, AUTH_URL, TOKEN_URL, WHOAMI_URL, BoundedDict
from errors import AppError, api_route
from database import get_or_create_user, get_connection
from services.local_account_service import is_google_session

GOOGLE_AUTH_URL = "https://accounts.google.com/o/oauth2/v2/auth"
GOOGLE_TOKEN_URL = "https://oauth2.googleapis.com/token"
GOOGLE_USERINFO_URL = "https://openidconnect.googleapis.com/v1/userinfo"
GOOGLE_TOKENINFO_URL = "https://oauth2.googleapis.com/tokeninfo"


def _get_google_oauth_config():
    client_id = (os.getenv("GOOGLE_CLIENT_ID") or "").strip()
    client_secret = (os.getenv("GOOGLE_CLIENT_SECRET") or "").strip()
    redirect_uri = (os.getenv("GOOGLE_REDIRECT_URI") or "").strip()
    if not redirect_uri:
        scheme = request.headers.get("X-Forwarded-Proto", request.scheme).split(",")[0].strip() or "http"
        redirect_uri = f"{scheme}://{request.host}/auth/google/callback"
    return client_id, client_secret, redirect_uri

logger = logging.getLogger("shikimxapp.auth")
auth_bp = Blueprint('auth', __name__)

_oauth_lock = threading.Lock()
_processed_oauth_codes = BoundedDict(maxsize=1000)  # code -> timestamp
_pending_oauth_states = BoundedDict(maxsize=1000)   # state -> timestamp
_OAUTH_STATE_TTL = 600


def _store_oauth_state(state: str):
    now = time.time()
    with _oauth_lock:
        _pending_oauth_states[state] = now
    conn = None
    try:
        conn = get_connection()
        conn.execute(
            "INSERT OR REPLACE INTO api_cache (url, data, expires_at) VALUES (?, ?, ?)",
            (f"oauth_state:{state}", "1", now + _OAUTH_STATE_TTL),
        )
        conn.commit()
    except Exception as exc:
        logger.debug("Failed to persist OAuth state to DB: %s", exc)
    finally:
        if conn is not None:
            conn.close()


def _consume_oauth_state(state: str) -> bool:
    if not state:
        return False
    now = time.time()
    mem_valid = False
    with _oauth_lock:
        if state in _pending_oauth_states:
            created_at = _pending_oauth_states.pop(state, 0.0)
            if now - created_at < _OAUTH_STATE_TTL:
                mem_valid = True

    db_valid = False
    conn = None
    try:
        conn = get_connection()
        row = conn.execute(
            "SELECT expires_at FROM api_cache WHERE url = ?",
            (f"oauth_state:{state}",),
        ).fetchone()
        if row:
            conn.execute("DELETE FROM api_cache WHERE url = ?", (f"oauth_state:{state}",))
            conn.commit()
            if now < float(row["expires_at"]):
                db_valid = True
    except Exception as exc:
        logger.debug("Failed to consume OAuth state from DB: %s", exc)
    finally:
        if conn is not None:
            conn.close()

    return mem_valid or db_valid


def _is_code_processed(code: str) -> bool:
    if not code:
        return False
    with _oauth_lock:
        if code in _processed_oauth_codes:
            return True
    now = time.time()
    conn = None
    try:
        conn = get_connection()
        row = conn.execute(
            "SELECT expires_at FROM api_cache WHERE url = ?",
            (f"oauth_code:{code}",),
        ).fetchone()
        if row and now < float(row["expires_at"]):
            return True
    except Exception as exc:
        logger.debug("OAuth processed-code DB lookup failed: %s", exc)
    finally:
        if conn is not None:
            conn.close()
    return False


def _mark_code_processed(code: str):
    if not code:
        return
    now = time.time()
    with _oauth_lock:
        _processed_oauth_codes[code] = now
    conn = None
    try:
        conn = get_connection()
        conn.execute(
            "INSERT OR REPLACE INTO api_cache (url, data, expires_at) VALUES (?, ?, ?)",
            (f"oauth_code:{code}", "1", now + _OAUTH_STATE_TTL),
        )
        conn.commit()
    except Exception as exc:
        logger.debug("Failed to persist redeemed OAuth code to DB: %s", exc)
    finally:
        if conn is not None:
            conn.close()


@auth_bp.route("/api/auth/status", methods=["GET"])
@api_route
def auth_status():
    """Check if the current user is authenticated and which providers are configured."""
    google_active = is_google_session()
    shiki_active = bool(session.get("user_id"))
    is_authenticated = shiki_active or google_active
    provider = "google" if google_active else ("shikimori" if shiki_active else None)
    google_id, google_secret, _ = _get_google_oauth_config()
    return jsonify({
        "authenticated": is_authenticated,
        "auth_provider": provider,
        "google_enabled": bool(google_id and google_secret),
        "google_client_id": google_id if (google_id and google_secret) else "",
        "shikimori_enabled": bool(CLIENT_ID),
        "user_id": session.get("user_id"),
        "db_user_id": session.get("db_user_id"),
    })


@auth_bp.route("/login", methods=["GET"])
@auth_bp.route("/api/auth/login", methods=["GET"])
def login():
    if not CLIENT_ID:
        logger.error("OAuth login attempted without SHIKIMORI_CLIENT_ID")
        raise AppError("OAuth не настроен: отсутствует SHIKIMORI_CLIENT_ID", 500, logging.ERROR)

    # If the user accessed /login from e.g. localhost:5000, but REDIRECT_URI is on 127.0.0.1:5000,
    # redirect to the canonical callback host first so cookies/session align.
    if REDIRECT_URI and not current_app.config.get("TESTING"):
        redirect_parsed = urlparse(REDIRECT_URI)
        if redirect_parsed.netloc and request.host != redirect_parsed.netloc:
            target_url = f"{redirect_parsed.scheme}://{redirect_parsed.netloc}/login"
            logger.info("Redirecting /login to canonical OAuth domain %s", redirect_parsed.netloc)
            return redirect(target_url)

    state = secrets.token_urlsafe(32)
    session["oauth_state"] = state
    _store_oauth_state(state)

    params = {
        "client_id": CLIENT_ID,
        "redirect_uri": REDIRECT_URI,
        "response_type": "code",
        "scope": "user_rates",
        "state": state
    }
    req = requests.Request("GET", AUTH_URL, params=params).prepare()
    logger.info("Redirecting user to Shikimori OAuth with scope=user_rates")
    return redirect(req.url)


@auth_bp.route("/auth/callback", methods=["GET"])
def callback():
    code = request.args.get("code")
    error = request.args.get("error")
    state = request.args.get("state")

    # Deduplicate parallel/retried callbacks for the exact same OAuth code,
    # while still allowing an already-logged-in user to re-authenticate or switch accounts.
    if code and _is_code_processed(code):
        logger.info("Duplicate OAuth callback for already redeemed code, redirecting to index")
        return redirect("/")

    saved_state = session.pop("oauth_state", None)
    is_valid_server_state = _consume_oauth_state(state)

    if error or not code:
        logger.warning("OAuth callback error: %s", error or "missing code")
        raise AppError(f"Ошибка авторизации: {error or 'код не получен'}", 400)

    if not state or not (is_valid_server_state or (saved_state and state == saved_state)):
        if code and _is_code_processed(code):
            return redirect("/")
        logger.warning("OAuth CSRF state validation failed")
        raise AppError("Ошибка безопасности: неверный CSRF токен (state)", 400)

    token_data = {
        "grant_type": "authorization_code",
        "client_id": CLIENT_ID,
        "client_secret": CLIENT_SECRET,
        "code": code,
        "redirect_uri": REDIRECT_URI
    }
    response = None
    last_exc = None
    for attempt in range(3):
        try:
            response = requests.post(
                TOKEN_URL,
                headers={"User-Agent": APP_NAME},
                data=token_data,
                timeout=10,
            )
            last_exc = None
            break
        except requests.RequestException as exc:
            last_exc = exc
            logger.warning("Token request attempt %d/3 failed: %s", attempt + 1, exc)
            if attempt < 2:
                time.sleep(0.4 * (attempt + 1))
    if last_exc is not None or response is None:
        logger.error("Token request failed: %s", last_exc)
        raise AppError("Не удалось связаться с Shikimori для получения токена", 502, logging.ERROR)

    if response.status_code != 200:
        if code and _is_code_processed(code):
            logger.info("Token exchange returned %s but code already processed in race, redirecting to index", response.status_code)
            return redirect("/")
        logger.error("Token exchange failed (%s): %s", response.status_code, response.text[:200])
        raise AppError("Не удалось получить токен авторизации от Shikimori", response.status_code, logging.ERROR)

    _mark_code_processed(code)

    token_payload = response.json()
    access_token = token_payload.get("access_token")
    if not access_token:
        logger.error("Token response missing access_token")
        raise AppError("Ответ Shikimori не содержит access_token", 502, logging.ERROR)

    refresh_token = token_payload.get("refresh_token")
    expires_in = token_payload.get("expires_in")
    session["refresh_token"] = refresh_token
    try:
        session["token_expires_at"] = time.time() + int(expires_in)
    except (TypeError, ValueError):
        session.pop("token_expires_at", None)

    whoami_res = None
    whoami_exc = None
    for attempt in range(3):
        try:
            whoami_res = requests.get(
                WHOAMI_URL,
                headers={"User-Agent": APP_NAME, "Authorization": f"Bearer {access_token}"},
                timeout=10,
            )
            whoami_exc = None
            break
        except requests.RequestException as exc:
            whoami_exc = exc
            logger.warning("Whoami request attempt %d/3 failed: %s", attempt + 1, exc)
            if attempt < 2:
                time.sleep(0.4 * (attempt + 1))
    if whoami_exc is not None or whoami_res is None:
        logger.error("Whoami request failed: %s", whoami_exc)
        raise AppError("Не удалось проверить авторизацию пользователя", 502, logging.ERROR)

    if whoami_res.status_code != 200:
        logger.error("Whoami failed (%s): %s", whoami_res.status_code, whoami_res.text[:200])
        raise AppError("Не удалось получить профиль пользователя от Shikimori", whoami_res.status_code, logging.ERROR)

    user_id = whoami_res.json().get("id")
    session["auth_provider"] = "shikimori"
    session.pop("google_id", None)
    session["access_token"] = access_token
    session["user_id"] = user_id

    # Create or update user in database
    try:
        user = get_or_create_user(
            shikimori_id=user_id,
            access_token=access_token,
        )
        session["db_user_id"] = user["id"]
        logger.info("User authenticated and saved to DB (shikimori_id=%s, db_id=%s)", user_id, user["id"])
    except Exception as exc:
        logger.error("Failed to save user to DB: %s", exc)

    return redirect("/")


@auth_bp.route("/login/google", methods=["GET"])
@auth_bp.route("/api/auth/google/login", methods=["GET"])
def google_login():
    """Initiate Google OAuth 2.0 login flow."""
    google_client_id, google_client_secret, google_redirect_uri = _get_google_oauth_config()
    if not google_client_id or not google_client_secret:
        logger.error("Google OAuth login attempted without GOOGLE_CLIENT_ID/GOOGLE_CLIENT_SECRET")
        raise AppError(
            "Вход через Google не настроен: добавьте GOOGLE_CLIENT_ID и GOOGLE_CLIENT_SECRET в .env",
            503,
            logging.WARNING,
        )

    if google_redirect_uri and not current_app.config.get("TESTING"):
        redirect_parsed = urlparse(google_redirect_uri)
        if redirect_parsed.netloc and request.host != redirect_parsed.netloc:
            target_url = f"{redirect_parsed.scheme}://{redirect_parsed.netloc}/login/google"
            logger.info("Redirecting /login/google to canonical OAuth domain %s", redirect_parsed.netloc)
            return redirect(target_url)

    state = secrets.token_urlsafe(32)
    session["google_oauth_state"] = state
    _store_oauth_state(state)

    params = {
        "client_id": google_client_id,
        "redirect_uri": google_redirect_uri,
        "response_type": "code",
        "scope": "openid email profile",
        "state": state,
        "prompt": "select_account",
        "access_type": "online",
    }
    req = requests.Request("GET", GOOGLE_AUTH_URL, params=params).prepare()
    logger.info("Redirecting user to Google OAuth")
    return redirect(req.url)


@auth_bp.route("/auth/google/callback", methods=["GET"])
def google_callback():
    """Handle Google OAuth 2.0 callback and create/load local DB user."""
    code = request.args.get("code")
    error = request.args.get("error")
    state = request.args.get("state")

    if code and _is_code_processed(f"google:{code}"):
        logger.info("Duplicate Google OAuth callback for already redeemed code, redirecting to index")
        return redirect("/")

    saved_state = session.pop("google_oauth_state", None)
    is_valid_server_state = _consume_oauth_state(state)

    if error or not code:
        logger.warning("Google OAuth callback error: %s", error or "missing code")
        raise AppError(f"Ошибка авторизации Google: {error or 'код не получен'}", 400)

    if not state or not (is_valid_server_state or (saved_state and state == saved_state)):
        if code and _is_code_processed(f"google:{code}"):
            return redirect("/")
        logger.warning("Google OAuth CSRF state validation failed")
        raise AppError("Ошибка безопасности: неверный CSRF токен (state)", 400)

    google_client_id, google_client_secret, google_redirect_uri = _get_google_oauth_config()
    if not google_client_id or not google_client_secret:
        raise AppError("Google OAuth не настроен на сервере", 503, logging.ERROR)

    token_data = {
        "grant_type": "authorization_code",
        "client_id": google_client_id,
        "client_secret": google_client_secret,
        "code": code,
        "redirect_uri": google_redirect_uri,
    }
    try:
        token_res = requests.post(GOOGLE_TOKEN_URL, data=token_data, timeout=10)
    except requests.RequestException as exc:
        logger.error("Google token exchange network error: %s", exc)
        raise AppError("Не удалось связаться с Google для получения токена", 502, logging.ERROR)

    if token_res.status_code != 200:
        logger.error("Google token exchange failed (%s): %s", token_res.status_code, token_res.text[:200])
        raise AppError("Не удалось получить токен авторизации от Google", token_res.status_code, logging.ERROR)

    _mark_code_processed(f"google:{code}")

    token_payload = token_res.json()
    access_token = token_payload.get("access_token")
    if not access_token:
        raise AppError("Ответ Google не содержит access_token", 502, logging.ERROR)

    # Incremental Google Workspace connect (Drive / Calendar) for an already signed-in user
    if state and state.startswith("connect_") and session.get("db_user_id"):
        from services.google_workspace_service import save_google_integration_tokens

        granted_scopes = str(token_payload.get("scope") or session.pop("google_connect_scopes", "") or "")
        next_url = str(session.pop("google_connect_next", "/") or "/")
        if not next_url.startswith("/") or next_url.startswith("//"):
            next_url = "/"
        save_google_integration_tokens(
            db_user_id=int(session["db_user_id"]),
            access_token=access_token,
            refresh_token=str(token_payload.get("refresh_token") or ""),
            expires_in=int(token_payload.get("expires_in") or 3600),
            granted_scopes=granted_scopes,
        )
        logger.info("Google Drive/Calendar scopes connected for db_user_id=%s", session["db_user_id"])
        return redirect(next_url)

    try:
        userinfo_res = requests.get(
            GOOGLE_USERINFO_URL,
            headers={"Authorization": f"Bearer {access_token}"},
            timeout=10,
        )
    except requests.RequestException as exc:
        logger.error("Google userinfo network error: %s", exc)
        raise AppError("Не удалось получить профиль пользователя от Google", 502, logging.ERROR)

    if userinfo_res.status_code != 200:
        logger.error("Google userinfo failed (%s): %s", userinfo_res.status_code, userinfo_res.text[:200])
        raise AppError("Не удалось получить профиль пользователя от Google", userinfo_res.status_code, logging.ERROR)

    info = userinfo_res.json() or {}
    google_sub = str(info.get("sub") or "").strip()
    if not google_sub:
        raise AppError("Профиль Google не содержит идентификатор пользователя", 502, logging.ERROR)

    email = (info.get("email") or "").strip()
    name = (info.get("name") or info.get("given_name") or (email.split("@")[0] if email else "")).strip()
    avatar = (info.get("picture") or "").strip()

    user = get_or_create_user(
        google_id=google_sub,
        email=email,
        name=name,
        avatar=avatar,
    )

    session.pop("user_id", None)
    session.pop("access_token", None)
    session.pop("refresh_token", None)
    session.pop("token_expires_at", None)
    session["auth_provider"] = "google"
    session["google_id"] = google_sub
    session["db_user_id"] = user["id"]
    logger.info("User authenticated via Google and saved to DB (db_id=%s)", user["id"])

    return redirect("/")


@auth_bp.route("/api/auth/google/onetap", methods=["POST"])
@api_route
def google_onetap():
    """Verify a Google One Tap / GIS JWT credential and create a local DB session."""
    google_client_id, google_client_secret, _ = _get_google_oauth_config()
    if not google_client_id or not google_client_secret:
        raise AppError("Вход через Google не настроен на сервере", 503, logging.WARNING)

    body = request.get_json(silent=True) or {}
    credential = str(body.get("credential") or "").strip()
    if not credential or len(credential) < 20:
        raise AppError("Отсутствует токен авторизации Google", 400)

    try:
        verify_res = requests.get(
            GOOGLE_TOKENINFO_URL,
            params={"id_token": credential},
            timeout=10,
        )
    except requests.RequestException as exc:
        logger.error("Google One Tap tokeninfo network error: %s", exc)
        raise AppError("Не удалось проверить токен Google", 502, logging.ERROR)

    if verify_res.status_code != 200:
        logger.warning("Google One Tap tokeninfo rejected token (%s)", verify_res.status_code)
        raise AppError("Недействительный токен Google", 401)

    info = verify_res.json() or {}
    aud = str(info.get("aud") or "").strip()
    iss = str(info.get("iss") or "").strip()
    exp_raw = info.get("exp")
    google_sub = str(info.get("sub") or "").strip()

    if aud != google_client_id:
        logger.warning("Google One Tap audience mismatch")
        raise AppError("Токен Google не предназначен для этого приложения", 401)
    if iss not in ("https://accounts.google.com", "accounts.google.com"):
        logger.warning("Google One Tap issuer mismatch: %s", iss)
        raise AppError("Неверный издатель токена Google", 401)
    try:
        if exp_raw is not None and float(exp_raw) < time.time():
            raise AppError("Срок действия токена Google истёк", 401)
    except (TypeError, ValueError):
        raise AppError("Некорректное время действия токена Google", 401)
    if not google_sub:
        raise AppError("Токен Google не содержит идентификатор пользователя", 401)

    email = (info.get("email") or "").strip()
    name = (info.get("name") or info.get("given_name") or (email.split("@")[0] if email else "")).strip()
    avatar = (info.get("picture") or "").strip()

    user = get_or_create_user(
        google_id=google_sub,
        email=email,
        name=name,
        avatar=avatar,
    )

    session.pop("user_id", None)
    session.pop("access_token", None)
    session.pop("refresh_token", None)
    session.pop("token_expires_at", None)
    session["auth_provider"] = "google"
    session["google_id"] = google_sub
    session["db_user_id"] = user["id"]
    logger.info("User authenticated via Google One Tap (db_id=%s)", user["id"])

    return jsonify({
        "success": True,
        "auth_provider": "google",
        "db_user_id": user["id"],
        "name": user.get("name") or name,
    })


@auth_bp.route("/logout", methods=["POST"])
@auth_bp.route("/api/auth/logout", methods=["POST"])
def logout():
    # Logout is state-changing, so it must never be triggered by a cross-site
    # GET (link, image, prefetch). Only POST requests clear the session.
    user_id = session.get("user_id")
    session.clear()
    logger.info("User logged out (user_id=%s)", user_id)
    if request.is_json or request.path.startswith("/api/"):
        return jsonify({"success": True})
    return redirect("/")


@auth_bp.route("/logout", methods=["GET"])
def logout_get_not_allowed():
    """GET /logout is kept only as a safe redirect; it does not clear the session."""
    logger.warning("Rejected state-changing GET /logout; use POST instead")
    return redirect("/")
