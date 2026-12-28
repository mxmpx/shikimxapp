import re
import time
import json
import threading
import logging
from concurrent.futures import ThreadPoolExecutor
from flask import Blueprint, jsonify
from utils import (
    shiki_url,
    SHIKIMORI_BASE, APP_NAME, fetch_cached_api, fix_image_url,
    get_auth_headers, fetch_with_retry, fetch_user_rate, fetch_graphql,
    format_aired, BoundedDict
)
from database import get_connection
from errors import AppError, api_route

logger = logging.getLogger("shikimxapp.manga")

_manga_base_cache = BoundedDict(maxsize=500)
_manga_cache_lock = threading.Lock()

manga_bp = Blueprint('manga', __name__)

STATUS_MAP = {
    'released': 'Вышло',
    'ongoing': 'Онгоинг',
    'anons': 'Анонс',
    'paused': 'Приостановлено',
    'discontinued': 'Прекращено'
}

KIND_MAP = {
    'manga': 'Манга',
    'manhwa': 'Манхва',
    'manhua': 'Маньхуа',
    'light_novel': 'Ранобэ',
    'novel': 'Новелла',
    'one_shot': 'Ваншот',
    'doujin': 'Додзинси'
}


def _build_manga_from_graphql(m, manga_id):
    poster_obj = m.get("poster") or {}
    poster = poster_obj.get("originalUrl") or poster_obj.get("mainUrl") or ""

    genres = [g.get("russian") or g.get("name") for g in m.get("genres", []) if g]
    publishers = [p.get("name") for p in m.get("publishers", []) if p and p.get("name")]

    raw_status = m.get("status")
    status_ru = STATUS_MAP.get(raw_status, raw_status or "—")
    kind_ru = KIND_MAP.get(m.get("kind"), (m.get("kind") or "Манга").capitalize())

    characters = []
    seen_ids = set()
    for item in m.get("characterRoles", []) or []:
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
            "name": c.get("name"),
            "russian": c.get("russian") or c.get("name"),
            "image": fix_image_url(c_poster),
            "role": ", ".join(roles) if isinstance(roles, list) else str(roles)
        })

    related = []
    for r in m.get("related", []) or []:
        rel_ru = r.get("relationRu") or ""
        target = r.get("anime") or r.get("manga")
        if target:
            is_anime = bool(r.get("anime"))
            p_obj = target.get("poster") or {}
            p_url = p_obj.get("mainUrl") or p_obj.get("originalUrl") or ""
            aired_obj = target.get("airedOn") or {}
            year = str(aired_obj.get("year") or "")
            year_str = f"{year} год" if year else ""
            t_kind = "TV" if is_anime else "Манга"
            if target.get("kind") == "light_novel":
                t_kind = "Ранобэ"
            elif target.get("kind"):
                t_kind = KIND_MAP.get(target.get("kind"), target.get("kind").capitalize())

            parts = [year_str, t_kind, rel_ru]
            meta_text = " • ".join([p for p in parts if p])

            related.append({
                "id": target.get("id"),
                "name": target.get("russian") or target.get("name"),
                "original_name": target.get("name"),
                "is_anime": is_anime,
                "kind": t_kind,
                "relation": rel_ru,
                "year": year_str,
                "meta_text": meta_text,
                "image": fix_image_url(p_url)
            })

    aired_on = (m.get("airedOn") or {}).get("date") or str((m.get("airedOn") or {}).get("year") or "")
    released_on = (m.get("releasedOn") or {}).get("date") or str((m.get("releasedOn") or {}).get("year") or "")

    return {
        "id": m.get("id"),
        "name": m.get("name"),
        "russian": m.get("russian") or m.get("name"),
        "image": fix_image_url(poster, high_res=True),
        "kind": kind_ru,
        "score": m.get("score") or "—",
        "status": status_ru,
        "type_and_status": f"{kind_ru} • {status_ru}",
        "volumes": m.get("volumes"),
        "chapters": m.get("chapters"),
        "aired_on": aired_on,
        "aired_on_formatted": format_aired(aired_on),
        "released_on": released_on,
        "genres": genres,
        "publishers": publishers,
        "description": m.get("descriptionHtml") or m.get("description") or "",
        "rates_statuses_stats": [
            {"name": s.get("status"), "size": s.get("count")}
            for s in (m.get("statusesStats") or [])
            if isinstance(s, dict)
        ],
        "characters": characters[:30],
        "characters_total": len(characters),
        "related": related[:20],
        "related_total": len(related),
        "shikimori_url": shiki_url(m.get('url'), f"https://shikimori.io/mangas/{manga_id}"),
        "user_rate": None
    }


def _save_manga_persistent(manga_id: int, manga_obj: dict, ttl: int = 86400):
    """Save full manga object to both RAM cache and SQLite persistent cache."""
    now = time.time()
    expires_at = now + ttl
    with _manga_cache_lock:
        _manga_base_cache[manga_id] = {"data": dict(manga_obj), "expires_at": expires_at}
    conn = None
    try:
        conn = get_connection()
        conn.execute(
            "INSERT OR REPLACE INTO api_cache (url, data, expires_at) VALUES (?, ?, ?)",
            (f"manga_full:{manga_id}", json.dumps(manga_obj), int(expires_at))
        )
        conn.commit()
    except Exception as exc:
        logger.debug("Failed writing manga persistent cache: %s", exc)
    finally:
        if conn is not None:
            conn.close()


