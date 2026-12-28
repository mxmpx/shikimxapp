import os
import time
import random
import hashlib
import json
import logging
import threading
import requests
from requests.adapters import HTTPAdapter
from datetime import datetime, timezone
from email.utils import parsedate_to_datetime
from typing import Optional, Dict, Any, Union
from flask import session
from dotenv import load_dotenv
from database import get_connection
from services.rates_cache import (
    get_cached_user_rate,
    set_cached_user_rates,
    invalidate_user_rates_mem_cache,
)
from services.cache_utils import BoundedDict, background_executor

load_dotenv()

logger = logging.getLogger("shikimxapp.api_client")

SHIKIMORI_BASE = os.getenv("SHIKIMORI_BASE", "https://shikimori.io").rstrip("/")
CLIENT_ID = os.getenv("SHIKIMORI_CLIENT_ID")
CLIENT_SECRET = os.getenv("SHIKIMORI_CLIENT_SECRET")
REDIRECT_URI = os.getenv("SHIKIMORI_REDIRECT_URI", "http://127.0.0.1:5000/auth/callback")
APP_NAME = os.getenv("SHIKIMORI_APP_NAME", "MyLocalApp/1.0")
AUTH_URL = f"{SHIKIMORI_BASE}/oauth/authorize"
TOKEN_URL = f"{SHIKIMORI_BASE}/oauth/token"
WHOAMI_URL = f"{SHIKIMORI_BASE}/api/users/whoami"

_PROXY_LOCK = threading.Lock()
_RUNTIME_PROXY: str = (os.getenv("SHIKIMORI_PROXY") or "").strip()


def set_runtime_proxy(proxy_url: str) -> None:
    """Update optional HTTP/SOCKS proxy URL used for outgoing Shikimori requests."""
    global _RUNTIME_PROXY
    cleaned = (proxy_url or "").strip()
    if cleaned and not cleaned.startswith(("http://", "https://", "socks5://", "socks5h://")):
        cleaned = ""
    with _PROXY_LOCK:
        _RUNTIME_PROXY = cleaned


def get_shiki_proxies() -> Optional[Dict[str, str]]:
    """Return requests proxies dict if SHIKIMORI_PROXY is configured."""
    with _PROXY_LOCK:
        p = _RUNTIME_PROXY
    if not p:
        return None
    return {"http": p, "https": p}

_API_CACHE_CLEANUP_INTERVAL = 300
_last_api_cache_cleanup = 0.0

# Pooled HTTP session for TCP/TLS keep-alive reuse with Shikimori
_HTTP_SESSION = requests.Session()
_HTTP_ADAPTER = HTTPAdapter(pool_connections=16, pool_maxsize=32)
_HTTP_SESSION.mount("https://", _HTTP_ADAPTER)
_HTTP_SESSION.mount("http://", _HTTP_ADAPTER)

# In-flight request deduplication (prevents parallel duplicate calls for the same cache key)
_INFLIGHT_LOCK = threading.Lock()
_INFLIGHT_EVENTS: Dict[str, threading.Event] = {}
_INFLIGHT_RESULTS: Dict[str, Any] = {}

# Fast in-memory L1 cache + Stale-While-Revalidate (SWR) window (24h)
_API_MEM_CACHE = BoundedDict(maxsize=600)
_API_MEM_LOCK = threading.Lock()
_SWR_STALE_WINDOW = 86400
_SWR_REFRESH_LOCK = threading.Lock()
_SWR_REFRESHING = set()


def _swr_mem_get(cache_key: str, now: float):
    """Return (hit_state, data) where hit_state is 'fresh' | 'stale' | 'miss'."""
    with _API_MEM_LOCK:
        entry = _API_MEM_CACHE.get(cache_key)
    if not entry:
        return "miss", None
    data, expires_at = entry
    if now < expires_at:
        return "fresh", data
    if now < expires_at + _SWR_STALE_WINDOW:
        return "stale", data
    return "miss", None


def _swr_mem_set(cache_key: str, data: Any, expires_at: float) -> None:
    with _API_MEM_LOCK:
        _API_MEM_CACHE[cache_key] = (data, expires_at)


