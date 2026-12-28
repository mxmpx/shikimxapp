"""External tracker account service for AniList & MyAnimeList (MAL) OAuth users.

Provides full 2-way list synchronization in 1:1 Shikimori-compatible format:
- User profile & computed statistics (/api/profile)
- Anime & Manga/Ranobe rates (GET /api/tab/rates, POST /api/rate, POST /api/rate/increment, DELETE /api/rate)
- Single-target rate lookup (fetch_user_rate)
- Favourites (live AniList GraphQL for AniList; SQLite local favourites for MAL)
- Local activity history recording for all list changes
"""

from datetime import datetime, timezone
import logging
import os
import threading
import time
from typing import Any, Dict, List, Optional, Tuple

import requests
from flask import session

from database import get_connection, get_user_by_id, update_user_tokens_by_id
from errors import AppError
from services.local_account_service import (
    _ALL_STATUSES,
    _MANGA_STATUS_LABELS_RU,
    _STATUS_LABELS_RU,
    _fetch_targets_metadata,
    _record_history,
    get_local_user_favourites,
    get_local_user_history,
    toggle_local_favourite,
)

logger = logging.getLogger("shikimxapp.external_providers")

ANILIST_GRAPHQL_URL = "https://graphql.anilist.co"
MAL_API_BASE = "https://api.myanimelist.net/v2"
MAL_TOKEN_URL = "https://myanimelist.net/v1/oauth2/token"

_EXTERNAL_PROVIDERS = frozenset({"anilist", "mal"})

# Status mappings
_ANILIST_TO_SHIKI_STATUS = {
    "PLANNING": "planned",
    "CURRENT": "watching",
    "REPEATING": "rewatching",
    "COMPLETED": "completed",
    "PAUSED": "on_hold",
    "DROPPED": "dropped",
}
_SHIKI_TO_ANILIST_STATUS = {v: k for k, v in _ANILIST_TO_SHIKI_STATUS.items()}

_ANILIST_FORMAT_TO_KIND = {
    "TV": "tv",
    "TV_SHORT": "tv",
    "MOVIE": "movie",
    "OVA": "ova",
    "ONA": "ona",
    "SPECIAL": "special",
    "MUSIC": "music",
    "MANGA": "manga",
    "NOVEL": "light_novel",
    "ONE_SHOT": "one_shot",
}

_MAL_ANIME_TO_SHIKI = {
    "plan_to_watch": "planned",
    "watching": "watching",
    "completed": "completed",
    "on_hold": "on_hold",
    "dropped": "dropped",
}
_SHIKI_TO_MAL_ANIME = {
    "planned": "plan_to_watch",
    "watching": "watching",
    "rewatching": "watching",
    "completed": "completed",
    "on_hold": "on_hold",
    "dropped": "dropped",
}

_MAL_MANGA_TO_SHIKI = {
    "plan_to_read": "planned",
    "reading": "watching",
    "completed": "completed",
    "on_hold": "on_hold",
    "dropped": "dropped",
}
_SHIKI_TO_MAL_MANGA = {
    "planned": "plan_to_read",
    "watching": "reading",
    "rewatching": "reading",
    "completed": "completed",
    "on_hold": "on_hold",
    "dropped": "dropped",
}

# In-memory short cache for external rates (TTL 5 min)
_RATES_TTL = 300
_rates_cache_lock = threading.Lock()
_rates_cache: Dict[str, Dict[str, Any]] = {}  # key -> {"rates": [...], "index": {(ttype, tid): rate}, "expires_at": float}

# Per-user MAL token refresh locks
_mal_refresh_locks_guard = threading.Lock()
_mal_refresh_locks: Dict[int, threading.Lock] = {}

# Cache for MAL ID <-> AniList Media ID resolution
_al_id_lock = threading.Lock()
_mal_to_anilist_cache: Dict[Tuple[str, int], int] = {}


def _now_iso() -> str:
    return datetime.now(timezone.utc).isoformat()


def _ts_to_iso(ts: Any) -> str:
    if not ts:
        return _now_iso()
    if isinstance(ts, str):
        return ts
    try:
        return datetime.fromtimestamp(float(ts), tz=timezone.utc).isoformat()
    except (TypeError, ValueError, OSError):
        return _now_iso()


def get_external_provider() -> Optional[str]:
    """Return 'anilist' or 'mal' if the active session uses an external tracker."""
    provider = str(session.get("auth_provider") or "").strip().lower()
    if provider in _EXTERNAL_PROVIDERS and session.get("db_user_id"):
        return provider
    return None


def is_external_tracker_session() -> bool:
    return get_external_provider() is not None


def get_external_db_user_id() -> Optional[int]:
    if not is_external_tracker_session():
        return None
    try:
        uid = int(session.get("db_user_id"))
        return uid if uid > 0 else None
    except (TypeError, ValueError):
        return None


def _cache_key(provider: str, db_user_id: int) -> str:
    return f"{provider}:{int(db_user_id)}"


