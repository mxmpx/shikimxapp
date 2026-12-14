import json
import logging
import re
import threading
import time
from concurrent.futures import ThreadPoolExecutor

import requests

from database import get_connection
from services.cache_utils import BoundedDict

logger = logging.getLogger("shikimxapp.external_scores")

_HEADERS = {
    "User-Agent": (
        "Mozilla/5.0 (Windows NT 10.0; Win64; x64) "
        "AppleWebKit/537.36 (KHTML, like Gecko) Chrome/126.0.0.0 Safari/537.36"
    ),
    "Accept-Language": "ru-RU,ru;q=0.9,en-US;q=0.8,en;q=0.7",
}

_RAM_CACHE = BoundedDict(maxsize=500)
_RAM_LOCK = threading.Lock()
_TTL_OK = 86400       # 24 hours when at least one rating was fetched
_TTL_EMPTY = 900      # 15 minutes when all sources failed

_MAL_SCORE_RE = re.compile(
    r'class="[^"]*score-label[^"]*"[^>]*>\s*([0-9]+\.[0-9]+)\s*<|'
    r'itemprop="ratingValue"[^>]*>\s*([0-9]+\.[0-9]+)\s*<',
    re.IGNORECASE,
)
_KP_RATING_RE = re.compile(r"<kp_rating[^>]*>\s*([0-9]+(?:\.[0-9]+)?)\s*</kp_rating>", re.IGNORECASE)
_IMDB_RATING_RE = re.compile(r"<imdb_rating[^>]*>\s*([0-9]+(?:\.[0-9]+)?)\s*</imdb_rating>", re.IGNORECASE)
_WA_RATING_RE = re.compile(
    r"Средний\s+балл[^0-9]{0,80}([0-9]+[.,][0-9]+)|"
    r'itemprop="ratingValue"[^>]*>\s*([0-9]+[.,][0-9]+)',
    re.IGNORECASE | re.DOTALL,
)


def _parse_float(val: str | None) -> float | None:
    if not val:
        return None
    try:
        num = float(str(val).strip().replace(",", "."))
        if 0 < num <= 10.0:
            return round(num, 2)
    except (ValueError, TypeError):
        pass
    return None


def _extract_mal_id(anime_id: int, external_links: list) -> int:
    for link in external_links or []:
        if not isinstance(link, dict):
            continue
        if link.get("kind") == "myanimelist" and link.get("url"):
            m = re.search(r"/anime/(\d+)", str(link["url"]))
            if m:
                return int(m.group(1))
    # On Shikimori, anime ID matches MAL ID
    return int(anime_id)


def _extract_kp_id(external_links: list) -> str | None:
    for link in external_links or []:
        if not isinstance(link, dict):
            continue
        if link.get("kind") == "kinopoisk" and link.get("url"):
            m = re.search(r"/(?:film|series|level/1/film)/(\d+)", str(link["url"]))
            if m:
                return m.group(1)
    return None


def _extract_wa_url(external_links: list) -> str | None:
    for link in external_links or []:
        if not isinstance(link, dict):
            continue
        if link.get("kind") == "world_art" and link.get("url"):
            url = str(link["url"]).strip()
            if "world-art.ru" in url:
                return url
    return None


def _fetch_mal_score(mal_id: int) -> float | None:
    # 1. Direct MAL page (fast and reliable when Jikan is slow/unreachable)
    try:
        r = requests.get(
            f"https://myanimelist.net/anime/{mal_id}",
            headers=_HEADERS,
            timeout=5,
        )
        if r.status_code == 200 and r.text:
            m = _MAL_SCORE_RE.search(r.text)
            if m:
                score = _parse_float(m.group(1) or m.group(2))
                if score is not None:
                    return score
    except Exception as exc:
        logger.debug("MAL page fetch failed for %s: %s", mal_id, exc)

    # 2. Fallback to Jikan API v4
    try:
        r = requests.get(
            f"https://api.jikan.moe/v4/anime/{mal_id}",
            headers={"Accept": "application/json", "User-Agent": _HEADERS["User-Agent"]},
            timeout=4,
        )
        if r.status_code == 200:
            score = _parse_float((r.json().get("data") or {}).get("score"))
            if score is not None:
                return score
    except Exception as exc:
        logger.debug("Jikan fallback failed for %s: %s", mal_id, exc)

    return None


