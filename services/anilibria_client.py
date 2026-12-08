import json
import logging
import re
import threading
import time
from difflib import SequenceMatcher

import requests

from database import get_connection
from services.cache_utils import BoundedDict

logger = logging.getLogger("shikimxapp.anilibria")

ANILIBRIA_API_BASE = "https://anilibria.top/api/v1"
_HEADERS = {
    "User-Agent": "ShikiMXApp/1.0",
    "Accept": "application/json",
}

_RAM_CACHE = BoundedDict(maxsize=400)
_RAM_LOCK = threading.Lock()
_TTL_FOUND = 14400    # 4 hours
_TTL_MISS = 1800      # 30 minutes


def _norm(text: str | None) -> str:
    if not text:
        return ""
    s = text.lower().strip()
    s = s.replace("ё", "е")
    s = re.sub(r"[^\w\sа-яa-z0-9]", " ", s)
    s = re.sub(r"\s+", " ", s).strip()
    return s


def _score_candidate(
    cand: dict,
    target_titles: list[str],
    target_year: int | None,
    target_kind: str | None = None,
    expected_episodes: int | None = None,
) -> float:
    # Hard reject obvious format mismatches (e.g. Netflix 2017 Death Note MOVIE for 2006 TV series)
    cand_type_obj = cand.get("type")
    cand_type = (
        str(cand_type_obj.get("value") if isinstance(cand_type_obj, dict) else cand_type_obj or "")
        .strip()
        .upper()
    )
    tk = (target_kind or "").strip().lower()
    if tk in ("tv", "tv_13", "tv_24", "tv_48") and cand_type == "MOVIE":
        return 0.0
    if tk == "movie" and cand_type in ("TV", "ONA"):
        return 0.0
    if expected_episodes and expected_episodes >= 4 and cand_type == "MOVIE":
        return 0.0

    # Hard reject candidates whose release year differs by >= 2 years
    if target_year and cand.get("year"):
        try:
            if abs(int(cand["year"]) - int(target_year)) >= 2:
                return 0.0
        except (ValueError, TypeError):
            pass

    name_obj = cand.get("name") or {}
    cand_names = [
        _norm(name_obj.get("main")),
        _norm(name_obj.get("english")),
        _norm(name_obj.get("alternative")),
    ]
    cand_names = [n for n in cand_names if n]
    if not cand_names:
        return 0.0

    best = 0.0
    for t in target_titles:
        nt = _norm(t)
        if not nt:
            continue
        for cn in cand_names:
            if nt == cn:
                best = max(best, 1.0)
            else:
                ratio = SequenceMatcher(None, nt, cn).ratio()
                if nt in cn or cn in nt:
                    ratio = max(ratio, 0.82)
                best = max(best, ratio)

    if target_year and cand.get("year"):
        try:
            diff = abs(int(cand["year"]) - int(target_year))
            if diff == 0:
                best += 0.12
            elif diff == 1:
                best += 0.04
        except (ValueError, TypeError):
            pass

    return best


def _read_cache(key: str) -> dict | None:
    now = time.time()
    with _RAM_LOCK:
        entry = _RAM_CACHE.get(key)
        if entry and now < entry["expires_at"]:
            return entry["data"]
    conn = None
    try:
        conn = get_connection()
        row = conn.execute(
            "SELECT data, expires_at FROM api_cache WHERE url = ?",
            (key,),
        ).fetchone()
        if row and now < row["expires_at"]:
            data = json.loads(row["data"])
            with _RAM_LOCK:
                _RAM_CACHE[key] = {"data": data, "expires_at": row["expires_at"]}
            return data
    except Exception:
        pass
    finally:
        if conn is not None:
            conn.close()
    return None