def invalidate_external_rates_cache(provider: str, db_user_id: int) -> None:
    with _rates_cache_lock:
        _rates_cache.pop(_cache_key(provider, db_user_id), None)


def _get_mal_refresh_lock(db_user_id: int) -> threading.Lock:
    with _mal_refresh_locks_guard:
        lock = _mal_refresh_locks.get(db_user_id)
        if lock is None:
            lock = threading.Lock()
            _mal_refresh_locks[db_user_id] = lock
        return lock


def _get_provider_token(db_user_id: int, provider: str) -> str:
    """Return a valid Bearer access_token for AniList or MAL (auto-refreshing MAL if near expiry)."""
    user = get_user_by_id(db_user_id)
    access_token = (session.get("access_token") or (user or {}).get("access_token") or "").strip()
    refresh_token = (session.get("refresh_token") or (user or {}).get("refresh_token") or "").strip()
    expires_at = session.get("token_expires_at")
    if expires_at is None and user:
        expires_at = user.get("token_expires_at")

    if provider == "mal" and refresh_token and expires_at is not None:
        try:
            exp_ts = float(expires_at)
        except (TypeError, ValueError):
            exp_ts = 0.0
        if time.time() >= exp_ts - 300:
            refreshed = _refresh_mal_token(db_user_id, refresh_token)
            if refreshed:
                access_token = refreshed

    if not access_token:
        raise AppError(
            f"Сессия {'AniList' if provider == 'anilist' else 'MyAnimeList'} устарела — войдите заново",
            401,
        )
    return access_token


def _refresh_mal_token(db_user_id: int, refresh_token: str) -> Optional[str]:
    """Thread-safe MAL OAuth2 refresh_token exchange."""
    client_id = (os.getenv("MAL_CLIENT_ID") or "").strip()
    client_secret = (os.getenv("MAL_CLIENT_SECRET") or "").strip()
    if not client_id or not client_secret or not refresh_token:
        return None

    lock = _get_mal_refresh_lock(db_user_id)
    with lock:
        # Re-check DB in case another thread already refreshed
        user = get_user_by_id(db_user_id)
        if user and user.get("access_token") and user.get("token_expires_at"):
            try:
                if time.time() < float(user["token_expires_at"]) - 300:
                    session["access_token"] = user["access_token"]
                    session["refresh_token"] = user.get("refresh_token") or refresh_token
                    session["token_expires_at"] = float(user["token_expires_at"])
                    return str(user["access_token"])
            except (TypeError, ValueError):
                pass

        try:
            res = requests.post(
                MAL_TOKEN_URL,
                data={
                    "client_id": client_id,
                    "client_secret": client_secret,
                    "grant_type": "refresh_token",
                    "refresh_token": (user or {}).get("refresh_token") or refresh_token,
                },
                timeout=12,
            )
            if res.status_code != 200:
                logger.warning("MAL token refresh failed (%s)", res.status_code)
                return None
            payload = res.json() or {}
            new_access = (payload.get("access_token") or "").strip()
            new_refresh = (payload.get("refresh_token") or refresh_token).strip()
            expires_in = int(payload.get("expires_in") or 2592000)
            new_exp = time.time() + expires_in
            if not new_access:
                return None
            update_user_tokens_by_id(db_user_id, new_access, new_refresh, new_exp)
            session["access_token"] = new_access
            session["refresh_token"] = new_refresh
            session["token_expires_at"] = new_exp
            logger.info("Refreshed MAL access token for db_user_id=%s", db_user_id)
            return new_access
        except requests.RequestException as exc:
            logger.warning("MAL token refresh network error: %s", exc)
            return None


def _anilist_gql(access_token: str, query: str, variables: Optional[Dict[str, Any]] = None) -> Dict[str, Any]:
    """Execute an authenticated AniList GraphQL request."""
    try:
        res = requests.post(
            ANILIST_GRAPHQL_URL,
            json={"query": query, "variables": variables or {}},
            headers={
                "Authorization": f"Bearer {access_token}",
                "Content-Type": "application/json",
                "Accept": "application/json",
            },
            timeout=15,
        )
    except requests.RequestException as exc:
        logger.error("AniList GraphQL network error: %s", exc)
        raise AppError("Не удалось связаться с AniList", 502)

    if res.status_code == 401:
        raise AppError("Токен AniList недействителен — войдите заново", 401)
    if res.status_code == 429:
        raise AppError("AniList временно ограничил запросы, попробуйте через пару секунд", 429)
    if res.status_code >= 400:
        logger.warning("AniList GraphQL returned %s: %s", res.status_code, res.text[:200])
        raise AppError("Ошибка при обращении к AniList", 502)

    body = res.json() or {}
    if body.get("errors") and not body.get("data"):
        msg = body["errors"][0].get("message") or "Ошибка AniList"
        logger.warning("AniList GraphQL error: %s", msg)
        raise AppError(f"AniList: {msg}", 502)
    return body.get("data") or {}


