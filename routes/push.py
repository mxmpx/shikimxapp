import logging
import os
from flask import Blueprint, jsonify, request, session
from errors import AppError, api_route
from services.fcm_service import (
    check_and_push_new_episodes,
    delete_user_fcm_token,
    get_fcm_public_config,
    get_user_fcm_tokens,
    save_user_fcm_token,
    send_push_to_user,
)

logger = logging.getLogger("shikimxapp.push")
push_bp = Blueprint("push", __name__)


def _require_db_user_id() -> int:
    db_user_id = session.get("db_user_id")
    if not db_user_id:
        raise AppError("Войдите в аккаунт, чтобы настроить push-уведомления", 401)
    return int(db_user_id)


@push_bp.route("/api/push/config", methods=["GET"])
@api_route
def push_config():
    """Return public Firebase Web config and current user's subscription state."""
    cfg = get_fcm_public_config()
    db_user_id = session.get("db_user_id")
    tokens_count = len(get_user_fcm_tokens(int(db_user_id))) if db_user_id else 0
    return jsonify(
        {
            **cfg,
            "authenticated": bool(db_user_id),
            "subscribed": tokens_count > 0,
            "devices_count": tokens_count,
        }
    )


@push_bp.route("/api/push/subscribe", methods=["POST"])
@api_route
def push_subscribe():
    """Save a browser FCM registration token for the authenticated user."""
    db_user_id = _require_db_user_id()
    body = request.get_json(silent=True) or {}
    token = str(body.get("token") or "").strip()
    if not token or len(token) < 20 or len(token) > 4096:
        raise AppError("Некорректный FCM-токен устройства", 400)

    save_user_fcm_token(db_user_id, token, request.headers.get("User-Agent", ""))
    tokens_count = len(get_user_fcm_tokens(db_user_id))
    logger.info("FCM push token subscribed for user %s (devices=%d)", db_user_id, tokens_count)
    return jsonify({"success": True, "subscribed": True, "devices_count": tokens_count})


@push_bp.route("/api/push/unsubscribe", methods=["POST"])
@api_route
def push_unsubscribe():
    """Remove an FCM registration token (or all tokens for this user)."""
    db_user_id = _require_db_user_id()
    body = request.get_json(silent=True) or {}
    token = str(body.get("token") or "").strip()
    removed = delete_user_fcm_token(db_user_id, token)
    tokens_count = len(get_user_fcm_tokens(db_user_id))
    return jsonify(
        {
            "success": True,
            "removed": removed,
            "subscribed": tokens_count > 0,
            "devices_count": tokens_count,
        }
    )


@push_bp.route("/api/push/test", methods=["POST"])
@api_route
def push_test():
    """Send a test push notification to all registered devices of the current user."""
    db_user_id = _require_db_user_id()
    res = send_push_to_user(
        db_user_id,
        title="Shiki MX — Push работают!",
        body="Вы будете получать уведомления о выходе новых серий из списка «Смотрю».",
        url="/#calendar",
    )
    if res["sent"] == 0:
        raise AppError(res["error"] or "Не удалось отправить тестовое уведомление", 502)
    return jsonify({"success": True, **res})


@push_bp.route("/api/push/check", methods=["POST"])
@api_route
def push_check():
    """Trigger a new-episode push check (for cron or authenticated admin/user)."""
    cron_secret = (os.getenv("FCM_CRON_SECRET") or "").strip()
    provided = (request.headers.get("X-Cron-Secret") or "").strip()
    if cron_secret and provided == cron_secret:
        return jsonify({"success": True, **check_and_push_new_episodes()})
    _require_db_user_id()
    return jsonify({"success": True, **check_and_push_new_episodes()})
