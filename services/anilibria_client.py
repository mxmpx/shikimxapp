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

ANILIBRIA_API_BASES = (
    "https://aniliberty.top/api/v1",
    "https://anilibria.top/api/v1",
)
ANILIBRIA_API_BASE = ANILIBRIA_API_BASES[0]
_HEADERS = {
    "User-Agent": "ShikiMXApp/1.0",
    "Accept": "application/json",
}


def _api_get(path: str, params: dict | None = None, timeout: int = 6):
    """GET against AniLiberty/AniLibria v1 mirrors with automatic fallback."""
    last_exc = None
    for base in ANILIBRIA_API_BASES:
        url = f"{base}{path}"
        origin = base.split("/api/", 1)[0]
        try:
            r = requests.get(url, params=params, headers=_HEADERS, timeout=timeout)
            if r.status_code == 200:
                return r, origin
            if r.status_code >= 500 or r.status_code in (403, 429):
                logger.debug("AniLiberty mirror %s returned %s, trying fallback", base, r.status_code)
                continue
            return r, origin
        except Exception as exc:
            last_exc = exc
            logger.debug("AniLiberty mirror %s failed: %s", base, exc)
    if last_exc:
        raise last_exc
    return None, ANILIBRIA_API_BASES[0].split("/api/", 1)[0]


def _extract_preview_url(ep: dict, origin: str) -> str | None:
    prev = ep.get("preview")
    if not isinstance(prev, dict):
        return None
    opt = prev.get("optimized") if isinstance(prev.get("optimized"), dict) else {}
    raw = (
        opt.get("thumbnail")
        or opt.get("preview")
        or prev.get("thumbnail")
        or prev.get("preview")
        or prev.get("src")
    )
    if not raw or not isinstance(raw, str):
        return None
    raw = raw.strip()
    if raw.startswith("http://") or raw.startswith("https://"):
        return raw
    if raw.startswith("/"):
        return f"{origin}{raw}"
    return None

_RAM_CACHE = BoundedDict(maxsize=400)
_RAM_LOCK = threading.Lock()
_TTL_FOUND = 14400    # 4 hours
_TTL_MISS = 1800      # 30 minutes


def _norm(text: str | None) -> str:
    if not text:
        return ""
    s = text.lower().strip()
    s = s.replace("ё", "е")
    s = re.sub(r"[^\w\s]|_", " ", s)
    s = re.sub(r"\s+", " ", s).strip()
    return s


def _score_candidate(
    cand: dict,
    target_titles: list[str],
    target_year: int | None,
    target_kind: str | None = None,
    expected_episodes: int | None = None,
    target_anime_id: int | None = None,
) -> float:
    # Exact match by official Shikimori ID if AniLiberty provides it
    shiki_obj = cand.get("shikimori")
    if target_anime_id and isinstance(shiki_obj, dict) and shiki_obj.get("id"):
        try:
            if int(shiki_obj["id"]) == int(target_anime_id):
                return 2.0
        except (ValueError, TypeError):
            pass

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
    except Exception as exc:
        logger.debug("AniLibria SQLite cache read failed for %s: %s", key, exc)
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
    except Exception as exc:
        logger.debug("AniLibria SQLite cache write failed for %s: %s", key, exc)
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
    """Search AniLiberty/AniLibria API v1 for an anime and return direct HLS episodes + skip ranges + previews + torrents."""
    cache_key = f"anilibria_hls_v4:{anime_id}"
    cached = _read_cache(cache_key)
    if cached is not None:
        return cached

    clean_titles = [t.strip() for t in (titles or []) if t and str(t).strip()]
    if not clean_titles:
        return {"found": False, "episodes": []}

    candidates: dict[int, dict] = {}
    for query in clean_titles[:2]:
        try:
            r, _ = _api_get("/app/search/releases", params={"query": query}, timeout=6)
            if r is not None and r.status_code == 200:
                items = r.json()
                if isinstance(items, list):
                    for item in items:
                        rid = item.get("id")
                        if rid is not None and rid not in candidates:
                            candidates[rid] = item
        except Exception as exc:
            logger.debug("AniLiberty search failed for %r: %s", query, exc)
        if candidates:
            break

    best_cand = None
    best_score = 0.0
    for cand in candidates.values():
        sc = _score_candidate(
            cand,
            clean_titles,
            year,
            target_kind=kind,
            expected_episodes=expected_episodes,
            target_anime_id=anime_id,
        )
        if sc > best_score:
            best_score = sc
            best_cand = cand

    if not best_cand or best_score < 0.62:
        miss = {"found": False, "episodes": []}
        _write_cache(cache_key, miss, _TTL_MISS)
        return miss

    release_id = best_cand["id"]
    try:
        r, used_origin = _api_get(f"/anime/releases/{release_id}", timeout=7)
        if r is None or r.status_code != 200:
            miss = {"found": False, "episodes": []}
            _write_cache(cache_key, miss, _TTL_MISS)
            return miss
        rel = r.json()
    except Exception as exc:
        logger.debug("AniLiberty release fetch failed for %s: %s", release_id, exc)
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
            "preview": _extract_preview_url(ep, used_origin),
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

    torrents = []
    if len(episodes) > 0:
        try:
            tr_resp, tr_origin = _api_get(f"/anime/torrents/release/{release_id}", timeout=5)
            if tr_resp is not None and tr_resp.status_code == 200:
                raw_torrents = tr_resp.json()
                if isinstance(raw_torrents, list):
                    for t in raw_torrents:
                        if not isinstance(t, dict):
                            continue
                        t_hash = str(t.get("hash") or "").strip()
                        magnet = str(t.get("magnet") or "").strip()
                        if not t_hash and not magnet:
                            continue
                        q_obj = t.get("quality") if isinstance(t.get("quality"), dict) else {}
                        type_obj = t.get("type") if isinstance(t.get("type"), dict) else {}
                        codec_obj = t.get("codec") if isinstance(t.get("codec"), dict) else {}
                        torrents.append({
                            "id": t.get("id"),
                            "hash": t_hash,
                            "label": str(t.get("label") or "").strip(),
                            "episodes": str(t.get("description") or "").strip(),
                            "quality": str(q_obj.get("description") or q_obj.get("value") or "").strip(),
                            "type": str(type_obj.get("description") or type_obj.get("value") or "").strip(),
                            "codec": str(codec_obj.get("label") or codec_obj.get("value") or "").strip(),
                            "is_hardsub": bool(t.get("is_hardsub")),
                            "size": int(t.get("size") or 0),
                            "seeders": int(t.get("seeders") or 0),
                            "leechers": int(t.get("leechers") or 0),
                            "magnet": magnet,
                            "torrent_url": f"{tr_origin}/api/v1/anime/torrents/{t_hash}/file" if t_hash else "",
                        })
        except Exception as exc:
            logger.debug("AniLiberty torrents fetch failed for %s: %s", release_id, exc)

    result = {
        "found": len(episodes) > 0,
        "release_id": release_id,
        "title": (rel.get("name") or {}).get("main") or clean_titles[0],
        "episodes": episodes,
        "torrents": torrents,
    }
    _write_cache(cache_key, result, _TTL_FOUND if result["found"] else _TTL_MISS)
    return result