def _resolve_anilist_media_id(access_token: str, target_id: int, target_type: str) -> int:
    """Resolve a MAL/Shikimori ID to an AniList Media ID (cached in memory)."""
    al_type = "ANIME" if target_type == "Anime" else "MANGA"
    key = (al_type, int(target_id))
    with _al_id_lock:
        cached = _mal_to_anilist_cache.get(key)
        if cached:
            return cached

    query = """
    query ResolveMedia($idMal: Int!, $type: MediaType!) {
      Media(idMal: $idMal, type: $type) {
        id
      }
    }
    """
    data = _anilist_gql(access_token, query, {"idMal": int(target_id), "type": al_type})
    media = data.get("Media") or {}
    al_id = int(media.get("id") or 0)
    if not al_id:
        raise AppError("Тайтл не найден в базе AniList (нет привязки к MAL ID)", 404)

    with _al_id_lock:
        _mal_to_anilist_cache[key] = al_id
    return al_id


def _enrich_rates_with_russian_metadata(rates: List[Dict[str, Any]]) -> List[Dict[str, Any]]:
    """Enrich AniList/MAL rate entries with Russian titles & Shikimori metadata while keeping provider fallback."""
    if not rates:
        return rates

    anime_ids = [int(r["target_id"]) for r in rates if r["target_type"] == "Anime" and int(r["target_id"]) > 0]
    manga_ids = [int(r["target_id"]) for r in rates if r["target_type"] == "Manga" and int(r["target_id"]) > 0]

    # 1. Fast local Russian titles lookup (zero network latency)
    ru_map: Dict[int, str] = {}
    if anime_ids:
        try:
            from services.ru_titles_service import get_cached_ru_titles
            ru_map = get_cached_ru_titles(anime_ids)
        except Exception:
            ru_map = {}

    # 2. Best-effort Shikimori GraphQL enrichment (for full Russian titles, genres, studios)
    # Cap to first 150 items so huge lists stay fast
    shiki_anime_map: Dict[int, Dict[str, Any]] = {}
    shiki_manga_map: Dict[int, Dict[str, Any]] = {}
    try:
        shiki_anime_map, shiki_manga_map = _fetch_targets_metadata(anime_ids[:150], manga_ids[:100])
    except Exception as exc:
        logger.debug("External rates Shikimori enrichment skipped: %s", exc)

    for r in rates:
        tid = int(r["target_id"])
        td = r.get("target_data") or {}
        shiki_td = shiki_anime_map.get(tid) if r["target_type"] == "Anime" else shiki_manga_map.get(tid)
        if shiki_td:
            # Prefer Russian title & genres from Shikimori, preserve provider cover if Shikimori has none
            merged = dict(td)
            merged.update({k: v for k, v in shiki_td.items() if v not in (None, "", [], 0)})
            if not merged.get("image") and td.get("image"):
                merged["image"] = td["image"]
            r["target_data"] = merged
        elif r["target_type"] == "Anime" and tid in ru_map and ru_map[tid]:
            td["russian"] = ru_map[tid]
            r["target_data"] = td

    return rates


