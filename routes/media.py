import os
import re
import json
import time
import uuid
import shutil
import hashlib
import logging
import threading
import ipaddress
import socket
import requests
from requests.adapters import HTTPAdapter
from urllib.parse import urlparse, unquote, urljoin, quote
from flask import Blueprint, jsonify, request, send_from_directory, current_app
from database import get_connection
from utils import APP_NAME, unwrap_camo_url, background_executor, fetch_graphql
from services.cache_utils import BoundedDict

logger = logging.getLogger("shikimxapp.media")
media_bp = Blueprint('media', __name__)

# Очистка img_cache: максимальный возраст файла (секунд)
IMG_CACHE_MAX_AGE_SEC = 30 * 24 * 3600   # 30 дней
# Очистка запускается, если кэш превышает данный порог (байт)
IMG_CACHE_MAX_SIZE_BYTES = 500 * 1024 * 1024  # 500 МБ
# Интервал между запусками очистки (секунд)
IMG_CACHE_CLEANUP_INTERVAL = 3600  # 1 час
FAILED_IMAGE_TTL_SEC = 900  # 15 минут

_img_cache_last_cleanup = 0.0
_img_cache_cleanup_lock = threading.Lock()
_failed_image_urls = BoundedDict(maxsize=2000)
_fallback_poster_cache = BoundedDict(maxsize=4000)
_fallback_screenshots_cache = BoundedDict(maxsize=1000)
_FALLBACK_POSTER_TTL_FOUND = 7 * 24 * 3600
_FALLBACK_POSTER_TTL_MISS = 900
_FALLBACK_SHOTS_TTL_FOUND = 7 * 24 * 3600
_FALLBACK_SHOTS_TTL_MISS = 900

_meta_session = requests.Session()
_meta_adapter = HTTPAdapter(pool_connections=12, pool_maxsize=24)
_meta_session.mount("https://", _meta_adapter)
_meta_session.mount("http://", _meta_adapter)
_meta_session.headers.update({"User-Agent": APP_NAME, "Accept": "application/json"})


def _media_sqlite_get(cache_key: str):
    now = time.time()
    try:
        with get_connection() as conn:
            row = conn.execute(
                "SELECT data, expires_at FROM api_cache WHERE url = ?",
                (cache_key,),
            ).fetchone()
            if row and row["expires_at"] and float(row["expires_at"]) > now:
                return json.loads(row["data"])
    except Exception as exc:
        logger.debug("media sqlite cache read failed (%s): %s", cache_key, exc)
    return None


def _media_sqlite_set(cache_key: str, payload, ttl: int) -> None:
    exp = time.time() + ttl
    try:
        with get_connection() as conn:
            conn.execute(
                "INSERT OR REPLACE INTO api_cache (url, data, expires_at) VALUES (?, ?, ?)",
                (cache_key, json.dumps(payload, ensure_ascii=False), exp),
            )
            conn.commit()
    except Exception as exc:
        logger.debug("media sqlite cache write failed (%s): %s", cache_key, exc)

_SHIKI_POSTER_ID_RE = re.compile(
    r"/(?:uploads/poster|system)/(animes|mangas|characters|people)/(?:(?:original|preview|x96|x48|main|main_2x)/)?(\d+)(?:[/.?]|$)",
    re.IGNORECASE,
)

_FALLBACK_KIND_MAP = {
    "anime": "ANIME",
    "animes": "ANIME",
    "manga": "MANGA",
    "mangas": "MANGA",
    "character": "CHARACTER",
    "characters": "CHARACTER",
    "person": "PERSON",
    "people": "PERSON",
}


def _extract_shikimori_media_id(url: str) -> tuple[str, int] | None:
    """Extract ('ANIME'|'MANGA'|'CHARACTER'|'PERSON', mal_id) from a Shikimori poster URL."""
    if not url:
        return None
    m = _SHIKI_POSTER_ID_RE.search(url)
    if not m:
        return None
    kind = _FALLBACK_KIND_MAP.get(m.group(1).lower())
    if not kind:
        return None
    try:
        mid = int(m.group(2))
        return (kind, mid) if mid > 0 else None
    except (ValueError, TypeError):
        return None


def _is_mal_questionmark(url: str) -> bool:
    low = url.lower()
    return "questionmark" in low or "qm_50" in low or "apple-touch-icon" in low


def _fetch_anilist_cover(mtype: str, mal_id: int) -> str | None:
    try:
        resp = _meta_session.post(
            "https://graphql.anilist.co",
            json={
                "query": "query ($id: Int, $type: MediaType) { Media(idMal: $id, type: $type) { coverImage { extraLarge large } } }",
                "variables": {"id": int(mal_id), "type": mtype},
            },
            timeout=4.0,
        )
        if resp.status_code == 200:
            media = ((resp.json() or {}).get("data") or {}).get("Media") or {}
            cover = media.get("coverImage") or {}
            raw = cover.get("extraLarge") or cover.get("large")
            if isinstance(raw, str) and is_allowed_image_url(raw):
                return raw
    except Exception as exc:
        logger.debug("AniList cover fallback failed for %s:%s: %s", mtype, mal_id, exc)
    return None


def _fetch_anizip_poster(mal_id: int) -> str | None:
    try:
        from services.anime_enrich_service import get_anizip_data
        az = get_anizip_data(int(mal_id))
        if isinstance(az, dict):
            raw = az.get("poster")
            if isinstance(raw, str) and raw and is_allowed_image_url(raw):
                return raw
    except Exception as exc:
        logger.debug("Ani.zip poster fallback failed for ANIME:%s: %s", mal_id, exc)
    return None


def _lookup_kitsu_id(mtype: str, mal_id: int) -> int | None:
    if mtype == "ANIME":
        try:
            from services.anime_enrich_service import get_fribb_mapping
            fribb = get_fribb_mapping(int(mal_id))
            kid = fribb.get("kitsu_id") if isinstance(fribb, dict) else None
            if isinstance(kid, int) and kid > 0:
                return kid
        except Exception:
            pass
    site = "myanimelist/manga" if mtype == "MANGA" else "myanimelist/anime"
    try:
        resp = _meta_session.get(
            "https://kitsu.app/api/edge/mappings",
            params={
                "filter[externalSite]": site,
                "filter[externalId]": str(int(mal_id)),
                "include": "item",
            },
            headers={"Accept": "application/vnd.api+json"},
            timeout=4.0,
        )
        if resp.status_code == 200:
            included = (resp.json() or {}).get("included") or []
            if included and isinstance(included[0], dict):
                kid = included[0].get("id")
                if kid and str(kid).isdigit():
                    return int(kid)
    except Exception as exc:
        logger.debug("Kitsu ID lookup failed for %s:%s: %s", mtype, mal_id, exc)
    return None


