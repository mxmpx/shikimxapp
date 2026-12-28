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
from services.external_providers_service import is_external_tracker_session, get_external_provider
from services.mobile_auth_service import (
    append_query_params,
    consume_exchange_code,
    create_exchange_code,
    is_allowed_mobile_redirect,
    issue_api_token,
    pop_mobile_oauth_context,
    revoke_bearer_token,
    store_mobile_oauth_context,
)

GOOGLE_AUTH_URL = "https://accounts.google.com/o/oauth2/v2/auth"
GOOGLE_TOKEN_URL = "https://oauth2.googleapis.com/token"
GOOGLE_USERINFO_URL = "https://openidconnect.googleapis.com/v1/userinfo"
GOOGLE_TOKENINFO_URL = "https://oauth2.googleapis.com/tokeninfo"

ANILIST_AUTH_URL = "https://anilist.co/api/v2/oauth/authorize"
ANILIST_TOKEN_URL = "https://anilist.co/api/v2/oauth/token"
ANILIST_GRAPHQL_URL = "https://graphql.anilist.co"

MAL_AUTH_URL = "https://myanimelist.net/v1/oauth2/authorize"
MAL_TOKEN_URL = "https://myanimelist.net/v1/oauth2/token"
MAL_ME_URL = "https://api.myanimelist.net/v2/users/@me"


def _get_google_oauth_config():
    client_id = (os.getenv("GOOGLE_CLIENT_ID") or "").strip()
    client_secret = (os.getenv("GOOGLE_CLIENT_SECRET") or "").strip()
    redirect_uri = (os.getenv("GOOGLE_REDIRECT_URI") or "").strip()
    if not redirect_uri:
        scheme = request.headers.get("X-Forwarded-Proto", request.scheme).split(",")[0].strip() or "http"
        redirect_uri = f"{scheme}://{request.host}/auth/google/callback"
    return client_id, client_secret, redirect_uri


def _get_anilist_oauth_config():
    client_id = (os.getenv("ANILIST_CLIENT_ID") or "").strip()
    client_secret = (os.getenv("ANILIST_CLIENT_SECRET") or "").strip()
    redirect_uri = (os.getenv("ANILIST_REDIRECT_URI") or "").strip()
    if not redirect_uri:
        scheme = request.headers.get("X-Forwarded-Proto", request.scheme).split(",")[0].strip() or "http"
        redirect_uri = f"{scheme}://{request.host}/auth/anilist/callback"
    return client_id, client_secret, redirect_uri


def _get_mal_oauth_config():
    client_id = (os.getenv("MAL_CLIENT_ID") or "").strip()
    client_secret = (os.getenv("MAL_CLIENT_SECRET") or "").strip()
    redirect_uri = (os.getenv("MAL_REDIRECT_URI") or "").strip()
    if not redirect_uri:
        scheme = request.headers.get("X-Forwarded-Proto", request.scheme).split(",")[0].strip() or "http"
        redirect_uri = f"{scheme}://{request.host}/auth/mal/callback"
    return client_id, client_secret, redirect_uri


def _store_pkce_verifier(state: str, verifier: str):
    now = time.time()
    conn = None
    try:
        conn = get_connection()
        conn.execute(
            "INSERT OR REPLACE INTO api_cache (url, data, expires_at) VALUES (?, ?, ?)",
            (f"mal_pkce:{state}", verifier, now + _OAUTH_STATE_TTL),
        )
        conn.commit()
    except Exception as exc:
        logger.debug("Failed to persist MAL PKCE verifier: %s", exc)
    finally:
        if conn is not None:
            conn.close()