def _fetch_anilist_rates(db_user_id: int) -> List[Dict[str, Any]]:
    """Fetch all Anime & Manga list entries from AniList for the authenticated user."""
    user = get_user_by_id(db_user_id)
    if not user or not user.get("anilist_id"):
        return []
    al_user_id = int(user["anilist_id"])
    token = _get_provider_token(db_user_id, "anilist")

    query = """
    query UserLists($userId: Int!, $type: MediaType!) {
      MediaListCollection(userId: $userId, type: $type) {
        lists {
          entries {
            id
            status
            score(format: POINT_10)
            progress
            progressVolumes
            repeat
            notes
            createdAt
            updatedAt
            media {
              id
              idMal
              format
              status
              episodes
              chapters
              volumes
              duration
              averageScore
              season
              seasonYear
              startDate { year month day }
              title { romaji english native }
              coverImage { large medium }
              genres
              studios(isMain: true) { nodes { name } }
            }
          }
        }
      }
    }
    """

    rates: List[Dict[str, Any]] = []
    seen_keys = set()

    for al_type, shiki_type in (("ANIME", "Anime"), ("MANGA", "Manga")):
        data = _anilist_gql(token, query, {"userId": al_user_id, "type": al_type})
        coll = data.get("MediaListCollection") or {}
        for lst in coll.get("lists") or []:
            for entry in lst.get("entries") or []:
                media = entry.get("media") or {}
                mal_id = media.get("idMal")
                al_media_id = media.get("id")
                if not mal_id:
                    continue
                mal_id = int(mal_id)
                if al_media_id:
                    with _al_id_lock:
                        _mal_to_anilist_cache[(al_type, mal_id)] = int(al_media_id)

                dedup_key = (shiki_type, mal_id)
                if dedup_key in seen_keys:
                    continue
                seen_keys.add(dedup_key)

                titles = media.get("title") or {}
                romaji = titles.get("romaji") or titles.get("english") or titles.get("native") or f"#{mal_id}"
                cover = (media.get("coverImage") or {}).get("large") or (media.get("coverImage") or {}).get("medium") or ""
                avg = media.get("averageScore")
                score_10 = round(float(avg) / 10.0, 2) if avg else None
                sd = media.get("startDate") or {}
                aired_on = ""
                if sd.get("year"):
                    aired_on = f"{sd['year']:04d}-{int(sd.get('month') or 1):02d}-{int(sd.get('day') or 1):02d}"
                season = ""
                if media.get("season") and media.get("seasonYear"):
                    season = f"{str(media['season']).lower()}_{media['seasonYear']}"

                studios = [
                    n.get("name")
                    for n in ((media.get("studios") or {}).get("nodes") or [])
                    if isinstance(n, dict) and n.get("name")
                ]

                status = _ANILIST_TO_SHIKI_STATUS.get(str(entry.get("status") or ""), "planned")
                score_val = int(round(float(entry.get("score") or 0)))
                progress = int(entry.get("progress") or 0)
                prog_vols = int(entry.get("progressVolumes") or 0)

                rates.append({
                    "id": int(entry.get("id") or mal_id),
                    "user_id": int(db_user_id),
                    "target_id": mal_id,
                    "target_type": shiki_type,
                    "score": max(0, min(10, score_val)),
                    "status": status,
                    "episodes": progress if shiki_type == "Anime" else 0,
                    "chapters": progress if shiki_type == "Manga" else 0,
                    "volumes": prog_vols if shiki_type == "Manga" else 0,
                    "text": entry.get("notes") or "",
                    "rewatches": int(entry.get("repeat") or 0),
                    "created_at": _ts_to_iso(entry.get("createdAt")),
                    "updated_at": _ts_to_iso(entry.get("updatedAt")),
                    "target_data": {
                        "id": mal_id,
                        "name": romaji,
                        "russian": romaji,
                        "kind": _ANILIST_FORMAT_TO_KIND.get(str(media.get("format") or ""), ""),
                        "score": score_10,
                        "status": str(media.get("status") or "").lower(),
                        "episodes": int(media.get("episodes") or 0) if shiki_type == "Anime" else 0,
                        "episodes_aired": int(media.get("episodes") or 0) if shiki_type == "Anime" else 0,
                        "chapters": int(media.get("chapters") or 0) if shiki_type == "Manga" else 0,
                        "volumes": int(media.get("volumes") or 0) if shiki_type == "Manga" else 0,
                        "duration": int(media.get("duration") or 0),
                        "season": season,
                        "aired_on": aired_on,
                        "licensors": [],
                        "genres": [g for g in (media.get("genres") or []) if isinstance(g, str)],
                        "studios": studios,
                        "image": cover,
                    },
                })

    rates.sort(key=lambda x: x.get("updated_at") or "", reverse=True)
    return _enrich_rates_with_russian_metadata(rates)


