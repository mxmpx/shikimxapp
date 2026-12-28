import os
import logging
from flask import Blueprint, session, send_from_directory, jsonify, current_app
from utils import SHIKIMORI_BASE, get_auth_headers, fetch_with_retry, fix_image_url
from services.tiered_cache import TieredCache
from services.local_account_service import get_google_db_user_id, get_local_user_profile
from services.external_providers_service import (
    get_external_db_user_id,
    get_external_provider,
    get_external_user_profile,
)

logger = logging.getLogger("shikimxapp.profile")
profile_bp = Blueprint('profile', __name__)

_profile_tiered_cache = TieredCache(name="profile", memory_ttl=1800, max_workers=2)


def get_fast_user_profile(user_id, headers):
    """Retrieve profile instantly from TieredCache with background SWR revalidation."""
    if not user_id or not headers:
        return None

    url = f"{SHIKIMORI_BASE}/api/users/{user_id}"

    def fetch_fn():
        return fetch_with_retry(url, headers)

    return _profile_tiered_cache.get_or_fetch(
        url,
        fetch_fn=fetch_fn,
        ttl=86400,
        background_refresh=True
    )


@profile_bp.route("/api/profile", methods=["GET"])
def api_profile():
    google_uid = get_google_db_user_id()
    if google_uid:
        local_profile = get_local_user_profile(google_uid)
        if local_profile:
            return jsonify(local_profile)
        return jsonify({"authenticated": False, "nickname": None}), 200

    ext_provider = get_external_provider()
    ext_uid = get_external_db_user_id()
    if ext_provider and ext_uid:
        ext_profile = get_external_user_profile(ext_uid, ext_provider)
        if ext_profile:
            return jsonify(ext_profile)
        return jsonify({"authenticated": False, "nickname": None}), 200

    user_id = session.get("user_id")
    headers = get_auth_headers()
    if not user_id or not headers:
        return jsonify({"authenticated": False, "nickname": None}), 200

    profile = get_fast_user_profile(user_id, headers)
    if not profile:
        # Fallback to locally cached user record in SQLite so a brief Shikimori
        # API hiccup never makes the user look logged out.
        try:
            from database import get_user_by_shikimori_id
            db_user = get_user_by_shikimori_id(user_id)
            if db_user:
                return jsonify({
                    "authenticated": True,
                    "auth_provider": "shikimori",
                    "id": user_id,
                    "nickname": db_user.get("name") or f"User #{user_id}",
                    "avatar": fix_image_url(db_user.get("avatar") or "") if db_user.get("avatar") else "",
                    "stats": None,
                })
        except Exception:
            pass
        return jsonify({"error": "Profile temporarily unavailable"}), 502

    avatar = profile.get("avatar")
    if not avatar and isinstance(profile.get("image"), dict):
        avatar = profile["image"].get("x160") or profile["image"].get("x80") or profile["image"].get("original")

    return jsonify({
        "authenticated": True,
        "auth_provider": "shikimori",
        "id": profile.get("id"),
        "nickname": profile.get("nickname"),
        "avatar": fix_image_url(avatar) if avatar else "",
        "stats": profile.get("stats"),
    })


@profile_bp.route("/animes/<int:anime_id>", methods=["GET"])
@profile_bp.route("/mangas/<int:manga_id>", methods=["GET"])
@profile_bp.route("/characters/<int:character_id>", methods=["GET"])
@profile_bp.route("/people/<int:person_id>", methods=["GET"])
@profile_bp.route("/users/<int:user_id>", methods=["GET"])
@profile_bp.route("/clubs/<int:club_id>", methods=["GET"])
@profile_bp.route("/topics/<int:topic_id>", methods=["GET"])
@profile_bp.route("/calendar", methods=["GET"])
@profile_bp.route("/catalog", methods=["GET"])
@profile_bp.route("/explore", methods=["GET"])
@profile_bp.route("/rates", methods=["GET"])
@profile_bp.route("/favourites", methods=["GET"])
@profile_bp.route("/friends", methods=["GET"])
@profile_bp.route("/history", methods=["GET"])
@profile_bp.route("/news", methods=["GET"])
@profile_bp.route("/forum", methods=["GET"])
@profile_bp.route("/clubs", methods=["GET"])
@profile_bp.route("/collections", methods=["GET"])
@profile_bp.route("/critiques", methods=["GET"])
@profile_bp.route("/articles", methods=["GET"])
@profile_bp.route("/users", methods=["GET"])
@profile_bp.route("/top100", methods=["GET"])
@profile_bp.route("/recommendations", methods=["GET"])
@profile_bp.route("/ranobe", methods=["GET"])
@profile_bp.route("/manga", methods=["GET"])
@profile_bp.route("/settings", methods=["GET"])
@profile_bp.route("/status", methods=["GET"])
@profile_bp.route("/", methods=["GET"])
def index(
    anime_id=None,
    manga_id=None,
    character_id=None,
    person_id=None,
    user_id=None,
    club_id=None,
    topic_id=None,
):
    dist_dir = os.path.join(current_app.root_path, "static", "dist")
    dist_index = os.path.join(dist_dir, "index.html")
    if os.path.exists(dist_index):
        return send_from_directory(dist_dir, "index.html")

    return (
        "<!DOCTYPE html><html lang='ru'><head><meta charset='utf-8'><title>Shiki MX App</title></head>"
        "<body style='font-family:system-ui,sans-serif;background:#0d0d12;color:#f3f4f6;padding:2rem;text-align:center;'>"
        "<h2>Frontend bundle missing</h2>"
        "<p>Пожалуйста, соберите фронтенд командой: <code>npm --prefix frontend run build</code></p>"
        "</body></html>",
        503,
        {"Content-Type": "text/html; charset=utf-8"}
    )
