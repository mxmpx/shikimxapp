import html as html_lib
import re
import time
import json
import threading
import logging
from concurrent.futures import ThreadPoolExecutor
from datetime import datetime
from html.parser import HTMLParser
from urllib.parse import urlparse
import requests
from flask import Blueprint, jsonify, session, request, Response, stream_with_context
from utils import (
    shiki_url,
    SHIKIMORI_BASE, APP_NAME, fetch_cached_api, fix_image_url,
    get_auth_headers, fetch_with_retry, fetch_user_rate,
    resolve_single_anime_poster_graphql, fetch_graphql, BoundedDict,
    background_executor
)
from database import get_connection
from errors import AppError, api_route
from services.external_scores import get_external_scores
from services.op_ed_service import get_anime_themes
from services.anilibria_client import fetch_anilibria_streams
from services.stream_resolver import (
    get_cached_or_inflight_segment,
    get_proxy_session,
    is_safe_public_url,
    resolve_embed_to_direct,
    rewrite_m3u8_playlist,
    trigger_next_prefetch,
)
from services.video_download import (
    build_video_download_response,
    cancel_download_job,
    get_download_job_status,
    serve_download_job_file,
    start_download_job,
)

logger = logging.getLogger("shikimxapp.anime")

_anime_base_cache = BoundedDict(maxsize=500)
_anime_cache_lock = threading.Lock()
_episodes_meta_cache = BoundedDict(maxsize=300)
_episodes_meta_lock = threading.Lock()

try:
    from services.video_aggregator import video_aggregator
except ImportError as exc:
    video_aggregator = None
    logging.getLogger("shikimxapp.anime").warning("video_aggregator unavailable: %s", exc)

anime_bp = Blueprint('anime', __name__)

def _build_anime_from_graphql(a, anime_id):
    """Построить структуру аниме из ответа GraphQL."""
    poster_obj = a.get("poster") or {}
    poster = poster_obj.get("originalUrl") or poster_obj.get("mainUrl") or ""

    status_map = {'released': 'Вышло', 'ongoing': 'Онгоинг', 'anons': 'Анонс'}
    kind_map = {'tv': 'ТВ Сериал', 'movie': 'Фильм', 'ova': 'OVA', 'ona': 'ONA', 'special': 'Спешл', 'music': 'Клип'}

    genres = [g.get("russian") or g.get("name") for g in a.get("genres", []) if g]
    studios = [s.get("name") for s in a.get("studios", []) if s and s.get("name")]
    studio_details = [
        {"id": int(s["id"]) if str(s.get("id") or "").isdigit() else None, "name": s["name"]}
        for s in (a.get("studios") or [])
        if isinstance(s, dict) and s.get("name")
    ]

    characters = []
    seen_ids = set()
    for item in a.get("characterRoles", []) or []:
        c = item.get("character") if isinstance(item, dict) else None
        if not c or not c.get("id"):
            continue
        cid = str(c["id"])
        if cid in seen_ids:
            continue
        seen_ids.add(cid)
        c_poster = (c.get("poster") or {}).get("mainUrl") or (c.get("poster") or {}).get("originalUrl") or ""
        roles = item.get("rolesRu") or item.get("rolesEn") or []
        characters.append({
            "id": c.get("id"),
            "name": c.get("russian") or c.get("name"),
            "japanese": c.get("japanese") or (c.get("name") if (c.get("russian") and c.get("name") != c.get("russian")) else ""),
            "image": fix_image_url(c_poster),
            "role": ", ".join(roles) if isinstance(roles, list) else str(roles),
            "url": shiki_url(c.get('url'))
        })

    related = []
    for r in a.get("related", []) or []:
        rel_ru = r.get("relationRu") or ""
        target = r.get("anime") or r.get("manga")
        if target:
            is_anime = bool(r.get("anime"))
            t_url = target.get("url") or (f"/animes/{target.get('id')}" if is_anime else f"/mangas/{target.get('id')}")
            poster_obj = target.get("poster") or {}
            poster_url = fix_image_url(poster_obj.get("mainUrl") or poster_obj.get("originalUrl"))
            related.append({
                "id": target.get("id"),
                "name": target.get("russian") or target.get("name"),
                "kind": rel_ru,
                "image": poster_url,
                "url": shiki_url(t_url)
            })

    screenshots = [
        fix_image_url(s.get("originalUrl") or s.get("x332Url"), high_res=True)
        for s in a.get("screenshots", []) if s
    ]

    videos = [
        {
            "id": v.get("id"),
            "url": v.get("url"),
            "name": v.get("name"),
            "kind": v.get("kind")
        }
        for v in a.get("videos", []) if v and v.get("url")
    ]

    aired_on = (a.get("airedOn") or {}).get("date") or str((a.get("airedOn") or {}).get("year") or "")
    released_on = (a.get("releasedOn") or {}).get("date") or str((a.get("releasedOn") or {}).get("year") or "")

    scores_stats = a.get("scoresStats") or []
    scored_by = sum(int(s.get("count") or 0) for s in scores_stats if isinstance(s, dict)) or None
    licensors = [str(l) for l in (a.get("licensors") or []) if l]

    themes = [
        g.get("russian") or g.get("name")
        for g in (a.get("genres") or [])
        if isinstance(g, dict) and (g.get("kind") or "").lower() == "theme"
    ]
    genres_only = [
        g.get("russian") or g.get("name")
        for g in (a.get("genres") or [])
        if isinstance(g, dict) and (g.get("kind") or "").lower() != "theme"
    ]

    return {
        "id": a.get("id"),
        "name": a.get("name"),
        "russian": a.get("russian") or a.get("name"),
        "image": fix_image_url(poster, high_res=True),
        "kind": kind_map.get(a.get("kind"), (a.get("kind") or "").upper()),
        "score": a.get("score"),
        "scored_by": scored_by,
        "status": status_map.get(a.get("status"), a.get("status")),
        "episodes": a.get("episodes"),
        "episodes_aired": a.get("episodesAired") or a.get("episodes_aired"),
        "next_episode_at": a.get("nextEpisodeAt") or "",
        "duration": a.get("duration"),
        "aired_on": aired_on,
        "released_on": released_on,
        "rating": (a.get("rating") or "").upper(),
        "genres": genres_only if themes else genres,
        "themes": themes,
        "studios": studios,
        "studio_details": studio_details,
        "fandate": None,
        "franchise": a.get("franchise"),
        "description": a.get("descriptionHtml") or a.get("description") or "Описание отсутствует.",
        "shikimori_url": f"https://shikimori.io/animes/{anime_id}",
        "user_rate": None,
        "synonyms": a.get("synonyms", []),
        "japanese": a.get("japanese") or [],
        "english": a.get("english") or [],
        "statuses_stats": a.get("statusesStats") or [],
        "scores_stats": scores_stats,
        "related": related[:12],
        "characters": characters[:30],
        "screenshots": screenshots,
        "external_scores": [],
        "video": videos,
        "licensed_by": licensors
    }