def _schedule_swr_refresh(cache_key: str, fn) -> None:
    with _SWR_REFRESH_LOCK:
        if cache_key in _SWR_REFRESHING:
            return
        _SWR_REFRESHING.add(cache_key)

    def _run():
        try:
            fn()
        except Exception as exc:
            logger.debug("SWR background refresh failed for %s: %s", cache_key, exc)
        finally:
            with _SWR_REFRESH_LOCK:
                _SWR_REFRESHING.discard(cache_key)

    try:
        background_executor.submit(_run)
    except Exception:
        with _SWR_REFRESH_LOCK:
            _SWR_REFRESHING.discard(cache_key)

# HTTP statuses where retry is futile
_NO_RETRY_STATUSES = {401, 403, 404}
# Max elapsed seconds across all retry attempts for a single request
_FETCH_MAX_ELAPSED = 30.0


def _parse_retry_after(value) -> Optional[float]:
    """Parse Retry-After as either delta-seconds or an HTTP date."""
    if value is None:
        return None
    try:
        return max(0.0, float(value))
    except (TypeError, ValueError):
        pass
    try:
        parsed = parsedate_to_datetime(str(value))
        if parsed.tzinfo is None:
            parsed = parsed.replace(tzinfo=timezone.utc)
        return max(0.0, (parsed - datetime.now(timezone.utc)).total_seconds())
    except (TypeError, ValueError, OverflowError):
        return None


def _auth_scope(headers: Optional[Dict[str, str]]) -> str:
    """Return a short, non-reversible scope marker for authenticated requests."""
    if not headers:
        return ""
    auth = headers.get("Authorization")
    if not auth:
        return ""
    return hashlib.sha256(auth.encode("utf-8")).hexdigest()[:16]


class ShikimoriRateLimiter:
    """
    Thread-safe Rate Limiter for the Shikimori API.
    - Max frequency: ~3.5 RPS (safely below Shikimori's 5 RPS threshold).
    - Minimum pause between requests: >= 280 ms.
    - Global lock/pause upon receiving 429 Too Many Requests.
    """

    def __init__(self, min_interval: float = 0.28):
        self.min_interval = min_interval
        self.last_request_time = 0.0
        self.paused_until = 0.0
        self.lock = threading.Lock()

    def wait(self):
        # Two-phase reservation: compute the delay under the lock, then sleep
        # outside it so other worker threads are not blocked unnecessarily.
        with self.lock:
            now = time.time()
            pause_until = self.paused_until
            if pause_until > now:
                sleep_time = pause_until - now
                logger.warning("RateLimiter: 429 global pause active, sleeping %.2f s", sleep_time)
            else:
                sleep_time = 0.0
        if sleep_time > 0:
            time.sleep(sleep_time)

        with self.lock:
            now = time.time()
            earliest = self.last_request_time + self.min_interval
            wait_for = max(0.0, earliest - now)
            # Reserve this slot before releasing the lock.
            self.last_request_time = now + wait_for
        if wait_for > 0:
            time.sleep(wait_for)

    def report_429(self, retry_after: Optional[Union[str, float]] = None):
        with self.lock:
            now = time.time()
            pause_duration = _parse_retry_after(retry_after)
            if pause_duration is None:
                pause_duration = 2.5
            pause_duration += random.uniform(0.2, 0.5)
            self.paused_until = max(self.paused_until, now + pause_duration)
            logger.warning("RateLimiter: paused for %.2f s due to 429 from Shikimori", pause_duration)


shiki_rate_limiter = ShikimoriRateLimiter(min_interval=0.28)


def _cleanup_api_cache(force: bool = False):
    """Periodically delete expired API cache entries."""
    global _last_api_cache_cleanup
    now = time.time()
    if not force and now - _last_api_cache_cleanup < _API_CACHE_CLEANUP_INTERVAL:
        return
    _last_api_cache_cleanup = now

    try:
        from database import cleanup_expired_cache
        cleanup_expired_cache()
    except Exception as exc:
        logger.error("Error cleaning API cache: %s", exc)


_token_refresh_locks: Dict[str, threading.Lock] = {}
_token_refresh_locks_guard = threading.Lock()


def _get_user_refresh_lock(user_key: str) -> threading.Lock:
    with _token_refresh_locks_guard:
        if len(_token_refresh_locks) > 2000:
            _token_refresh_locks.clear()
        lock = _token_refresh_locks.get(user_key)
        if lock is None:
            lock = threading.Lock()
            _token_refresh_locks[user_key] = lock
        return lock