def _write_cache(key: str, data: dict, ttl: int) -> None:
    expires_at = time.time() + ttl
    with _RAM_LOCK:
        _RAM_CACHE[key] = {"data": data, "expires_at": expires_at}
    conn = None
    try:
        conn = get_connection()
        conn.execute(
            "INSERT OR REPLACE INTO api_cache (url, data, expires_at) VALUES (?, ?, ?)",
            (key, json.dumps(data, ensure_ascii=False), expires_at),
        )
        conn.commit()
    except Exception:
        pass
    finally:
        if conn is not None:
            conn.close()


def fetch_anilibria_streams(
    anime_id: int,
    titles: list[str],
    year: int | None = None,
    kind: str | None = None,
    expected_episodes: int | None = None,
) -> dict:
    """Search AniLibria API v1 for an anime and return direct HLS episodes + skip ranges."""
    cache_key = f"anilibria_hls_v2:{anime_id}"
    cached = _read_cache(cache_key)
    if cached is not None:
        return cached

    clean_titles = [t.strip() for t in (titles or []) if t and str(t).strip()]
    if not clean_titles:
        return {"found": False, "episodes": []}

    candidates: dict[int, dict] = {}
    for query in clean_titles[:2]:
        try:
            r = requests.get(
                f"{ANILIBRIA_API_BASE}/app/search/releases",
                params={"query": query},
                headers=_HEADERS,
                timeout=6,
            )
            if r.status_code == 200:
                items = r.json()
                if isinstance(items, list):
                    for item in items:
                        rid = item.get("id")
                        if rid is not None and rid not in candidates:
                            candidates[rid] = item
        except Exception as exc:
            logger.debug("AniLibria search failed for %r: %s", query, exc)
        if candidates:
            break

    best_cand = None
    best_score = 0.0
    for cand in candidates.values():
        sc = _score_candidate(cand, clean_titles, year, target_kind=kind, expected_episodes=expected_episodes)
        if sc > best_score:
            best_score = sc
            best_cand = cand

    if not best_cand or best_score < 0.62:
        miss = {"found": False, "episodes": []}
        _write_cache(cache_key, miss, _TTL_MISS)
        return miss

    release_id = best_cand["id"]
    try:
        r = requests.get(
            f"{ANILIBRIA_API_BASE}/anime/releases/{release_id}",
            headers=_HEADERS,
            timeout=7,
        )
        if r.status_code != 200:
            miss = {"found": False, "episodes": []}
            _write_cache(cache_key, miss, _TTL_MISS)
            return miss
        rel = r.json()
    except Exception as exc:
        logger.debug("AniLibria release fetch failed for %s: %s", release_id, exc)
        return {"found": False, "episodes": []}

    episodes = []
    for idx, ep in enumerate(rel.get("episodes") or [], start=1):
        sources = []
        if ep.get("hls_1080"):
            sources.append({"label": "1080p", "url": ep["hls_1080"]})
        if ep.get("hls_720"):
            sources.append({"label": "720p", "url": ep["hls_720"]})
        if ep.get("hls_480"):
            sources.append({"label": "480p", "url": ep["hls_480"]})
        if not sources:
            continue
        episodes.append({
            "id": ep.get("id") or f"{release_id}-{idx}",
            "ordinal": int(ep.get("ordinal") or idx),
            "title": ep.get("name") or None,
            "duration": ep.get("duration") or None,
            "opening": ep.get("opening") or None,
            "ending": ep.get("ending") or None,
            "sources": sources,
        })

    episodes.sort(key=lambda e: e["ordinal"])
    # Sanity check: reject a single >50min movie masquerading as a multi-episode TV series
    if (
        expected_episodes
        and expected_episodes >= 4
        and len(episodes) == 1
        and (episodes[0].get("duration") or 0) > 3000
    ):
        miss = {"found": False, "episodes": []}
        _write_cache(cache_key, miss, _TTL_MISS)
        return miss

    result = {
        "found": len(episodes) > 0,
        "release_id": release_id,
        "title": (rel.get("name") or {}).get("main") or clean_titles[0],
        "episodes": episodes,
    }
    _write_cache(cache_key, result, _TTL_FOUND if result["found"] else _TTL_MISS)
    return result