def _build_anime_result(data, anime_id, characters_data=None):
    poster = fix_image_url(data.get("image"), high_res=True)
    if not poster or "missing_" in poster:
        poster = resolve_single_anime_poster_graphql(anime_id)


    genres = [g.get("russian") or g.get("name") for g in data.get("genres", [])]
    studios = [s.get("name") for s in data.get("studios", [])]
    studio_details = [
        {"id": int(s["id"]) if str(s.get("id") or "").isdigit() else None, "name": s["name"]}
        for s in (data.get("studios") or [])
        if isinstance(s, dict) and s.get("name")
    ]

    status_map = {'released': 'Вышло', 'ongoing': 'Онгоинг', 'anons': 'Анонс'}
    kind_map = {'tv': 'ТВ Сериал', 'movie': 'Фильм', 'ova': 'OVA', 'ona': 'ONA', 'special': 'Спешл', 'music': 'Клип'}

    roles = characters_data if isinstance(characters_data, list) else []
    characters = []
    seen_ids = set()
    for item in roles:
        c = item.get("character") if isinstance(item, dict) else None
        if not c or not c.get("id"):
            continue
        cid = c["id"]
        if cid in seen_ids:
            continue
        seen_ids.add(cid)
        character_roles = item.get("roles_russian") or item.get("roles") or []
        characters.append({
            "id": c.get("id"),
            "name": c.get("russian") or c.get("name"),
            "japanese": c.get("name") if (c.get("russian") and c.get("name") != c.get("russian")) else "",
            "image": fix_image_url(c.get("image")),
            "role": ", ".join(character_roles) if character_roles else "",
            "url": shiki_url(c.get('url'))
        })

    return {
        "id": data.get("id"),
        "name": data.get("name"),
        "russian": data.get("russian") or data.get("name"),
        "image": poster,
        "kind": kind_map.get(data.get("kind"), (data.get("kind") or "").upper()),
        "score": data.get("score"),
        "scored_by": data.get("scored_by"),
        "status": status_map.get(data.get("status"), data.get("status")),
        "episodes": data.get("episodes"),
        "episodes_aired": data.get("episodes_aired"),
        "next_episode_at": data.get("next_episode_at") or "",
        "duration": data.get("duration"),
        "aired_on": data.get("aired_on"),
        "released_on": data.get("released_on"),
        "rating": (data.get("rating") or "").upper(),
        "genres": [
            g.get("russian") or g.get("name")
            for g in (data.get("genres") or [])
            if isinstance(g, dict) and (g.get("kind") or "").lower() != "theme"
        ] or genres,
        "themes": [
            g.get("russian") or g.get("name")
            for g in (data.get("genres") or [])
            if isinstance(g, dict) and (g.get("kind") or "").lower() == "theme"
        ],
        "studios": studios,
        "studio_details": studio_details,
        "fandate": data.get("fandate"),
        "franchise": data.get("franchise"),
        "description": data.get("description_html") or data.get("description") or "Описание отсутствует.",
        "shikimori_url": f"https://shikimori.io/animes/{anime_id}",
        "user_rate": None,
        "synonyms": data.get("synonyms", []),
        "japanese": data.get("japanese", []),
        "english": data.get("english", []),
        "statuses_stats": [
            {"status": s.get("name"), "count": s.get("value")}
            for s in (data.get("rates_statuses_stats") or [])
        ],
        "scores_stats": [
            {"score": s.get("name"), "count": s.get("value")}
            for s in (data.get("rates_scores_stats") or [])
        ],
        "related": [
            {
                "id": r.get("anime") and r["anime"].get("id") or r.get("manga") and r["manga"].get("id"),
                "name": (r.get("anime") and r["anime"].get("russian") or r.get("anime") and r["anime"].get("name") or r.get("manga") and r["manga"].get("russian") or r.get("manga") and r["manga"].get("name")),
                "kind": r.get("relation") or r.get("relation_russian"),
                "image": fix_image_url((r.get("anime") and r["anime"].get("image") and (r["anime"]["image"].get("original") or r["anime"]["image"].get("preview"))) or (r.get("manga") and r["manga"].get("image") and (r["manga"]["image"].get("original") or r["manga"]["image"].get("preview")))),
                "url": shiki_url((r.get("anime") or r.get("manga") or {}).get('url'))
            }
            for r in data.get("related", [])[:12]
            if r.get("anime") or r.get("manga")
        ],
        "characters": characters[:30],
        "screenshots": [fix_image_url(s, high_res=True) for s in data.get("screenshots", []) if s],
        "external_scores": data.get("external_scores", []),
        "video": data.get("video") or data.get("video_trailers") or [],
        "licensed_by": [l.get("name") for l in data.get("licensed_by", []) if l.get("name")]
    }

def _get_cached_external_links_or_fetch_bg(anime_id: int) -> list:
    """Return cached external links immediately; fetch in background if not cached yet."""
    ext_url = f"{SHIKIMORI_BASE}/api/animes/{anime_id}/external_links"
    now = time.time()
    conn = None
    try:
        conn = get_connection()
        row = conn.execute("SELECT data, expires_at FROM api_cache WHERE url = ?", (ext_url,)).fetchone()
        if row and now < row["expires_at"]:
            return json.loads(row["data"])
    except Exception as exc:
        logger.debug("External links cache read failed for anime %s: %s", anime_id, exc)
    finally:
        if conn is not None:
            conn.close()

    # Not cached: trigger non-blocking background fetch so subsequent requests have it
    def _bg_fetch_ext():
        try:
            fetch_cached_api(ext_url, {"User-Agent": APP_NAME}, ttl=86400)
        except Exception as exc:
            logger.debug("Background external links fetch failed for anime %s: %s", anime_id, exc)

    try:
        background_executor.submit(_bg_fetch_ext)
    except Exception as exc:
        logger.debug("Failed to submit external links background fetch for anime %s: %s", anime_id, exc)

    return []


def _save_anime_persistent(anime_id: int, anime_obj: dict, ttl: int = 86400):
    """Save full anime object to both RAM cache and SQLite persistent cache."""
    now = time.time()
    expires_at = now + ttl
    with _anime_cache_lock:
        _anime_base_cache[anime_id] = {"data": dict(anime_obj), "expires_at": expires_at}
    conn = None
    try:
        conn = get_connection()
        conn.execute(
            "INSERT OR REPLACE INTO api_cache (url, data, expires_at) VALUES (?, ?, ?)",
            (f"anime_full:{anime_id}", json.dumps(anime_obj), int(expires_at))
        )
        conn.commit()
    except Exception as exc:
        logger.debug("Failed writing anime persistent cache: %s", exc)
    finally:
        if conn is not None:
            conn.close()