def refresh_access_token() -> Optional[str]:
    """Exchange the stored refresh token for a new access token (race-safe across concurrent requests)."""
    user_id = session.get("user_id")
    lock_key = str(user_id or session.get("db_user_id") or "anon")
    lock = _get_user_refresh_lock(lock_key)

    with lock:
        # 1. Check if another concurrent request already refreshed and saved a fresh token in SQLite
        db_refresh_token = None
        if user_id:
            try:
                from database import get_user_by_shikimori_id
                db_user = get_user_by_shikimori_id(user_id)
                if db_user:
                    db_access = db_user.get("access_token")
                    db_refresh_token = db_user.get("refresh_token")
                    db_exp = db_user.get("token_expires_at")
                    if db_access and db_exp is not None and time.time() < float(db_exp) - 60:
                        session["access_token"] = db_access
                        if db_refresh_token:
                            session["refresh_token"] = db_refresh_token
                        session["token_expires_at"] = float(db_exp)
                        session.permanent = True
                        return db_access
            except Exception as exc:
                logger.debug("DB token lookup during refresh failed: %s", exc)

        refresh_token = db_refresh_token or session.get("refresh_token")
        if not refresh_token or not CLIENT_ID or not CLIENT_SECRET:
            return None
        try:
            response = requests.post(
                TOKEN_URL,
                headers={"User-Agent": APP_NAME},
                data={
                    "grant_type": "refresh_token",
                    "client_id": CLIENT_ID,
                    "client_secret": CLIENT_SECRET,
                    "refresh_token": refresh_token,
                },
                timeout=10,
            )
        except requests.RequestException as exc:
            logger.warning("OAuth token refresh failed: %s", exc)
            return None

        if response.status_code != 200:
            logger.warning("OAuth token refresh returned %s", response.status_code)
            return None

        payload = response.json()
        access_token = payload.get("access_token")
        if not access_token:
            return None

        new_refresh = payload.get("refresh_token") or refresh_token
        session["access_token"] = access_token
        session["refresh_token"] = new_refresh
        session.permanent = True
        expires_in = payload.get("expires_in")
        new_expires_at = None
        try:
            new_expires_at = time.time() + int(expires_in)
            session["token_expires_at"] = new_expires_at
        except (TypeError, ValueError):
            session.pop("token_expires_at", None)

        if user_id:
            try:
                from database import update_user_tokens
                update_user_tokens(
                    user_id,
                    access_token=access_token,
                    refresh_token=new_refresh,
                    token_expires_at=new_expires_at,
                )
            except Exception as exc:
                logger.debug("Failed persisting refreshed token to DB: %s", exc)

        logger.info("OAuth access token refreshed successfully")
        return access_token


def get_auth_headers() -> Optional[Dict[str, str]]:
    """Return Authorization headers if user is logged into Shikimori in the active session."""
    access_token = session.get("access_token")
    user_id = session.get("user_id")

    # Recover latest token from SQLite if cookie was missing/out-of-date
    if user_id and session.get("auth_provider") not in ("google", "anilist", "mal") and not access_token:
        try:
            from database import get_user_by_shikimori_id
            db_user = get_user_by_shikimori_id(user_id)
            if db_user and db_user.get("access_token"):
                access_token = db_user["access_token"]
                session["access_token"] = access_token
                if db_user.get("refresh_token"):
                    session["refresh_token"] = db_user["refresh_token"]
                if db_user.get("token_expires_at") is not None:
                    session["token_expires_at"] = float(db_user["token_expires_at"])
        except Exception:
            pass

    if not access_token:
        return None

    expires_at = session.get("token_expires_at")
    if expires_at is not None:
        try:
            expired = time.time() >= float(expires_at) - 60
        except (TypeError, ValueError):
            expired = False
        if expired:
            access_token = refresh_access_token() or access_token

    return {"User-Agent": APP_NAME, "Authorization": f"Bearer {access_token}"}


