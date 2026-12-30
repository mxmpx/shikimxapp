import logging
import os
import secrets
from urllib.parse import urlencode, urlparse

import requests
from flask import Blueprint, current_app, jsonify, redirect, request, session

from errors import AppError, api_route
from routes.auth import GOOGLE_AUTH_URL, _get_google_oauth_config, _store_oauth_state
from services.google_cloud_ai_service import (
    fetch_youtube_trailer,
    recommend_anime_with_gemini,
    translate_text_with_gemini,
)
from services.google_workspace_service import (
    CALENDAR_EVENTS_SCOPE,
    DRIVE_APPDATA_SCOPE,
    SHEETS_SCOPE,
    TASKS_SCOPE,
    add_anime_to_google_tasks,
    add_episode_to_google_calendar,
    backup_to_google_drive,
    disconnect_google_integration,
    export_lists_to_google_sheets,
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
    """Initiate incremental Google OAuth for Drive, Calendar, Sheets, and/or Tasks."""
    db_user_id = session.get("db_user_id")
    if not db_user_id:
        return redirect("/login/google")

    google_client_id, google_client_secret, google_redirect_uri = _get_google_oauth_config()
    if not google_client_id or not google_client_secret:
        raise AppError("Google OAuth не настроен на сервере", 503)

    raw_scope = (request.args.get("scope") or "all").strip().lower()
    scope_key = raw_scope if raw_scope in ("drive", "calendar", "sheets", "tasks", "all") else "all"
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
    if scope_key in ("sheets", "all"):
        scopes.append(SHEETS_SCOPE)
    if scope_key in ("tasks", "all"):
        scopes.append(TASKS_SCOPE)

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


@google_integrations_bp.route("/api/google/sheets/export", methods=["POST"])
@api_route
def google_sheets_export():
    db_user_id = _require_db_user_id()
    res = export_lists_to_google_sheets(db_user_id)
    if res.get("needs_connect"):
        return jsonify({"needs_connect": True, "connect_url": "/auth/google/connect?scope=sheets&next=/settings"}), 200
    return jsonify(res)


@google_integrations_bp.route("/api/google/tasks/add", methods=["POST"])
@api_route
def google_tasks_add():
    db_user_id = _require_db_user_id()
    body = request.get_json(silent=True) or {}
    anime_id = int(body.get("anime_id") or 0)
    title = str(body.get("title") or "").strip()
    next_episode_at = str(body.get("next_episode_at") or "").strip()
    episode = body.get("episode")
    if not anime_id or not title:
        raise AppError("Укажите anime_id и название аниме", 400)

    res = add_anime_to_google_tasks(
        db_user_id=db_user_id,
        anime_id=anime_id,
        title=title,
        next_episode_at=next_episode_at,
        episode=int(episode) if episode else None,
    )
    if res.get("needs_connect"):
        return jsonify(
            {
                "needs_connect": True,
                "connect_url": f"/auth/google/connect?scope=tasks&next=/animes/{anime_id}",
            }
        ), 200
    return jsonify(res)


@google_integrations_bp.route("/api/anime/<int:anime_id>/youtube_trailer", methods=["GET"])
@api_route
def anime_youtube_trailer(anime_id: int):
    if anime_id <= 0:
        raise AppError("Некорректный ID аниме", 400)
    title = (request.args.get("title") or "").strip()[:140]
    original_name = (request.args.get("name") or "").strip()[:140]
    return jsonify(fetch_youtube_trailer(anime_id, title, original_name))


@google_integrations_bp.route("/api/ai/translate", methods=["POST"])
@api_route
def ai_translate():
    body = request.get_json(silent=True) or {}
    text = str(body.get("text") or "").strip()
    target_lang = str(body.get("target_lang") or "ru").strip()[:10] or "ru"
    return jsonify(translate_text_with_gemini(text, target_lang=target_lang))


@google_integrations_bp.route("/api/ai/recommend", methods=["POST"])
@api_route
def ai_recommend():
    body = request.get_json(silent=True) or {}
    prompt = str(body.get("prompt") or "").strip()
    limit = int(body.get("limit") or 6)
    favorite_titles = body.get("favorites") if isinstance(body.get("favorites"), list) else []

    db_user_id = session.get("db_user_id")
    if db_user_id and not favorite_titles:
        try:
            from database import get_connection
            conn = get_connection()
            rows = conn.execute(
                """
                SELECT COALESCE(t.russian, t.name) AS title
                FROM local_user_rates r
                JOIN anime_ru_titles t ON t.mal_id = r.target_id
                WHERE r.user_id = ? AND r.target_type = 'Anime' AND r.score >= 8
                ORDER BY r.score DESC, r.updated_at DESC
                LIMIT 10
                """,
                (int(db_user_id),),
            ).fetchall()
            favorite_titles = [r["title"] for r in rows if r["title"]]
        except Exception:
            pass

    recs = recommend_anime_with_gemini(prompt, favorite_titles=favorite_titles, limit=limit)

    # Resolve each recommendation to a clickable Shikimori/local catalog card
    from services.api_client import fetch_cached_api
    resolved = []
    seen_ids = set()
    for rec in recs:
        card = None
        for q in (rec["title_en"], rec["title_ru"]):
            if not q:
                continue
            try:
                res = fetch_cached_api(
                    "animes",
                    params={"search": q, "limit": 3, "order": "popularity"},
                    cache_ttl=3600,
                )
                if isinstance(res, list) and res:
                    cand = res[0]
                    cid = int(cand.get("id") or 0)
                    if cid and cid not in seen_ids:
                        img = ((cand.get("image") or {}).get("original") or "") if isinstance(cand.get("image"), dict) else str(cand.get("image") or "")
                        if img and img.startswith("/"):
                            img = f"https://shikimori.io{img}"
                        card = {
                            "id": cid,
                            "name": cand.get("name") or rec["title_en"],
                            "russian": cand.get("russian") or rec["title_ru"],
                            "image": img,
                            "score": cand.get("score") or "",
                            "kind": cand.get("kind") or "",
                            "episodes": cand.get("episodes") or 0,
                            "status": cand.get("status") or "",
                        }
                        seen_ids.add(cid)
                        break
            except Exception:
                continue
        resolved.append({
            **rec,
            "anime": card,
        })

    return jsonify({"recommendations": resolved, "count": len(resolved)})