@anime_bp.route("/api/anime/<int:anime_id>", methods=["GET"])
@api_route
def get_anime_details(anime_id):
    now = time.time()
    # 1. RAM Cache check (O(1), <0.1ms)
    with _anime_cache_lock:
        cached = _anime_base_cache.get(anime_id)
        if cached and now < cached["expires_at"]:
            result = dict(cached["data"])
            result["user_rate"] = fetch_user_rate(anime_id, "Anime")
            return jsonify(result)

    # 2. SQLite Persistent Cache check (1-2ms, survives restarts)
    cache_key = f"anime_full:{anime_id}"
    conn = None
    try:
        conn = get_connection()
        row = conn.execute(
            "SELECT data, expires_at FROM api_cache WHERE url = ?", (cache_key,)
        ).fetchone()
        if row and now < row["expires_at"]:
            cached_data = json.loads(row["data"])
            with _anime_cache_lock:
                _anime_base_cache[anime_id] = {"data": cached_data, "expires_at": row["expires_at"]}
            result = dict(cached_data)
            result["user_rate"] = fetch_user_rate(anime_id, "Anime")
            return jsonify(result)
    except Exception as exc:
        logger.debug("Anime SQLite cache lookup error: %s", exc)
    finally:
        if conn is not None:
            conn.close()

    # 3. Попытка загрузки через единый GraphQL-запрос со всеми связями
    query = """
    query AnimeDetails($id: String!) {
      animes(ids: $id, limit: 1) {
        id
        name
        russian
        kind
        score
        status
        episodes
        episodesAired
        nextEpisodeAt
        duration
        rating
        descriptionHtml
        description
        airedOn { year date }
        releasedOn { year date }
        poster { originalUrl mainUrl }
        genres { id name russian kind }
        studios { id name }
        synonyms
        japanese
        english
        scoresStats { score count }
        statusesStats { status count }
        licensors
        franchise
        url
        screenshots { id originalUrl x332Url }
        characterRoles {
          rolesRu
          rolesEn
          character {
            id
            name
            russian
            japanese
            poster { mainUrl originalUrl }
            url
          }
        }
        related {
          relationRu
          anime { id name russian poster { mainUrl originalUrl } url }
          manga { id name russian poster { mainUrl originalUrl } url }
        }
        videos {
          id
          name
          url
          kind
        }
      }
    }
    """
    try:
        gql_data = fetch_graphql(query, {"id": str(anime_id)}, ttl=3600)
        if gql_data and isinstance(gql_data.get("animes"), list) and len(gql_data["animes"]) > 0:
            logger.debug("Anime details loaded via GraphQL for anime_id=%s", anime_id)
            anime_obj = _build_anime_from_graphql(gql_data["animes"][0], anime_id)
            anime_obj["external_links"] = _get_cached_external_links_or_fetch_bg(anime_id)
            _save_anime_persistent(anime_id, anime_obj, ttl=86400)
            resp = dict(anime_obj)
            resp["user_rate"] = fetch_user_rate(anime_id, "Anime")
            return jsonify(resp)
    except Exception as exc:
        logger.warning("GraphQL anime details failed for %s, fallback to REST: %s", anime_id, exc)

    # 4. Резервный REST путь, если GraphQL недоступен
    headers = {"User-Agent": APP_NAME}
    anime_url = f"{SHIKIMORI_BASE}/api/animes/{anime_id}"

    data = fetch_cached_api(anime_url, headers, ttl=3600)
    if not data or not isinstance(data, dict):
        from services.fallback_catalog_service import fetch_anime_details_fallback
        fb_anime = fetch_anime_details_fallback(anime_id)
        if fb_anime:
            logger.info("Anime details served via exact-ID AniList/Jikan fallback: anime_id=%s", anime_id)
            _save_anime_persistent(anime_id, fb_anime, ttl=900)
            resp = dict(fb_anime)
            resp["user_rate"] = fetch_user_rate(anime_id, "Anime")
            return jsonify(resp)
        logger.warning("Anime data unavailable for anime_id=%s", anime_id)
        raise AppError("Не удалось получить данные с Shikimori", 502)

    screenshots_url = f"{SHIKIMORI_BASE}/api/animes/{anime_id}/screenshots"
    screenshots_data = fetch_cached_api(screenshots_url, headers, ttl=3600)
    if isinstance(screenshots_data, list) and screenshots_data:
        data["screenshots"] = screenshots_data

    roles_url = f"{SHIKIMORI_BASE}/api/animes/{anime_id}/roles"
    roles_data = fetch_cached_api(roles_url, headers, ttl=3600)

    logger.debug("Anime details loaded via REST fallback: anime_id=%s", anime_id)
    anime_obj = _build_anime_result(data, anime_id, characters_data=roles_data)
    anime_obj["external_links"] = _get_cached_external_links_or_fetch_bg(anime_id)
    _save_anime_persistent(anime_id, anime_obj, ttl=86400)
    resp = dict(anime_obj)
    resp["user_rate"] = fetch_user_rate(anime_id, "Anime")
    return jsonify(resp)


_anime_community_cache = BoundedDict(maxsize=500)
_anime_community_cache_lock = threading.Lock()


@anime_bp.route("/api/anime/<int:anime_id>/members", methods=["GET"])
@api_route
def get_anime_community_members(anime_id):
    """
    Fetch real Shikimori community members and friends for this anime.
    Returns real user profiles and avatars from Shikimori API/GraphQL.
    """
    now = time.time()
    from services.local_account_service import is_google_session
    from services.external_providers_service import is_external_tracker_session

    user_id = session.get("user_id")
    auth_headers = get_auth_headers()
    is_authorized = bool(user_id and auth_headers) or is_google_session() or is_external_tracker_session()

    # 1. Check cached community data (TTL: 1 hour)
    cached_community = None
    with _anime_community_cache_lock:
        entry = _anime_community_cache.get(anime_id)
        if entry and now < entry["expires_at"]:
            cached_community = entry["data"]

    if not isinstance(cached_community, list):
        cached_community = None

    if cached_community is None:
        # Fetch real user rates for this anime from Shikimori
        rates_url = f"{SHIKIMORI_BASE}/api/v2/user_rates?target_id={anime_id}&target_type=Anime&limit=40"
        headers = {"User-Agent": APP_NAME}
        raw_rates = fetch_cached_api(rates_url, headers, ttl=3600, max_retries=2, timeout=4.0) or []

        status_map = {
            "watching": ("Смотрю", "#38bdf8"),
            "completed": ("Просмотрено", "#4ade80"),
            "planned": ("В планах", "#818cf8"),
            "on_hold": ("Отложено", "#facc15"),
            "dropped": ("Брошено", "#ef4444"),
            "rewatching": ("Пересматриваю", "#06b6d4"),
        }

        user_rate_info = {}
        if isinstance(raw_rates, list):
            for rate in raw_rates:
                uid = str(rate.get("user_id"))
                st = rate.get("status", "watching")
                ru_st, color = status_map.get(st, ("Смотрю", "#38bdf8"))
                if uid not in user_rate_info:
                    user_rate_info[uid] = {
                        "status": ru_st,
                        "status_color": color,
                        "score": rate.get("score", 0),
                    }

        # Only numeric Shikimori user ids may be interpolated into the GraphQL query.
        uids = [str(uid) for uid in user_rate_info.keys() if str(uid).isdigit()][:24]
        community_users = []
        if uids:
            alias_queries = "\n".join(
                f'u{uid}: users(ids: "{uid}") {{ id nickname avatarUrl }}'
                for uid in uids
            )
            gql_query = f"query {{\n{alias_queries}\n}}"
            try:
                gql_res = fetch_graphql(gql_query, ttl=3600)
                if gql_res and isinstance(gql_res, dict):
                    for uid in uids:
                        u_list = gql_res.get(f"u{uid}") or []
                        if u_list and isinstance(u_list, list) and u_list[0].get("avatarUrl"):
                            u = u_list[0]
                            try:
                                user_numeric_id = int(u["id"])
                            except (KeyError, TypeError, ValueError):
                                continue
                            info = user_rate_info.get(uid, {})
                            avatar = fix_image_url(u.get("avatarUrl"))
                            community_users.append({
                                "id": user_numeric_id,
                                "name": u.get("nickname") or f"Пользователь {uid}",
                                "avatar": avatar,
                                "status": info.get("status", "Смотрю"),
                                "status_color": info.get("status_color", "#38bdf8"),
                                "score": info.get("score", 0)
                            })
            except Exception as exc:
                logger.debug("Failed resolving community avatars via GraphQL: %s", exc)

        cached_community = community_users
        # Empty result usually means Shikimori timed out: cache it briefly so every page
        # view does not wait ~8 s on the same failing upstream call.
        with _anime_community_cache_lock:
            _anime_community_cache[anime_id] = {
                "data": community_users,
                "expires_at": now + (3600 if community_users else 120)
            }

    # 2. Check user's real friends if authorized
    friends_watching = []
    if is_authorized:
        try:
            friends_url = f"{SHIKIMORI_BASE}/api/users/{user_id}/friends"
            raw_friends = fetch_cached_api(friends_url, auth_headers, ttl=900) or []
            if isinstance(raw_friends, list) and raw_friends:
                friend_map = {str(f.get("id")): f for f in raw_friends if f.get("id")}
                for u in cached_community:
                    uid_str = str(u["id"])
                    if uid_str in friend_map:
                        f_info = friend_map[uid_str]
                        f_avatar = fix_image_url(f_info.get("avatar") or (f_info.get("image") or {}).get("x160") or u["avatar"])
                        friends_watching.append({
                            "id": u["id"],
                            "name": f_info.get("nickname") or u["name"],
                            "avatar": f_avatar,
                            "status": u["status"],
                            "status_color": u["status_color"],
                            "score": u["score"]
                        })
        except Exception as exc:
            logger.debug("Error checking friends for anime %s: %s", anime_id, exc)

    # 3. Community watchers for display (active viewers)
    community_watchers = [
        u for u in cached_community
        if u["status"] in ("Смотрю", "Просмотрено", "Пересматриваю")
    ][:4]
    if not community_watchers:
        community_watchers = cached_community[:4]

    return jsonify({
        "is_authorized": is_authorized,
        "friends": friends_watching,
        "community_watchers": community_watchers,
        "favorites": cached_community[:18],
        "total_favorites": len(cached_community)
    })