def fetch_with_retry(
    url: str,
    headers: Optional[Dict[str, str]] = None,
    stale_cache_key: Optional[str] = None,
    max_retries: int = 3,
    timeout: float = 5.0,
) -> Optional[Any]:
    """Execute GET request with 429 rate limit protection, Retry-After handling, and exponential backoff."""
    last_status = None
    start_t = time.monotonic()
    attempts = max(1, min(int(max_retries), 5))
    req_timeout = max(2.0, float(timeout))

    for attempt in range(attempts):
        if time.monotonic() - start_t >= _FETCH_MAX_ELAPSED:
            logger.warning("fetch_with_retry: elapsed time exceeded %.0f s for %s", _FETCH_MAX_ELAPSED, url)
            break

        shiki_rate_limiter.wait()
        try:
            started = time.perf_counter()
            r = _HTTP_SESSION.get(url, headers=headers, timeout=req_timeout, proxies=get_shiki_proxies())
            logger.info("Shikimori REST status=%s elapsed_ms=%.1f", r.status_code, (time.perf_counter() - started) * 1000)
            if r.status_code == 200:
                return r.json()
            last_status = r.status_code
            if r.status_code == 429:
                retry_after = _parse_retry_after(r.headers.get("Retry-After"))
                backoff = retry_after if retry_after is not None else (1.0 * (2 ** attempt) + random.uniform(0.1, 0.35))
                shiki_rate_limiter.report_429(backoff)
                logger.warning("Rate limit 429 for %s (attempt %d/%d), paused %.2f s", url, attempt + 1, attempts, backoff)
            elif r.status_code in _NO_RETRY_STATUSES:
                logger.warning("API %s returned %s — fast-exit without retrying", url, r.status_code)
                break
            else:
                logger.warning("API %s returned status %s (attempt %d/%d)", url, r.status_code, attempt + 1, attempts)
                if attempt + 1 < attempts:
                    time.sleep(0.35 * (attempt + 1))
        except requests.RequestException as exc:
            logger.warning("Network error for %s (attempt %d/%d): %s", url, attempt + 1, attempts, exc)
            if attempt + 1 < attempts:
                time.sleep(0.4)

    if last_status in _NO_RETRY_STATUSES:
        # Expected upstream answer (e.g. 404 for an anime without franchise) - not an app error.
        logger.info("Upstream %s answered %s (no data)", url, last_status)
    else:
        logger.error("All retry attempts exhausted for %s (last status: %s)", url, last_status)

    # Stale-while-error fallback
    lookup_key = stale_cache_key or url
    try:
        conn = get_connection()
        try:
            row = conn.execute("SELECT data FROM api_cache WHERE url = ?", (lookup_key,)).fetchone()
            if row:
                logger.warning("Returning stale cache data for %s after failure", url)
                return json.loads(row["data"])
        finally:
            conn.close()
    except Exception as exc:
        logger.debug("Error reading stale cache for %s: %s", url, exc)

    return None