def _fetch_kitsu_cover(mtype: str, mal_id: int) -> str | None:
    site = "myanimelist/manga" if mtype == "MANGA" else "myanimelist/anime"
    kind_path = "manga" if mtype == "MANGA" else "anime"
    try:
        kitsu_id = None
        if mtype == "ANIME":
            try:
                from services.anime_enrich_service import get_fribb_mapping
                fribb = get_fribb_mapping(int(mal_id))
                kid = fribb.get("kitsu_id") if isinstance(fribb, dict) else None
                if isinstance(kid, int) and kid > 0:
                    kitsu_id = kid
            except Exception:
                pass
        if kitsu_id:
            resp = _meta_session.get(
                f"https://kitsu.app/api/edge/{kind_path}/{kitsu_id}",
                headers={"Accept": "application/vnd.api+json"},
                timeout=4.0,
            )
            if resp.status_code == 200:
                attrs = ((resp.json() or {}).get("data") or {}).get("attributes") or {}
                poster = attrs.get("posterImage") or {}
                raw = poster.get("large") or poster.get("original") or poster.get("medium")
                if isinstance(raw, str) and is_allowed_image_url(raw):
                    return raw
        else:
            resp = _meta_session.get(
                "https://kitsu.app/api/edge/mappings",
                params={
                    "filter[externalSite]": site,
                    "filter[externalId]": str(int(mal_id)),
                    "include": "item",
                },
                headers={"Accept": "application/vnd.api+json"},
                timeout=4.0,
            )
            if resp.status_code == 200:
                included = (resp.json() or {}).get("included") or []
                if included and isinstance(included[0], dict):
                    poster = (included[0].get("attributes") or {}).get("posterImage") or {}
                    raw = poster.get("large") or poster.get("original") or poster.get("medium")
                    if isinstance(raw, str) and is_allowed_image_url(raw):
                        return raw
    except Exception as exc:
        logger.debug("Kitsu cover fallback failed for %s:%s: %s", mtype, mal_id, exc)
    return None


def _fetch_jikan_cover(mtype: str, mal_id: int) -> str | None:
    jikan_kind_map = {
        "ANIME": "anime",
        "MANGA": "manga",
        "CHARACTER": "characters",
        "PERSON": "people",
    }
    jikan_kind = jikan_kind_map.get(mtype, "anime")
    try:
        resp = _meta_session.get(
            f"https://api.jikan.moe/v4/{jikan_kind}/{int(mal_id)}",
            timeout=4.0,
        )
        if resp.status_code == 200:
            imgs = ((resp.json() or {}).get("data") or {}).get("images") or {}
            webp = imgs.get("webp") or {}
            jpg = imgs.get("jpg") or {}
            if mtype in ("ANIME", "MANGA"):
                raw = (
                    webp.get("large_image_url")
                    or jpg.get("large_image_url")
                    or webp.get("image_url")
                    or jpg.get("image_url")
                )
            else:
                raw = (
                    webp.get("image_url")
                    or jpg.get("image_url")
                    or webp.get("large_image_url")
                    or jpg.get("large_image_url")
                )
            if isinstance(raw, str) and not _is_mal_questionmark(raw) and is_allowed_image_url(raw):
                return raw
    except Exception as exc:
        logger.debug("Jikan cover fallback failed for %s:%s: %s", mtype, mal_id, exc)
    return None


def _fetch_shikimori_gql_cover(mtype: str, mal_id: int) -> str | None:
    gql_field_map = {
        "ANIME": "animes",
        "MANGA": "mangas",
        "CHARACTER": "characters",
        "PERSON": "people",
    }
    gql_field = gql_field_map.get(mtype)
    if not gql_field:
        return None
    try:
        gql_data = fetch_graphql(
            f'query ($ids: String!) {{ {gql_field}(ids: $ids, limit: 1) {{ poster {{ originalUrl mainUrl }} }} }}',
            {"ids": str(int(mal_id))},
            headers={"User-Agent": APP_NAME},
            ttl=3600,
        )
        rows = gql_data.get(gql_field) if isinstance(gql_data, dict) else None
        if isinstance(rows, list) and rows:
            poster = (rows[0] or {}).get("poster") or {}
            raw = poster.get("originalUrl") or poster.get("mainUrl")
            if isinstance(raw, str) and "missing_" not in raw and is_allowed_image_url(raw):
                return raw
    except Exception as exc:
        logger.debug("Shikimori GraphQL cover fallback failed for %s:%s: %s", mtype, mal_id, exc)
    return None


def _get_poster_fallback_providers(mtype: str):
    """Prioritized list of (source_name, resolver_fn) for each media type."""
    if mtype == "ANIME":
        return [
            ("anilist", lambda mid: _fetch_anilist_cover("ANIME", mid)),
            ("anizip", _fetch_anizip_poster),
            ("kitsu", lambda mid: _fetch_kitsu_cover("ANIME", mid)),
            ("jikan", lambda mid: _fetch_jikan_cover("ANIME", mid)),
            ("shikimori_gql", lambda mid: _fetch_shikimori_gql_cover("ANIME", mid)),
        ]
    if mtype == "MANGA":
        return [
            ("anilist", lambda mid: _fetch_anilist_cover("MANGA", mid)),
            ("kitsu", lambda mid: _fetch_kitsu_cover("MANGA", mid)),
            ("jikan", lambda mid: _fetch_jikan_cover("MANGA", mid)),
            ("shikimori_gql", lambda mid: _fetch_shikimori_gql_cover("MANGA", mid)),
        ]
    return [
        ("jikan", lambda mid: _fetch_jikan_cover(mtype, mid)),
        ("shikimori_gql", lambda mid: _fetch_shikimori_gql_cover(mtype, mid)),
    ]


def _resolve_fallback_poster_url(media_type: str, mal_id: int) -> str | None:
    """Resolve the highest-priority fallback cover/portrait URL (RAM + SQLite cached)."""
    mtype = _FALLBACK_KIND_MAP.get(str(media_type).lower(), "ANIME")
    cache_key = f"{mtype}:{int(mal_id)}"
    sqlite_key = f"poster_fb:v2:{cache_key}"
    now = time.time()

    cached = _fallback_poster_cache.get(cache_key)
    if cached is not None and now < cached[1]:
        return cached[0]

    disk = _media_sqlite_get(sqlite_key)
    if isinstance(disk, dict) and "url" in disk:
        url = disk.get("url") or None
        ttl = _FALLBACK_POSTER_TTL_FOUND if url else _FALLBACK_POSTER_TTL_MISS
        _fallback_poster_cache[cache_key] = (url, now + ttl)
        return url

    candidate_url: str | None = None
    for _source_name, resolver in _get_poster_fallback_providers(mtype):
        url = resolver(int(mal_id))
        if url:
            candidate_url = url
            break

    ttl = _FALLBACK_POSTER_TTL_FOUND if candidate_url else _FALLBACK_POSTER_TTL_MISS
    _fallback_poster_cache[cache_key] = (candidate_url, now + ttl)
    _media_sqlite_set(sqlite_key, {"url": candidate_url}, ttl)
    return candidate_url


