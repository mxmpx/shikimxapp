import time
import json
import logging
import threading
from concurrent.futures import ThreadPoolExecutor
import requests
from flask import Blueprint, session, jsonify, request
from database import get_connection
from utils import (
    SHIKIMORI_BASE, APP_NAME, get_auth_headers, fetch_cached_api, fix_image_url,
    resolve_posters_graphql, resolve_manga_posters_graphql,
    BoundedDict, background_executor
)
from errors import AppError, api_route

logger = logging.getLogger("shikimxapp.friends")
friends_bp = Blueprint('friends', __name__)

FRIENDS_CACHE_TTL = 900  # 15 minutes

_friends_locks = {}
_friends_locks_guard = threading.Lock()
_friends_mem_cache = BoundedDict(maxsize=500)  # user_id -> {"data": {...}, "expires_at": float}


def _get_friends_lock(user_id):
    with _friends_locks_guard:
        if user_id not in _friends_locks:
            _friends_locks[user_id] = threading.Lock()
        return _friends_locks[user_id]


def _get_cached_friends_from_db(user_id):
    try:
        conn = get_connection()
        try:
            row = conn.execute(
                "SELECT data, expires_at FROM api_cache WHERE url = ?",
                (f"friends:user_{user_id}",)
            ).fetchone()
            if row:
                return json.loads(row["data"]), float(row["expires_at"])
        finally:
            conn.close()
    except Exception as exc:
        logger.error("Error reading friends cache from DB: %s", exc)
    return None, 0.0


def _save_friends_to_db_and_mem(user_id, data):
    now = time.time()
    expires_at = now + FRIENDS_CACHE_TTL
    uid = str(user_id)
    _friends_mem_cache[uid] = {
        "data": data,
        "expires_at": expires_at
    }
    try:
        conn = get_connection()
        try:
            conn.execute(
                "INSERT OR REPLACE INTO api_cache (url, data, expires_at) VALUES (?, ?, ?)",
                (f"friends:user_{uid}", json.dumps(data), expires_at)
            )
            conn.commit()
        finally:
            conn.close()
    except Exception as exc:
        logger.error("Error writing friends cache to DB: %s", exc)


def _fetch_fresh_friends_sync(user_id, headers):
    friends_url = f"{SHIKIMORI_BASE}/api/users/{user_id}/friends"
    clubs_url = f"{SHIKIMORI_BASE}/api/users/{user_id}/clubs"

    with ThreadPoolExecutor(max_workers=2) as executor:
        f_friends = executor.submit(fetch_cached_api, friends_url, headers, ttl=FRIENDS_CACHE_TTL)
        f_clubs = executor.submit(fetch_cached_api, clubs_url, headers, ttl=FRIENDS_CACHE_TTL)

        friends_data = f_friends.result()
        clubs_data = f_clubs.result()

    friends = friends_data if isinstance(friends_data, list) else []
    clubs = clubs_data if isinstance(clubs_data, list) else []

    payload = {"friends": friends, "clubs": clubs}
    logger.debug("Friends loaded: user_id=%s friends=%d clubs=%d (parallel)", user_id, len(friends), len(clubs))
    _save_friends_to_db_and_mem(user_id, payload)
    return payload


@friends_bp.route("/api/tab/friends", methods=["GET"])
@api_route
def tab_friends():
    from services.local_account_service import is_google_session
    from services.external_providers_service import get_external_provider

    if is_google_session():
        return jsonify({
            "friends": [],
            "clubs": [],
            "unsupported_for_google": True,
            "unsupported_for_provider": "google",
        })

    ext_provider = get_external_provider()
    if ext_provider:
        return jsonify({
            "friends": [],
            "clubs": [],
            "unsupported_for_google": True,
            "unsupported_for_provider": ext_provider,
        })

    user_id = session.get("user_id")
    headers = get_auth_headers()
    if not user_id or not headers:
        raise AppError("Требуется авторизация", 401)

    uid = str(user_id)
    now = time.time()

    # 1. Fast in-memory check (<0.1ms)
    mem = _friends_mem_cache.get(uid)
    if mem and now < mem["expires_at"]:
        return jsonify(mem["data"])

    # 2. Database check (<2ms)
    db_data, db_expires_at = _get_cached_friends_from_db(uid)
    if db_data is not None:
        _friends_mem_cache[uid] = {
            "data": db_data,
            "expires_at": db_expires_at
        }
        if now < db_expires_at:
            return jsonify(db_data)

        # Stale-While-Revalidate: Return stale data immediately and refresh in background
        user_lock = _get_friends_lock(uid)
        def _bg_worker(h=dict(headers)):
            if user_lock.acquire(blocking=False):
                try:
                    logger.debug("Background refreshing stale friends for user=%s...", uid)
                    _fetch_fresh_friends_sync(uid, h)
                    logger.debug("Background friends refresh complete for user=%s.", uid)
                except Exception as exc:
                    logger.error("Background friends refresh failed: %s", exc)
                finally:
                    user_lock.release()

        background_executor.submit(_bg_worker)
        logger.info("Serving stale friends feed (SWR) for user=%s while background refresh runs", uid)
        return jsonify(db_data)

    # 3. Cold start: fetch synchronously
    user_lock = _get_friends_lock(uid)
    with user_lock:
        mem = _friends_mem_cache.get(uid)
        if mem and now < mem["expires_at"]:
            return jsonify(mem["data"])
        data = _fetch_fresh_friends_sync(uid, headers)
        return jsonify(data)