def _fetch_kp_scores(kp_id: str | None) -> tuple[float | None, float | None]:
    if not kp_id:
        return None, None
    try:
        r = requests.get(
            f"https://rating.kinopoisk.ru/{kp_id}.xml",
            headers=_HEADERS,
            timeout=4,
        )
        if r.status_code == 200 and r.text:
            kp_m = _KP_RATING_RE.search(r.text)
            imdb_m = _IMDB_RATING_RE.search(r.text)
            kp = _parse_float(kp_m.group(1) if kp_m else None)
            imdb = _parse_float(imdb_m.group(1) if imdb_m else None)
            return kp, imdb
    except Exception as exc:
        logger.debug("Kinopoisk XML fetch failed for %s: %s", kp_id, exc)
    return None, None


def _fetch_wa_score(wa_url: str | None) -> float | None:
    if not wa_url:
        return None
    try:
        r = requests.get(wa_url, headers=_HEADERS, timeout=3)
        if r.status_code == 200 and r.content:
            text = r.content.decode("windows-1251", errors="ignore")
            m = _WA_RATING_RE.search(text)
            if not m:
                text = r.content.decode("utf-8", errors="ignore")
                m = _WA_RATING_RE.search(text)
            if m:
                return _parse_float(m.group(1) or m.group(2))
    except Exception as exc:
        logger.debug("World-Art fetch failed for %s: %s", wa_url, exc)
    return None


def _read_cache(cache_key: str) -> dict | None:
    now = time.time()
    with _RAM_LOCK:
        entry = _RAM_CACHE.get(cache_key)
        if entry and now < entry["expires_at"]:
            return entry["data"]

    conn = None
    try:
        conn = get_connection()
        row = conn.execute(
            "SELECT data, expires_at FROM api_cache WHERE url = ?",
            (cache_key,),
        ).fetchone()
        if row and now < row["expires_at"]:
            data = json.loads(row["data"])
            with _RAM_LOCK:
                _RAM_CACHE[cache_key] = {"data": data, "expires_at": row["expires_at"]}
            return data
    except Exception as exc:
        logger.debug("External scores cache read error: %s", exc)
    finally:
        if conn is not None:
            conn.close()
    return None


def _write_cache(cache_key: str, data: dict, ttl: int) -> None:
    expires_at = time.time() + ttl
    with _RAM_LOCK:
        _RAM_CACHE[cache_key] = {"data": data, "expires_at": expires_at}

    conn = None
    try:
        conn = get_connection()
        conn.execute(
            "INSERT OR REPLACE INTO api_cache (url, data, expires_at) VALUES (?, ?, ?)",
            (cache_key, json.dumps(data, ensure_ascii=False), expires_at),
        )
        conn.commit()
    except Exception as exc:
        logger.debug("External scores cache write error: %s", exc)
    finally:
        if conn is not None:
            conn.close()


def get_external_scores(anime_id: int, external_links: list | None = None) -> dict:
    """Fetch and cache external ratings (MAL, Kinopoisk, World-Art) in parallel."""
    cache_key = f"ext_scores:{anime_id}"
    cached = _read_cache(cache_key)
    if cached is not None:
        return cached

    links = external_links or []
    mal_id = _extract_mal_id(anime_id, links)
    kp_id = _extract_kp_id(links)
    wa_url = _extract_wa_url(links)

    mal_score = None
    kp_score = None
    imdb_score = None
    wa_score = None

    with ThreadPoolExecutor(max_workers=3) as pool:
        f_mal = pool.submit(_fetch_mal_score, mal_id)
        f_kp = pool.submit(_fetch_kp_scores, kp_id)
        f_wa = pool.submit(_fetch_wa_score, wa_url)

        try:
            mal_score = f_mal.result(timeout=7)
        except Exception as exc:
            logger.debug("MAL score fetch failed for mal_id=%s: %s", mal_id, exc)
        try:
            kp_score, imdb_score = f_kp.result(timeout=6)
        except Exception as exc:
            logger.debug("KP/IMDb score fetch failed for kp_id=%s: %s", kp_id, exc)
        try:
            wa_score = f_wa.result(timeout=4)
        except Exception as exc:
            logger.debug("World-Art score fetch failed for wa_url=%s: %s", wa_url, exc)

    result = {
        "mal": mal_score,
        "kp": kp_score,
        "wa": wa_score,
        "imdb": imdb_score,
    }
    has_any = any(v is not None for v in result.values())
    _write_cache(cache_key, result, _TTL_OK if has_any else _TTL_EMPTY)
    return result
