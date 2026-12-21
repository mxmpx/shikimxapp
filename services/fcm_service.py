"""Firebase Cloud Messaging (FCM) HTTP v1 Web Push service.

Supports:
- Public Firebase Web config + VAPID key exposure for browser push subscription
- Persisting / removing per-user FCM device tokens in SQLite (`fcm_tokens`)
- Sending real Web Push notifications via FCM HTTP v1 API using a Service Account JSON
  (signed with RS256 via `cryptography`, zero extra third-party SDKs required)
- Checking ongoing anime in subscribed users' "Смотрю" lists and pushing new-episode alerts
"""

from __future__ import annotations

import base64
import json
import logging
import os
import threading
import time
from datetime import datetime, timezone
from typing import Any, Dict, List, Optional, Tuple

import requests

from database import get_connection
from utils import APP_NAME

logger = logging.getLogger("shikimxapp.fcm")

GOOGLE_TOKEN_URI = "https://oauth2.googleapis.com/token"
FCM_SCOPE = "https://www.googleapis.com/auth/firebase.messaging"

_token_lock = threading.Lock()
_cached_access_token: Tuple[str, float] = ("", 0.0)


def _b64url(data: bytes) -> str:
    return base64.urlsafe_b64encode(data).rstrip(b"=").decode("ascii")


def _now_iso() -> str:
    return datetime.now(timezone.utc).isoformat()


def get_firebase_web_config() -> Dict[str, str]:
    return {
        "apiKey": (os.getenv("FIREBASE_API_KEY") or "").strip(),
        "authDomain": (os.getenv("FIREBASE_AUTH_DOMAIN") or "").strip(),
        "projectId": (os.getenv("FIREBASE_PROJECT_ID") or "").strip(),
        "storageBucket": (os.getenv("FIREBASE_STORAGE_BUCKET") or "").strip(),
        "messagingSenderId": (os.getenv("FIREBASE_MESSAGING_SENDER_ID") or "").strip(),
        "appId": (os.getenv("FIREBASE_APP_ID") or "").strip(),
    }


def get_firebase_vapid_key() -> str:
    return (os.getenv("FIREBASE_VAPID_KEY") or "").strip()


def _load_service_account() -> Optional[Dict[str, Any]]:
    raw_json = (os.getenv("FIREBASE_SERVICE_ACCOUNT_JSON") or "").strip()
    if raw_json:
        try:
            data = json.loads(raw_json)
            if isinstance(data, dict) and data.get("private_key") and data.get("client_email"):
                return data
        except Exception as exc:
            logger.warning("Invalid FIREBASE_SERVICE_ACCOUNT_JSON: %s", exc)

    sa_path = (os.getenv("FIREBASE_SERVICE_ACCOUNT_PATH") or "").strip()
    if not sa_path:
        default_path = os.path.join(
            os.path.dirname(os.path.dirname(os.path.abspath(__file__))),
            "firebase-service-account.json",
        )
        if os.path.isfile(default_path):
            sa_path = default_path

    if sa_path and os.path.isfile(sa_path):
        try:
            with open(sa_path, "r", encoding="utf-8") as fh:
                data = json.load(fh)
            if isinstance(data, dict) and data.get("private_key") and data.get("client_email"):
                return data
        except Exception as exc:
            logger.warning("Failed to read Firebase service account file %s: %s", sa_path, exc)

    return None


def is_fcm_web_configured() -> bool:
    cfg = get_firebase_web_config()
    return bool(
        cfg["apiKey"]
        and cfg["projectId"]
        and cfg["messagingSenderId"]
        and cfg["appId"]
        and get_firebase_vapid_key()
    )


def is_fcm_sender_configured() -> bool:
    sa = _load_service_account()
    if not sa:
        return False
    project_id = get_firebase_web_config().get("projectId") or sa.get("project_id") or ""
    return bool(project_id)


def get_fcm_public_config() -> Dict[str, Any]:
    cfg = get_firebase_web_config()
    vapid_key = get_firebase_vapid_key()
    web_ready = is_fcm_web_configured()
    return {
        "enabled": web_ready,
        "sender_ready": is_fcm_sender_configured(),
        "config": cfg if web_ready else None,
        "vapid_key": vapid_key if web_ready else "",
    }


def _sign_rs256_jwt(payload: Dict[str, Any], private_key_pem: str) -> str:
    from cryptography.hazmat.primitives import hashes, serialization
    from cryptography.hazmat.primitives.asymmetric import padding

    header = {"alg": "RS256", "typ": "JWT"}
    signing_input = (
        f"{_b64url(json.dumps(header, separators=(',', ':')).encode('utf-8'))}."
        f"{_b64url(json.dumps(payload, separators=(',', ':')).encode('utf-8'))}"
    ).encode("ascii")

    private_key = serialization.load_pem_private_key(
        private_key_pem.encode("utf-8"),
        password=None,
    )
    signature = private_key.sign(signing_input, padding.PKCS1v15(), hashes.SHA256())
    return f"{signing_input.decode('ascii')}.{_b64url(signature)}"