@manga_bp.route("/api/manga/<int:manga_id>", methods=["GET"])
@api_route
def get_manga_details(manga_id):
    now = time.time()
    # 1. RAM Cache check (O(1), <0.1ms)
    with _manga_cache_lock:
        cached = _manga_base_cache.get(manga_id)
        if cached and now < cached["expires_at"]:
            result = dict(cached["data"])
            result["user_rate"] = fetch_user_rate(manga_id, "Manga")
            return jsonify(result)

    # 2. SQLite Persistent Cache check (1-2ms, survives restarts)
    cache_key = f"manga_full:{manga_id}"
    conn = None
    try:
        conn = get_connection()
        row = conn.execute(
            "SELECT data, expires_at FROM api_cache WHERE url = ?", (cache_key,)
        ).fetchone()
        if row and now < row["expires_at"]:
            cached_data = json.loads(row["data"])
            with _manga_cache_lock:
                _manga_base_cache[manga_id] = {"data": cached_data, "expires_at": row["expires_at"]}
            result = dict(cached_data)
            result["user_rate"] = fetch_user_rate(manga_id, "Manga")
            return jsonify(result)
    except Exception as exc:
        logger.debug("Manga SQLite cache lookup error: %s", exc)
    finally:
        if conn is not None:
            conn.close()

    # 3. Single unified GraphQL query
    query = """
    query MangaDetails($id: String!) {
      mangas(ids: $id, limit: 1) {
        id
        name
        russian
        kind
        score
        status
        chapters
        volumes
        descriptionHtml
        description
        airedOn { year date }
        releasedOn { year date }
        poster { originalUrl mainUrl }
        genres { id name russian }
        publishers { id name }
        statusesStats { status count }
        url
        characterRoles {
          rolesRu
          rolesEn
          character {
            id
            name
            russian
            poster { mainUrl originalUrl }
            url
          }
        }
        related {
          relationRu
          anime { id name russian kind poster { mainUrl originalUrl } url airedOn { year } }
          manga { id name russian kind poster { mainUrl originalUrl } url airedOn { year } }
        }
      }
    }
    """
    try:
        gql_data = fetch_graphql(query, {"id": str(manga_id)}, ttl=3600)
        if gql_data and isinstance(gql_data.get("mangas"), list) and len(gql_data["mangas"]) > 0:
            logger.debug("Manga details loaded via GraphQL for manga_id=%s", manga_id)
            manga_obj = _build_manga_from_graphql(gql_data["mangas"][0], manga_id)
            _save_manga_persistent(manga_id, manga_obj, ttl=86400)
            res = dict(manga_obj)
            res["user_rate"] = fetch_user_rate(manga_id, "Manga")
            return jsonify(res)
    except Exception as exc:
        logger.warning("GraphQL manga details failed for %s, falling back to REST: %s", manga_id, exc)

    # 2. Parallel REST fallback
    headers = {"User-Agent": APP_NAME}
    url_manga = f"{SHIKIMORI_BASE}/api/mangas/{manga_id}"
    url_roles = f"{SHIKIMORI_BASE}/api/mangas/{manga_id}/roles"
    url_related = f"{SHIKIMORI_BASE}/api/mangas/{manga_id}/related"

    with ThreadPoolExecutor(max_workers=3) as executor:
        f_manga = executor.submit(fetch_cached_api, url_manga, headers, ttl=3600)
        f_roles = executor.submit(fetch_cached_api, url_roles, headers, ttl=3600)
        f_related = executor.submit(fetch_cached_api, url_related, headers, ttl=3600)

        data = f_manga.result()
        roles_data = f_roles.result() or []
        related_data = f_related.result() or []

    if not data or not isinstance(data, dict):
        from services.fallback_catalog_service import fetch_manga_details_fallback
        fb_manga = fetch_manga_details_fallback(manga_id)
        if fb_manga:
            logger.info("Manga details served via exact-ID AniList fallback: manga_id=%s", manga_id)
            _save_manga_persistent(manga_id, fb_manga, ttl=900)
            res = dict(fb_manga)
            res["user_rate"] = fetch_user_rate(manga_id, "Manga")
            return jsonify(res)
        logger.warning("Manga data unavailable for manga_id=%s", manga_id)
        raise AppError("Не удалось получить данные о манге", 502)

    poster = fix_image_url(data.get("image"), high_res=True)
    genres = [g.get("russian") or g.get("name") for g in data.get("genres", [])]
    publishers = [p.get("name") for p in data.get("publishers", [])]

    raw_status = data.get("status")
    status_ru = STATUS_MAP.get(raw_status, raw_status or "—")
    kind_ru = KIND_MAP.get(data.get("kind"), (data.get("kind") or "Манга").capitalize())

    characters = []
    for r in roles_data:
        if not isinstance(r, dict):
            continue
        ch = r.get("character")
        if ch:
            roles_ru = r.get("roles_russian")
            roles_en = r.get("roles")
            first_role = ""
            if isinstance(roles_ru, list) and roles_ru:
                first_role = roles_ru[0] or ""
            elif isinstance(roles_en, list) and roles_en:
                first_role = roles_en[0] or ""
            characters.append({
                "id": ch.get("id"),
                "name": ch.get("name"),
                "russian": ch.get("russian") or ch.get("name"),
                "image": fix_image_url(ch.get("image")),
                "role": first_role
            })

    related = []
    for r in related_data:
        if not isinstance(r, dict):
            continue
        rel_ru = r.get("relation_russian") or r.get("relation") or ""
        item = r.get("anime") or r.get("manga")
        if item:
            is_anime = bool(r.get("anime"))
            aired_on = item.get("aired_on") or ""
            year = aired_on[:4] if aired_on else ""
            year_str = f"{year} год" if year else ""
            item_kind = "TV" if is_anime else "Манга"
            if item.get("kind") == "light_novel":
                item_kind = "Ранобэ"
            elif item.get("kind"):
                item_kind = KIND_MAP.get(item.get("kind"), item.get("kind").capitalize())

            parts = [year_str, item_kind, rel_ru]
            meta_text = " • ".join([p for p in parts if p])

            related.append({
                "id": item.get("id"),
                "name": item.get("russian") or item.get("name"),
                "original_name": item.get("name"),
                "is_anime": is_anime,
                "kind": item_kind,
                "relation": rel_ru,
                "year": year_str,
                "meta_text": meta_text,
                "image": fix_image_url(item.get("image"))
            })

    manga_obj = {
        "id": data.get("id"),
        "name": data.get("name"),
        "russian": data.get("russian") or data.get("name"),
        "image": poster,
        "kind": kind_ru,
        "score": data.get("score") or "—",
        "status": status_ru,
        "type_and_status": f"{kind_ru} • {status_ru}",
        "volumes": data.get("volumes"),
        "chapters": data.get("chapters"),
        "aired_on": data.get("aired_on"),
        "aired_on_formatted": format_aired(data.get("aired_on")),
        "released_on": data.get("released_on"),
        "genres": genres,
        "publishers": publishers,
        "description": data.get("description_html") or data.get("description") or "",
        "rates_statuses_stats": data.get("rates_statuses_stats", []),
        "characters": characters[:30],
        "characters_total": len(characters),
        "related": related[:20],
        "related_total": len(related),
        "shikimori_url": shiki_url(data.get('url')),
        "user_rate": None
    }
    _save_manga_persistent(manga_id, manga_obj, ttl=86400)
    res = dict(manga_obj)
    res["user_rate"] = fetch_user_rate(manga_id, "Manga")
    return jsonify(res)