@friends_bp.route("/api/friend/<int:user_id>", methods=["GET"])
@friends_bp.route("/api/user_info/<int:user_id>", methods=["GET"])
@api_route
def get_friend_details(user_id):
    headers = {"User-Agent": APP_NAME}
    url = f"{SHIKIMORI_BASE}/api/users/{user_id}"

    data = fetch_cached_api(url, headers, ttl=1800)
    if not data or not isinstance(data, dict):
        logger.warning("User data unavailable for user_id=%s", user_id)
        raise AppError("Не удалось получить данные пользователя", 502)

    avatar = fix_image_url(data.get("image"))

    stats = data.get("stats") or {}
    statuses = stats.get("statuses") or {}
    anime_stats = statuses.get("anime") or []
    manga_stats = statuses.get("manga") or []

    a_map = {s.get("name"): s.get("size", 0) for s in anime_stats if isinstance(s, dict)}
    m_map = {s.get("name"): s.get("size", 0) for s in manga_stats if isinstance(s, dict)}

    completed_anime = a_map.get("completed", 0)
    watching_anime = a_map.get("watching", 0)
    planned_anime = a_map.get("planned", 0)
    on_hold_anime = a_map.get("on_hold", 0)
    dropped_anime = a_map.get("dropped", 0)

    completed_manga = m_map.get("completed", 0)
    reading_manga = m_map.get("watching", 0)
    planned_manga = m_map.get("planned", 0)
    on_hold_manga = m_map.get("on_hold", 0)
    dropped_manga = m_map.get("dropped", 0)

    sex_map = {"male": "Мужской", "female": "Женский"}
    sex = sex_map.get(data.get("sex"), data.get("sex") or "—")

    website = (data.get("website") or "").strip()
    if website and not website.startswith(("http://", "https://")):
        website = ""

    common_info = [str(x) for x in (data.get("common_info") or []) if x]
    total_anime = completed_anime + watching_anime + planned_anime + on_hold_anime + dropped_anime
    total_manga = completed_manga + reading_manga + planned_manga + on_hold_manga + dropped_manga

    logger.debug("Friend profile loaded: user_id=%s nickname=%s", user_id, data.get("nickname"))
    return jsonify({
        "id": data.get("id"),
        "nickname": data.get("nickname"),
        "name": data.get("name") or data.get("nickname"),
        "image": avatar,
        "last_online_at": (data.get("last_online_at") or "")[:10],
        "last_online": data.get("last_online") or "",
        "sex": sex,
        "age": data.get("full_years") or "—",
        "website": website,
        "common_info": common_info,
        "completed_anime": completed_anime,
        "watching_anime": watching_anime,
        "planned_anime": planned_anime,
        "on_hold_anime": on_hold_anime,
        "dropped_anime": dropped_anime,
        "total_anime": total_anime,
        "completed_manga": completed_manga,
        "reading_manga": reading_manga,
        "planned_manga": planned_manga,
        "on_hold_manga": on_hold_manga,
        "dropped_manga": dropped_manga,
        "total_manga": total_manga,
        "about": data.get("about") or "",
        "about_html": data.get("about_html") or data.get("about") or "",
        "shikimori_url": f"{SHIKIMORI_BASE}/{data.get('nickname')}" if data.get('nickname') else ""
    })


