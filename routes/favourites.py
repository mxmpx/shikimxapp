import time
import json
import logging
import threading
import requests
from flask import Blueprint, session, jsonify, request
from database import get_connection
from utils import (
    SHIKIMORI_BASE, get_auth_headers, fetch_cached_api,
    fetch_graphql, fix_image_url, BoundedDict, background_executor
)
from concurrent.futures import ThreadPoolExecutor
from errors import AppError, api_route

logger = logging.getLogger("shikimxapp.favourites")
favourites_bp = Blueprint('favourites', __name__)

FAVOURITES_CACHE_TTL = 3600  # 1 hour

_favs_locks = {}
_favs_locks_guard = threading.Lock()
_favs_mem_cache = BoundedDict(maxsize=500)  # user_id -> {"data": {...}, "expires_at": float}


def _get_favs_lock(user_id):
    with _favs_locks_guard:
        if user_id not in _favs_locks:
            _favs_locks[user_id] = threading.Lock()
        return _favs_locks[user_id]


def _get_cached_favs_from_db(user_id):
    try:
        conn = get_connection()
        try:
            row = conn.execute(
                "SELECT data, expires_at FROM api_cache WHERE url = ?",
                (f"favourites:user_{user_id}",)
            ).fetchone()
            if row:
                return json.loads(row["data"]), float(row["expires_at"])
        finally:
            conn.close()
    except Exception as exc:
        logger.error("Error reading favourites cache from DB: %s", exc)
    return None, 0.0


def _save_favs_to_db_and_mem(user_id, favs_data):
    now = time.time()
    expires_at = now + FAVOURITES_CACHE_TTL
    uid = str(user_id)
    _favs_mem_cache[uid] = {
        "data": favs_data,
        "expires_at": expires_at
    }
    try:
        conn = get_connection()
        try:
            conn.execute(
                "INSERT OR REPLACE INTO api_cache (url, data, expires_at) VALUES (?, ?, ?)",
                (f"favourites:user_{uid}", json.dumps(favs_data), expires_at)
            )
            conn.commit()
        finally:
            conn.close()
    except Exception as exc:
        logger.error("Error writing favourites cache to DB: %s", exc)


def _enrich_anime_chunk(animes):
    if not isinstance(animes, list) or not animes:
        return
    anime_ids = [str(x["id"]) for x in animes if isinstance(x, dict) and x.get("id")][:100]
    for i in range(0, len(anime_ids), 50):
        chunk = anime_ids[i:i + 50]
        query = """
        query FavAnimes($ids: String!) {
          animes(ids: $ids, limit: 50) {
            id
            name
            russian
            poster { mainUrl originalUrl }
            url
          }
        }
        """
        data = fetch_graphql(query, {"ids": ",".join(chunk)}, ttl=3600)
        if data and isinstance(data.get("animes"), list):
            item_map = {str(a["id"]): a for a in data["animes"]}
            for item in animes:
                aid = str(item.get("id"))
                if aid in item_map:
                    t = item_map[aid]
                    p = t.get("poster") or {}
                    item["image"] = fix_image_url(p.get("mainUrl") or p.get("originalUrl"))
                    item["url"] = t.get("url") or f"/animes/{aid}"
                    item["russian"] = t.get("russian") or item.get("russian")


def _enrich_manga_chunk(mangas):
    if not isinstance(mangas, list) or not mangas:
        return
    manga_ids = [str(x["id"]) for x in mangas if isinstance(x, dict) and x.get("id")][:100]
    for i in range(0, len(manga_ids), 50):
        chunk = manga_ids[i:i + 50]
        query = """
        query FavMangas($ids: String!) {
          mangas(ids: $ids, limit: 50) {
            id
            name
            russian
            poster { mainUrl originalUrl }
            url
          }
        }
        """
        data = fetch_graphql(query, {"ids": ",".join(chunk)}, ttl=3600)
        if data and isinstance(data.get("mangas"), list):
            item_map = {str(m["id"]): m for m in data["mangas"]}
            for item in mangas:
                mid = str(item.get("id"))
                if mid in item_map:
                    t = item_map[mid]
                    p = t.get("poster") or {}
                    item["image"] = fix_image_url(p.get("mainUrl") or p.get("originalUrl"))
                    item["url"] = t.get("url") or f"/mangas/{mid}"
                    item["russian"] = t.get("russian") or item.get("russian")