@anime_bp.route("/api/anime/<int:anime_id>/anicli", methods=["GET"])
@anime_bp.route("/api/anime/<int:anime_id>/video", methods=["GET"])
@api_route
def get_anicli_stream(anime_id):
    custom_title = request.args.get("title", "").strip()

    if not video_aggregator:
        raise AppError("Сервис video_aggregator недоступен", 500, logging.ERROR)

    headers = {"User-Agent": APP_NAME}
    url = f"{SHIKIMORI_BASE}/api/animes/{anime_id}"
    anime_data = fetch_cached_api(url, headers, ttl=3600) or {}

    titles_pool = []
    if custom_title:
        titles_pool.append(custom_title)
    if anime_data.get("russian") and anime_data["russian"] not in titles_pool:
        titles_pool.append(anime_data["russian"])
    if anime_data.get("name") and anime_data["name"] not in titles_pool:
        titles_pool.append(anime_data["name"])

    # Добавляем синонимы только при недостатке основных названий (не более 3 всего)
    if len(titles_pool) < 2:
        synonyms = anime_data.get("synonyms") or []
        if isinstance(synonyms, list):
            for s in synonyms:
                if s and s not in titles_pool:
                    titles_pool.append(s)
                    if len(titles_pool) >= 2:
                        break

    titles_pool = [t for t in titles_pool if t and len(t.strip()) > 1][:3]
    if not titles_pool:
        titles_pool = [f"Anime {anime_id}"]

    data = video_aggregator.get_aggregated_streams(
        anime_id, titles_pool, expected_episodes=anime_data.get("episodes")
    )
    if not data or not data.get("episodes"):
        logger.info("No video streams found for anime_id=%s titles=%s", anime_id, titles_pool[:3])
        raise AppError(f"Не удалось найти доступные плееры для '{titles_pool[0]}'", 404)

    logger.info(
        "Video streams loaded: anime_id=%s sources=%s episodes=%d",
        anime_id,
        data.get("sources_found", []),
        data.get("total_episodes", 0),
    )
    return jsonify(data)


def _resolve_entity_poster_graphql(entity_type: str, entity_id: int) -> str:
    """Resolve high-res poster URL via Shikimori GraphQL when REST returns missing_original."""
    if entity_type not in ("characters", "people"):
        return ""
    query = f"""
    query ($ids: String) {{
      {entity_type}(ids: $ids, limit: 1) {{
        id
        poster {{ originalUrl mainUrl }}
      }}
    }}
    """
    try:
        gql = fetch_graphql(query, {"ids": str(entity_id)}, ttl=86400)
        items = gql.get(entity_type) if isinstance(gql, dict) else None
        if isinstance(items, list) and items:
            p = items[0].get("poster") or {}
            raw = p.get("originalUrl") or p.get("mainUrl") or ""
            if raw:
                return fix_image_url(raw, high_res=True)
    except Exception as exc:
        logger.debug("GraphQL poster fallback failed for %s/%s: %s", entity_type, entity_id, exc)
    return ""


@anime_bp.route("/api/character/<int:char_id>", methods=["GET"])
@api_route
def get_character_details(char_id):
    headers = {"User-Agent": APP_NAME}
    url = f"{SHIKIMORI_BASE}/api/characters/{char_id}"

    data = fetch_cached_api(url, headers, ttl=3600)
    if not data or not isinstance(data, dict):
        from services.fallback_catalog_service import fetch_character_details_fallback
        fb_char = fetch_character_details_fallback(char_id)
        if fb_char:
            logger.info("Character details served via exact-ID Jikan fallback: char_id=%s", char_id)
            return jsonify(fb_char)
        logger.warning("Character data unavailable for char_id=%s", char_id)
        raise AppError("Не удалось получить данные о персонаже", 502)

    poster = fix_image_url(data.get("image"), high_res=True)
    if not poster or "missing_" in poster:
        gql_poster = _resolve_entity_poster_graphql("characters", char_id)
        if gql_poster:
            poster = gql_poster
    animes = [
        {
            "id": a.get("id"),
            "name": a.get("russian") or a.get("name"),
            "original_name": a.get("name"),
            "role": a.get("role"),
            "kind": (a.get("kind") or "").upper(),
            "score": str(a.get("score")) if a.get("score") else "",
            "image": fix_image_url(a.get("image")),
        }
        for a in data.get("animes", [])
    ]
    mangas = [
        {
            "id": m.get("id"),
            "name": m.get("russian") or m.get("name"),
            "original_name": m.get("name"),
            "role": m.get("role"),
            "kind": (m.get("kind") or "").upper(),
            "score": str(m.get("score")) if m.get("score") else "",
            "image": fix_image_url(m.get("image")),
        }
        for m in data.get("mangas", [])
    ]

    seyu = [
        {
            "id": s.get("id"),
            "name": s.get("russian") or s.get("name"),
            "original_name": s.get("name"),
            "image": fix_image_url(s.get("image")),
            "url": shiki_url(s.get('url'))
        }
        for s in data.get("seyu", [])
    ]

    logger.debug("Character loaded: char_id=%s animes=%d mangas=%d", char_id, len(animes), len(mangas))
    return jsonify({
        "id": data.get("id"),
        "name": data.get("name"),
        "russian": data.get("russian") or data.get("name"),
        "japanese": data.get("japanese") or "",
        "altname": data.get("altname") or "",
        "synonyms": data.get("synonyms") or [],
        "image": poster,
        "description": data.get("description_html") or data.get("description") or "",
        "animes": animes,
        "mangas": mangas,
        "seyu": seyu,
        "shikimori_url": shiki_url(data.get("url"), f"{SHIKIMORI_BASE}/characters/{char_id}"),
    })