def _get_fcm_access_token() -> Tuple[Optional[str], Optional[str]]:
    """Return (bearer_token, project_id) for FCM HTTP v1 API."""
    global _cached_access_token
    sa = _load_service_account()
    if not sa:
        return None, None
    project_id = get_firebase_web_config().get("projectId") or str(sa.get("project_id") or "").strip()
    if not project_id:
        return None, None

    now = time.time()
    with _token_lock:
        if _cached_access_token[0] and now < _cached_access_token[1]:
            return _cached_access_token[0], project_id

    token_uri = str(sa.get("token_uri") or GOOGLE_TOKEN_URI)
    assertion = _sign_rs256_jwt(
        {
            "iss": sa["client_email"],
            "scope": FCM_SCOPE,
            "aud": token_uri,
            "iat": int(now),
            "exp": int(now) + 3600,
        },
        sa["private_key"],
    )

    resp = requests.post(
        token_uri,
        data={
            "grant_type": "urn:ietf:params:oauth:grant-type:jwt-bearer",
            "assertion": assertion,
        },
        timeout=10,
    )
    if resp.status_code != 200:
        logger.error("FCM OAuth token exchange failed (%s): %s", resp.status_code, resp.text[:200])
        return None, project_id

    data = resp.json() or {}
    access_token = str(data.get("access_token") or "").strip()
    expires_in = int(data.get("expires_in") or 3600)
    if not access_token:
        return None, project_id

    with _token_lock:
        _cached_access_token = (access_token, now + max(60, expires_in - 120))
    return access_token, project_id


def save_user_fcm_token(db_user_id: int, token: str, user_agent: str = "") -> None:
    now = _now_iso()
    conn = get_connection()
    conn.execute(
        """
        INSERT INTO fcm_tokens (user_id, token, user_agent, created_at, updated_at)
        VALUES (?, ?, ?, ?, ?)
        ON CONFLICT(token) DO UPDATE SET
            user_id = excluded.user_id,
            user_agent = excluded.user_agent,
            updated_at = excluded.updated_at
        """,
        (int(db_user_id), token.strip(), (user_agent or "")[:240], now, now),
    )
    conn.commit()


def delete_user_fcm_token(db_user_id: int, token: str = "") -> int:
    conn = get_connection()
    if token.strip():
        cur = conn.execute(
            "DELETE FROM fcm_tokens WHERE user_id = ? AND token = ?",
            (int(db_user_id), token.strip()),
        )
    else:
        cur = conn.execute(
            "DELETE FROM fcm_tokens WHERE user_id = ?",
            (int(db_user_id),),
        )
    conn.commit()
    return cur.rowcount or 0


def get_user_fcm_tokens(db_user_id: int) -> List[str]:
    conn = get_connection()
    rows = conn.execute(
        "SELECT token FROM fcm_tokens WHERE user_id = ? ORDER BY updated_at DESC",
        (int(db_user_id),),
    ).fetchall()
    return [str(r["token"]) for r in rows if r["token"]]


def _prune_token(token: str) -> None:
    try:
        conn = get_connection()
        conn.execute("DELETE FROM fcm_tokens WHERE token = ?", (token,))
        conn.commit()
    except Exception as exc:
        logger.debug("Failed to prune stale FCM token: %s", exc)


def send_fcm_message(
    token: str,
    title: str,
    body: str,
    url: str = "/",
    icon: str = "/static/icons/icon-192.png?v=2",
    image: str = "",
) -> Tuple[bool, str]:
    """Send a single Web Push notification via FCM HTTP v1 API."""
    access_token, project_id = _get_fcm_access_token()
    if not access_token or not project_id:
        return False, "FCM Service Account не настроен на сервере"

    endpoint = f"https://fcm.googleapis.com/v1/projects/{project_id}/messages:send"
    notification_payload: Dict[str, Any] = {
        "title": title,
        "body": body,
    }
    if image:
        notification_payload["image"] = image

    message_body = {
        "message": {
            "token": token,
            "notification": notification_payload,
            "data": {
                "title": title,
                "body": body,
                "url": url,
                "icon": icon,
                "image": image,
            },
            "webpush": {
                "headers": {"Urgency": "normal"},
                "notification": {
                    "title": title,
                    "body": body,
                    "icon": icon,
                    "badge": "/static/icons/icon-192.png?v=2",
                    **({"image": image} if image else {}),
                },
                "fcm_options": {
                    "link": url,
                },
            },
        }
    }

    try:
        resp = requests.post(
            endpoint,
            headers={
                "Authorization": f"Bearer {access_token}",
                "Content-Type": "application/json",
            },
            json=message_body,
            timeout=10,
        )
    except requests.RequestException as exc:
        logger.warning("FCM network error: %s", exc)
        return False, f"Ошибка сети FCM: {exc}"

    if resp.status_code == 200:
        return True, "ok"

    text = resp.text[:300]
    if resp.status_code in (404, 410) or "UNREGISTERED" in text or "NOT_FOUND" in text:
        _prune_token(token)
        return False, "Токен устройства устарел и был удалён"

    logger.warning("FCM send failed (%s): %s", resp.status_code, text)
    return False, f"FCM HTTP {resp.status_code}"


