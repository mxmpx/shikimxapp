import json
import logging
import re
from urllib.parse import urlparse
from flask import Blueprint, jsonify, request, session
from database import (
    get_or_create_user, get_user_by_shikimori_id, get_user_settings,
    set_user_settings, get_user_setting, set_user_setting
)

logger = logging.getLogger("shikimxapp.settings")
settings_bp = Blueprint('settings', __name__)

DEFAULT_SETTINGS = {
    "background": {
        "mode": "color",  # color — свой цвет | image — своё фото
        "color": "",
        "image": "",
        "image_dim": 45,
    },
    "appearance": {
        "accent": "indigo",
        "card_density": "comfortable",
        "reduced_motion": False,
    },
    "player": {
        "auto_next": True,
        "auto_mark_watched": True,
        "auto_skip_opening": False,
        "auto_skip_ending": False,
        "preferred_quality": "",
        "default_speed": 1.0,
        "default_volume": 0.9,
    },
    "interface": {
        "start_tab": "profile",
        "episode_alerts": True,
        "show_continue_watching": True,
    },
    "section_visibility": {},
    "language": "ru",
}


ALLOWED_SETTINGS_KEYS = set(DEFAULT_SETTINGS.keys()) | {"sidebar", "video_player"}
ALLOWED_ACCENTS = {"indigo", "violet", "sky", "emerald", "amber", "rose"}
ALLOWED_CARD_DENSITIES = {"compact", "comfortable", "large"}
ALLOWED_START_TABS = {"profile", "catalog-anime", "rates", "calendar", "top100"}
ALLOWED_QUALITIES = {"", "1080p", "720p", "480p", "360p"}
ALLOWED_SPEEDS = {0.5, 0.75, 1.0, 1.25, 1.5, 2.0}
MAX_AUTH_SETTING_VAL_BYTES = 16384
MAX_GUEST_SETTING_VAL_BYTES = 512
MAX_AUTH_CONTINUE_WATCHING = 30
MAX_GUEST_CONTINUE_WATCHING = 5
_SAFE_COLOR_RE = re.compile(r'^(?:#[0-9a-fA-F]{3,8}|rgba?\(\s*\d{1,3}\s*,\s*\d{1,3}\s*,\s*\d{1,3}(?:\s*,\s*(?:0|1|0?\.\d+))?\s*\))?$')


def _sanitize_background_setting(value):
    """Validate and normalize background setting to prevent CSS injection."""
    if not isinstance(value, dict):
        return dict(DEFAULT_SETTINGS["background"])
    mode = value.get("mode", "color")
    if mode not in ("color", "image"):
        mode = "color"

    raw_color = value.get("color", "")
    color = raw_color.strip() if isinstance(raw_color, str) else ""
    if not _SAFE_COLOR_RE.match(color):
        color = ""

    raw_image = value.get("image", "")
    image = ""
    if isinstance(raw_image, str):
        candidate = raw_image.strip()
        if candidate and len(candidate) <= 1024 and not any(c in candidate for c in ('"', "'", "(", ")", ";", "\\", "\n", "\r")):
            parsed = urlparse(candidate)
            if parsed.scheme in ("http", "https") and parsed.netloc:
                image = candidate

    raw_dim = value.get("image_dim", 45)
    try:
        image_dim = max(0, min(85, int(raw_dim)))
    except (ValueError, TypeError):
        image_dim = 45

    return {"mode": mode, "color": color, "image": image, "image_dim": image_dim}


def _sanitize_appearance_setting(value):
    """Validate and normalize appearance preferences."""
    if not isinstance(value, dict):
        return dict(DEFAULT_SETTINGS["appearance"])
    accent = value.get("accent", "indigo")
    if not isinstance(accent, str) or accent not in ALLOWED_ACCENTS:
        accent = "indigo"
    card_density = value.get("card_density", "comfortable")
    if not isinstance(card_density, str) or card_density not in ALLOWED_CARD_DENSITIES:
        card_density = "comfortable"
    reduced_motion = bool(value.get("reduced_motion", False))
    return {
        "accent": accent,
        "card_density": card_density,
        "reduced_motion": reduced_motion,
    }