def _format_shiki_date_obj(date_obj) -> str:
    """Format Shikimori {year, month, day} dict into DD.MM.YYYY or YYYY."""
    if not isinstance(date_obj, dict):
        return ""
    y = date_obj.get("year")
    m = date_obj.get("month")
    d = date_obj.get("day")
    if y and m and d:
        return f"{int(d):02d}.{int(m):02d}.{int(y)}"
    if y and m:
        return f"{int(m):02d}.{int(y)}"
    if y:
        return str(y)
    return ""


@anime_bp.route("/api/person/<int:person_id>", methods=["GET"])
@api_route
def get_person_details(person_id):
    headers = {"User-Agent": APP_NAME}
    url = f"{SHIKIMORI_BASE}/api/people/{person_id}"

    data = fetch_cached_api(url, headers, ttl=3600)
    if not data or not isinstance(data, dict):
        from services.fallback_catalog_service import fetch_person_details_fallback
        fb_person = fetch_person_details_fallback(person_id)
        if fb_person:
            logger.info("Person details served via exact-ID Jikan fallback: person_id=%s", person_id)
            return jsonify(fb_person)
        logger.warning("Person data unavailable for person_id=%s", person_id)
        raise AppError("Не удалось получить данные о персоне", 502)

    poster = fix_image_url(data.get("image"), high_res=True)
    if not poster or "missing_" in poster:
        gql_poster = _resolve_entity_poster_graphql("people", person_id)
        if gql_poster:
            poster = gql_poster

    # Voice acting roles: pair characters with animes
    voice_roles = []
    for entry in data.get("roles") or []:
        if not isinstance(entry, dict):
            continue
        chars = [
            {
                "id": c.get("id"),
                "name": c.get("russian") or c.get("name"),
                "original_name": c.get("name") or "",
                "image": fix_image_url(c.get("image")),
            }
            for c in (entry.get("characters") or [])
            if isinstance(c, dict) and c.get("id")
        ]
        animes = [
            {
                "id": a.get("id"),
                "name": a.get("russian") or a.get("name"),
                "original_name": a.get("name") or "",
                "kind": (a.get("kind") or "").upper(),
                "score": str(a.get("score")) if a.get("score") else "",
                "image": fix_image_url(a.get("image")),
            }
            for a in (entry.get("animes") or [])
            if isinstance(a, dict) and a.get("id")
        ]
        if chars or animes:
            voice_roles.append({"characters": chars, "animes": animes})

    # Staff / author works (anime & manga)
    works = []
    for w in data.get("works") or []:
        if not isinstance(w, dict):
            continue
        anime_obj = w.get("anime")
        manga_obj = w.get("manga")
        target = anime_obj or manga_obj
        if not isinstance(target, dict) or not target.get("id"):
            continue
        works.append({
            "id": target.get("id"),
            "media_type": "anime" if anime_obj else "manga",
            "name": target.get("russian") or target.get("name"),
            "original_name": target.get("name") or "",
            "kind": (target.get("kind") or "").upper(),
            "score": str(target.get("score")) if target.get("score") else "",
            "role": w.get("role") or "",
            "image": fix_image_url(target.get("image")),
        })

    grouped_roles = [
        {"role": str(pair[0]), "count": int(pair[1])}
        for pair in (data.get("groupped_roles") or [])
        if isinstance(pair, (list, tuple)) and len(pair) >= 2
    ]

    website = (data.get("website") or "").strip()
    if website and not website.startswith(("http://", "https://")):
        website = ""

    logger.debug(
        "Person loaded: person_id=%s voice_roles=%d works=%d",
        person_id, len(voice_roles), len(works)
    )
    return jsonify({
        "id": data.get("id"),
        "name": data.get("name") or "",
        "russian": data.get("russian") or data.get("name") or "",
        "japanese": data.get("japanese") or "",
        "job_title": data.get("job_title") or "",
        "birth_on": _format_shiki_date_obj(data.get("birth_on")),
        "deceased_on": _format_shiki_date_obj(data.get("deceased_on")),
        "website": website,
        "image": poster,
        "grouped_roles": grouped_roles,
        "roles": voice_roles,
        "works": works,
        "shikimori_url": shiki_url(data.get("url"), f"{SHIKIMORI_BASE}/people/{person_id}"),
    })


@anime_bp.route("/api/club/<int:club_id>", methods=["GET"])
@api_route
def get_club_details(club_id):
    headers = {"User-Agent": APP_NAME}
    url = f"{SHIKIMORI_BASE}/api/clubs/{club_id}"

    data = fetch_cached_api(url, headers, ttl=3600)
    if not data or not isinstance(data, dict):
        logger.warning("Club data unavailable for club_id=%s", club_id)
        raise AppError("Не удалось получить данные о клубе", 502)

    logo = fix_image_url(data.get("logo") or data.get("image"))
    raw_members = data.get("members") or []
    if not isinstance(raw_members, list):
        raw_members = []

    members_preview = [
        {
            "id": m.get("id"),
            "nickname": m.get("nickname") or "",
            "avatar": fix_image_url(m.get("image") or m.get("avatar")),
        }
        for m in raw_members[:60]
        if isinstance(m, dict) and m.get("id")
    ]

    def _norm_media(raw_list):
        if not isinstance(raw_list, list):
            return []
        return [
            {
                "id": item.get("id"),
                "name": item.get("russian") or item.get("name") or "",
                "original_name": item.get("name") or "",
                "kind": (item.get("kind") or "").upper(),
                "score": str(item.get("score")) if item.get("score") and str(item.get("score")) != "0.0" else "",
                "image": fix_image_url(item.get("image")),
            }
            for item in raw_list
            if isinstance(item, dict) and item.get("id")
        ]

    animes_list = _norm_media(data.get("animes"))
    mangas_list = _norm_media(data.get("mangas"))
    characters_list = _norm_media(data.get("characters"))

    raw_images = data.get("images") or []
    images_list = [
        {
            "id": img.get("id"),
            "original_url": fix_image_url(img.get("original_url") or img.get("main_url") or ""),
            "preview_url": fix_image_url(img.get("preview_url") or img.get("main_url") or img.get("original_url") or ""),
        }
        for img in (raw_images if isinstance(raw_images, list) else [])
        if isinstance(img, dict) and (img.get("original_url") or img.get("preview_url") or img.get("main_url"))
    ]

    logger.debug(
        "Club loaded: club_id=%s members=%d animes=%d mangas=%d chars=%d images=%d",
        club_id, len(raw_members), len(animes_list), len(mangas_list), len(characters_list), len(images_list)
    )
    return jsonify({
        "id": data.get("id"),
        "name": data.get("name"),
        "image": logo,
        "topic_id": data.get("topic_id") or data.get("thread_id"),
        "is_private": data.get("join_policy") == "owner_invitation",
        "is_censored": bool(data.get("is_censored")),
        "join_policy": data.get("join_policy") or "",
        "comment_policy": data.get("comment_policy") or "",
        "members_count": len(raw_members),
        "members": members_preview,
        "animes_count": len(animes_list),
        "animes": animes_list,
        "mangas_count": len(mangas_list),
        "mangas": mangas_list,
        "characters_count": len(characters_list),
        "characters": characters_list,
        "images_count": len(images_list),
        "images": images_list,
        "description": data.get("description_html") or data.get("description") or "",
        "shikimori_url": f"{SHIKIMORI_BASE}/clubs/{data.get('id')}",
    })


