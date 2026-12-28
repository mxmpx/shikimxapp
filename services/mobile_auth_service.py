"""Mobile & Desktop Bearer Token + OAuth Deep-Link/Loopback authentication service.

Enables Android, iOS, and Desktop (Windows/macOS/Linux) clients to authenticate via
Shikimori or Google OAuth and use the entire Shiki MX REST API with:
    Authorization: Bearer smx_<token>
"""

from __future__ import annotations

import hashlib
import json
import logging
import secrets
import time
from datetime import datetime, timezone
from typing import Any, Dict, Optional
from urllib.parse import urlencode, urlparse, urlunparse, parse_qsl

from database import get_connection

logger = logging.getLogger("shikimxapp.mobile_auth")

TOKEN_PREFIX = "smx_"
DEFAULT_TOKEN_TTL_DAYS = 90
MOBILE_STATE_TTL = 600
EXCHANGE_CODE_TTL = 180

ALLOWED_CUSTOM_SCHEMES = {"shikimx", "shikimxapp"}


def _now_iso() -> str:
    return datetime.now(timezone.utc).isoformat()


def _hash_token(raw_token: str) -> str:
    return hashlib.sha256(raw_token.encode("utf-8")).hexdigest()


def is_allowed_mobile_redirect(uri: str) -> bool:
    """Validate mobile deep-link or desktop loopback redirect URI (prevents open redirect)."""
    if not uri or len(uri) > 512:
        return False
    try:
        parsed = urlparse(uri.strip())
    except Exception:
        return False

    scheme = (parsed.scheme or "").lower()
    if scheme in ALLOWED_CUSTOM_SCHEMES:
        return True

    if scheme == "http" and (parsed.hostname or "").lower() in ("127.0.0.1", "localhost"):
        return parsed.port is not None and 1024 <= parsed.port <= 65535

    return False


def append_query_params(uri: str, extra: Dict[str, str]) -> str:
    parsed = urlparse(uri)
    params = dict(parse_qsl(parsed.query, keep_blank_values=True))
    params.update(extra)
    return urlunparse(parsed._replace(query=urlencode(params)))


def store_mobile_oauth_context(state: str, redirect_uri: str, device_name: str = "") -> None:
    payload = json.dumps(
        {"redirect_uri": redirect_uri, "device_name": (device_name or "")[:120]},
        ensure_ascii=False,
    )
    conn = get_connection()
    conn.execute(
        "INSERT OR REPLACE INTO api_cache (url, data, expires_at) VALUES (?, ?, ?)",
        (f"mobile_oauth_ctx:{state}", payload, time.time() + MOBILE_STATE_TTL),
    )
    conn.commit()


def pop_mobile_oauth_context(state: Optional[str]) -> Optional[Dict[str, str]]:
    if not state:
        return None
    key = f"mobile_oauth_ctx:{state}"
    conn = get_connection()
    row = conn.execute(
        "SELECT data, expires_at FROM api_cache WHERE url = ?",
        (key,),
    ).fetchone()
    if not row:
        return None
    conn.execute("DELETE FROM api_cache WHERE url = ?", (key,))
    conn.commit()
    if time.time() >= float(row["expires_at"]):
        return None
    try:
        parsed = json.loads(row["data"])
        return parsed if isinstance(parsed, dict) else None
    except Exception:
        return None


def create_exchange_code(db_user_id: int, auth_provider: str, device_name: str = "") -> str:
    code = f"mxc_{secrets.token_urlsafe(32)}"
    payload = json.dumps(
        {
            "db_user_id": int(db_user_id),
            "auth_provider": auth_provider,
            "device_name": (device_name or "")[:120],
        }
    )
    conn = get_connection()
    conn.execute(
        "INSERT OR REPLACE INTO api_cache (url, data, expires_at) VALUES (?, ?, ?)",
        (f"mobile_exchange:{code}", payload, time.time() + EXCHANGE_CODE_TTL),
    )
    conn.commit()
    return code


def consume_exchange_code(code: str) -> Optional[Dict[str, Any]]:
    if not code or not code.startswith("mxc_"):
        return None
    key = f"mobile_exchange:{code}"
    conn = get_connection()
    row = conn.execute(
        "SELECT data, expires_at FROM api_cache WHERE url = ?",
        (key,),
    ).fetchone()
    if not row:
        return None
    conn.execute("DELETE FROM api_cache WHERE url = ?", (key,))
    conn.commit()
    if time.time() >= float(row["expires_at"]):
        return None
    try:
        parsed = json.loads(row["data"])
        return parsed if isinstance(parsed, dict) else None
    except Exception:
        return None


def issue_api_token(
    db_user_id: int,
    auth_provider: str = "google",
    device_name: str = "",
    ttl_days: int = DEFAULT_TOKEN_TTL_DAYS,
) -> Dict[str, Any]:
    raw_token = f"{TOKEN_PREFIX}{secrets.token_urlsafe(36)}"
    token_hash = _hash_token(raw_token)
    now = time.time()
    now_iso = _now_iso()
    expires_at = now + max(1, int(ttl_days)) * 86400

    conn = get_connection()
    conn.execute(
        """
        INSERT INTO api_tokens
            (user_id, token_hash, auth_provider, device_name, created_at, last_used_at, expires_at)
        VALUES (?, ?, ?, ?, ?, ?, ?)
        """,
        (
            int(db_user_id),
            token_hash,
            auth_provider,
            (device_name or "Mobile/Desktop Client")[:120],
            now_iso,
            now_iso,
            expires_at,
        ),
    )
    conn.commit()
    return {
        "token": raw_token,
        "token_type": "Bearer",
        "expires_at": int(expires_at),
        "auth_provider": auth_provider,
    }


def resolve_bearer_token(raw_token: str) -> Optional[Dict[str, Any]]:
    """Validate Bearer token and return linked user record for request hydration."""
    if not raw_token or not raw_token.startswith(TOKEN_PREFIX):
        return None
    token_hash = _hash_token(raw_token)
    conn = get_connection()
    row = conn.execute(
        """
        SELECT t.id AS token_id, t.user_id, t.auth_provider, t.expires_at,
               u.shikimori_id, u.google_id, u.anilist_id, u.mal_id,
               u.email, u.name, u.avatar, u.access_token, u.refresh_token, u.token_expires_at
        FROM api_tokens t
        INNER JOIN users u ON u.id = t.user_id
        WHERE t.token_hash = ?
        """,
        (token_hash,),
    ).fetchone()
    if not row:
        return None

    if time.time() >= float(row["expires_at"]):
        conn.execute("DELETE FROM api_tokens WHERE id = ?", (row["token_id"],))
        conn.commit()
        return None

    return {
        "token_id": int(row["token_id"]),
        "db_user_id": int(row["user_id"]),
        "auth_provider": str(row["auth_provider"] or "google"),
        "shikimori_id": row["shikimori_id"],
        "google_id": row["google_id"],
        "anilist_id": row["anilist_id"],
        "mal_id": row["mal_id"],
        "email": row["email"] or "",
        "name": row["name"] or "",
        "avatar": row["avatar"] or "",
        "access_token": row["access_token"] or "",
        "refresh_token": row["refresh_token"] or "",
        "token_expires_at": row["token_expires_at"],
    }


def revoke_bearer_token(raw_token: str) -> bool:
    if not raw_token or not raw_token.startswith(TOKEN_PREFIX):
        return False
    token_hash = _hash_token(raw_token)
    conn = get_connection()
    cur = conn.execute("DELETE FROM api_tokens WHERE token_hash = ?", (token_hash,))
    conn.commit()
    return (cur.rowcount or 0) > 0