def fetch_graphql(
    query: str,
    variables: Optional[Dict[str, Any]] = None,
    headers: Optional[Dict[str, str]] = None,
    ttl: int = 1800,
    timeout: float = 6.0,
    max_attempts: int = 3,
) -> Optional[Any]:
    """Execute cached, rate-limited Shikimori GraphQL query."""
    _cleanup_api_cache()
    now = time.time()

    req_headers = {"User-Agent": APP_NAME, "Content-Type": "application/json"}
    if headers:
        for k, v in headers.items():
            req_headers[k] = v

    cache_payload = json.dumps({"query": query.strip(), "variables": variables or {}}, sort_keys=True)
    scope = _auth_scope(req_headers)
    cache_key = f"graphql:{hashlib.sha256(cache_payload.encode('utf-8')).hexdigest()}"
    if scope:
        cache_key = f"{cache_key}:auth={scope}"

    def _fetch_and_store_graphql() -> Optional[Any]:
        req_now = time.time()
        endpoint = f"{SHIKIMORI_BASE}/api/graphql"
        local_data = None
        start_t = time.monotonic()
        gql_attempts = max(1, min(int(max_attempts), 3))
        req_timeout = max(1.5, float(timeout))

        for attempt in range(gql_attempts):
            if time.monotonic() - start_t >= _FETCH_MAX_ELAPSED:
                logger.warning("fetch_graphql: elapsed time exceeded %.0f s", _FETCH_MAX_ELAPSED)
                break

            shiki_rate_limiter.wait()
            try:
                started = time.perf_counter()
                r = _HTTP_SESSION.post(
                    endpoint,
                    json={"query": query, "variables": variables or {}},
                    headers=req_headers,
                    timeout=req_timeout,
                    proxies=get_shiki_proxies(),
                )
                logger.info("Shikimori GraphQL status=%s elapsed_ms=%.1f", r.status_code, (time.perf_counter() - started) * 1000)
                if r.status_code == 200:
                    resp_json = r.json()
                    if resp_json.get("errors"):
                        logger.warning(
                            "GraphQL returned errors (attempt %d/%d): %s",
                            attempt + 1, gql_attempts, str(resp_json.get("errors"))[:200],
                        )
                        if resp_json.get("data") is None:
                            if attempt + 1 < gql_attempts:
                                time.sleep(0.35 * (attempt + 1))
                            continue
                    local_data = resp_json.get("data")
                    if local_data is not None:
                        break
                    break
                if r.status_code == 429:
                    retry_after = _parse_retry_after(r.headers.get("Retry-After"))
                    backoff = retry_after if retry_after is not None else (1.0 * (2 ** attempt) + random.uniform(0.1, 0.35))
                    shiki_rate_limiter.report_429(backoff)
                    logger.warning("GraphQL 429 rate limit (attempt %d/%d), paused %.2f s", attempt + 1, gql_attempts, backoff)
                elif r.status_code in _NO_RETRY_STATUSES:
                    logger.warning("GraphQL returned %s — fast-exit", r.status_code)
                    break
                else:
                    logger.warning("GraphQL returned %s (attempt %d/%d): %s", r.status_code, attempt + 1, gql_attempts, r.text[:150])
                    if attempt + 1 < gql_attempts:
                        time.sleep(0.35 * (attempt + 1))
            except requests.RequestException as exc:
                logger.warning("GraphQL network error (attempt %d/%d): %s", attempt + 1, gql_attempts, exc)
                if attempt + 1 < gql_attempts:
                    time.sleep(0.4)

        if local_data is not None:
            exp = req_now + ttl
            _swr_mem_set(cache_key, local_data, exp)
            try:
                conn = get_connection()
                try:
                    conn.execute(
                        "INSERT OR REPLACE INTO api_cache (url, data, expires_at) VALUES (?, ?, ?)",
                        (cache_key, json.dumps(local_data), exp),
                    )
                    conn.commit()
                finally:
                    conn.close()
            except Exception as exc:
                logger.error("Error writing GraphQL cache: %s", exc)
        return local_data

    # 1. Fast L1 in-memory cache + SWR
    mem_state, mem_val = _swr_mem_get(cache_key, now)
    if mem_state == "fresh":
        return mem_val
    if mem_state == "stale":
        _schedule_swr_refresh(cache_key, _fetch_and_store_graphql)
        return mem_val

    # 2. L2 SQLite cache + SWR
    try:
        conn = get_connection()
        try:
            row = conn.execute(
                "SELECT data, expires_at FROM api_cache WHERE url = ?", (cache_key,)
            ).fetchone()
            if row:
                parsed = json.loads(row["data"])
                exp = float(row["expires_at"])
                if now < exp:
                    _swr_mem_set(cache_key, parsed, exp)
                    return parsed
                if now < exp + _SWR_STALE_WINDOW:
                    _swr_mem_set(cache_key, parsed, exp)
                    _schedule_swr_refresh(cache_key, _fetch_and_store_graphql)
                    return parsed
                conn.execute("DELETE FROM api_cache WHERE url = ?", (cache_key,))
                conn.commit()
        finally:
            conn.close()
    except Exception as exc:
        logger.error("Error reading GraphQL cache: %s", exc)

    data = None

    with _INFLIGHT_LOCK:
        existing_event = _INFLIGHT_EVENTS.get(cache_key)
        if existing_event is None:
            my_event = threading.Event()
            _INFLIGHT_EVENTS[cache_key] = my_event
        else:
            my_event = None

    if existing_event is not None:
        existing_event.wait(timeout=15.0)
        with _INFLIGHT_LOCK:
            if cache_key in _INFLIGHT_RESULTS:
                return _INFLIGHT_RESULTS[cache_key]

    try:
        data = _fetch_and_store_graphql()
        if data is None:
            try:
                conn = get_connection()
                try:
                    row = conn.execute("SELECT data FROM api_cache WHERE url = ?", (cache_key,)).fetchone()
                    if row:
                        logger.warning("Returning stale GraphQL cache data after error")
                        data = json.loads(row["data"])
                finally:
                    conn.close()
            except Exception as exc:
                logger.debug("Stale GraphQL cache fallback failed: %s", exc)
    finally:
        if my_event is not None:
            with _INFLIGHT_LOCK:
                _INFLIGHT_RESULTS[cache_key] = data
                _INFLIGHT_EVENTS.pop(cache_key, None)
            my_event.set()
            with _INFLIGHT_LOCK:
                if len(_INFLIGHT_RESULTS) > 256:
                    _INFLIGHT_RESULTS.clear()

    return data