def _fetch_and_cache_fallback_poster(
    media_type: str,
    mal_id: int,
    cache_dir: str,
    target_filename: str,
):
    """Serve cached fallback poster from disk or walk prioritized sources until one downloads cleanly."""
    mtype = _FALLBACK_KIND_MAP.get(str(media_type).lower(), "ANIME")
    kind_lower = mtype.lower()
    safe_cache_dir = os.path.normpath(os.path.realpath(cache_dir))
    canonical_name = f"fallback_{kind_lower}_{int(mal_id)}.jpg"
    canonical_path = os.path.normpath(os.path.join(safe_cache_dir, canonical_name))

    # 1. Fast disk hit on canonical fallback file
    if canonical_path.startswith(safe_cache_dir + os.sep) and os.path.exists(canonical_path):
        if target_filename != canonical_name:
            target_path = os.path.normpath(os.path.join(safe_cache_dir, target_filename))
            if target_path.startswith(safe_cache_dir + os.sep) and not os.path.exists(target_path):
                try:
                    shutil.copyfile(canonical_path, target_path)
                except OSError:
                    pass
        response = send_from_directory(safe_cache_dir, canonical_name)
        response.headers["Cache-Control"] = "public, max-age=31536000, immutable"
        return response

    cache_key = f"{mtype}:{int(mal_id)}"
    sqlite_key = f"poster_fb:v2:{cache_key}"
    now = time.time()
    tried_urls: set[str] = set()

    def _try_download(url: str):
        if not url or url in tried_urls:
            return None
        tried_urls.add(url)
        resp = _fetch_and_cache_allowed_image(url, safe_cache_dir, canonical_name)
        if resp is not None:
            _fallback_poster_cache[cache_key] = (url, now + _FALLBACK_POSTER_TTL_FOUND)
            _media_sqlite_set(sqlite_key, {"url": url}, _FALLBACK_POSTER_TTL_FOUND)
            if target_filename != canonical_name:
                target_path = os.path.normpath(os.path.join(safe_cache_dir, target_filename))
                if target_path.startswith(safe_cache_dir + os.sep):
                    try:
                        shutil.copyfile(canonical_path, target_path)
                    except OSError:
                        pass
            return resp
        return None

    # 2. Try cached URL first (RAM or SQLite)
    cached_entry = _fallback_poster_cache.get(cache_key)
    cached_url = cached_entry[0] if (cached_entry is not None and now < cached_entry[1]) else None
    if not cached_url:
        disk = _media_sqlite_get(sqlite_key)
        if isinstance(disk, dict) and disk.get("url"):
            cached_url = disk.get("url")
    if cached_url:
        resp = _try_download(cached_url)
        if resp is not None:
            return resp

    # 3. Walk prioritized providers until one succeeds in both resolution AND image download
    for source_name, resolver in _get_poster_fallback_providers(mtype):
        url = resolver(int(mal_id))
        if not url:
            continue
        resp = _try_download(url)
        if resp is not None:
            logger.debug("Fallback poster resolved via %s for %s:%s", source_name, mtype, mal_id)
            return resp

    _fallback_poster_cache[cache_key] = (None, now + _FALLBACK_POSTER_TTL_MISS)
    _media_sqlite_set(sqlite_key, {"url": None}, _FALLBACK_POSTER_TTL_MISS)
    return None


def _proxy_cached_url(url: str) -> str:
    return f"/cache/img?url={quote(url, safe='')}"