def _fetch_mal_rates(db_user_id: int) -> List[Dict[str, Any]]:
    """Fetch all Anime & Manga list entries from MyAnimeList API v2."""
    token = _get_provider_token(db_user_id, "mal")
    headers = {"Authorization": f"Bearer {token}"}

    rates: List[Dict[str, Any]] = []

    endpoints = (
        (
            "Anime",
            f"{MAL_API_BASE}/users/@me/animelist",
            "list_status{status,score,num_episodes_watched,is_rewatching,num_times_rewatched,comments,updated_at},"
            "media_type,num_episodes,mean,status,start_date,genres,studios,main_picture",
        ),
        (
            "Manga",
            f"{MAL_API_BASE}/users/@me/mangalist",
            "list_status{status,score,num_chapters_read,num_volumes_read,is_rereading,num_times_reread,comments,updated_at},"
            "media_type,num_chapters,num_volumes,mean,status,start_date,genres,main_picture",
        ),
    )

    for shiki_type, base_url, fields in endpoints:
        next_url: Optional[str] = base_url
        params: Optional[Dict[str, Any]] = {"fields": fields, "limit": 500, "nsfw": "true"}
        pages = 0

        while next_url and pages < 10:
            pages += 1
            try:
                res = requests.get(next_url, headers=headers, params=params, timeout=15)
            except requests.RequestException as exc:
                logger.error("MAL %s list network error: %s", shiki_type, exc)
                raise AppError("Не удалось связаться с MyAnimeList", 502)

            if res.status_code == 401:
                raise AppError("Токен MyAnimeList устарел — войдите заново", 401)
            if res.status_code >= 400:
                logger.warning("MAL %s list returned %s: %s", shiki_type, res.status_code, res.text[:200])
                raise AppError("Ошибка при загрузке списка MyAnimeList", 502)

            payload = res.json() or {}
            for item in payload.get("data") or []:
                node = item.get("node") or {}
                ls = item.get("list_status") or {}
                mal_id = int(node.get("id") or 0)
                if mal_id <= 0:
                    continue

                raw_status = str(ls.get("status") or "")
                if shiki_type == "Anime":
                    status = "rewatching" if ls.get("is_rewatching") else _MAL_ANIME_TO_SHIKI.get(raw_status, "planned")
                    episodes = int(ls.get("num_episodes_watched") or 0)
                    chapters = 0
                    volumes = 0
                    rewatches = int(ls.get("num_times_rewatched") or 0)
                else:
                    status = "rewatching" if ls.get("is_rereading") else _MAL_MANGA_TO_SHIKI.get(raw_status, "planned")
                    episodes = 0
                    chapters = int(ls.get("num_chapters_read") or 0)
                    volumes = int(ls.get("num_volumes_read") or 0)
                    rewatches = int(ls.get("num_times_reread") or 0)

                pic = node.get("main_picture") or {}
                cover = pic.get("large") or pic.get("medium") or ""
                title = node.get("title") or f"#{mal_id}"
                updated_at = ls.get("updated_at") or _now_iso()

                rates.append({
                    "id": mal_id,
                    "user_id": int(db_user_id),
                    "target_id": mal_id,
                    "target_type": shiki_type,
                    "score": max(0, min(10, int(ls.get("score") or 0))),
                    "status": status,
                    "episodes": episodes,
                    "chapters": chapters,
                    "volumes": volumes,
                    "text": ls.get("comments") or "",
                    "rewatches": rewatches,
                    "created_at": updated_at,
                    "updated_at": updated_at,
                    "target_data": {
                        "id": mal_id,
                        "name": title,
                        "russian": title,
                        "kind": str(node.get("media_type") or "").lower(),
                        "score": node.get("mean"),
                        "status": str(node.get("status") or "").lower(),
                        "episodes": int(node.get("num_episodes") or 0) if shiki_type == "Anime" else 0,
                        "episodes_aired": int(node.get("num_episodes") or 0) if shiki_type == "Anime" else 0,
                        "chapters": int(node.get("num_chapters") or 0) if shiki_type == "Manga" else 0,
                        "volumes": int(node.get("num_volumes") or 0) if shiki_type == "Manga" else 0,
                        "duration": 0,
                        "season": "",
                        "aired_on": str(node.get("start_date") or ""),
                        "licensors": [],
                        "genres": [g.get("name") for g in (node.get("genres") or []) if isinstance(g, dict) and g.get("name")],
                        "studios": [s.get("name") for s in (node.get("studios") or []) if isinstance(s, dict) and s.get("name")],
                        "image": cover,
                    },
                })

            paging = payload.get("paging") or {}
            next_url = paging.get("next") or None
            params = None

    rates.sort(key=lambda x: x.get("updated_at") or "", reverse=True)
    return _enrich_rates_with_russian_metadata(rates)


def get_external_user_rates(db_user_id: int, provider: str, force_refresh: bool = False) -> List[Dict[str, Any]]:
    """Return cached or fresh Shikimori-compatible rates for an AniList or MAL user."""
    key = _cache_key(provider, db_user_id)
    now = time.time()
    if not force_refresh:
        with _rates_cache_lock:
            cached = _rates_cache.get(key)
            if cached and now < cached["expires_at"]:
                return cached["rates"]

    rates = _fetch_anilist_rates(db_user_id) if provider == "anilist" else _fetch_mal_rates(db_user_id)
    index = {(r["target_type"], int(r["target_id"])): r for r in rates}
    with _rates_cache_lock:
        _rates_cache[key] = {
            "rates": rates,
            "index": index,
            "expires_at": time.time() + _RATES_TTL,
        }
    return rates


def get_external_user_rate_for_target(
    db_user_id: int, provider: str, target_id: int, target_type: str = "Anime"
) -> Optional[Dict[str, Any]]:
    """O(1) lookup of a single anime/manga rate for an AniList or MAL user."""
    key = _cache_key(provider, db_user_id)
    now = time.time()
    with _rates_cache_lock:
        cached = _rates_cache.get(key)
        if cached and now < cached["expires_at"]:
            hit = cached["index"].get((str(target_type), int(target_id)))
            return dict(hit) if hit else None

    try:
        rates = get_external_user_rates(db_user_id, provider)
    except Exception as exc:
        logger.debug("External target rate lookup failed (%s): %s", provider, exc)
        return None

    for r in rates:
        if r["target_type"] == str(target_type) and int(r["target_id"]) == int(target_id):
            return dict(r)
    return None


def _log_external_history(db_user_id: int, target_id: int, target_type: str, description: str) -> None:
    try:
        conn = get_connection()
        try:
            _record_history(conn, db_user_id, target_id, target_type, description)
            conn.commit()
        finally:
            conn.close()
    except Exception as exc:
        logger.debug("Failed recording external history: %s", exc)