def _sanitize_player_setting(value):
    """Validate and normalize ShikiPlayer preferences."""
    if not isinstance(value, dict):
        return dict(DEFAULT_SETTINGS["player"])
    raw_quality = value.get("preferred_quality", "")
    preferred_quality = raw_quality if isinstance(raw_quality, str) and raw_quality in ALLOWED_QUALITIES else ""
    try:
        raw_speed = float(value.get("default_speed", 1.0))
        default_speed = raw_speed if raw_speed in ALLOWED_SPEEDS else 1.0
    except (ValueError, TypeError):
        default_speed = 1.0
    try:
        default_volume = round(max(0.0, min(1.0, float(value.get("default_volume", 0.9)))), 2)
    except (ValueError, TypeError):
        default_volume = 0.9
    return {
        "auto_next": bool(value.get("auto_next", True)),
        "auto_mark_watched": bool(value.get("auto_mark_watched", True)),
        "auto_skip_opening": bool(value.get("auto_skip_opening", False)),
        "auto_skip_ending": bool(value.get("auto_skip_ending", False)),
        "preferred_quality": preferred_quality,
        "default_speed": default_speed,
        "default_volume": default_volume,
    }


def _sanitize_interface_setting(value):
    """Validate and normalize UI & notifications preferences."""
    if not isinstance(value, dict):
        return dict(DEFAULT_SETTINGS["interface"])
    start_tab = value.get("start_tab", "profile")
    if not isinstance(start_tab, str) or start_tab not in ALLOWED_START_TABS:
        start_tab = "profile"
    return {
        "start_tab": start_tab,
        "episode_alerts": bool(value.get("episode_alerts", True)),
        "show_continue_watching": bool(value.get("show_continue_watching", True)),
    }


def _validate_setting_entry(key, value, max_bytes):
    """Validate a setting key and serialized size; return (ok, normalized_value)."""
    if key not in ALLOWED_SETTINGS_KEYS:
        return False, None
    if key == "background":
        value = _sanitize_background_setting(value)
    elif key == "appearance":
        value = _sanitize_appearance_setting(value)
    elif key == "player":
        value = _sanitize_player_setting(value)
    elif key == "interface":
        value = _sanitize_interface_setting(value)
    try:
        serialized = json.dumps(value)
    except (TypeError, ValueError):
        return False, None
    if len(serialized.encode("utf-8")) > max_bytes:
        return False, None
    return True, value


def _normalize_continue_watching_item(item):
    """Normalize and bound a single continue_watching item."""
    if not isinstance(item, dict):
        return None
    anime_id = item.get("id") or item.get("anime_id")
    if not anime_id:
        return None
    try:
        norm_id = int(anime_id)
    except (ValueError, TypeError):
        return None
    if norm_id <= 0:
        return None

    title = str(item.get("title") or item.get("name") or "")[:160]
    image = str(item.get("image") or "")[:512]
    try:
        episode = max(1, int(item.get("episode") or item.get("ep") or 1))
    except (ValueError, TypeError):
        episode = 1
    try:
        total_episodes = max(0, int(item.get("total_episodes") or 0))
    except (ValueError, TypeError):
        total_episodes = 0

    normalized = {
        "id": norm_id,
        "title": title,
        "image": image,
        "episode": episode,
        "total_episodes": total_episodes,
        "translation": str(item.get("translation") or "")[:120],
        "updated_at": str(item.get("updated_at") or "")[:40],
    }
    for num_key in ("time", "duration"):
        if item.get(num_key) is not None:
            try:
                normalized[num_key] = max(0, int(item[num_key]))
            except (ValueError, TypeError):
                pass
    return normalized