def resolve_anime_fallback_screenshots(mal_id: int, limit: int = 12) -> dict:
    """Resolve prioritized fallback anime screenshots (Ani.zip -> Kitsu -> AniList -> Jikan/MAL), disk-cached via /cache/img."""
    safe_id = int(mal_id)
    safe_limit = max(1, min(int(limit or 12), 24))
    now = time.time()

    cached = _fallback_screenshots_cache.get(safe_id)
    if cached is not None and now < cached["exp"]:
        return {
            "screenshots": cached["screenshots"][:safe_limit],
            "sources": cached["sources"],
        }

    sqlite_key = f"shots_fb:v1:{safe_id}"
    disk = _media_sqlite_get(sqlite_key)
    if isinstance(disk, dict) and isinstance(disk.get("screenshots"), list):
        ttl = _FALLBACK_SHOTS_TTL_FOUND if disk["screenshots"] else _FALLBACK_SHOTS_TTL_MISS
        _fallback_screenshots_cache[safe_id] = {
            "screenshots": disk["screenshots"],
            "sources": disk.get("sources") or [],
            "exp": now + ttl,
        }
        return {
            "screenshots": disk["screenshots"][:safe_limit],
            "sources": disk.get("sources") or [],
        }

    collected: list[str] = []
    seen: set[str] = set()
    sources_used: list[str] = []

    def _add_urls(source_name: str, urls: list[str]) -> None:
        added_any = False
        for raw in urls:
            if len(collected) >= 24:
                break
            if not isinstance(raw, str):
                continue
            u = raw.strip()
            if not u or u in seen or _is_mal_questionmark(u) or not is_allowed_image_url(u):
                continue
            seen.add(u)
            collected.append(_proxy_cached_url(u))
            added_any = True
        if added_any and source_name not in sources_used:
            sources_used.append(source_name)

    # Priority 1: Ani.zip (HD 16:9 episode stills + fanart/banner, already SQLite-cached)
    try:
        from services.anime_enrich_service import get_anizip_data
        az = get_anizip_data(safe_id)
        if isinstance(az, dict):
            az_urls: list[str] = []
            episodes = az.get("episodes") or {}
            if isinstance(episodes, dict):
                for ep_num in sorted(episodes.keys(), key=lambda x: int(x) if str(x).isdigit() else 999999):
                    ep = episodes.get(ep_num) or {}
                    if isinstance(ep, dict) and ep.get("image"):
                        az_urls.append(ep["image"])
                    if len(az_urls) >= 12:
                        break
            for extra_key in ("fanart", "banner"):
                if az.get(extra_key):
                    az_urls.append(az[extra_key])
            _add_urls("anizip", az_urls)
    except Exception as exc:
        logger.debug("Ani.zip screenshots fallback failed for %s: %s", safe_id, exc)

    # Priority 2: Kitsu episode thumbnails (stable media.kitsu.app CDN)
    if len(collected) < 6:
        try:
            kitsu_id = _lookup_kitsu_id("ANIME", safe_id)
            if kitsu_id:
                resp = _meta_session.get(
                    f"https://kitsu.app/api/edge/anime/{kitsu_id}/episodes",
                    params={"page[limit]": "12", "sort": "number"},
                    headers={"Accept": "application/vnd.api+json"},
                    timeout=4.5,
                )
                if resp.status_code == 200:
                    kitsu_urls: list[str] = []
                    for ep in (resp.json() or {}).get("data") or []:
                        thumb = ((ep or {}).get("attributes") or {}).get("thumbnail") or {}
                        raw = thumb.get("original") or thumb.get("large") or thumb.get("medium")
                        if isinstance(raw, str) and raw:
                            kitsu_urls.append(raw)
                    _add_urls("kitsu", kitsu_urls)
        except Exception as exc:
            logger.debug("Kitsu screenshots fallback failed for %s: %s", safe_id, exc)

    # Priority 3: AniList streamingEpisodes thumbnails + bannerImage
    if len(collected) < 6:
        try:
            resp = _meta_session.post(
                "https://graphql.anilist.co",
                json={
                    "query": (
                        "query ($id: Int) { Media(idMal: $id, type: ANIME) { "
                        "bannerImage streamingEpisodes { thumbnail } } }"
                    ),
                    "variables": {"id": safe_id},
                },
                timeout=4.5,
            )
            if resp.status_code == 200:
                media = ((resp.json() or {}).get("data") or {}).get("Media") or {}
                al_urls: list[str] = []
                for ep in media.get("streamingEpisodes") or []:
                    thumb = (ep or {}).get("thumbnail")
                    if isinstance(thumb, str) and thumb:
                        al_urls.append(thumb)
                if isinstance(media.get("bannerImage"), str) and media.get("bannerImage"):
                    al_urls.append(media["bannerImage"])
                _add_urls("anilist", al_urls)
        except Exception as exc:
            logger.debug("AniList screenshots fallback failed for %s: %s", safe_id, exc)

    # Priority 4: Jikan v4 / MyAnimeList official pictures
    if len(collected) < 6:
        try:
            resp = _meta_session.get(
                f"https://api.jikan.moe/v4/anime/{safe_id}/pictures",
                timeout=4.5,
            )
            if resp.status_code == 200:
                jikan_urls: list[str] = []
                for pic in (resp.json() or {}).get("data") or []:
                    if not isinstance(pic, dict):
                        continue
                    webp = pic.get("webp") or {}
                    jpg = pic.get("jpg") or {}
                    raw = (
                        webp.get("large_image_url")
                        or jpg.get("large_image_url")
                        or webp.get("image_url")
                        or jpg.get("image_url")
                    )
                    if isinstance(raw, str) and raw:
                        jikan_urls.append(raw)
                _add_urls("jikan", jikan_urls)
        except Exception as exc:
            logger.debug("Jikan screenshots fallback failed for %s: %s", safe_id, exc)

    ttl = _FALLBACK_SHOTS_TTL_FOUND if collected else _FALLBACK_SHOTS_TTL_MISS
    _fallback_screenshots_cache[safe_id] = {
        "screenshots": collected,
        "sources": sources_used,
        "exp": now + ttl,
    }
    _media_sqlite_set(
        sqlite_key,
        {"screenshots": collected, "sources": sources_used},
        ttl,
    )
    return {
        "screenshots": collected[:safe_limit],
        "sources": sources_used,
    }


def _fetch_and_cache_allowed_image(fetch_url: str, cache_dir: str, filename: str):
    """Safely download an allowlisted image URL, validate it, atomically cache it, and return Flask response."""
    if not is_allowed_image_url(fetch_url):
        return None
    if not filename or not re.fullmatch(r"[A-Za-z0-9_.-]{1,128}", filename) or ".." in filename:
        return None
    safe_cache_dir = os.path.normpath(os.path.realpath(cache_dir))
    filepath = os.path.normpath(os.path.join(safe_cache_dir, filename))
    if not filepath.startswith(safe_cache_dir + os.sep):
        return None

    parsed_cur = urlparse(fetch_url)
    cur_host = (parsed_cur.hostname or "").lower()
    cur_port = f":{parsed_cur.port}" if parsed_cur.port else ""
    cur_query = f"?{parsed_cur.query}" if parsed_cur.query else ""
    safe_fetch_url = f"{parsed_cur.scheme}://{cur_host}{cur_port}{parsed_cur.path or '/'}{cur_query}"

    max_img_bytes = 15 * 1024 * 1024
    max_redirects = 3
    sess = _get_safe_media_session()
    try:
        current_url = fetch_url
        r = None
        for _hop in range(max_redirects + 1):
            if not is_allowed_image_url(current_url):
                return None
            parsed_cur = urlparse(current_url)
            cur_host = (parsed_cur.hostname or "").lower()
            cur_port = f":{parsed_cur.port}" if parsed_cur.port else ""
            cur_query = f"?{parsed_cur.query}" if parsed_cur.query else ""
            safe_fetch_url = f"{parsed_cur.scheme}://{cur_host}{cur_port}{parsed_cur.path or '/'}{cur_query}"

            r = sess.get(
                safe_fetch_url,
                headers={"User-Agent": APP_NAME},
                timeout=6.0,
                stream=True,
                allow_redirects=False,
            )
            if r.status_code in (301, 302, 303, 307, 308):
                location = r.headers.get("Location")
                r.close()
                if not location:
                    return None
                next_url = unwrap_camo_url(urljoin(current_url, location))
                if not is_allowed_image_url(next_url):
                    return None
                current_url = next_url
                continue
            break
        else:
            return None

        with r:
            if r.status_code != 200:
                return None
            content_type = r.headers.get("Content-Type", "")
            chunks = []
            total_bytes = 0
            for chunk in r.iter_content(chunk_size=64 * 1024):
                if chunk:
                    chunks.append(chunk)
                    total_bytes += len(chunk)
                    if total_bytes > max_img_bytes:
                        return None
            content = b"".join(chunks)
            if not is_valid_image_content(content, content_type):
                return None

            tmp_name = f"{filename}.{uuid.uuid4().hex}.tmp"
            tmp_path = os.path.normpath(os.path.join(safe_cache_dir, tmp_name))
            if not tmp_path.startswith(safe_cache_dir + os.sep):
                return None
            try:
                with open(tmp_path, "wb") as f:
                    f.write(content)
                os.replace(tmp_path, filepath)
            finally:
                if os.path.exists(tmp_path):
                    try:
                        os.remove(tmp_path)
                    except OSError:
                        pass
            response = send_from_directory(safe_cache_dir, filename)
            response.headers["Cache-Control"] = "public, max-age=31536000, immutable"
            return response
    except Exception as exc:
        logger.debug("Fallback image download failed for %s: %s", fetch_url, exc)
        return None


def _is_failed_image_cached(url):
    expires_at = _failed_image_urls.get(url)
    if expires_at is None:
        return False
    if time.time() < expires_at:
        return True
    _failed_image_urls.pop(url, None)
    return False


