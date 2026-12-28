import logging
import time
import requests
from flask import Blueprint, jsonify, request
from utils import (
    SHIKIMORI_BASE, APP_NAME, fetch_cached_api, fix_image_url,
    fetch_graphql, resolve_posters_graphql
)
from services.smart_search_service import (
    build_query_variants,
    compute_text_relevance,
    fetch_anilist_search_items,
    normalize_search_text,
    rank_search_results,
)
from services.ru_titles_service import (
    localize_anime_items_ru,
    save_ru_titles_batch,
)
from errors import AppError, api_route

logger = logging.getLogger("shikimxapp.search")
search_bp = Blueprint('search', __name__)

_GQL_SEARCH_QUERY = """
query GlobalSearch($search: String!, $animeLimit: Int!, $mangaLimit: Int!) {
  animes(search: $search, limit: $animeLimit) {
    id
    name
    russian
    synonyms
    franchise
    kind
    score
    status
    airedOn { year month day }
    poster {
      mainUrl
      originalUrl
    }
    genres {
      name
      russian
    }
  }
  mangas(search: $search, limit: $mangaLimit) {
    id
    name
    russian
    synonyms
    franchise
    kind
    score
    status
    airedOn { year month day }
    poster {
      mainUrl
      originalUrl
    }
    genres {
      name
      russian
    }
  }
}
"""

_GQL_ANIME_BY_IDS_QUERY = """
query AnimeByIds($ids: String!, $limit: Int!) {
  animes(ids: $ids, limit: $limit) {
    id
    name
    russian
    synonyms
    franchise
    kind
    score
    status
    airedOn { year month day }
    poster {
      mainUrl
      originalUrl
    }
    genres {
      name
      russian
    }
  }
}
"""


def _format_gql_item(item: dict, content_type: str) -> dict:
    p = item.get("poster") or {}
    poster_url = p.get("mainUrl") or p.get("originalUrl") or ""
    genres = [g.get("russian") or g.get("name") for g in item.get("genres", []) if g]
    aired = item.get("airedOn") if isinstance(item.get("airedOn"), dict) else {}
    year_val = aired.get("year")
    month_val = aired.get("month")
    day_val = aired.get("day")
    year_str = str(year_val or "")
    aired_tuple = (
        int(year_val) if year_val else 9999,
        int(month_val) if month_val else 12,
        int(day_val) if day_val else 31,
    )
    return {
        "id": item.get("id"),
        "content_type": content_type,
        "name": item.get("name", ""),
        "russian": item.get("russian") or item.get("name", ""),
        "kind": (item.get("kind") or "").upper(),
        "score": item.get("score"),
        "year": year_str,
        "status": item.get("status", ""),
        "genres": genres,
        "image": fix_image_url(poster_url),
        "url": f"https://shikimori.io/{content_type}s/{item.get('id')}",
        # Internal ranking metadata (stripped before JSON response)
        "synonyms": item.get("synonyms") or [],
        "franchise": item.get("franchise") or "",
        "_aired_tuple": aired_tuple,
    }


def _strip_internal_fields(items: list[dict]) -> list[dict]:
    cleaned = []
    for it in items:
        copy = {k: v for k, v in it.items() if k not in ("synonyms", "franchise", "_aired_tuple")}
        cleaned.append(copy)
    return cleaned


def _merge_gql_results(gql_data: dict, anime_map: dict, manga_map: dict) -> None:
    if not isinstance(gql_data, dict):
        return
    for item in gql_data.get("animes", []) or []:
        if not item or not item.get("id"):
            continue
        aid = str(item["id"])
        if aid not in anime_map:
            anime_map[aid] = _format_gql_item(item, "anime")
    for item in gql_data.get("mangas", []) or []:
        if not item or not item.get("id"):
            continue
        mid = str(item["id"])
        if mid not in manga_map:
            manga_map[mid] = _format_gql_item(item, "manga")