def _get_current_user_id(create=False):
    """Get the current logged-in user's internal database ID from session.

    Read-only by default: GET requests must never insert rows as a side effect.
    """
    from services.local_account_service import get_google_db_user_id
    from services.external_providers_service import get_external_db_user_id

    google_uid = get_google_db_user_id()
    if google_uid:
        return google_uid

    ext_uid = get_external_db_user_id()
    if ext_uid:
        return ext_uid

    shikimori_id = session.get("user_id")

    if shikimori_id:
        if create:
            user = get_or_create_user(shikimori_id=shikimori_id)
        else:
            user = get_user_by_shikimori_id(shikimori_id)
        return user["id"] if user else None
    return None


@settings_bp.route("/api/settings", methods=["GET"])
def get_settings():
    """Get settings for the current user, or defaults if not logged in."""
    user_id = _get_current_user_id()

    if user_id:
        # Load from database
        db_settings = get_user_settings(user_id)
        # Merge with defaults (db settings override defaults)
        merged = dict(DEFAULT_SETTINGS)
        merged.update(db_settings)
        logger.debug("Settings loaded from DB for user_id=%s", user_id)
        return jsonify(merged)
    else:
        guest_settings = dict(DEFAULT_SETTINGS)
        for k in DEFAULT_SETTINGS:
            if f"setting_{k}" in session:
                guest_settings[k] = session[f"setting_{k}"]
        return jsonify(guest_settings)


@settings_bp.route("/api/settings", methods=["POST"])
def save_settings():
    """Save settings for the current user."""
    data = request.get_json(silent=True)
    if not data or not isinstance(data, dict):
        return jsonify({"error": "Некорректные данные"}), 400

    user_id = _get_current_user_id(create=True)
    max_bytes = MAX_AUTH_SETTING_VAL_BYTES if user_id else MAX_GUEST_SETTING_VAL_BYTES
    filtered = {}
    for k, v in data.items():
        ok, normalized = _validate_setting_entry(k, v, max_bytes)
        if ok:
            filtered[k] = normalized

    if not filtered:
        return jsonify({"error": "Нет допустимых настроек для сохранения"}), 400

    if user_id:
        set_user_settings(user_id, filtered)
        logger.info("Settings saved in DB for user_id=%s: %s", user_id, list(filtered.keys()))
    else:
        for k, v in filtered.items():
            session[f"setting_{k}"] = v

    return jsonify({"success": True, "settings": filtered})


@settings_bp.route("/api/settings/<key>", methods=["GET"])
def get_setting(key):
    """Get a single setting for the current user."""
    if key not in ALLOWED_SETTINGS_KEYS:
        return jsonify({"error": "Недопустимый ключ настройки"}), 400
    user_id = _get_current_user_id()

    if user_id:
        value = get_user_setting(user_id, key)
        if value is None and key in DEFAULT_SETTINGS:
            value = DEFAULT_SETTINGS[key]
        return jsonify({key: value, "value": value})
    else:
        value = session.get(f"setting_{key}", DEFAULT_SETTINGS.get(key))
        return jsonify({key: value, "value": value})


@settings_bp.route("/api/settings/<key>", methods=["POST"])
def save_setting(key):
    """Save a single setting for the current user."""
    if key not in ALLOWED_SETTINGS_KEYS:
        return jsonify({"error": "Недопустимый ключ настройки"}), 400

    data = request.get_json(silent=True)
    if data is None:
        return jsonify({"error": "Некорректные данные"}), 400

    val = data.get("value", data) if isinstance(data, dict) else data
    user_id = _get_current_user_id(create=True)
    max_bytes = MAX_AUTH_SETTING_VAL_BYTES if user_id else MAX_GUEST_SETTING_VAL_BYTES
    ok, normalized = _validate_setting_entry(key, val, max_bytes)
    if not ok:
        return jsonify({"error": "Некорректное значение настройки"}), 400

    if user_id:
        set_user_setting(user_id, key, normalized)
        logger.info("Setting '%s' saved in DB for user_id=%s", key, user_id)
    else:
        session[f"setting_{key}"] = normalized

    return jsonify({"success": True, "key": key, "value": normalized})