@manga_bp.route("/api/manga/<int:manga_id>/tooltip", methods=["GET"])
@api_route
def get_manga_tooltip(manga_id):
    """Lightweight cached metadata for Manga/Ranobe hover popover (single GraphQL call)."""
    headers = {"User-Agent": APP_NAME}
    gql_query = """
    query MangaTooltip($ids: String!) {
      mangas(ids: $ids, limit: 1) {
        id
        name
        russian
        score
        kind
        status
        chapters
        volumes
        airedOn { year }
        description
        publishers { name }
        genres { russian name kind }
      }
    }
    """
    data = fetch_graphql(gql_query, {"ids": str(manga_id)}, headers=headers, ttl=3600)
    mangas = data.get("mangas") if isinstance(data, dict) else None
    item = mangas[0] if isinstance(mangas, list) and mangas else None
    if not isinstance(item, dict):
        raise AppError("Не удалось загрузить превью манги", 502)

    raw_desc = (item.get("description") or "").strip()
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

    publishers_list = [
        (p.get("name") or "").strip()
        for p in (item.get("publishers") or [])
        if isinstance(p, dict) and (p.get("name") or "").strip()
    ]

    aired_on = item.get("airedOn") if isinstance(item.get("airedOn"), dict) else {}

    user_rate = fetch_user_rate(manga_id, "Manga")
    rate_summary = None
    if isinstance(user_rate, dict) and user_rate.get("status"):
        rate_summary = {
            "status": user_rate.get("status"),
            "score": user_rate.get("score") or 0,
            "episodes": 0,
            "chapters": user_rate.get("chapters") or 0,
            "volumes": user_rate.get("volumes") or 0,
        }

    return jsonify({
        "id": int(item.get("id") or manga_id),
        "title": item.get("russian") or item.get("name") or "",
        "original_title": item.get("name") or "",
        "description": clean_desc,
        "kind": (item.get("kind") or "").lower(),
        "status": (item.get("status") or "").lower(),
        "rating": "",
        "year": aired_on.get("year") or "",
        "episodes": 0,
        "episodes_aired": 0,
        "chapters": item.get("chapters") or 0,
        "volumes": item.get("volumes") or 0,
        "score": float(item.get("score") or 0),
        "studios": publishers_list[:3],
        "genres": genres_list[:5],
        "themes": themes_list[:4],
        "user_rate": rate_summary,
    })