def fetch_cached_api(
    url: str,
    headers: Optional[Dict[str, str]],
    ttl: int = 1800,
    max_retries: int = 3,
    timeout: float = 5.0,
) -> Optional[Any]:
    """Fetch HTTP API endpoint with L1 memory + L2 SQLite SWR caching and in-flight deduplication."""
    _cleanup_api_cache()
    now = time.time()

    scope = _auth_scope(headers)
    cache_key = f"{url}#auth={scope}" if scope else url

    def _fetch_and_store_rest() -> Optional[Any]:
        req_now = time.time()
        fresh = fetch_with_retry(
            url,
            headers,
            stale_cache_key=cache_key,
            max_retries=max_retries,
            timeout=timeout,
        )
        if fresh is not None:
            exp = req_now + ttl
            _swr_mem_set(cache_key, fresh, exp)
            try:
                conn = get_connection()
                try:
                    conn.execute(
                        "INSERT OR REPLACE INTO api_cache (url, data, expires_at) VALUES (?, ?, ?)",
                        (cache_key, json.dumps(fresh), exp),
                    )
                    conn.commit()
                finally:
                    conn.close()
            except Exception as exc:
                logger.error("Error writing API cache: %s", exc)
        else:
            logger.warning("Failed to fetch API data: %s", url)
        return fresh

    # 1. Fast L1 in-memory cache + SWR
    mem_state, mem_val = _swr_mem_get(cache_key, now)
    if mem_state == "fresh":
        return mem_val
    if mem_state == "stale":
        _schedule_swr_refresh(cache_key, _fetch_and_store_rest)
        return mem_val

    # 2. L2 SQLite cache + SWR
    try:
        conn = get_connection()
        try:
            row = conn.execute(
                "SELECT data, expires_at FROM api_cache WHERE url = ?", (cache_key,)
            ).fetchone()
            if row:
                parsed = json.loads(row["data"])
                exp = float(row["expires_at"])
                if now < exp:
                    _swr_mem_set(cache_key, parsed, exp)
                    return parsed
                if now < exp + _SWR_STALE_WINDOW:
                    _swr_mem_set(cache_key, parsed, exp)
                    _schedule_swr_refresh(cache_key, _fetch_and_store_rest)
                    return parsed
                conn.execute("DELETE FROM api_cache WHERE url = ?", (cache_key,))
                conn.commit()
        finally:
            conn.close()
    except Exception as exc:
        logger.error("Error reading API cache: %s", exc)

    with _INFLIGHT_LOCK:
        existing_event = _INFLIGHT_EVENTS.get(cache_key)
        if existing_event is None:
            my_event = threading.Event()
            _INFLIGHT_EVENTS[cache_key] = my_event
        else:
            my_event = None

    if existing_event is not None:
        existing_event.wait(timeout=15.0)
        with _INFLIGHT_LOCK:
            if cache_key in _INFLIGHT_RESULTS:
                return _INFLIGHT_RESULTS[cache_key]

    data = None
    try:
        data = _fetch_and_store_rest()
    finally:
        if my_event is not None:
            with _INFLIGHT_LOCK:
                _INFLIGHT_RESULTS[cache_key] = data
                _INFLIGHT_EVENTS.pop(cache_key, None)
            my_event.set()
            with _INFLIGHT_LOCK:
                if len(_INFLIGHT_RESULTS) > 256:
                    _INFLIGHT_RESULTS.clear()

    return data