@anime_bp.route("/api/club/<int:club_id>/content", methods=["GET"])
@api_route
def get_club_content(club_id):
    headers = {"User-Agent": APP_NAME}

    def _fetch_list(sub: str):
        raw = fetch_cached_api(f"{SHIKIMORI_BASE}/api/clubs/{club_id}/{sub}?limit=30", headers, ttl=1800)
        if not isinstance(raw, list):
            return []
        return [
            {
                "id": item.get("id"),
                "name": item.get("russian") or item.get("name") or "",
                "original_name": item.get("name") or "",
                "kind": (item.get("kind") or "").upper(),
                "score": str(item.get("score")) if item.get("score") else "",
                "image": fix_image_url(item.get("image")),
            }
            for item in raw
            if isinstance(item, dict) and item.get("id")
        ]

    return jsonify({
        "animes": _fetch_list("animes"),
        "mangas": _fetch_list("mangas"),
        "characters": _fetch_list("characters"),
    })


@anime_bp.route("/api/video/resolve", methods=["GET"])
@api_route
def resolve_video_stream():
    """Extract direct HLS/MP4 quality streams from an embed URL for ShikiPlayer."""
    embed_url = (request.args.get("url") or "").strip()
    if not embed_url:
        return jsonify({"resolved": False, "sources": []}), 400
    return jsonify(resolve_embed_to_direct(embed_url))


@anime_bp.route("/api/video/proxy", methods=["GET"])
def proxy_video_stream():
    """Stream HLS playlists (with rewritten segment URLs + parallel server-side prefetch)
    and video chunks with HTTP keep-alive, CORS & Referer support."""
    target_url = (request.args.get("url") or "").strip()
    referer = (request.args.get("ref") or "").strip()
    if not target_url or not is_safe_public_url(target_url):
        return Response("Forbidden URL", status=403)

    range_header = request.headers.get("Range")
    is_m3u8_url = ".m3u8" in target_url.lower()

    # Fast path: serve prefetched/cached HLS segment from RAM in ~1ms and prefetch next chunks
    if not range_header and not is_m3u8_url:
        hit = get_cached_or_inflight_segment(target_url)
        if hit is not None:
            trigger_next_prefetch(target_url)
            data, seg_ctype = hit
            return Response(
                data,
                status=200,
                content_type=seg_ctype,
                headers={
                    "Content-Length": str(len(data)),
                    "Cache-Control": "public, max-age=300",
                    "X-Shiki-Cache": "HIT",
                },
            )

    headers = {
        "User-Agent": (
            "Mozilla/5.0 (Windows NT 10.0; Win64; x64) "
            "AppleWebKit/537.36 (KHTML, like Gecko) Chrome/126.0.0.0 Safari/537.36"
        )
    }
    if referer and is_safe_public_url(referer):
        headers["Referer"] = referer
    if range_header:
        headers["Range"] = range_header

    if not is_safe_public_url(target_url):
        return Response("Forbidden URL", status=403)
    parsed_target = urlparse(target_url)
    target_host = parsed_target.hostname or ""
    target_port = f":{parsed_target.port}" if parsed_target.port else ""
    target_query = f"?{parsed_target.query}" if parsed_target.query else ""
    safe_target_url = f"{parsed_target.scheme}://{target_host}{target_port}{parsed_target.path or '/'}{target_query}"

    try:
        upstream = get_proxy_session().get(safe_target_url, headers=headers, stream=True, timeout=(5, 15))
    except requests.RequestException as exc:
        logger.debug("Video proxy upstream error for %s: %s", target_url[:80], exc)
        return Response("Upstream error", status=502)

    ctype = (upstream.headers.get("Content-Type") or "").lower()
    is_m3u8 = (
        is_m3u8_url
        or "mpegurl" in ctype
        or "application/vnd.apple" in ctype
    )

    if is_m3u8 and upstream.status_code == 200:
        try:
            body = upstream.text
        finally:
            upstream.close()
        rewritten = rewrite_m3u8_playlist(body, upstream.url or target_url, referer)
        return Response(
            rewritten,
            status=200,
            content_type="application/vnd.apple.mpegurl",
            headers={"Cache-Control": "no-cache"},
        )

    # X-Accel-Buffering: nginx must stream video instead of spooling it to /var/lib/nginx/tmp.
    resp_headers = {"Cache-Control": "public, max-age=300", "X-Accel-Buffering": "no"}
    for h in ("Content-Length", "Content-Range", "Accept-Ranges"):
        if upstream.headers.get(h):
            resp_headers[h] = upstream.headers[h]

    should_prefetch_after = not range_header and not is_m3u8

    def _generate():
        completed = False
        try:
            for chunk in upstream.iter_content(chunk_size=65536):
                if chunk:
                    yield chunk
            completed = True
        finally:
            upstream.close()
            if completed and should_prefetch_after:
                trigger_next_prefetch(target_url)

    return Response(
        stream_with_context(_generate()),
        status=upstream.status_code,
        content_type=upstream.headers.get("Content-Type", "application/octet-stream"),
        headers=resp_headers,
    )


@anime_bp.route("/api/video/download", methods=["GET"])
def download_video_stream():
    """Download an episode video (MP4/WebM or HLS) as a single file attachment."""
    raw_url = (request.args.get("url") or "").strip()
    raw_ref = (request.args.get("ref") or "").strip()
    raw_filename = (request.args.get("filename") or "").strip()
    return build_video_download_response(raw_url, raw_ref, raw_filename)


@anime_bp.route("/api/video/download/start", methods=["POST"])
def download_video_start():
    """Start a tracked background episode download job with real-time progress."""
    payload = request.get_json(silent=True) or {}
    raw_url = str(payload.get("url") or "").strip()
    raw_ref = str(payload.get("ref") or "").strip()
    raw_filename = str(payload.get("filename") or "").strip()
    return start_download_job(raw_url, raw_ref, raw_filename)


@anime_bp.route("/api/video/download/status/<job_id>", methods=["GET"])
def download_video_status(job_id):
    return get_download_job_status(job_id)


@anime_bp.route("/api/video/download/file/<job_id>", methods=["GET"])
def download_video_file(job_id):
    return serve_download_job_file(job_id)


@anime_bp.route("/api/video/download/cancel/<job_id>", methods=["POST", "DELETE"])
def download_video_cancel(job_id):
    return cancel_download_job(job_id)


@anime_bp.route("/api/anime/<int:anime_id>/hls", methods=["GET"])
@api_route
def get_anime_hls_streams(anime_id):
    """Return direct HLS (.m3u8) episodes + skip timecodes from AniLibria API v1."""
    title = (request.args.get("title") or "").strip()
    english = (request.args.get("english") or "").strip()
    year_raw = (request.args.get("year") or "").strip()
    year = int(year_raw) if year_raw.isdigit() else None
    kind = (request.args.get("kind") or "").strip() or None
    eps_raw = (request.args.get("episodes") or "").strip()
    expected_episodes = int(eps_raw) if eps_raw.isdigit() else None
    titles = [t for t in (title, english) if t]
    return jsonify(
        fetch_anilibria_streams(
            anime_id,
            titles,
            year=year,
            kind=kind,
            expected_episodes=expected_episodes,
        )
    )


@anime_bp.route("/api/anime/<int:anime_id>/external_scores", methods=["GET"])
@api_route
def get_anime_external_scores(anime_id):
    """Fetch external ratings (MAL, Kinopoisk, World-Art) asynchronously with 24h caching."""
    ext_url = f"{SHIKIMORI_BASE}/api/animes/{anime_id}/external_links"
    links = fetch_cached_api(ext_url, {"User-Agent": APP_NAME}, ttl=86400)
    if not isinstance(links, list):
        links = []
    scores = get_external_scores(anime_id, links)
    return jsonify({
        **scores,
        "external_links": links,
    })