# ==================== CONTINUE WATCHING DB API ====================

@settings_bp.route("/api/continue_watching", methods=["GET"])
def get_continue_watching():
    """Get continue watching list for the current user from database or guest session."""
    user_id = _get_current_user_id()
    if user_id:
        data = get_user_setting(user_id, "continue_watching", [])
    else:
        data = session.get("continue_watching", [])

    if not isinstance(data, list):
        data = []
    return jsonify(data)


@settings_bp.route("/api/continue_watching", methods=["POST"])
def save_continue_watching():
    """Save or update continue watching list for the current user in database or session."""
    user_id = _get_current_user_id(create=True)
    req_data = request.get_json(silent=True)
    if not req_data:
        return jsonify({"error": "Некорректные данные"}), 400

    if user_id:
        current_list = get_user_setting(user_id, "continue_watching", [])
    else:
        current_list = session.get("continue_watching", [])

    if not isinstance(current_list, list):
        current_list = []

    if isinstance(req_data, list):
        new_list = []
        seen_ids = set()
        for raw_item in req_data:
            norm = _normalize_continue_watching_item(raw_item)
            if norm and norm["id"] not in seen_ids:
                seen_ids.add(norm["id"])
                new_list.append(norm)
                if len(new_list) >= MAX_AUTH_CONTINUE_WATCHING:
                    break
    elif isinstance(req_data, dict):
        norm = _normalize_continue_watching_item(req_data)
        if not norm:
            return jsonify({"error": "Missing or invalid anime id"}), 400
        anime_id = norm["id"]
        current_list = [
            item for item in current_list
            if isinstance(item, dict) and str(item.get("id")) != str(anime_id) and str(item.get("anime_id")) != str(anime_id)
        ]
        current_list.insert(0, norm)
        new_list = current_list[:MAX_AUTH_CONTINUE_WATCHING]
    else:
        return jsonify({"error": "Invalid format"}), 400

    if user_id:
        set_user_settings(user_id, {"continue_watching": new_list})
        logger.info("Saved continue_watching for user_id=%s (%d items)", user_id, len(new_list))
        response_data = new_list
    else:
        # Keep minimal fields and small count in session cookie for guests to prevent overflow
        slim_list = [
            {
                "id": item.get("id"),
                "anime_id": item.get("anime_id") or item.get("id"),
                "title": (item.get("title") or item.get("name") or "")[:40],
                "ep": item.get("ep") or item.get("episode") or 1,
            }
            for item in new_list[:MAX_GUEST_CONTINUE_WATCHING]
        ]
        session["continue_watching"] = slim_list
        session.modified = True
        logger.info("Saved compact continue_watching in session for guest (%d items)", len(slim_list))
        response_data = slim_list

    return jsonify({"success": True, "data": response_data})


@settings_bp.route("/api/continue_watching/<int:anime_id>", methods=["DELETE"])
def delete_continue_watching(anime_id):
    """Remove item from continue watching list in database or session."""
    user_id = _get_current_user_id()
    if user_id:
        current_list = get_user_setting(user_id, "continue_watching", [])
    else:
        current_list = session.get("continue_watching", [])

    if isinstance(current_list, list):
        current_list = [
            item for item in current_list
            if str(item.get("id")) != str(anime_id) and str(item.get("anime_id")) != str(anime_id)
        ]
        if user_id:
            set_user_settings(user_id, {"continue_watching": current_list})
        else:
            session["continue_watching"] = current_list
            session.modified = True

    logger.info("Removed anime_id=%s from continue_watching", anime_id)
    return jsonify({"success": True})