def send_push_to_user(
    db_user_id: int,
    title: str,
    body: str,
    url: str = "/",
    image: str = "",
) -> Dict[str, Any]:
    tokens = get_user_fcm_tokens(db_user_id)
    if not tokens:
        return {"sent": 0, "total": 0, "error": "Нет подключённых устройств"}
    sent = 0
    last_err = ""
    for tok in tokens:
        ok, msg = send_fcm_message(tok, title=title, body=body, url=url, image=image)
        if ok:
            sent += 1
        else:
            last_err = msg
    return {"sent": sent, "total": len(tokens), "error": "" if sent else last_err}


def _fetch_ongoing_calendar_episodes() -> Dict[int, Dict[str, Any]]:
    """Fetch currently airing anime episodes from Shikimori calendar."""
    try:
        resp = requests.get(
            "https://shikimori.one/api/calendar",
            headers={"User-Agent": APP_NAME},
            timeout=12,
        )
        if resp.status_code != 200:
            return {}
        items = resp.json()
        if not isinstance(items, list):
            return {}
    except Exception as exc:
        logger.debug("Calendar fetch for push check failed: %s", exc)
        return {}

    result: Dict[int, Dict[str, Any]] = {}
    for entry in items:
        if not isinstance(entry, dict):
            continue
        anime = entry.get("anime") or {}
        aid = anime.get("id")
        if not aid:
            continue
        aired = int(anime.get("episodes_aired") or 0)
        if aired <= 0:
            continue
        img_obj = anime.get("image") or {}
        img_url = img_obj.get("preview") or img_obj.get("original") or ""
        if img_url.startswith("/"):
            img_url = f"https://shikimori.one{img_url}"
        result[int(aid)] = {
            "id": int(aid),
            "title": anime.get("russian") or anime.get("name") or f"Аниме #{aid}",
            "episodes_aired": aired,
            "image": img_url,
        }
    return result


def check_and_push_new_episodes() -> Dict[str, int]:
    """Check subscribed users' watching lists against aired episodes and push alerts."""
    if not is_fcm_sender_configured():
        return {"checked_users": 0, "notifications_sent": 0}

    calendar_map = _fetch_ongoing_calendar_episodes()
    if not calendar_map:
        return {"checked_users": 0, "notifications_sent": 0}

    conn = get_connection()
    user_rows = conn.execute(
        """
        SELECT DISTINCT u.id, u.shikimori_id, u.google_id, u.access_token
        FROM users u
        INNER JOIN fcm_tokens t ON t.user_id = u.id
        """
    ).fetchall()

    checked = 0
    total_sent = 0
    for u in user_rows:
        uid = int(u["id"])
        checked += 1
        watching: List[Tuple[int, int]] = []  # (anime_id, watched_ep)

        if u["google_id"]:
            rows = conn.execute(
                """
                SELECT target_id, episodes FROM local_user_rates
                WHERE user_id = ? AND target_type = 'Anime' AND status = 'watching'
                """,
                (uid,),
            ).fetchall()
            watching = [(int(r["target_id"]), int(r["episodes"] or 0)) for r in rows]
        elif u["shikimori_id"]:
            try:
                headers = {"User-Agent": APP_NAME}
                if u["access_token"]:
                    headers["Authorization"] = f"Bearer {u['access_token']}"
                r = requests.get(
                    "https://shikimori.one/api/v2/user_rates",
                    params={
                        "user_id": u["shikimori_id"],
                        "target_type": "Anime",
                        "status": "watching",
                        "limit": 100,
                    },
                    headers=headers,
                    timeout=10,
                )
                if r.status_code == 200 and isinstance(r.json(), list):
                    watching = [
                        (int(x["target_id"]), int(x.get("episodes") or 0))
                        for x in r.json()
                        if x.get("target_id")
                    ]
            except Exception as exc:
                logger.debug("Shikimori watching fetch failed for user %s: %s", uid, exc)

        for aid, watched_ep in watching:
            cal = calendar_map.get(aid)
            if not cal:
                continue
            aired = cal["episodes_aired"]
            if aired <= watched_ep:
                continue
            already = conn.execute(
                """
                SELECT 1 FROM push_notified_episodes
                WHERE user_id = ? AND anime_id = ? AND episode = ?
                """,
                (uid, aid, aired),
            ).fetchone()
            if already:
                continue

            res = send_push_to_user(
                uid,
                title=f"Новая серия — {cal['title']}",
                body=f"Вышла {aired}-я серия! Нажмите, чтобы открыть в Shiki MX.",
                url=f"/animes/{aid}",
                image=cal.get("image") or "",
            )
            if res["sent"] > 0:
                total_sent += res["sent"]
                conn.execute(
                    """
                    INSERT OR IGNORE INTO push_notified_episodes
                        (user_id, anime_id, episode, notified_at)
                    VALUES (?, ?, ?, ?)
                    """,
                    (uid, aid, aired, _now_iso()),
                )
                conn.commit()

    return {"checked_users": checked, "notifications_sent": total_sent}