def _mark_failed_image(url, reason):
    _failed_image_urls[url] = time.time() + FAILED_IMAGE_TTL_SEC
    logger.info(
        "Cached failed image URL (reason=%s, ttl=%ds, active=%d): %s",
        reason,
        FAILED_IMAGE_TTL_SEC,
        len(_failed_image_urls),
        url,
    )

ALLOWED_IMAGE_HOSTS = {
    "shikimori.one",
    "shikimori.io",
    "shikimori.me",
    "desu.shikimori.one",
    "desu.shikimori.io",
    "desu.shikimori.me",
    "dere.shikimori.one",
    "dere.shikimori.io",
    "dere.shikimori.me",
    "camo-v3.shikimori.io",
    "camo-v3.shikimori.one",
    "camo-v3.shikimori.me",
    "nyaa.si",
    "nyaa.iss.one",
    "img.youtube.com",
    "i.ytimg.com",
    "i9.ytimg.com",
    "youtube.com",
    "www.youtube.com",
    "cdn.myanimelist.net",
    "upload.wikimedia.org",
    "commons.wikimedia.org",
    "s4.anilist.co",
    "artworks.thetvdb.com",
    "assets.fanart.tv",
    "image.tmdb.org",
    "media.kitsu.app",
    "media.kitsu.io",
    "cdn.anidb.net",
    "img.anili.st",
    "img1.ak.crunchyroll.com",
    "static.crunchyroll.com",
    "lh3.googleusercontent.com",
    "raw.githubusercontent.com",
    "images.weserv.nl",
    "imgur.com",
    "i.imgur.com",
    "vk.com",
    "userapi.com",
    "vkuser.net",
    "i.redd.it",
    "preview.redd.it",
    "cdn.discordapp.com",
    "media.discordapp.net",
    "okcdn.ru",
    "iv.okcdn.ru",
}

ALLOWED_HOST_SUFFIXES = (
    ".shikimori.one",
    ".shikimori.io",
    ".shikimori.me",
    ".youtube.com",
    ".ytimg.com",
    ".myanimelist.net",
    ".anilist.co",
    ".thetvdb.com",
    ".fanart.tv",
    ".tmdb.org",
    ".kitsu.app",
    ".kitsu.io",
    ".anidb.net",
    ".anili.st",
    ".crunchyroll.com",
    ".googleusercontent.com",
    ".imgur.com",
    ".userapi.com",
    ".vk.me",
    ".vk.com",
    ".redd.it",
    ".discordapp.com",
    ".discordapp.net",
    ".okcdn.ru",
    ".ok.ru",
)


import urllib3.util.connection as urllib_conn
from requests.adapters import HTTPAdapter
from urllib3.connection import HTTPConnection, HTTPSConnection
from urllib3.connectionpool import HTTPConnectionPool, HTTPSConnectionPool
from urllib3.poolmanager import PoolManager


def _safe_create_connection(address, *args, **kwargs):
    """Enforce socket-level IP validation right at connection time to defeat DNS rebinding attacks."""
    host, port = address
    try:
        addrinfo = socket.getaddrinfo(host, port, socket.AF_UNSPEC, socket.SOCK_STREAM)
        for *_, sockaddr in addrinfo:
            ip = ipaddress.ip_address(sockaddr[0])
            if (
                ip.is_private
                or ip.is_loopback
                or ip.is_link_local
                or ip.is_reserved
                or ip.is_multicast
                or ip.is_unspecified
            ):
                raise OSError(f"SSRF blocked: connection to private address {ip} forbidden")
    except (socket.gaierror, ValueError) as exc:
        raise OSError(f"SSRF DNS resolution failed for {host}: {exc}") from exc

    return urllib_conn.create_connection(address, *args, **kwargs)


class SafeHTTPConnection(HTTPConnection):
    def _new_conn(self) -> socket.socket:
        return _safe_create_connection(
            (self._dns_host, self.port),
            self.timeout,
            source_address=self.source_address,
            socket_options=self.socket_options,
        )


class SafeHTTPSConnection(HTTPSConnection):
    def _new_conn(self) -> socket.socket:
        return _safe_create_connection(
            (self._dns_host, self.port),
            self.timeout,
            source_address=self.source_address,
            socket_options=self.socket_options,
        )


class SafeHTTPConnectionPool(HTTPConnectionPool):
    ConnectionCls = SafeHTTPConnection


class SafeHTTPSConnectionPool(HTTPSConnectionPool):
    ConnectionCls = SafeHTTPSConnection


class SafeHTTPAdapter(HTTPAdapter):
    def init_poolmanager(self, connections, maxsize, block=False, **pool_kwargs):
        self.poolmanager = PoolManager(
            num_pools=connections,
            maxsize=maxsize,
            block=block,
            **pool_kwargs
        )
        self.poolmanager.pool_classes_by_scheme = {
            "http": SafeHTTPConnectionPool,
            "https": SafeHTTPSConnectionPool,
        }


_shared_safe_media_session = None
_shared_safe_media_lock = threading.Lock()
_inflight_img_locks: dict[str, threading.Lock] = {}
_inflight_img_guard = threading.Lock()


def _get_inflight_lock(key: str) -> threading.Lock:
    with _inflight_img_guard:
        if len(_inflight_img_locks) > 2000:
            _inflight_img_locks.clear()
        lock = _inflight_img_locks.get(key)
        if lock is None:
            lock = threading.Lock()
            _inflight_img_locks[key] = lock
        return lock


def _get_safe_media_session() -> requests.Session:
    """Return a shared pooled session equipped with per-socket SSRF DNS rebinding protection."""
    global _shared_safe_media_session
    if _shared_safe_media_session is None:
        with _shared_safe_media_lock:
            if _shared_safe_media_session is None:
                sess = requests.Session()
                adapter = SafeHTTPAdapter(pool_connections=32, pool_maxsize=64)
                sess.mount("http://", adapter)
                sess.mount("https://", adapter)
                _shared_safe_media_session = sess
    return _shared_safe_media_session


def _is_private_host(hostname: str) -> bool:
    """Return True if hostname is a private/loopback/link-local/multicast/reserved address."""
    if not hostname:
        return True
    h = hostname.strip().lower().strip("[]")
    if h in ("localhost", "0.0.0.0"):
        return True
    try:
        ip = ipaddress.ip_address(h)
        return (
            ip.is_private
            or ip.is_loopback
            or ip.is_link_local
            or ip.is_reserved
            or ip.is_multicast
            or ip.is_unspecified
        )
    except ValueError:
        try:
            resolved_ip = socket.gethostbyname(h)
            ip = ipaddress.ip_address(resolved_ip)
            return (
                ip.is_private
                or ip.is_loopback
                or ip.is_link_local
                or ip.is_reserved
                or ip.is_multicast
                or ip.is_unspecified
            )
        except (socket.gaierror, ValueError):
            return False