def _enrich_char_chunk(chars):
    if not isinstance(chars, list) or not chars:
        return
    char_ids = [str(c["id"]) for c in chars if isinstance(c, dict) and c.get("id")][:100]
    for i in range(0, len(char_ids), 50):
        chunk = char_ids[i:i + 50]
        query = """
        query FavChars($ids: String!) {
          characters(ids: $ids, limit: 50) {
            id
            name
            russian
            poster { mainUrl originalUrl }
            url
          }
        }
        """
        data = fetch_graphql(query, {"ids": ",".join(chunk)}, ttl=86400)
        if data and isinstance(data.get("characters"), list):
            char_map = {str(c["id"]): c for c in data["characters"]}
            for c in chars:
                cid = str(c.get("id"))
                if cid in char_map:
                    t = char_map[cid]
                    p = t.get("poster") or {}
                    c["image"] = fix_image_url(p.get("mainUrl") or p.get("originalUrl"))
                    c["url"] = t.get("url") or f"/characters/{cid}"
                    c["russian"] = t.get("russian") or c.get("russian")


def _enrich_people_list(favs):
    """Collect and normalize people/mangakas/seyu/producers into favs['people']."""
    seen_ids = set()
    merged = []
    for key in ("people", "mangakas", "seyu", "producers"):
        items = favs.get(key)
        if not isinstance(items, list):
            continue
        for person in items:
            if not isinstance(person, dict):
                continue
            pid = person.get("id")
            if pid is None:
                continue
            pid_str = str(pid)
            if pid_str in seen_ids:
                continue
            seen_ids.add(pid_str)
            normalized = dict(person)
            if normalized.get("image"):
                normalized["image"] = fix_image_url(normalized["image"])
            normalized["url"] = normalized.get("url") or f"/people/{pid_str}"
            normalized["russian"] = normalized.get("russian") or normalized.get("name")
            merged.append(normalized)
    favs["people"] = merged


def enrich_favourites(favs, headers):
    if not isinstance(favs, dict):
        return {"characters": [], "animes": [], "mangas": [], "ranobe": [], "people": []}

    animes = favs.get("animes", [])
    mangas = favs.get("mangas", [])
    ranobe = favs.get("ranobe", [])
    chars = favs.get("characters", [])

    # Parallelize enrichment across categories
    with ThreadPoolExecutor(max_workers=4) as executor:
        f_anime = executor.submit(_enrich_anime_chunk, animes)
        f_manga = executor.submit(_enrich_manga_chunk, mangas)
        f_ranobe = executor.submit(_enrich_manga_chunk, ranobe)
        f_chars = executor.submit(_enrich_char_chunk, chars)

        f_anime.result()
        f_manga.result()
        f_ranobe.result()
        f_chars.result()

    _enrich_people_list(favs)
    return favs


def _fetch_fresh_favourites_sync(user_id, headers):
    try:
        r = requests.get(f"{SHIKIMORI_BASE}/api/users/{user_id}/favourites", headers=headers, timeout=10)
    except requests.RequestException as exc:
        logger.error("Failed to fetch favourites: %s", exc)
        db_data, _ = _get_cached_favs_from_db(user_id)
        if db_data is not None:
            return db_data
        raise AppError("Не удалось загрузить избранное", 502, logging.ERROR)

    payload = None
    if r.status_code == 200:
        try:
            payload = r.json()
        except ValueError:
            payload = None

    if r.status_code == 200 and isinstance(payload, dict):
        favs = enrich_favourites(payload, headers)
        logger.info("Favourites loaded and enriched for user_id=%s", user_id)
        _save_favs_to_db_and_mem(user_id, favs)
        return favs

    logger.warning("Favourites API returned %s for user_id=%s", r.status_code, user_id)
    db_data, _ = _get_cached_favs_from_db(user_id)
    if db_data is not None:
        return db_data
    status = 502 if r.status_code >= 500 or r.status_code == 429 else r.status_code
    raise AppError("Не удалось загрузить избранное", status)