def upsert_external_user_rate(
    db_user_id: int, provider: str, target_id: int, validated: Dict[str, Any]
) -> Dict[str, Any]:
    """Create or update an anime/manga rate on AniList or MyAnimeList."""
    ttype = validated["target_type"]
    status = validated["status"]
    score = int(validated.get("score", 0))
    episodes = int(validated.get("episodes", 0)) if ttype == "Anime" else 0
    chapters = int(validated.get("chapters", 0)) if ttype != "Anime" else 0
    volumes = int(validated.get("volumes", 0)) if ttype != "Anime" else 0
    text = validated.get("text", "") or ""
    rewatches = int(validated.get("rewatches", 0))

    token = _get_provider_token(db_user_id, provider)
    now = _now_iso()

    if provider == "anilist":
        al_media_id = _resolve_anilist_media_id(token, target_id, ttype)
        al_status = _SHIKI_TO_ANILIST_STATUS.get(status, "PLANNING")
        mutation = """
        mutation SaveEntry(
          $mediaId: Int!,
          $status: MediaListStatus,
          $scoreRaw: Int,
          $progress: Int,
          $progressVolumes: Int,
          $repeat: Int,
          $notes: String
        ) {
          SaveMediaListEntry(
            mediaId: $mediaId,
            status: $status,
            scoreRaw: $scoreRaw,
            progress: $progress,
            progressVolumes: $progressVolumes,
            repeat: $repeat,
            notes: $notes
          ) {
            id
            status
            score(format: POINT_10)
            progress
            progressVolumes
            repeat
            notes
            updatedAt
          }
        }
        """
        variables: Dict[str, Any] = {
            "mediaId": al_media_id,
            "status": al_status,
            "scoreRaw": max(0, min(100, score * 10)),
            "progress": episodes if ttype == "Anime" else chapters,
            "repeat": rewatches,
            "notes": text,
        }
        if ttype != "Anime":
            variables["progressVolumes"] = volumes

        data = _anilist_gql(token, mutation, variables)
        entry = data.get("SaveMediaListEntry") or {}
        saved_id = int(entry.get("id") or target_id)
    else:
        # MyAnimeList API v2
        if ttype == "Anime":
            url = f"{MAL_API_BASE}/anime/{int(target_id)}/my_list_status"
            form_data: Dict[str, Any] = {
                "status": _SHIKI_TO_MAL_ANIME.get(status, "plan_to_watch"),
                "score": score,
                "num_watched_episodes": episodes,
                "is_rewatching": "true" if status == "rewatching" else "false",
                "num_times_rewatched": rewatches,
                "comments": text,
            }
        else:
            url = f"{MAL_API_BASE}/manga/{int(target_id)}/my_list_status"
            form_data = {
                "status": _SHIKI_TO_MAL_MANGA.get(status, "plan_to_read"),
                "score": score,
                "num_chapters_read": chapters,
                "num_volumes_read": volumes,
                "is_rereading": "true" if status == "rewatching" else "false",
                "num_times_reread": rewatches,
                "comments": text,
            }
        try:
            res = requests.put(
                url,
                headers={"Authorization": f"Bearer {token}"},
                data=form_data,
                timeout=12,
            )
        except requests.RequestException as exc:
            logger.error("MAL rate save network error: %s", exc)
            raise AppError("Не удалось сохранить оценку в MyAnimeList", 502)

        if res.status_code == 401:
            raise AppError("Токен MyAnimeList устарел — войдите заново", 401)
        if res.status_code not in (200, 201):
            logger.warning("MAL rate save returned %s: %s", res.status_code, res.text[:200])
            raise AppError(f"Ошибка сохранения в MyAnimeList ({res.status_code})", res.status_code)
        saved_id = int(target_id)

    invalidate_external_rates_cache(provider, db_user_id)

    labels = _STATUS_LABELS_RU if ttype == "Anime" else _MANGA_STATUS_LABELS_RU
    desc = f"Обновлено: «{labels.get(status, status)}»"
    if score > 0:
        desc += f", оценка {score}/10"
    _log_external_history(db_user_id, target_id, ttype, desc)

    return {
        "id": saved_id,
        "user_id": int(db_user_id),
        "target_id": int(target_id),
        "target_type": ttype,
        "score": score,
        "status": status,
        "episodes": episodes,
        "chapters": chapters,
        "volumes": volumes,
        "text": text,
        "rewatches": rewatches,
        "created_at": now,
        "updated_at": now,
    }