def is_valid_image_content(content: bytes, content_type: str = "") -> bool:
    """Validate image magic bytes and content-type header."""
    if not content or len(content) < 8:
        return False

    if content_type:
        ct = content_type.lower().split(";")[0].strip()
        if not ct.startswith("image/"):
            return False

    # JPEG: \xff\xd8\xff
    if content[:3] == b"\xff\xd8\xff":
        return True
    # PNG: \x89PNG\r\n\x1a\n
    if content[:8] == b"\x89PNG\r\n\x1a\n":
        return True
    # GIF: GIF87a or GIF89a
    if content[:6] in (b"GIF87a", b"GIF89a"):
        return True
    # WebP: RIFF ... WEBP
    if len(content) >= 12 and content[:4] == b"RIFF" and content[8:12] == b"WEBP":
        return True
    # AVIF: ISO-BMFF container with an avif/avis brand
    if (
        len(content) >= 12
        and content[4:8] == b"ftyp"
        and content[8:12] in (b"avif", b"avis")
    ):
        return True

    return False


def is_allowed_image_url(url_str):
    """Возвращает True, если URL разрешён для проксирования."""
    try:
        parsed = urlparse(url_str)
        if parsed.scheme not in ("http", "https"):
            return False
        hostname = (parsed.hostname or "").lower()
        if not hostname or _is_private_host(hostname):
            return False
        if hostname in ALLOWED_IMAGE_HOSTS or any(hostname.endswith(sfx) for sfx in ALLOWED_HOST_SUFFIXES):
            return True
        return False
    except Exception as exc:
        logger.debug("Ошибка проверки URL '%s': %s", url_str, exc)
        return False


def cleanup_img_cache(cache_dir: str, force: bool = False) -> None:
    """Удаляет старые файлы из img_cache/ по LRU-политике.

    Запускается автоматически раз в час (через IMG_CACHE_CLEANUP_INTERVAL) или force=True.
    Удаляет файлы старше IMG_CACHE_MAX_AGE_SEC и/или при превышении IMG_CACHE_MAX_SIZE_BYTES.
    """
    global _img_cache_last_cleanup
    if not force:
        if not _img_cache_cleanup_lock.acquire(blocking=False):
            return
        try:
            now = time.time()
            if now - _img_cache_last_cleanup < IMG_CACHE_CLEANUP_INTERVAL:
                return
            _img_cache_last_cleanup = now
        finally:
            _img_cache_cleanup_lock.release()

    try:
        if not os.path.isdir(cache_dir):
            return

        now = time.time()
        # Собираем все файлы с atime (время последнего обращения)
        entries = []
        total_size = 0
        for fname in os.listdir(cache_dir):
            fpath = os.path.join(cache_dir, fname)
            if not os.path.isfile(fpath):
                continue
            try:
                st = os.stat(fpath)
                entries.append((st.st_atime, fpath, st.st_size))
                total_size += st.st_size
            except OSError:
                continue

        removed_count = 0
        removed_size = 0

        # Шаг 1: удаляем файлы старше 30 дней
        for atime, fpath, size in entries:
            if now - atime > IMG_CACHE_MAX_AGE_SEC:
                try:
                    os.remove(fpath)
                    removed_count += 1
                    removed_size += size
                    total_size -= size
                except OSError:
                    pass

        # Шаг 2: если кэш всё ещё превышает лимит, удаляем наиболее старые (по atime)
        if total_size > IMG_CACHE_MAX_SIZE_BYTES:
            # Перестраиваем актуальные записи (исключаем уже удалённые)
            existing = [(a, p, s) for a, p, s in entries if os.path.exists(p)]
            existing.sort()  # самые старые atime — первые
            for atime, fpath, size in existing:
                if total_size <= IMG_CACHE_MAX_SIZE_BYTES:
                    break
                try:
                    os.remove(fpath)
                    removed_count += 1
                    removed_size += size
                    total_size -= size
                except OSError:
                    pass

        if removed_count:
            logger.info(
                "img_cache очищена: удалено %d файлов (%.1f МБ), осталось %.1f МБ",
                removed_count, removed_size / 1024 / 1024, total_size / 1024 / 1024
            )
        else:
            logger.debug("img_cache очистка: удалять нечего (%.1f МБ)", total_size / 1024 / 1024)

    except Exception as exc:
        logger.warning("Ошибка при очистке img_cache: %s", exc)