def fetch_user_rate(target_id: Union[int, str], target_type: str) -> Optional[Dict[str, Any]]:
    """Fetch user rate for a given target (Anime/Manga). Returns dict or None."""
    from services.local_account_service import (
        get_google_db_user_id,
        get_local_user_rate_for_target,
    )
    from services.external_providers_service import (
        get_external_db_user_id,
        get_external_provider,
        get_external_user_rate_for_target,
    )

    google_uid = get_google_db_user_id()
    if google_uid:
        try:
            return get_local_user_rate_for_target(google_uid, int(target_id), str(target_type))
        except (TypeError, ValueError):
            return None

    ext_provider = get_external_provider()
    ext_uid = get_external_db_user_id()
    if ext_provider and ext_uid:
        try:
            return get_external_user_rate_for_target(ext_uid, ext_provider, int(target_id), str(target_type))
        except (TypeError, ValueError):
            return None

    user_id = session.get("user_id")
    if not user_id:
        return None

    # 1. Fast in-memory check (O(1))
    found, rate = get_cached_user_rate(user_id, target_id, target_type)
    if found:
        return rate

    # 2. Local database cache check
    try:
        conn = get_connection()
        try:
            row = conn.execute(
                "SELECT data, expires_at FROM api_cache WHERE url = ?",
                (f"rates:user_{user_id}",),
            ).fetchone()
        finally:
            conn.close()

        if row and row["data"]:
            expires_at = (
                float(row["expires_at"])
                if "expires_at" in row.keys() and row["expires_at"] is not None
                else 0.0
            )
            if time.time() < expires_at:
                rates_list = json.loads(row["data"])
                set_cached_user_rates(user_id, rates_list, expires_at)
                found, rate = get_cached_user_rate(user_id, target_id, target_type)
                if found:
                    return rate
                return None
    except Exception as exc:
        logger.debug("DB rate lookup failed: %s", exc)

    # 3. Fallback to network
    auth_headers = get_auth_headers()
    if not auth_headers:
        return None
    rate_url = f"{SHIKIMORI_BASE}/api/v2/user_rates?user_id={user_id}&target_id={target_id}&target_type={target_type}"
    try:
        rate_data = fetch_with_retry(rate_url, auth_headers)
        if rate_data and isinstance(rate_data, list) and len(rate_data) > 0:
            item = rate_data[0]
            return {
                "id": item.get("id"),
                "status": item.get("status"),
                "score": item.get("score", 0),
                "episodes": item.get("episodes", 0),
                "chapters": item.get("chapters", 0),
                "volumes": item.get("volumes", 0),
                "text": item.get("text", "") or "",
                "rewatches": item.get("rewatches", 0),
                "created_at": item.get("created_at"),
                "updated_at": item.get("updated_at"),
            }
    except Exception as exc:
        logger.debug("Could not load user rate for %s %s: %s", target_type, target_id, exc)
    return None


def invalidate_user_rates_cache():
    """Clear cached rates and history when user modifies a rate."""
    user_id = session.get("user_id")
    if not user_id:
        return
    prefix = f"{SHIKIMORI_BASE}/api/v2/user_rates"
    conn = None
    try:
        conn = get_connection()
        conn.execute("DELETE FROM api_cache WHERE url LIKE ?", (f"{prefix}%{user_id}%",))
        conn.execute("DELETE FROM api_cache WHERE url LIKE ?", (f"{SHIKIMORI_BASE}/api/users/{user_id}/history%",))
        conn.execute("DELETE FROM api_cache WHERE url = ?", (f"history:user_{user_id}",))
        conn.execute("DELETE FROM api_cache WHERE url = ?", (f"rates:user_{user_id}",))
        conn.commit()
    except Exception as exc:
        logger.error("Error invalidating API cache: %s", exc)
    finally:
        if conn is not None:
            conn.close()
    try:
        from routes.history import invalidate_user_history_cache
        invalidate_user_history_cache(user_id)
    except Exception as exc:
        logger.debug("Failed to invalidate user history memory cache: %s", exc)
    try:
        invalidate_user_rates_mem_cache(user_id)
    except Exception as exc:
        logger.debug("Failed to invalidate user rates memory cache: %s", exc)