def increment_external_user_rate(
    db_user_id: int,
    provider: str,
    target_id: int,
    target_type: str = "Anime",
    total_count: int = 0,
) -> Dict[str, Any]:
    """Increment episode/chapter progress by +1 on AniList or MAL."""
    existing = get_external_user_rate_for_target(db_user_id, provider, target_id, target_type)
    current_val = (
        int(existing.get("episodes") or 0)
        if target_type == "Anime"
        else int(existing.get("chapters") or 0)
    ) if existing else 0

    new_val = current_val + 1
    if total_count > 0 and new_val > total_count:
        new_val = total_count

    status = (existing or {}).get("status") or "watching"
    if total_count > 0 and new_val >= total_count:
        status = "completed"
    elif status in ("planned", "on_hold", "dropped"):
        status = "watching"

    validated = {
        "target_type": target_type,
        "status": status,
        "score": int((existing or {}).get("score") or 0),
        "episodes": new_val if target_type == "Anime" else 0,
        "chapters": new_val if target_type != "Anime" else 0,
        "volumes": int((existing or {}).get("volumes") or 0) if target_type != "Anime" else 0,
        "text": (existing or {}).get("text") or "",
        "rewatches": int((existing or {}).get("rewatches") or 0),
    }
    return upsert_external_user_rate(db_user_id, provider, target_id, validated)


def delete_external_user_rate(
    db_user_id: int,
    provider: str,
    rate_id: Optional[int] = None,
    target_id: Optional[int] = None,
    target_type: str = "Anime",
) -> Optional[int]:
    """Delete an anime/manga rate from AniList or MyAnimeList."""
    token = _get_provider_token(db_user_id, provider)

    if provider == "anilist":
        entry_id = int(rate_id) if rate_id else 0
        if not entry_id and target_id:
            existing = get_external_user_rate_for_target(db_user_id, provider, int(target_id), target_type)
            if existing:
                entry_id = int(existing.get("id") or 0)
        if not entry_id:
            return None

        mutation = """
        mutation DeleteEntry($id: Int!) {
          DeleteMediaListEntry(id: $id) {
            deleted
          }
        }
        """
        _anilist_gql(token, mutation, {"id": entry_id})
        invalidate_external_rates_cache(provider, db_user_id)
        if target_id:
            _log_external_history(db_user_id, int(target_id), target_type, "Удалено из списка")
        return entry_id
    else:
        mal_id = int(target_id or rate_id or 0)
        if mal_id <= 0:
            return None
        path_kind = "anime" if target_type == "Anime" else "manga"
        url = f"{MAL_API_BASE}/{path_kind}/{mal_id}/my_list_status"
        try:
            res = requests.delete(url, headers={"Authorization": f"Bearer {token}"}, timeout=12)
        except requests.RequestException as exc:
            logger.error("MAL delete network error: %s", exc)
            raise AppError("Не удалось удалить из списка MyAnimeList", 502)

        if res.status_code == 404:
            invalidate_external_rates_cache(provider, db_user_id)
            return None
        if res.status_code not in (200, 204):
            raise AppError(f"Ошибка удаления в MyAnimeList ({res.status_code})", res.status_code)

        invalidate_external_rates_cache(provider, db_user_id)
        _log_external_history(db_user_id, mal_id, target_type, "Удалено из списка")
        return mal_id


def get_external_user_profile(db_user_id: int, provider: str) -> Optional[Dict[str, Any]]:
    """Build a Shikimori-compatible /api/profile payload (including stats) for AniList / MAL users."""
    user = get_user_by_id(db_user_id)
    if not user:
        return None

    try:
        rates = get_external_user_rates(db_user_id, provider)
    except Exception as exc:
        logger.debug("Could not fetch rates for %s profile stats: %s", provider, exc)
        rates = []

    anime_status_counts = {s: 0 for s in _ALL_STATUSES}
    manga_status_counts = {s: 0 for s in _ALL_STATUSES}
    anime_scores: Dict[int, int] = {}
    manga_scores: Dict[int, int] = {}

    for r in rates:
        ttype = r.get("target_type")
        st = r.get("status") if r.get("status") in _ALL_STATUSES else "planned"
        sc = int(r.get("score") or 0)
        if ttype == "Anime":
            anime_status_counts[st] += 1
            if sc > 0:
                anime_scores[sc] = anime_scores.get(sc, 0) + 1
        else:
            manga_status_counts[st] += 1
            if sc > 0:
                manga_scores[sc] = manga_scores.get(sc, 0) + 1

    def _status_list(counts: Dict[str, int], kind: str) -> List[Dict[str, Any]]:
        return [
            {"id": idx + 1, "grouped_id": st, "name": st, "size": counts[st], "type": kind}
            for idx, st in enumerate(_ALL_STATUSES)
        ]

    def _score_list(scores: Dict[int, int]) -> List[Dict[str, Any]]:
        return [{"name": str(k), "value": v} for k, v in sorted(scores.items())]

    anime_statuses = _status_list(anime_status_counts, "Anime")
    manga_statuses = _status_list(manga_status_counts, "Manga")

    ext_id = user.get("anilist_id") if provider == "anilist" else user.get("mal_id")
    label = "AniList" if provider == "anilist" else "MyAnimeList"
    nickname = (user.get("name") or "").strip() or f"{label} #{ext_id or user['id']}"

    return {
        "authenticated": True,
        "auth_provider": provider,
        "id": int(ext_id or user["id"]),
        "nickname": nickname,
        "avatar": user.get("avatar") or "/static/icons/icon-192.png?v=2",
        "stats": {
            "statuses": {"anime": anime_statuses, "manga": manga_statuses},
            "full_statuses": {"anime": anime_statuses, "manga": manga_statuses},
            "scores": {"anime": _score_list(anime_scores), "manga": _score_list(manga_scores)},
        },
    }