def _consume_pkce_verifier(state: str) -> str:
    if not state:
        return ""
    now = time.time()
    conn = None
    try:
        conn = get_connection()
        row = conn.execute(
            "SELECT data, expires_at FROM api_cache WHERE url = ?",
            (f"mal_pkce:{state}",),
        ).fetchone()
        if row:
            conn.execute("DELETE FROM api_cache WHERE url = ?", (f"mal_pkce:{state}",))
            conn.commit()
            if now < float(row["expires_at"]):
                return str(row["data"] or "")
    except Exception as exc:
        logger.debug("Failed to consume MAL PKCE verifier: %s", exc)
    finally:
        if conn is not None:
            conn.close()
    return ""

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
    ext_provider = get_external_provider()
    shiki_active = bool(session.get("user_id")) and not google_active and not ext_provider
    is_authenticated = shiki_active or google_active or bool(ext_provider)
    if google_active:
        provider = "google"
    elif ext_provider:
        provider = ext_provider
    elif shiki_active:
        provider = "shikimori"
    else:
        provider = None

    google_id, google_secret, _ = _get_google_oauth_config()
    anilist_id, anilist_secret, _ = _get_anilist_oauth_config()
    mal_id, mal_secret, _ = _get_mal_oauth_config()
    return jsonify({
        "authenticated": is_authenticated,
        "auth_provider": provider,
        "google_enabled": bool(google_id and google_secret),
        "google_client_id": google_id if (google_id and google_secret) else "",
        "shikimori_enabled": bool(CLIENT_ID),
        "anilist_enabled": bool(anilist_id and anilist_secret),
        "mal_enabled": bool(mal_id and mal_secret),
        "mobile_token_api": True,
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

    whoami_payload = whoami_res.json() or {}
    user_id = whoami_payload.get("id")
    shiki_nickname = (whoami_payload.get("nickname") or "").strip() or None
    shiki_avatar = (whoami_payload.get("avatar") or "").strip() or None
    if not shiki_avatar and isinstance(whoami_payload.get("image"), dict):
        shiki_avatar = (
            whoami_payload["image"].get("x160")
            or whoami_payload["image"].get("x80")
            or whoami_payload["image"].get("original")
        )

    session.permanent = True
    session["auth_provider"] = "shikimori"
    session.pop("google_id", None)
    session["access_token"] = access_token
    session["user_id"] = user_id

    # Create or update user in database (including refresh_token + expiry for race-safe refresh)
    try:
        user = get_or_create_user(
            shikimori_id=user_id,
            name=shiki_nickname,
            avatar=shiki_avatar,
            access_token=access_token,
            refresh_token=refresh_token,
            token_expires_at=session.get("token_expires_at"),
        )
        session["db_user_id"] = user["id"]
        logger.info("User authenticated and saved to DB (shikimori_id=%s, db_id=%s)", user_id, user["id"])
    except Exception as exc:
        logger.error("Failed to save user to DB: %s", exc)

    mobile_ctx = pop_mobile_oauth_context(state)
    if mobile_ctx and session.get("db_user_id") and is_allowed_mobile_redirect(mobile_ctx.get("redirect_uri", "")):
        code_val = create_exchange_code(
            int(session["db_user_id"]),
            "shikimori",
            mobile_ctx.get("device_name", ""),
        )
        return redirect(
            append_query_params(
                mobile_ctx["redirect_uri"],
                {"code": code_val, "provider": "shikimori"},
            )
        )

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

    configured_redirect = (os.getenv("GOOGLE_REDIRECT_URI") or "").strip()
    if configured_redirect and not current_app.config.get("TESTING"):
        redirect_parsed = urlparse(configured_redirect)
        if (
            redirect_parsed.scheme in ("http", "https")
            and redirect_parsed.netloc
            and request.host != redirect_parsed.netloc
        ):
            target_url = f"{redirect_parsed.scheme}://{redirect_parsed.netloc}/login/google"
            logger.info("Redirecting /login/google to canonical OAuth domain")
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

    session.permanent = True
    session.pop("user_id", None)
    session.pop("access_token", None)
    session.pop("refresh_token", None)
    session.pop("token_expires_at", None)
    session["auth_provider"] = "google"
    session["google_id"] = google_sub
    session["db_user_id"] = user["id"]
    logger.info("User authenticated via Google and saved to DB (db_id=%s)", user["id"])

    mobile_ctx = pop_mobile_oauth_context(state)
    if mobile_ctx and is_allowed_mobile_redirect(mobile_ctx.get("redirect_uri", "")):
        code_val = create_exchange_code(
            int(user["id"]),
            "google",
            mobile_ctx.get("device_name", ""),
        )
        return redirect(
            append_query_params(
                mobile_ctx["redirect_uri"],
                {"code": code_val, "provider": "google"},
            )
        )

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

    session.permanent = True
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


# ── AniList OAuth 2.0 ─────────────────────────────────────────────────────────


@auth_bp.route("/login/anilist", methods=["GET"])
@auth_bp.route("/api/auth/anilist/login", methods=["GET"])
def anilist_login():
    """Initiate AniList OAuth 2.0 login flow."""
    al_client_id, al_client_secret, al_redirect_uri = _get_anilist_oauth_config()
    if not al_client_id or not al_client_secret:
        logger.error("AniList OAuth login attempted without ANILIST_CLIENT_ID/ANILIST_CLIENT_SECRET")
        raise AppError(
            "Вход через AniList не настроен: добавьте ANILIST_CLIENT_ID и ANILIST_CLIENT_SECRET в .env",
            503,
            logging.WARNING,
        )

    configured_redirect = (os.getenv("ANILIST_REDIRECT_URI") or "").strip()
    if configured_redirect and not current_app.config.get("TESTING"):
        redirect_parsed = urlparse(configured_redirect)
        if (
            redirect_parsed.scheme in ("http", "https")
            and redirect_parsed.netloc
            and request.host != redirect_parsed.netloc
        ):
            target_url = f"{redirect_parsed.scheme}://{redirect_parsed.netloc}/login/anilist"
            logger.info("Redirecting /login/anilist to canonical OAuth domain")
            return redirect(target_url)

    state = secrets.token_urlsafe(32)
    session["anilist_oauth_state"] = state
    _store_oauth_state(state)

    params = {
        "client_id": al_client_id,
        "redirect_uri": al_redirect_uri,
        "response_type": "code",
        "state": state,
    }
    req = requests.Request("GET", ANILIST_AUTH_URL, params=params).prepare()
    logger.info("Redirecting user to AniList OAuth")
    return redirect(req.url)


@auth_bp.route("/auth/anilist/callback", methods=["GET"])
def anilist_callback():
    """Handle AniList OAuth 2.0 callback, fetch Viewer profile, and persist persistent session."""
    code = request.args.get("code")
    error = request.args.get("error")
    state = request.args.get("state")

    if code and _is_code_processed(f"anilist:{code}"):
        logger.info("Duplicate AniList OAuth callback for already redeemed code, redirecting to index")
        return redirect("/")

    saved_state = session.pop("anilist_oauth_state", None)
    is_valid_server_state = _consume_oauth_state(state)

    if error or not code:
        logger.warning("AniList OAuth callback error: %s", error or "missing code")
        raise AppError(f"Ошибка авторизации AniList: {error or 'код не получен'}", 400)

    if not state or not (is_valid_server_state or (saved_state and state == saved_state)):
        if code and _is_code_processed(f"anilist:{code}"):
            return redirect("/")
        logger.warning("AniList OAuth CSRF state validation failed")
        raise AppError("Ошибка безопасности: неверный CSRF токен (state)", 400)

    al_client_id, al_client_secret, al_redirect_uri = _get_anilist_oauth_config()
    if not al_client_id or not al_client_secret:
        raise AppError("AniList OAuth не настроен на сервере", 503, logging.ERROR)

    try:
        token_res = requests.post(
            ANILIST_TOKEN_URL,
            json={
                "grant_type": "authorization_code",
                "client_id": al_client_id,
                "client_secret": al_client_secret,
                "redirect_uri": al_redirect_uri,
                "code": code,
            },
            headers={"Accept": "application/json", "Content-Type": "application/json"},
            timeout=12,
        )
    except requests.RequestException as exc:
        logger.error("AniList token exchange network error: %s", exc)
        raise AppError("Не удалось связаться с AniList для получения токена", 502, logging.ERROR)

    if token_res.status_code != 200:
        logger.error("AniList token exchange failed (%s): %s", token_res.status_code, token_res.text[:200])
        raise AppError("Не удалось получить токен авторизации от AniList", token_res.status_code, logging.ERROR)

    _mark_code_processed(f"anilist:{code}")

    token_payload = token_res.json() or {}
    access_token = (token_payload.get("access_token") or "").strip()
    if not access_token:
        raise AppError("Ответ AniList не содержит access_token", 502, logging.ERROR)

    expires_in = token_payload.get("expires_in")
    token_expires_at = None
    try:
        if expires_in:
            token_expires_at = time.time() + int(expires_in)
    except (TypeError, ValueError):
        token_expires_at = None

    viewer_query = """
    query {
      Viewer {
        id
        name
        avatar {
          large
          medium
        }
      }
    }
    """
    try:
        viewer_res = requests.post(
            ANILIST_GRAPHQL_URL,
            json={"query": viewer_query},
            headers={
                "Authorization": f"Bearer {access_token}",
                "Content-Type": "application/json",
                "Accept": "application/json",
            },
            timeout=12,
        )
    except requests.RequestException as exc:
        logger.error("AniList Viewer network error: %s", exc)
        raise AppError("Не удалось получить профиль пользователя от AniList", 502, logging.ERROR)

    if viewer_res.status_code != 200:
        logger.error("AniList Viewer failed (%s): %s", viewer_res.status_code, viewer_res.text[:200])
        raise AppError("Не удалось получить профиль пользователя от AniList", viewer_res.status_code, logging.ERROR)

    viewer = ((viewer_res.json() or {}).get("data") or {}).get("Viewer") or {}
    al_user_id = viewer.get("id")
    if not al_user_id:
        raise AppError("Профиль AniList не содержит ID пользователя", 502, logging.ERROR)

    al_name = (viewer.get("name") or f"AniList #{al_user_id}").strip()
    al_avatar_obj = viewer.get("avatar") or {}
    al_avatar = (al_avatar_obj.get("large") or al_avatar_obj.get("medium") or "").strip()

    user = get_or_create_user(
        anilist_id=int(al_user_id),
        name=al_name,
        avatar=al_avatar,
        access_token=access_token,
        token_expires_at=token_expires_at,
    )

    session.permanent = True
    session.pop("user_id", None)
    session.pop("google_id", None)
    session.pop("refresh_token", None)
    session["auth_provider"] = "anilist"
    session["db_user_id"] = user["id"]
    session["access_token"] = access_token
    if token_expires_at is not None:
        session["token_expires_at"] = token_expires_at
    else:
        session.pop("token_expires_at", None)
    logger.info("User authenticated via AniList (anilist_id=%s, db_id=%s)", al_user_id, user["id"])

    mobile_ctx = pop_mobile_oauth_context(state)
    if mobile_ctx and is_allowed_mobile_redirect(mobile_ctx.get("redirect_uri", "")):
        code_val = create_exchange_code(
            int(user["id"]),
            "anilist",
            mobile_ctx.get("device_name", ""),
        )
        return redirect(
            append_query_params(
                mobile_ctx["redirect_uri"],
                {"code": code_val, "provider": "anilist"},
            )
        )

    return redirect("/")


# ── MyAnimeList (MAL) OAuth 2.0 (PKCE plain) ─────────────────────────────────


@auth_bp.route("/login/mal", methods=["GET"])
@auth_bp.route("/api/auth/mal/login", methods=["GET"])
def mal_login():
    """Initiate MyAnimeList OAuth 2.0 (PKCE plain) login flow."""
    mal_client_id, mal_client_secret, mal_redirect_uri = _get_mal_oauth_config()
    if not mal_client_id or not mal_client_secret:
        logger.error("MAL OAuth login attempted without MAL_CLIENT_ID/MAL_CLIENT_SECRET")
        raise AppError(
            "Вход через MyAnimeList не настроен: добавьте MAL_CLIENT_ID и MAL_CLIENT_SECRET в .env",
            503,
            logging.WARNING,
        )

    configured_redirect = (os.getenv("MAL_REDIRECT_URI") or "").strip()
    if configured_redirect and not current_app.config.get("TESTING"):
        redirect_parsed = urlparse(configured_redirect)
        if (
            redirect_parsed.scheme in ("http", "https")
            and redirect_parsed.netloc
            and request.host != redirect_parsed.netloc
        ):
            target_url = f"{redirect_parsed.scheme}://{redirect_parsed.netloc}/login/mal"
            logger.info("Redirecting /login/mal to canonical OAuth domain")
            return redirect(target_url)

    state = secrets.token_urlsafe(32)
    code_verifier = secrets.token_urlsafe(64)[:96]
    session["mal_oauth_state"] = state
    session["mal_code_verifier"] = code_verifier
    _store_oauth_state(state)
    _store_pkce_verifier(state, code_verifier)

    params = {
        "response_type": "code",
        "client_id": mal_client_id,
        "redirect_uri": mal_redirect_uri,
        "state": state,
        "code_challenge": code_verifier,
        "code_challenge_method": "plain",
    }
    req = requests.Request("GET", MAL_AUTH_URL, params=params).prepare()
    logger.info("Redirecting user to MyAnimeList OAuth")
    return redirect(req.url)


@auth_bp.route("/auth/mal/callback", methods=["GET"])
def mal_callback():
    """Handle MyAnimeList OAuth 2.0 callback, fetch @me profile, and persist tokens."""
    code = request.args.get("code")
    error = request.args.get("error")
    state = request.args.get("state")

    if code and _is_code_processed(f"mal:{code}"):
        logger.info("Duplicate MAL OAuth callback for already redeemed code, redirecting to index")
        return redirect("/")

    saved_state = session.pop("mal_oauth_state", None)
    saved_verifier = session.pop("mal_code_verifier", None)
    is_valid_server_state = _consume_oauth_state(state)
    db_verifier = _consume_pkce_verifier(state) if state else ""
    code_verifier = db_verifier or saved_verifier or ""

    if error or not code:
        logger.warning("MAL OAuth callback error: %s", error or "missing code")
        raise AppError(f"Ошибка авторизации MyAnimeList: {error or 'код не получен'}", 400)

    if not state or not (is_valid_server_state or (saved_state and state == saved_state)):
        if code and _is_code_processed(f"mal:{code}"):
            return redirect("/")
        logger.warning("MAL OAuth CSRF state validation failed")
        raise AppError("Ошибка безопасности: неверный CSRF токен (state)", 400)

    if not code_verifier:
        raise AppError("Ошибка безопасности: отсутствует PKCE code_verifier — повторите вход", 400)

    mal_client_id, mal_client_secret, mal_redirect_uri = _get_mal_oauth_config()
    if not mal_client_id or not mal_client_secret:
        raise AppError("MyAnimeList OAuth не настроен на сервере", 503, logging.ERROR)

    try:
        token_res = requests.post(
            MAL_TOKEN_URL,
            data={
                "client_id": mal_client_id,
                "client_secret": mal_client_secret,
                "code": code,
                "code_verifier": code_verifier,
                "grant_type": "authorization_code",
                "redirect_uri": mal_redirect_uri,
            },
            timeout=12,
        )
    except requests.RequestException as exc:
        logger.error("MAL token exchange network error: %s", exc)
        raise AppError("Не удалось связаться с MyAnimeList для получения токена", 502, logging.ERROR)

    if token_res.status_code != 200:
        logger.error("MAL token exchange failed (%s): %s", token_res.status_code, token_res.text[:200])
        raise AppError("Не удалось получить токен авторизации от MyAnimeList", token_res.status_code, logging.ERROR)

    _mark_code_processed(f"mal:{code}")

    token_payload = token_res.json() or {}
    access_token = (token_payload.get("access_token") or "").strip()
    refresh_token = (token_payload.get("refresh_token") or "").strip() or None
    if not access_token:
        raise AppError("Ответ MyAnimeList не содержит access_token", 502, logging.ERROR)

    expires_in = token_payload.get("expires_in")
    token_expires_at = None
    try:
        if expires_in:
            token_expires_at = time.time() + int(expires_in)
    except (TypeError, ValueError):
        token_expires_at = None

    try:
        me_res = requests.get(
            MAL_ME_URL,
            headers={"Authorization": f"Bearer {access_token}"},
            timeout=12,
        )
    except requests.RequestException as exc:
        logger.error("MAL @me network error: %s", exc)
        raise AppError("Не удалось получить профиль пользователя от MyAnimeList", 502, logging.ERROR)

    if me_res.status_code != 200:
        logger.error("MAL @me failed (%s): %s", me_res.status_code, me_res.text[:200])
        raise AppError("Не удалось получить профиль пользователя от MyAnimeList", me_res.status_code, logging.ERROR)

    me = me_res.json() or {}
    mal_user_id = me.get("id")
    if not mal_user_id:
        raise AppError("Профиль MyAnimeList не содержит ID пользователя", 502, logging.ERROR)

    mal_name = (me.get("name") or f"MAL #{mal_user_id}").strip()
    mal_avatar = (me.get("picture") or "").strip()

    user = get_or_create_user(
        mal_id=int(mal_user_id),
        name=mal_name,
        avatar=mal_avatar,
        access_token=access_token,
        refresh_token=refresh_token,
        token_expires_at=token_expires_at,
    )

    session.permanent = True
    session.pop("user_id", None)
    session.pop("google_id", None)
    session["auth_provider"] = "mal"
    session["db_user_id"] = user["id"]
    session["access_token"] = access_token
    if refresh_token:
        session["refresh_token"] = refresh_token
    else:
        session.pop("refresh_token", None)
    if token_expires_at is not None:
        session["token_expires_at"] = token_expires_at
    else:
        session.pop("token_expires_at", None)
    logger.info("User authenticated via MyAnimeList (mal_id=%s, db_id=%s)", mal_user_id, user["id"])

    mobile_ctx = pop_mobile_oauth_context(state)
    if mobile_ctx and is_allowed_mobile_redirect(mobile_ctx.get("redirect_uri", "")):
        code_val = create_exchange_code(
            int(user["id"]),
            "mal",
            mobile_ctx.get("device_name", ""),
        )
        return redirect(
            append_query_params(
                mobile_ctx["redirect_uri"],
                {"code": code_val, "provider": "mal"},
            )
        )

    return redirect("/")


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


# ── Mobile & Desktop Token API (Android / iOS / Windows / macOS / Linux) ──────


@auth_bp.route("/login/mobile", methods=["GET"])
@auth_bp.route("/api/mobile/auth/start", methods=["GET"])
def mobile_oauth_start():
    """Start Google or Shikimori OAuth for a mobile/desktop client and redirect back with a 1-time exchange code."""
    provider = (request.args.get("provider") or "google").strip().lower()
    redirect_uri = (request.args.get("redirect_uri") or "").strip()
    device_name = (request.args.get("device_name") or "Mobile/Desktop App").strip()[:120]

    if not is_allowed_mobile_redirect(redirect_uri):
        raise AppError(
            "Недопустимый redirect_uri: разрешены shikimx://, shikimxapp:// или http://127.0.0.1:<port>/...",
            400,
        )

    state = f"mob_{secrets.token_urlsafe(28)}"
    _store_oauth_state(state)
    store_mobile_oauth_context(state, redirect_uri, device_name)

    if provider == "shikimori":
        if not CLIENT_ID:
            raise AppError("Shikimori OAuth не настроен на сервере", 503)
        session["oauth_state"] = state
        params = {
            "client_id": CLIENT_ID,
            "redirect_uri": REDIRECT_URI,
            "response_type": "code",
            "scope": "user_rates",
            "state": state,
        }
        req = requests.Request("GET", AUTH_URL, params=params).prepare()
        return redirect(req.url)

    if provider == "google":
        google_client_id, google_client_secret, google_redirect_uri = _get_google_oauth_config()
        if not google_client_id or not google_client_secret:
            raise AppError("Google OAuth не настроен на сервере", 503)
        session["google_oauth_state"] = state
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
        return redirect(req.url)

    if provider == "anilist":
        al_client_id, al_client_secret, al_redirect_uri = _get_anilist_oauth_config()
        if not al_client_id or not al_client_secret:
            raise AppError("AniList OAuth не настроен на сервере", 503)
        session["anilist_oauth_state"] = state
        params = {
            "client_id": al_client_id,
            "redirect_uri": al_redirect_uri,
            "response_type": "code",
            "state": state,
        }
        req = requests.Request("GET", ANILIST_AUTH_URL, params=params).prepare()
        return redirect(req.url)

    if provider == "mal":
        mal_client_id, mal_client_secret, mal_redirect_uri = _get_mal_oauth_config()
        if not mal_client_id or not mal_client_secret:
            raise AppError("MyAnimeList OAuth не настроен на сервере", 503)
        code_verifier = secrets.token_urlsafe(64)[:96]
        session["mal_oauth_state"] = state
        session["mal_code_verifier"] = code_verifier
        _store_pkce_verifier(state, code_verifier)
        params = {
            "response_type": "code",
            "client_id": mal_client_id,
            "redirect_uri": mal_redirect_uri,
            "state": state,
            "code_challenge": code_verifier,
            "code_challenge_method": "plain",
        }
        req = requests.Request("GET", MAL_AUTH_URL, params=params).prepare()
        return redirect(req.url)

    raise AppError(
        "Неизвестный провайдер: используйте provider=google, shikimori, anilist или mal",
        400,
    )


@auth_bp.route("/api/mobile/auth/exchange", methods=["POST"])
@api_route
def mobile_auth_exchange():
    """Exchange a 1-time mobile OAuth code (mxc_...) for a 90-day Bearer token (smx_...)."""
    body = request.get_json(silent=True) or {}
    code = str(body.get("code") or "").strip()
    device_name = str(body.get("device_name") or "").strip()

    ctx = consume_exchange_code(code)
    if not ctx:
        raise AppError("Код обмена недействителен или устарел", 401)

    db_user_id = int(ctx["db_user_id"])
    provider = str(ctx.get("auth_provider") or "google")
    final_device = device_name or str(ctx.get("device_name") or "Mobile/Desktop App")

    token_data = issue_api_token(db_user_id, auth_provider=provider, device_name=final_device)
    conn = get_connection()
    u = conn.execute(
        "SELECT id, shikimori_id, google_id, anilist_id, mal_id, email, name, avatar FROM users WHERE id = ?",
        (db_user_id,),
    ).fetchone()

    return jsonify(
        {
            **token_data,
            "user": {
                "db_user_id": db_user_id,
                "shikimori_id": u["shikimori_id"] if u else None,
                "google_id": u["google_id"] if u else None,
                "anilist_id": u["anilist_id"] if u else None,
                "mal_id": u["mal_id"] if u else None,
                "email": (u["email"] or "") if u else "",
                "name": (u["name"] or "") if u else "",
                "avatar": (u["avatar"] or "") if u else "",
            },
        }
    )


@auth_bp.route("/api/mobile/auth/google", methods=["POST"])
@api_route
def mobile_auth_google_id_token():
    """Direct native Google Sign-In for Android/Desktop using a Google ID token."""
    google_client_id, google_client_secret, _ = _get_google_oauth_config()
    if not google_client_id or not google_client_secret:
        raise AppError("Google OAuth не настроен на сервере", 503)

    allowed_audiences = {google_client_id}
    for env_key in ("GOOGLE_ANDROID_CLIENT_ID", "GOOGLE_DESKTOP_CLIENT_ID", "GOOGLE_IOS_CLIENT_ID"):
        val = (os.getenv(env_key) or "").strip()
        if val:
            allowed_audiences.add(val)

    body = request.get_json(silent=True) or {}
    id_token = str(body.get("id_token") or body.get("credential") or "").strip()
    device_name = str(body.get("device_name") or "Android/Desktop App").strip()[:120]
    if not id_token or len(id_token) < 20:
        raise AppError("Отсутствует Google id_token", 400)

    try:
        verify_res = requests.get(GOOGLE_TOKENINFO_URL, params={"id_token": id_token}, timeout=10)
    except requests.RequestException as exc:
        logger.error("Mobile Google tokeninfo error: %s", exc)
        raise AppError("Не удалось проверить токен Google", 502)

    if verify_res.status_code != 200:
        raise AppError("Недействительный Google id_token", 401)

    info = verify_res.json() or {}
    aud = str(info.get("aud") or "").strip()
    iss = str(info.get("iss") or "").strip()
    google_sub = str(info.get("sub") or "").strip()
    if aud not in allowed_audiences:
        raise AppError("Токен Google не предназначен для этого приложения", 401)
    if iss not in ("https://accounts.google.com", "accounts.google.com"):
        raise AppError("Неверный издатель токена Google", 401)
    if not google_sub:
        raise AppError("Токен Google не содержит sub", 401)

    email = (info.get("email") or "").strip()
    name = (info.get("name") or info.get("given_name") or (email.split("@")[0] if email else "")).strip()
    avatar = (info.get("picture") or "").strip()

    user = get_or_create_user(google_id=google_sub, email=email, name=name, avatar=avatar)
    token_data = issue_api_token(int(user["id"]), auth_provider="google", device_name=device_name)
    return jsonify(
        {
            **token_data,
            "user": {
                "db_user_id": int(user["id"]),
                "google_id": google_sub,
                "email": email,
                "name": user.get("name") or name,
                "avatar": user.get("avatar") or avatar,
            },
        }
    )


@auth_bp.route("/api/mobile/auth/me", methods=["GET"])
@api_route
def mobile_auth_me():
    """Return current authenticated account for a Bearer token (or cookie session)."""
    db_user_id = session.get("db_user_id")
    if not db_user_id:
        raise AppError("Требуется авторизация (Authorization: Bearer smx_...)", 401)

    conn = get_connection()
    u = conn.execute(
        "SELECT id, shikimori_id, google_id, anilist_id, mal_id, email, name, avatar FROM users WHERE id = ?",
        (int(db_user_id),),
    ).fetchone()
    return jsonify(
        {
            "authenticated": True,
            "auth_provider": session.get("auth_provider") or ("google" if is_google_session() else "shikimori"),
            "user": {
                "db_user_id": int(db_user_id),
                "shikimori_id": u["shikimori_id"] if u else session.get("user_id"),
                "google_id": u["google_id"] if u else session.get("google_id"),
                "anilist_id": u["anilist_id"] if u else None,
                "mal_id": u["mal_id"] if u else None,
                "email": (u["email"] or "") if u else "",
                "name": (u["name"] or "") if u else "",
                "avatar": (u["avatar"] or "") if u else "",
            },
        }
    )


@auth_bp.route("/api/mobile/auth/logout", methods=["POST"])
@api_route
def mobile_auth_logout():
    """Revoke the Bearer token sent in Authorization header."""
    auth_header = (request.headers.get("Authorization") or "").strip()
    revoked = False
    if auth_header.startswith("Bearer "):
        revoked = revoke_bearer_token(auth_header[7:].strip())
    return jsonify({"success": True, "revoked": revoked})