@favourites_bp.route("/api/tab/favourites", methods=["GET"])
@api_route
def tab_favourites():
    from services.local_account_service import get_google_db_user_id, get_local_user_favourites
    from services.external_providers_service import (
        get_external_db_user_id,
        get_external_provider,
        get_external_user_favourites,
    )

    google_uid = get_google_db_user_id()
    if google_uid:
        return jsonify(get_local_user_favourites(google_uid))

    ext_provider = get_external_provider()
    ext_uid = get_external_db_user_id()
    if ext_provider and ext_uid:
        return jsonify(get_external_user_favourites(ext_uid, ext_provider))

    user_id = session.get("user_id")
    headers = get_auth_headers()
    if not user_id or not headers:
        raise AppError("Требуется авторизация", 401)

    uid = str(user_id)
    now = time.time()

    # 1. Fast in-memory check (<0.1ms)
    mem = _favs_mem_cache.get(uid)
    if mem and now < mem["expires_at"]:
        return jsonify(mem["data"])

    # 2. Database check (<2ms)
    db_data, db_expires_at = _get_cached_favs_from_db(uid)
    if db_data is not None:
        _favs_mem_cache[uid] = {
            "data": db_data,
            "expires_at": db_expires_at
        }
        if now < db_expires_at:
            return jsonify(db_data)

        # Stale-While-Revalidate: Return stale DB data immediately and refresh asynchronously
        user_lock = _get_favs_lock(uid)
        def _bg_worker(h=dict(headers)):
            if user_lock.acquire(blocking=False):
                try:
                    logger.debug("Background refreshing stale favourites for user=%s...", uid)
                    _fetch_fresh_favourites_sync(uid, h)
                    logger.debug("Background favourites refresh complete for user=%s.", uid)
                except Exception as exc:
                    logger.error("Background favourites refresh failed: %s", exc)
                finally:
                    user_lock.release()

        background_executor.submit(_bg_worker)
        logger.info("Serving stale favourites feed (SWR) for user=%s while background refresh runs", uid)
        return jsonify(db_data)

    # 3. Cold start: fetch synchronously
    user_lock = _get_favs_lock(uid)
    with user_lock:
        mem = _favs_mem_cache.get(uid)
        if mem and now < mem["expires_at"]:
            return jsonify(mem["data"])
        favs = _fetch_fresh_favourites_sync(uid, headers)
        return jsonify(favs)


@favourites_bp.route("/api/favourites/toggle", methods=["POST"])
@api_route
def toggle_favourite_route():
    """Toggle a favourite item for Google, AniList, or MAL authenticated users."""
    from services.local_account_service import get_google_db_user_id, toggle_local_favourite
    from services.external_providers_service import (
        get_external_db_user_id,
        get_external_provider,
        toggle_external_favourite,
    )

    google_uid = get_google_db_user_id()
    ext_provider = get_external_provider()
    ext_uid = get_external_db_user_id()
    if not google_uid and not (ext_provider and ext_uid):
        raise AppError("Доступно для аккаунтов Google, AniList и MyAnimeList", 401)

    data = request.get_json(silent=True) or {}
    try:
        target_id = int(data.get("target_id"))
    except (TypeError, ValueError):
        raise AppError("Некорректный target_id", 400)
    if target_id <= 0:
        raise AppError("Некорректный target_id", 400)

    target_type = str(data.get("target_type") or "animes").lower()
    try:
        if ext_provider and ext_uid:
            is_fav = toggle_external_favourite(
                ext_uid,
                ext_provider,
                target_id=target_id,
                target_type=target_type,
                name=str(data.get("name") or ""),
                russian=str(data.get("russian") or ""),
                image=str(data.get("image") or ""),
                url=str(data.get("url") or ""),
            )
        else:
            is_fav = toggle_local_favourite(
                google_uid,
                target_id=target_id,
                target_type=target_type,
                name=str(data.get("name") or ""),
                russian=str(data.get("russian") or ""),
                image=str(data.get("image") or ""),
                url=str(data.get("url") or ""),
            )
    except ValueError:
        raise AppError("Некорректный target_type", 400)

    return jsonify({"success": True, "favourited": is_fav})