def get_external_user_favourites(db_user_id: int, provider: str) -> Dict[str, List[Dict[str, Any]]]:
    """Return favourites for AniList (live GraphQL) or MAL (local SQLite)."""
    if provider != "anilist":
        return get_local_user_favourites(db_user_id)

    token = _get_provider_token(db_user_id, "anilist")
    query = """
    query ViewerFavourites {
      Viewer {
        favourites {
          anime(perPage: 50) {
            nodes {
              id
              idMal
              title { romaji english }
              coverImage { large medium }
            }
          }
          manga(perPage: 50) {
            nodes {
              id
              idMal
              format
              title { romaji english }
              coverImage { large medium }
            }
          }
        }
      }
    }
    """
    try:
        data = _anilist_gql(token, query)
    except Exception as exc:
        logger.debug("AniList favourites fetch failed, falling back to local: %s", exc)
        return get_local_user_favourites(db_user_id)

    favs = ((data.get("Viewer") or {}).get("favourites") or {})
    result: Dict[str, List[Dict[str, Any]]] = {
        "animes": [],
        "mangas": [],
        "ranobe": [],
        "characters": [],
        "people": [],
    }

    anime_nodes = (favs.get("anime") or {}).get("nodes") or []
    manga_nodes = (favs.get("manga") or {}).get("nodes") or []

    anime_ids = [int(n["idMal"]) for n in anime_nodes if n and n.get("idMal")]
    ru_map: Dict[int, str] = {}
    if anime_ids:
        try:
            from services.ru_titles_service import get_cached_ru_titles
            ru_map = get_cached_ru_titles(anime_ids)
        except Exception:
            ru_map = {}

    for n in anime_nodes:
        if not n or not n.get("idMal"):
            continue
        mid = int(n["idMal"])
        t = (n.get("title") or {}).get("romaji") or (n.get("title") or {}).get("english") or f"#{mid}"
        img = (n.get("coverImage") or {}).get("large") or (n.get("coverImage") or {}).get("medium") or ""
        result["animes"].append({
            "id": mid,
            "name": t,
            "russian": ru_map.get(mid) or t,
            "image": img,
            "url": f"/animes/{mid}",
        })

    for n in manga_nodes:
        if not n or not n.get("idMal"):
            continue
        mid = int(n["idMal"])
        t = (n.get("title") or {}).get("romaji") or (n.get("title") or {}).get("english") or f"#{mid}"
        img = (n.get("coverImage") or {}).get("large") or (n.get("coverImage") or {}).get("medium") or ""
        bucket = "ranobe" if str(n.get("format") or "") == "NOVEL" else "mangas"
        result[bucket].append({
            "id": mid,
            "name": t,
            "russian": t,
            "image": img,
            "url": f"/mangas/{mid}",
        })

    # Merge any locally saved characters/people
    local_favs = get_local_user_favourites(db_user_id)
    result["characters"] = local_favs.get("characters", [])
    result["people"] = local_favs.get("people", [])
    return result


def toggle_external_favourite(
    db_user_id: int,
    provider: str,
    target_id: int,
    target_type: str,
    name: str = "",
    russian: str = "",
    image: str = "",
    url: str = "",
) -> bool:
    """Toggle favourite on AniList (for anime/manga) or in local SQLite (for MAL / characters / people)."""
    ttype = (target_type or "animes").lower()
    if provider == "anilist" and ttype in ("animes", "mangas", "ranobe"):
        token = _get_provider_token(db_user_id, "anilist")
        shiki_type = "Anime" if ttype == "animes" else "Manga"
        al_media_id = _resolve_anilist_media_id(token, target_id, shiki_type)
        field = "animeId" if ttype == "animes" else "mangaId"
        mutation = f"""
        mutation ToggleFav($id: Int!) {{
          ToggleFavourite({field}: $id) {{
            anime {{ nodes {{ id }} }}
            manga {{ nodes {{ id }} }}
          }}
        }}
        """
        data = _anilist_gql(token, mutation, {"id": al_media_id})
        favs = data.get("ToggleFavourite") or {}
        bucket = (favs.get("anime") if ttype == "animes" else favs.get("manga")) or {}
        nodes = bucket.get("nodes") or []
        return any(int(n.get("id") or 0) == al_media_id for n in nodes if isinstance(n, dict))

    return toggle_local_favourite(
        db_user_id,
        target_id=target_id,
        target_type=ttype,
        name=name,
        russian=russian,
        image=image,
        url=url,
    )


def get_external_user_history(db_user_id: int, provider: str, limit: int = 50) -> List[Dict[str, Any]]:
    """Return user's local change history for AniList / MAL accounts."""
    return get_local_user_history(db_user_id, limit=limit)