@media_bp.route("/cache/img", methods=["GET"])
def cache_img():
    # Extract full URL while preserving unencoded nested query strings (e.g. camo HMAC tokens).
    qs = request.query_string.decode("utf-8", errors="ignore")
    if qs.startswith("url="):
        raw_target = qs[4:]
        if raw_target[:16].lower().startswith(("http%3a", "https%3a")):
            img_url = request.args.get("url")
        else:
            img_url = raw_target
    else:
        img_url = request.args.get("url")

    if not img_url:
        logger.warning("Image cache request without URL")
        return jsonify({"error": "Missing URL"}), 400

    img_url = unwrap_camo_url(img_url)

    # Защита от SSRF и Open Redirect: разрешены только домены из allowlist
    if not is_allowed_image_url(img_url):
        logger.warning("Disallowed image cache host attempted: %s", img_url)
        return jsonify({"error": "Forbidden host"}), 403

    _SAFE_EXTS = {
        "jpg": "jpg",
        "jpeg": "jpeg",
        "png": "png",
        "gif": "gif",
        "webp": "webp",
        "avif": "avif",
    }
    clean_url = img_url.split("?")[0]
    raw_ext = clean_url.split(".")[-1].lower()
    ext = _SAFE_EXTS.get(raw_ext, "jpg")

    cache_dir = os.path.realpath(
        os.getenv("IMG_CACHE_DIR") or os.path.join(current_app.root_path, "static", "img_cache")
    )
    os.makedirs(cache_dir, exist_ok=True)

    # Фоновая очистка старых файлов не чаще раза в час через управляемый thread pool
    global _img_cache_last_cleanup
    if time.time() - _img_cache_last_cleanup > IMG_CACHE_CLEANUP_INTERVAL:
        background_executor.submit(cleanup_img_cache, cache_dir)

    filename = f"{hashlib.md5(img_url.encode('utf-8')).hexdigest()}.{ext}"
    filepath = os.path.realpath(os.path.join(cache_dir, filename))
    if os.path.commonpath([cache_dir, filepath]) != cache_dir:
        return jsonify({"error": "Invalid cache path"}), 400

    if os.path.exists(filepath):
        logger.debug("Image cache hit: %s", filename)
        response = send_from_directory(cache_dir, filename)
        response.headers['Cache-Control'] = 'public, max-age=31536000, immutable'
        return response

    # Быстрый возврат для ранее проверенных недоступных/битых картинок (с TTL)
    # Но если это постер Shikimori — пробуем резервный источник вместо 404!
    if _is_failed_image_cached(img_url):
        media_info = _extract_shikimori_media_id(img_url)
        if media_info:
            fb_resp = _fetch_and_cache_fallback_poster(media_info[0], media_info[1], cache_dir, filename)
            if fb_resp is not None:
                return fb_resp
        return jsonify({"error": "Image unavailable"}), 404

    max_img_bytes = 15 * 1024 * 1024  # 15MB
    max_redirects = 3
    inflight_lock = _get_inflight_lock(filename)
    with inflight_lock:
        if os.path.exists(filepath):
            logger.debug("Image cache hit (after inflight wait): %s", filename)
            response = send_from_directory(cache_dir, filename)
            response.headers['Cache-Control'] = 'public, max-age=31536000, immutable'
            return response

        try:
            sess = _get_safe_media_session()
            current_url = img_url
            r = None
            for _hop in range(max_redirects + 1):
                if not is_allowed_image_url(current_url):
                    return jsonify({"error": "Forbidden host"}), 403
                parsed_cur = urlparse(current_url)
                cur_host = (parsed_cur.hostname or "").lower()
                cur_port = f":{parsed_cur.port}" if parsed_cur.port else ""
                cur_query = f"?{parsed_cur.query}" if parsed_cur.query else ""
                safe_fetch_url = f"{parsed_cur.scheme}://{cur_host}{cur_port}{parsed_cur.path or '/'}{cur_query}"

                req_headers = {"User-Agent": APP_NAME}
                if cur_host == "shikimori.one" or cur_host.endswith(".shikimori.one") or cur_host == "shikimori.io" or cur_host.endswith(".shikimori.io"):
                    req_headers["Referer"] = "https://shikimori.io/"

                r = sess.get(
                    safe_fetch_url,
                    headers=req_headers,
                    timeout=6.0,
                    stream=True,
                    allow_redirects=False,
                )
                if r.status_code in (301, 302, 303, 307, 308):
                    location = r.headers.get("Location")
                    r.close()
                    if not location:
                        _mark_failed_image(img_url, "invalid_redirect")
                        return jsonify({"error": "Invalid redirect"}), 404
                    next_url = unwrap_camo_url(urljoin(current_url, location))
                    if not is_allowed_image_url(next_url):
                        logger.warning(
                            "Blocked SSRF redirect from %s to disallowed host %s",
                            current_url,
                            next_url,
                        )
                        return jsonify({"error": "Forbidden host"}), 403
                    current_url = next_url
                    continue
                break
            else:
                logger.warning("Too many redirects fetching image: %s", img_url)
                _mark_failed_image(img_url, "too_many_redirects")
                return jsonify({"error": "Too many redirects"}), 404

            with r:
                if r.status_code != 200:
                    logger.warning("Image download failed (%s): %s", r.status_code, img_url)
                    media_info = _extract_shikimori_media_id(img_url)
                    if media_info:
                        fb_resp = _fetch_and_cache_fallback_poster(media_info[0], media_info[1], cache_dir, filename)
                        if fb_resp is not None:
                            return fb_resp
                    if r.status_code != 429 and r.status_code < 500:
                        _mark_failed_image(img_url, f"http_{r.status_code}")
                    return jsonify({"error": "Image unavailable"}), 404

                # Проверка заголовка Content-Length заранее
                content_length = r.headers.get("Content-Length")
                if content_length:
                    try:
                        if int(content_length) > max_img_bytes:
                            logger.warning("Image too large according to Content-Length (%s bytes): %s", content_length, img_url)
                            _mark_failed_image(img_url, "too_large_header")
                            return jsonify({"error": "Image too large"}), 400
                    except (ValueError, TypeError):
                        pass

                content_type = r.headers.get("Content-Type", "")
                chunks = []
                total_bytes = 0
                for chunk in r.iter_content(chunk_size=64 * 1024):
                    if chunk:
                        chunks.append(chunk)
                        total_bytes += len(chunk)
                        if total_bytes > max_img_bytes:
                            logger.warning("Image exceeded 15MB limit during streaming: %s", img_url)
                            _mark_failed_image(img_url, "too_large_stream")
                            return jsonify({"error": "Image too large"}), 400

                content = b"".join(chunks)
                if not is_valid_image_content(content, content_type):
                    logger.warning("Invalid image content or MIME type (%s) for %s", content_type, img_url)
                    media_info = _extract_shikimori_media_id(img_url)
                    if media_info:
                        fb_resp = _fetch_and_cache_fallback_poster(media_info[0], media_info[1], cache_dir, filename)
                        if fb_resp is not None:
                            return fb_resp
                    _mark_failed_image(img_url, "invalid_content")
                    return jsonify({"error": "Invalid image format"}), 400

                # Atomic write: concurrent requests must never observe a partial file.
                tmp_name = f"{filename}.{uuid.uuid4().hex}.tmp"
                tmp_path = os.path.realpath(os.path.join(cache_dir, tmp_name))
                if os.path.commonpath([cache_dir, tmp_path]) != cache_dir:
                    return jsonify({"error": "Invalid cache path"}), 400
                try:
                    with open(tmp_path, "wb") as f:
                        f.write(content)
                    os.replace(tmp_path, filepath)
                finally:
                    if os.path.exists(tmp_path):
                        try:
                            os.remove(tmp_path)
                        except OSError:
                            pass
                logger.debug("Image cached: %s", filename)
                response = send_from_directory(cache_dir, filename)
                response.headers['Cache-Control'] = 'public, max-age=31536000, immutable'
                return response

        except requests.RequestException as exc:
            logger.warning("Image cache network error for %s: %s", img_url, exc)
            media_info = _extract_shikimori_media_id(img_url)
            if media_info:
                fb_resp = _fetch_and_cache_fallback_poster(media_info[0], media_info[1], cache_dir, filename)
                if fb_resp is not None:
                    return fb_resp
        except Exception as exc:
            logger.warning("Unexpected error caching image %s: %s", img_url, exc)

    return jsonify({"error": "Image error"}), 404


