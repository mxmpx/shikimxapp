import logging
import os
import secrets
from urllib.parse import urlencode, urlparse

import requests
from flask import Blueprint, current_app, jsonify, redirect, request, session

from errors import AppError, api_route
from routes.auth import GOOGLE_AUTH_URL, _get_google_oauth_config, _store_oauth_state
from services.google_workspace_service import (
    CALENDAR_EVENTS_SCOPE,
    DRIVE_APPDATA_SCOPE,
    add_episode_to_google_calendar,
    backup_to_google_drive,
    disconnect_google_integration,
    get_google_integration_status,
    restore_from_google_drive,
)

logger = logging.getLogger("shikimxapp.google_integrations")
google_integrations_bp = Blueprint("google_integrations", __name__)


def _require_db_user_id() -> int:
    db_user_id = session.get("db_user_id")
    if not db_user_id:
        raise AppError("Войдите в аккаунт, чтобы использовать интеграции Google", 401)
    return int(db_user_id)


def _safe_next_url(raw: str) -> str:
    val = (raw or "").strip()
    if val.startswith("/") and not val.startswith("//"):
        return val
    return "/"


@google_integrations_bp.route("/api/google/integrations/status", methods=["GET"])
@api_route
def google_integrations_status():
    db_user_id = session.get("db_user_id")
    return jsonify(get_google_integration_status(int(db_user_id) if db_user_id else None))


@google_integrations_bp.route("/auth/google/connect", methods=["GET"])
def google_connect():
    """Initiate incremental Google OAuth for Drive appDataFolder and/or Calendar events."""
    db_user_id = session.get("db_user_id")
    if not db_user_id:
        return redirect("/login/google")

    google_client_id, google_client_secret, google_redirect_uri = _get_google_oauth_config()
    if not google_client_id or not google_client_secret:
        raise AppError("Google OAuth не настроен на сервере", 503)

    raw_scope = (request.args.get("scope") or "all").strip().lower()
    scope_key = raw_scope if raw_scope in ("drive", "calendar", "all") else "all"
    next_url = _safe_next_url(request.args.get("next") or "/")

    configured_redirect = (os.getenv("GOOGLE_REDIRECT_URI") or "").strip()
    if configured_redirect and not current_app.config.get("TESTING"):
        redirect_parsed = urlparse(configured_redirect)
        if (
            redirect_parsed.scheme in ("http", "https")
            and redirect_parsed.netloc
            and request.host != redirect_parsed.netloc
        ):
            qs = urlencode({"scope": scope_key, "next": next_url})
            target = f"{redirect_parsed.scheme}://{redirect_parsed.netloc}/auth/google/connect?{qs}"
            return redirect(target)

    scopes = ["openid", "email", "profile"]
    if scope_key in ("drive", "all"):
        scopes.append(DRIVE_APPDATA_SCOPE)
    if scope_key in ("calendar", "all"):
        scopes.append(CALENDAR_EVENTS_SCOPE)

    state = f"connect_{secrets.token_urlsafe(28)}"
    session["google_oauth_state"] = state
    session["google_connect_next"] = next_url
    session["google_connect_scopes"] = " ".join(scopes)
    _store_oauth_state(state)

    params = {
        "client_id": google_client_id,
        "redirect_uri": google_redirect_uri,
        "response_type": "code",
        "scope": " ".join(scopes),
        "state": state,
        "access_type": "offline",
        "prompt": "consent",
        "include_granted_scopes": "true",
    }
    req = requests.Request("GET", GOOGLE_AUTH_URL, params=params).prepare()
    logger.info("Redirecting user %s to Google incremental OAuth (scope=%s)", db_user_id, scope_key)
    return redirect(req.url)


@google_integrations_bp.route("/api/google/drive/backup", methods=["POST"])
@api_route
def google_drive_backup():
    db_user_id = _require_db_user_id()
    res = backup_to_google_drive(db_user_id)
    if res.get("needs_connect"):
        return jsonify({"needs_connect": True, "connect_url": "/auth/google/connect?scope=drive&next=/settings"}), 200
    return jsonify(res)


@google_integrations_bp.route("/api/google/drive/restore", methods=["POST"])
@api_route
def google_drive_restore():
    db_user_id = _require_db_user_id()
    res = restore_from_google_drive(db_user_id)
    if res.get("needs_connect"):
        return jsonify({"needs_connect": True, "connect_url": "/auth/google/connect?scope=drive&next=/settings"}), 200
    return jsonify(res)


@google_integrations_bp.route("/api/google/drive/disconnect", methods=["POST"])
@api_route
def google_drive_disconnect():
    db_user_id = _require_db_user_id()
    disconnect_google_integration(db_user_id)
    return jsonify({"success": True})


@google_integrations_bp.route("/api/google/calendar/add_episode", methods=["POST"])
@api_route
def google_calendar_add_episode():
    db_user_id = _require_db_user_id()
    body = request.get_json(silent=True) or {}
    anime_id = int(body.get("anime_id") or 0)
    title = str(body.get("title") or "").strip()
    next_episode_at = str(body.get("next_episode_at") or "").strip()
    episode = body.get("episode")
    recurring_weekly = bool(body.get("recurring_weekly", False))
    if not anime_id or not title:
        raise AppError("Укажите anime_id и название аниме", 400)

    res = add_episode_to_google_calendar(
        db_user_id=db_user_id,
        anime_id=anime_id,
        title=title,
        next_episode_at=next_episode_at,
        episode=int(episode) if episode else None,
        recurring_weekly=recurring_weekly,
    )
    if res.get("needs_connect"):
        next_path = f"/animes/{anime_id}"
        return jsonify(
            {
                "needs_connect": True,
                "connect_url": f"/auth/google/connect?scope=calendar&next={next_path}",
            }
        ), 200
    return jsonify(res)