@anime_bp.route("/api/anime/<int:anime_id>/tooltip", methods=["GET"])
@api_route
def get_anime_tooltip(anime_id):
    """Lightweight cached metadata for AnimeCard hover popover (single GraphQL call)."""
    headers = {"User-Agent": APP_NAME}
    gql_query = """
    query AnimeTooltip($ids: String!) {
      animes(ids: $ids, limit: 1) {
        id
        name
        russian
        score
        kind
        status
        rating
        episodes
        episodesAired
        airedOn { year }
        description
        studios { name }
        genres { russian name kind }
      }
    }
    """
    data = fetch_graphql(gql_query, {"ids": str(anime_id)}, headers=headers, ttl=3600)
    animes = data.get("animes") if isinstance(data, dict) else None
    item = animes[0] if isinstance(animes, list) and animes else None
    if not isinstance(item, dict):
        raise AppError("Не удалось загрузить превью аниме", 502)

    raw_desc = (item.get("description") or "").strip()
    # Clean Shikimori BBCode tags like [character=123]Маомао[/character], [b]...[/b]
    clean_desc = re.sub(r"\[/?[a-zA-Z0-9_]+(?:=[^\]]*)?\]", "", raw_desc)
    clean_desc = re.sub(r"\s+", " ", clean_desc).strip()
    if len(clean_desc) > 220:
        clean_desc = clean_desc[:217].rstrip() + "…"

    genres_list = []
    themes_list = []
    for g in item.get("genres") or []:
        if not isinstance(g, dict):
            continue
        label = (g.get("russian") or g.get("name") or "").strip()
        if not label:
            continue
        if (g.get("kind") or "").lower() == "theme":
            themes_list.append(label)
        else:
            genres_list.append(label)

    studios_list = [
        (s.get("name") or "").strip()
        for s in (item.get("studios") or [])
        if isinstance(s, dict) and (s.get("name") or "").strip()
    ]

    aired_on = item.get("airedOn") if isinstance(item.get("airedOn"), dict) else {}
    rating_map = {
        "g": "G",
        "pg": "PG",
        "pg_13": "PG-13",
        "r": "R-17",
        "r_plus": "R+",
        "rx": "Rx",
    }
    raw_rating = (item.get("rating") or "").lower()

    user_rate = fetch_user_rate(anime_id, "Anime")
    rate_summary = None
    if isinstance(user_rate, dict) and user_rate.get("status"):
        rate_summary = {
            "status": user_rate.get("status"),
            "score": user_rate.get("score") or 0,
            "episodes": user_rate.get("episodes") or 0,
        }

    return jsonify({
        "id": int(item.get("id") or anime_id),
        "title": item.get("russian") or item.get("name") or "",
        "original_title": item.get("name") or "",
        "description": clean_desc,
        "kind": (item.get("kind") or "").lower(),
        "status": (item.get("status") or "").lower(),
        "rating": rating_map.get(raw_rating, ""),
        "year": aired_on.get("year") or "",
        "episodes": item.get("episodes") or 0,
        "episodes_aired": item.get("episodesAired") or 0,
        "score": float(item.get("score") or 0),
        "studios": studios_list[:3],
        "genres": genres_list[:5],
        "themes": themes_list[:4],
        "user_rate": rate_summary,
    })


def _parse_mal_aired_date(raw_aired: str) -> str:
    text = html_lib.unescape(raw_aired or "").strip()
    if not text or text.upper() == "N/A":
        return ""
    for fmt in ("%b %d, %Y", "%b %Y", "%Y-%m-%d"):
        try:
            return datetime.strptime(text, fmt).strftime("%Y-%m-%d")
        except ValueError:
            continue
    return ""


class _MalEpisodesHTMLParser(HTMLParser):
    """Линейный O(n) парсер таблицы серий MyAnimeList без полиномиальных regex."""

    def __init__(self):
        super().__init__()
        self.episodes: list[dict] = []
        self._in_row = False
        self._row_depth = 0
        self._current: dict | None = None
        self._capture: str | None = None
        self._buf: list[str] = []

    def handle_starttag(self, tag: str, attrs: list[tuple[str, str | None]]) -> None:
        tag_l = tag.lower()
        attr_map = {k.lower(): (v or "") for k, v in attrs}
        classes = set(attr_map.get("class", "").split())

        if tag_l == "tr" and "episode-list-data" in classes:
            self._in_row = True
            self._row_depth = 1
            self._current = {
                "number": 0,
                "title": "",
                "aired": "",
                "filler": False,
                "recap": False,
            }
            self._capture = None
            self._buf = []
            return

        if not self._in_row or self._current is None:
            return

        if tag_l == "tr":
            self._row_depth += 1
        elif tag_l == "td" and "episode-number" in classes:
            raw_num = attr_map.get("data-raw", "").strip()
            if raw_num.isdigit():
                self._current["number"] = int(raw_num)
            else:
                self._capture = "number"
                self._buf = []
        elif tag_l == "a" and "fw-b" in classes and not self._current["title"]:
            self._capture = "title"
            self._buf = []
        elif tag_l == "span" and "icon-episode-type-bg" in classes:
            self._capture = "badge"
            self._buf = []
        elif tag_l == "td" and "episode-aired" in classes:
            self._capture = "aired"
            self._buf = []

    def handle_data(self, data: str) -> None:
        if self._capture is not None:
            self._buf.append(data)

    def handle_endtag(self, tag: str) -> None:
        if not self._in_row or self._current is None:
            return
        tag_l = tag.lower()

        if self._capture == "number" and tag_l == "td":
            raw = "".join(self._buf).strip()
            if raw.isdigit():
                self._current["number"] = int(raw)
            self._capture = None
            self._buf = []
        elif self._capture == "title" and tag_l == "a":
            self._current["title"] = html_lib.unescape("".join(self._buf)).strip()
            self._capture = None
            self._buf = []
        elif self._capture == "badge" and tag_l == "span":
            badge_text = html_lib.unescape("".join(self._buf)).strip().lower()
            if "filler" in badge_text:
                self._current["filler"] = True
            if "recap" in badge_text:
                self._current["recap"] = True
            self._capture = None
            self._buf = []
        elif self._capture == "aired" and tag_l == "td":
            self._current["aired"] = _parse_mal_aired_date("".join(self._buf))
            self._capture = None
            self._buf = []
        elif tag_l == "tr":
            self._row_depth -= 1
            if self._row_depth <= 0:
                if self._current["number"] > 0:
                    self.episodes.append(self._current)
                self._in_row = False
                self._current = None
                self._capture = None
                self._buf = []


def _parse_mal_episodes_html(html_text: str) -> list[dict]:
    parser = _MalEpisodesHTMLParser()
    parser.feed(html_text or "")
    return parser.episodes