@friends_bp.route("/api/user_info/<int:user_id>/favourites", methods=["GET"])
@api_route
def get_user_favourites_public(user_id):
    headers = {"User-Agent": APP_NAME}
    url = f"{SHIKIMORI_BASE}/api/users/{user_id}/favourites"
    data = fetch_cached_api(url, headers, ttl=1800)
    if not isinstance(data, dict):
        return jsonify({"animes": [], "mangas": [], "characters": [], "people": []})

    def _norm_items(raw_list):
        out = []
        for item in raw_list or []:
            if not isinstance(item, dict) or not item.get("id"):
                continue
            out.append({
                "id": item.get("id"),
                "name": item.get("russian") or item.get("name") or "",
                "original_name": item.get("name") or "",
                "image": fix_image_url(item.get("image")),
            })
        return out

    people_raw = (
        (data.get("seyu") or [])
        + (data.get("mangakas") or [])
        + (data.get("producers") or [])
        + (data.get("people") or [])
    )
    seen_people = set()
    people = []
    for p in _norm_items(people_raw):
        if p["id"] not in seen_people:
            seen_people.add(p["id"])
            people.append(p)

    animes = _norm_items(data.get("animes"))
    mangas = _norm_items((data.get("mangas") or []) + (data.get("ranobe") or []))
    characters = _norm_items(data.get("characters"))

    # Batch-resolve fresh CDN posters via GraphQL so favourites never show broken/missing REST URLs
    try:
        anime_ids = [a["id"] for a in animes if a.get("id")]
        manga_ids = [m["id"] for m in mangas if m.get("id")]
        a_posters = {}
        m_posters = {}
        if anime_ids or manga_ids:
            with ThreadPoolExecutor(max_workers=2) as pool:
                fa = pool.submit(resolve_posters_graphql, anime_ids, headers) if anime_ids else None
                fm = pool.submit(resolve_manga_posters_graphql, manga_ids, headers) if manga_ids else None
                if fa is not None:
                    a_posters = fa.result() or {}
                if fm is not None:
                    m_posters = fm.result() or {}
        for a in animes:
            gql_img = a_posters.get(str(a["id"]))
            if gql_img:
                a["image"] = gql_img
        for m in mangas:
            gql_img = m_posters.get(str(m["id"]))
            if gql_img:
                m["image"] = gql_img
    except Exception as exc:
        logger.debug("Could not resolve favourite posters via GraphQL: %s", exc)

    return jsonify({
        "animes": animes,
        "mangas": mangas,
        "characters": characters,
        "people": people,
    })


@friends_bp.route("/api/user_info/<int:user_id>/rates", methods=["GET"])
@api_route
def get_user_rates_public(user_id):
    media_type = (request.args.get("type") or "anime").strip().lower()
    if media_type not in ("anime", "manga"):
        media_type = "anime"
    status_filter = (request.args.get("status") or "").strip().lower()
    endpoint = "anime_rates" if media_type == "anime" else "manga_rates"
    qs = "limit=60"
    if status_filter in ("watching", "completed", "planned", "on_hold", "dropped", "rewatching"):
        qs += f"&status={status_filter}"

    headers = {"User-Agent": APP_NAME}
    url = f"{SHIKIMORI_BASE}/api/users/{user_id}/{endpoint}?{qs}"
    raw = fetch_cached_api(url, headers, ttl=600)
    if not isinstance(raw, list):
        return jsonify([])

    result = []
    for item in raw:
        if not isinstance(item, dict):
            continue
        target = item.get("anime") if media_type == "anime" else item.get("manga")
        if not isinstance(target, dict) or not target.get("id"):
            continue
        result.append({
            "id": item.get("id"),
            "status": item.get("status") or "",
            "score": item.get("score") or 0,
            "episodes": item.get("episodes") or 0,
            "chapters": item.get("chapters") or 0,
            "target_id": target.get("id"),
            "media_type": media_type,
            "name": target.get("russian") or target.get("name") or "",
            "kind": (target.get("kind") or "").upper(),
            "image": fix_image_url(target.get("image")),
            "total": (target.get("episodes") if media_type == "anime" else target.get("chapters")) or 0,
        })

    try:
        ids = [r["target_id"] for r in result if r.get("target_id") and not r.get("image")]
        if ids:
            posters = (
                resolve_posters_graphql(ids, headers)
                if media_type == "anime"
                else resolve_manga_posters_graphql(ids, headers)
            ) or {}
            for r in result:
                gql_img = posters.get(str(r["target_id"]))
                if gql_img:
                    r["image"] = gql_img
    except Exception as exc:
        logger.debug("Could not resolve rate posters via GraphQL: %s", exc)

    return jsonify(result)


@friends_bp.route("/api/user_info/<int:user_id>/history", methods=["GET"])
@api_route
def get_user_history_public(user_id):
    headers = {"User-Agent": APP_NAME}
    url = f"{SHIKIMORI_BASE}/api/users/{user_id}/history?limit=25"
    raw = fetch_cached_api(url, headers, ttl=300)
    if not isinstance(raw, list):
        return jsonify([])

    items = []
    for h in raw:
        if not isinstance(h, dict):
            continue
        target = h.get("target") if isinstance(h.get("target"), dict) else None
        t_type = ""
        if target:
            raw_url = str(target.get("url") or "")
            if "/animes/" in raw_url:
                t_type = "anime"
            elif "/mangas/" in raw_url or "/ranobe/" in raw_url:
                t_type = "manga"
        items.append({
            "id": h.get("id"),
            "created_at": (h.get("created_at") or "")[:10],
            "description": h.get("description") or "",
            "target_id": target.get("id") if target else None,
            "target_type": t_type,
            "target_name": (target.get("russian") or target.get("name") or "") if target else "",
            "target_image": fix_image_url(target.get("image")) if target else "",
        })
    return jsonify(items)