@search_bp.route("/api/search", methods=["GET"])
@api_route
def search():
    raw_q = request.args.get("q", "").strip()
    if not raw_q or len(raw_q) < 2:
        return jsonify([])

    variants = build_query_variants(raw_q)
    primary_q = variants[0] if variants else raw_q
    started_at = time.monotonic()
    budget_sec = 2.6

    anime_map: dict[str, dict] = {}
    manga_map: dict[str, dict] = {}

    # 1. Primary normalized (punctuation-free / layout-corrected) search via Shikimori GraphQL
    #    Use fast timeout + single attempt so autocomplete never hangs when Shikimori is slow.
    gql_data = fetch_graphql(
        _GQL_SEARCH_QUERY,
        {"search": primary_q, "animeLimit": 24, "mangaLimit": 12},
        ttl=300,
        timeout=3.5,
        max_attempts=1,
    )
    if gql_data and isinstance(gql_data, dict):
        _merge_gql_results(gql_data, anime_map, manga_map)

    # 2. If primary query returned few/weak results AND Shikimori responded AND we still have budget,
    #    try at most 2 smart fallback variants so live search never hangs.
    def _has_strong_hit() -> bool:
        if len(anime_map) >= 3:
            best_rel = max(
                (compute_text_relevance(variants, it) for it in anime_map.values()),
                default=0.0,
            )
            if best_rel >= 0.78:
                return True
        return False

    if gql_data is not None and not _has_strong_hit() and len(variants) > 1:
        for alt_q in variants[1:3]:
            if time.monotonic() - started_at >= budget_sec:
                break
            if len(alt_q) < 2:
                continue
            alt_data = fetch_graphql(
                _GQL_SEARCH_QUERY,
                {"search": alt_q, "animeLimit": 18, "mangaLimit": 8},
                ttl=300,
                timeout=3.0,
                max_attempts=1,
            )
            if alt_data and isinstance(alt_data, dict):
                _merge_gql_results(alt_data, anime_map, manga_map)
                if _has_strong_hit():
                    break

    # 3. If still no anime hits (either typo/English query OR Shikimori is down/slow),
    #    query AniList fuzzy search (~300ms) as both typo-recovery AND resilient fallback!
    if not anime_map and (time.monotonic() - started_at) < 4.5:
        anilist_term = next((v for v in variants if v and len(v) >= 3), primary_q)
        for v in variants:
            if v and all(ord(c) < 128 for c in v) and len(v) >= 3:
                anilist_term = v
                break
        anilist_items = fetch_anilist_search_items(anilist_term, media_type="ANIME", limit=10)
        if anilist_items:
            # Try hydrating Russian titles from Shikimori only if Shikimori was healthy and we have time
            if gql_data is not None and (time.monotonic() - started_at) < budget_sec + 0.8:
                missing_ids = [str(it["id"]) for it in anilist_items if str(it["id"]) not in anime_map]
                if missing_ids:
                    hydrated = fetch_graphql(
                        _GQL_ANIME_BY_IDS_QUERY,
                        {"ids": ",".join(missing_ids[:10]), "limit": len(missing_ids[:10])},
                        ttl=600,
                        timeout=2.5,
                        max_attempts=1,
                    )
                    if hydrated and isinstance(hydrated, dict):
                        _merge_gql_results(hydrated, anime_map, manga_map)
            # Fill any remaining (or all, if Shikimori is down) directly from AniList
            for it in anilist_items:
                aid = str(it["id"])
                if aid not in anime_map:
                    anime_map[aid] = it

    # 3b. If Shikimori is down and manga_map is empty, also fetch MANGA fallback from AniList (exact idMal only)
    if gql_data is None and not manga_map and (time.monotonic() - started_at) < 4.8:
        anilist_manga_term = next((v for v in variants if v and len(v) >= 3), primary_q)
        for v in variants:
            if v and all(ord(c) < 128 for c in v) and len(v) >= 3:
                anilist_manga_term = v
                break
        for it in fetch_anilist_search_items(anilist_manga_term, media_type="MANGA", limit=6):
            mid = str(it["id"])
            if mid not in manga_map:
                manga_map[mid] = it

    # 4. REST fallback if GraphQL is completely unavailable
    if not anime_map and not manga_map and gql_data is None:
        headers = {"User-Agent": APP_NAME}
        search_term = normalize_search_text(raw_q) or raw_q
        anime_url = f"{SHIKIMORI_BASE}/api/animes?search={requests.utils.quote(search_term)}&limit=16"
        manga_url = f"{SHIKIMORI_BASE}/api/mangas?search={requests.utils.quote(search_term)}&limit=8"
        anime_data = fetch_cached_api(anime_url, headers, ttl=300) or []
        manga_data = fetch_cached_api(manga_url, headers, ttl=300) or []
        combined = []
        if isinstance(anime_data, list):
            for item in anime_data:
                item["content_type"] = "anime"
                combined.append(item)
        if isinstance(manga_data, list):
            for item in manga_data:
                item["content_type"] = "manga"
                combined.append(item)

        anime_ids = [str(item["id"]) for item in combined if item.get("content_type") == "anime" and item.get("id")]
        poster_map = resolve_posters_graphql(anime_ids, headers)
        for item in combined:
            aid = str(item.get("id"))
            ctype = item.get("content_type") or "anime"
            poster = poster_map.get(aid) if ctype == "anime" else fix_image_url(item.get("image"))
            genres = [g.get("russian") or g.get("name") for g in item.get("genres", [])]
            aired_str = str(item.get("aired_on") or "")
            try:
                parts = [int(p) for p in aired_str.split("-") if p.isdigit()]
                aired_tuple = (
                    parts[0] if len(parts) > 0 else 9999,
                    parts[1] if len(parts) > 1 else 12,
                    parts[2] if len(parts) > 2 else 31,
                )
            except Exception:
                aired_tuple = (9999, 12, 31)
            entry = {
                "id": item.get("id"),
                "content_type": ctype,
                "name": item.get("name", ""),
                "russian": item.get("russian") or item.get("name", ""),
                "kind": (item.get("kind") or "").upper(),
                "score": item.get("score"),
                "year": aired_str[:4],
                "status": item.get("status", ""),
                "genres": genres,
                "image": poster,
                "url": f"https://shikimori.io/{ctype}s/{item.get('id')}",
                "synonyms": [],
                "franchise": "",
                "_aired_tuple": aired_tuple,
            }
            if ctype == "manga":
                manga_map[aid] = entry
            else:
                anime_map[aid] = entry

    ranked_animes = rank_search_results(list(anime_map.values()), raw_q, variants)[:10]
    ranked_mangas = rank_search_results(list(manga_map.values()), raw_q, variants)[:6]

    # Harvest Russian titles from Shikimori responses into SQLite, and localize any English fallback items
    save_ru_titles_batch(ranked_animes, source="shikimori")
    localize_anime_items_ru(ranked_animes, time_budget=2.0)

    formatted = _strip_internal_fields(ranked_animes) + _strip_internal_fields(ranked_mangas)
    logger.debug("Smart search q=%r (variants=%d) returned %d results", raw_q, len(variants), len(formatted))
    return jsonify(formatted)


@search_bp.route("/api/users/search")
@api_route
def search_users():
    q = (request.args.get("search") or request.args.get("q") or "").strip()
    page = max(1, request.args.get("page", 1, type=int) or 1)
    limit = max(1, min(request.args.get("limit", 30, type=int) or 30, 50))

    headers = {"User-Agent": APP_NAME}
    if q:
        url = f"{SHIKIMORI_BASE}/api/users?search={requests.utils.quote(q)}&page={page}&limit={limit}"
    else:
        url = f"{SHIKIMORI_BASE}/api/users?page={page}&limit={limit}"

    data = fetch_cached_api(url, headers, ttl=300)
    if data is None:
        raise AppError("Не удалось загрузить пользователей", 502)

    result = []
    if isinstance(data, list):
        for u in data:
            if not isinstance(u, dict):
                continue
            nickname = u.get("nickname") or ""
            result.append({
                "id": u.get("id"),
                "nickname": nickname,
                "avatar": fix_image_url(u.get("avatar") or (u.get("image") or {}).get("x160") or ""),
                "last_online_at": u.get("last_online_at"),
                "url": f"{SHIKIMORI_BASE}/{nickname}" if nickname else "",
            })
    return jsonify(result)