def _fetch_mal_episodes_direct(anime_id: int, max_pages: int = 6) -> dict[str, dict]:
    """Прямой быстрый парсинг списка серий с MyAnimeList (работает даже когда Jikan недоступен)."""
    headers = {
        "User-Agent": (
            "Mozilla/5.0 (Windows NT 10.0; Win64; x64) "
            "AppleWebKit/537.36 (KHTML, like Gecko) Chrome/126.0.0.0 Safari/537.36"
        ),
        "Accept-Language": "en-US,en;q=0.9",
    }

    def _fetch_page(offset: int) -> list[dict]:
        url = f"https://myanimelist.net/anime/{anime_id}/_/episode"
        params = {"offset": offset} if offset > 0 else None
        try:
            resp = requests.get(url, params=params, headers=headers, timeout=6)
            if resp.status_code != 200 or not resp.text:
                return []
            return _parse_mal_episodes_html(resp.text)
        except Exception as exc:
            logger.debug("MAL episodes page fetch failed for %s offset=%s: %s", anime_id, offset, exc)
            return []

    first_page = _fetch_page(0)
    if not first_page:
        return {}

    episodes: dict[str, dict] = {str(ep["number"]): ep for ep in first_page}

    if len(first_page) >= 100 and max_pages > 1:
        offsets = [i * 100 for i in range(1, max_pages)]
        with ThreadPoolExecutor(max_workers=3) as pool:
            for page_items in pool.map(_fetch_page, offsets):
                if not page_items:
                    break
                for ep in page_items:
                    episodes[str(ep["number"])] = ep
                if len(page_items) < 100:
                    break

    return episodes


def _fetch_jikan_episodes_meta(anime_id: int) -> dict:
    """Получить названия, даты выхода и метки филлеров/рекапов серий (MAL напрямую + фоллбэк Jikan v4)."""
    now = time.time()
    cache_key = f"mal:episodes_meta:v2:{anime_id}"

    with _episodes_meta_lock:
        cached = _episodes_meta_cache.get(anime_id)
        if cached and cached["exp"] > now:
            return cached["data"]

    try:
        with get_connection() as conn:
            row = conn.execute(
                "SELECT data, expires_at FROM api_cache WHERE cache_key = ?",
                (cache_key,),
            ).fetchone()
            if row and row["expires_at"] and float(row["expires_at"]) > now:
                parsed = json.loads(row["data"])
                if isinstance(parsed, dict) and "episodes" in parsed:
                    with _episodes_meta_lock:
                        _episodes_meta_cache[anime_id] = {
                            "data": parsed,
                            "exp": float(row["expires_at"]),
                        }
                    return parsed
    except Exception as exc:
        logger.debug("episodes_meta sqlite read failed for %s: %s", anime_id, exc)

    # 1. Direct MAL episodes page (fast & reliable)
    episodes = _fetch_mal_episodes_direct(anime_id, max_pages=6)

    # 2. Fallback to Jikan API v4 if direct MAL returned empty
    if not episodes:
        headers = {
            "Accept": "application/json",
            "User-Agent": f"{APP_NAME}/2.0",
        }
        max_pages = 6
        for page in range(1, max_pages + 1):
            try:
                resp = requests.get(
                    f"https://api.jikan.moe/v4/anime/{anime_id}/episodes",
                    params={"page": page},
                    headers=headers,
                    timeout=4,
                )
                if resp.status_code != 200:
                    break
                payload = resp.json()
            except Exception as exc:
                logger.debug("Jikan episodes fallback failed for %s page %s: %s", anime_id, page, exc)
                break

            items = payload.get("data") if isinstance(payload, dict) else None
            if not isinstance(items, list) or not items:
                break

            for ep in items:
                if not isinstance(ep, dict):
                    continue
                ep_num = ep.get("mal_id")
                if not isinstance(ep_num, int) or ep_num <= 0:
                    continue
                raw_title = (ep.get("title") or ep.get("title_romanji") or "").strip()
                raw_aired = str(ep.get("aired") or "").strip()
                aired_date = raw_aired[:10] if len(raw_aired) >= 10 else ""
                episodes[str(ep_num)] = {
                    "number": ep_num,
                    "title": raw_title,
                    "aired": aired_date,
                    "filler": bool(ep.get("filler")),
                    "recap": bool(ep.get("recap")),
                }

            pagination = payload.get("pagination") if isinstance(payload, dict) else None
            if not isinstance(pagination, dict) or not pagination.get("has_next_page"):
                break

    filler_count = sum(1 for ep in episodes.values() if ep.get("filler"))
    recap_count = sum(1 for ep in episodes.values() if ep.get("recap"))

    result = {
        "anime_id": int(anime_id),
        "episodes": episodes,
        "filler_count": filler_count,
        "recap_count": recap_count,
    }
    ttl = 86400 if episodes else 900
    exp = now + ttl

    with _episodes_meta_lock:
        _episodes_meta_cache[anime_id] = {"data": result, "exp": exp}

    try:
        with get_connection() as conn:
            conn.execute(
                "INSERT OR REPLACE INTO api_cache (cache_key, data, expires_at) VALUES (?, ?, ?)",
                (cache_key, json.dumps(result, ensure_ascii=False), exp),
            )
            conn.commit()
    except Exception as exc:
        logger.debug("episodes_meta sqlite write failed for %s: %s", anime_id, exc)

    return result


@anime_bp.route('/api/anime/<int:anime_id>/episodes_meta')
@api_route
def get_anime_episodes_meta(anime_id):
    """Метаданные серий (название, дата выхода, филлер/рекап) из Jikan/MAL."""
    return jsonify(_fetch_jikan_episodes_meta(anime_id))


@anime_bp.route('/api/anime/<int:anime_id>/themes')
@api_route
def get_anime_themes_route(anime_id):
    """Опенинги и эндинги аниме (YouTube-датасет + фоллбэк MAL)."""
    anime_name = (request.args.get("name") or "").strip()
    return jsonify(get_anime_themes(anime_id, anime_name=anime_name))


@anime_bp.route('/api/anime/<int:anime_id>/comments')
@api_route
def get_anime_comments_route(anime_id):
    """Комментарии обсуждения аниме на Shikimori (по topic_id тайтла)."""
    page = max(1, request.args.get("page", 1, type=int) or 1)
    limit = max(1, min(request.args.get("limit", 15, type=int) or 15, 30))
    desc = "0" if request.args.get("desc") == "0" else "1"

    headers = {"User-Agent": APP_NAME}
    anime_rest = fetch_cached_api(f"{SHIKIMORI_BASE}/api/animes/{anime_id}", headers, ttl=3600)
    topic_id = None
    if isinstance(anime_rest, dict):
        raw_tid = anime_rest.get("topic_id") or anime_rest.get("thread_id")
        if raw_tid:
            try:
                topic_id = int(raw_tid)
            except (TypeError, ValueError):
                topic_id = None

    if not topic_id:
        return jsonify({"topic_id": None, "comments": []})

    url = (
        f"{SHIKIMORI_BASE}/api/comments"
        f"?commentable_id={topic_id}&commentable_type=Topic&page={page}&limit={limit}&desc={desc}"
    )
    raw = fetch_cached_api(url, headers, ttl=180)
    comments = []
    if isinstance(raw, list):
        for c in raw:
            if not isinstance(c, dict):
                continue
            u = c.get("user") if isinstance(c.get("user"), dict) else {}
            u_img = u.get("image") if isinstance(u.get("image"), dict) else {}
            comments.append({
                "id": c.get("id"),
                "body_html": c.get("html_body") or c.get("body_html") or c.get("body") or "",
                "created_at": c.get("created_at") or "",
                "is_offtopic": bool(c.get("is_offtopic")),
                "user": {
                    "id": u.get("id"),
                    "nickname": u.get("nickname") or "Пользователь",
                    "avatar": fix_image_url(u.get("avatar") or u_img.get("x48") or ""),
                } if u.get("id") else None,
            })

    return jsonify({"topic_id": topic_id, "comments": comments})