@media_bp.route("/api/poster_fallback/<media_type>/<int:mal_id>")
def poster_fallback(media_type, mal_id):
    """Fetch and cache a fallback cover/portrait via prioritized multi-source waterfall."""
    allowed_kinds = {
        "anime": "anime",
        "manga": "manga",
        "character": "character",
        "person": "person",
    }
    safe_kind = allowed_kinds.get(str(media_type).lower())
    if not safe_kind:
        return jsonify({"error": "Invalid media target"}), 400

    safe_id = int(mal_id)
    if safe_id <= 0:
        return jsonify({"error": "Invalid media target"}), 400

    cache_dir = os.path.normpath(
        os.path.realpath(
            os.getenv("IMG_CACHE_DIR") or os.path.join(current_app.root_path, "static", "img_cache")
        )
    )
    os.makedirs(cache_dir, exist_ok=True)
    filename = f"fallback_{safe_kind}_{safe_id}.jpg"
    filepath = os.path.normpath(os.path.join(cache_dir, filename))
    if not filepath.startswith(cache_dir + os.sep):
        return jsonify({"error": "Invalid cache path"}), 400

    fb_resp = _fetch_and_cache_fallback_poster(safe_kind.upper(), safe_id, cache_dir, filename)
    if fb_resp is not None:
        return fb_resp
    return jsonify({"error": "Poster unavailable"}), 404


@media_bp.route("/api/anime/<int:anime_id>/screenshots_fallback", methods=["GET"])
def anime_screenshots_fallback(anime_id):
    """Return prioritized, disk-cached fallback screenshots for an anime (Ani.zip -> Kitsu -> AniList -> Jikan/MAL)."""
    if anime_id <= 0:
        return jsonify({"error": "Invalid anime ID"}), 400
    limit = request.args.get("limit", default=12, type=int) or 12
    data = resolve_anime_fallback_screenshots(anime_id, limit=limit)
    resp = jsonify(data)
    resp.headers["Cache-Control"] = "public, max-age=3600"
    return resp


_studio_logo_cache = BoundedDict(maxsize=2000)
_STUDIO_LOGO_TTL_FOUND = 30 * 24 * 3600
_STUDIO_LOGO_TTL_MISS = 24 * 3600


_MAL_COMPANY_LOGO_RE = re.compile(
    r"https://cdn\.myanimelist\.net/s/common/company_logos/[^\"'\s<>]+",
    re.IGNORECASE,
)


def _resolve_studio_logo_url(studio_id: int | None, studio_name: str) -> str:
    """Resolve an official anime studio logo via MAL producer page (exact ID), Wikidata P154, or Jikan."""
    # 1. Exact MAL/Shikimori Producer ID page (fast, works everywhere without Jikan)
    if studio_id and studio_id > 0:
        try:
            r = _meta_session.get(
                f"https://myanimelist.net/anime/producer/{int(studio_id)}",
                headers={"User-Agent": "Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36"},
                timeout=5,
            )
            if r.status_code == 200 and r.text:
                m = _MAL_COMPANY_LOGO_RE.search(r.text)
                if m:
                    img = m.group(0).replace("&amp;", "&")
                    if not _is_mal_questionmark(img) and is_allowed_image_url(img):
                        return img
        except Exception as exc:
            logger.debug("MAL producer page id=%s failed: %s", studio_id, exc)

    # 2. Wikidata P154 (logo image) fallback by studio name
    clean_name = (studio_name or "").strip()
    if clean_name:
        try:
            r = _meta_session.get(
                "https://www.wikidata.org/w/api.php",
                params={
                    "action": "wbsearchentities",
                    "search": clean_name,
                    "language": "en",
                    "limit": 4,
                    "format": "json",
                },
                timeout=5,
            )
            if r.status_code == 200:
                candidates = (r.json() or {}).get("search") or []
                qids = [
                    c["id"]
                    for c in candidates
                    if isinstance(c, dict)
                    and c.get("id")
                    and any(
                        kw in str(c.get("description") or "").lower()
                        for kw in ("animation", "anime", "studio", "production", "film", "entertainment")
                    )
                ]
                if qids:
                    ent_res = _meta_session.get(
                        "https://www.wikidata.org/w/api.php",
                        params={
                            "action": "wbgetentities",
                            "ids": "|".join(qids[:3]),
                            "props": "claims",
                            "format": "json",
                        },
                        timeout=5,
                    )
                    if ent_res.status_code == 200:
                        entities = (ent_res.json() or {}).get("entities") or {}
                        for qid in qids[:3]:
                            claims = (entities.get(qid) or {}).get("claims") or {}
                            p154 = claims.get("P154") or []
                            if p154:
                                fname = (
                                    (p154[0].get("mainsnak") or {})
                                    .get("datavalue", {})
                                    .get("value", "")
                                )
                                if isinstance(fname, str) and fname.strip():
                                    wm_url = f"https://commons.wikimedia.org/wiki/Special:FilePath/{quote(fname.strip().replace(' ', '_'))}?width=240"
                                    if is_allowed_image_url(wm_url):
                                        return wm_url
        except Exception as exc:
            logger.debug("Wikidata studio logo lookup failed: %s", exc)

    # 3. Jikan API fallback (short timeout)
    if studio_id and studio_id > 0:
        try:
            r = _meta_session.get(
                f"https://api.jikan.moe/v4/producers/{int(studio_id)}",
                timeout=3,
            )
            if r.status_code == 200:
                data = (r.json() or {}).get("data") or {}
                img = ((data.get("images") or {}).get("jpg") or {}).get("image_url") or ""
                if img and not _is_mal_questionmark(img) and is_allowed_image_url(img):
                    return img
        except Exception as exc:
            logger.debug("Jikan producer by id=%s failed: %s", studio_id, exc)

    return ""


@media_bp.route("/api/studio/logo", methods=["GET"])
def api_studio_logo():
    """Return a cached proxied logo URL for an anime studio."""
    raw_id = (request.args.get("id") or "").strip()
    studio_name = (request.args.get("name") or "").strip()[:120]
    studio_id = int(raw_id) if raw_id.isdigit() and int(raw_id) > 0 else None

    if not studio_id and not studio_name:
        return jsonify({"url": ""})

    cache_key = f"studio_logo_v2:{studio_id or studio_name.lower()}"
    now = time.time()

    mem = _studio_logo_cache.get(cache_key)
    if mem and now < mem["expires_at"]:
        return jsonify({"url": mem["url"]})

    db_hit = _media_sqlite_get(cache_key)
    if isinstance(db_hit, dict) and "url" in db_hit:
        _studio_logo_cache[cache_key] = {
            "url": db_hit["url"],
            "expires_at": now + (_STUDIO_LOGO_TTL_FOUND if db_hit["url"] else _STUDIO_LOGO_TTL_MISS),
        }
        return jsonify({"url": db_hit["url"]})

    raw_url = _resolve_studio_logo_url(studio_id, studio_name)
    proxied = f"/cache/img?url={quote(raw_url, safe='')}" if raw_url else ""
    ttl = _STUDIO_LOGO_TTL_FOUND if proxied else _STUDIO_LOGO_TTL_MISS

    _studio_logo_cache[cache_key] = {"url": proxied, "expires_at": now + ttl}
    _media_sqlite_set(cache_key, {"url": proxied}, ttl=ttl)
    resp = jsonify({"url": proxied})
    resp.headers["Cache-Control"] = "public, max-age=86400"
    return resp
