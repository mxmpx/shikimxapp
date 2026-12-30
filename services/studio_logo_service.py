"""Anime studio logo resolver & cache (MAL producer page -> Wikidata P154 -> Jikan)."""

import logging
import re
import time
from typing import Callable, Optional
from urllib.parse import quote

import requests
from services.cache_utils import BoundedDict

logger = logging.getLogger("shikimxapp.studio_logo")

_studio_logo_cache = BoundedDict(maxsize=2000)
_STUDIO_LOGO_TTL_FOUND = 30 * 24 * 3600
_STUDIO_LOGO_TTL_MISS = 24 * 3600

_MAL_COMPANY_LOGO_RE = re.compile(
    r"https://cdn\.myanimelist\.net/s/common/company_logos/[^\"'\s<>]+",
    re.IGNORECASE,
)


def _is_questionmark(url: str) -> bool:
    low = url.lower()
    return "questionmark" in low or "qm_50" in low or "apple-touch-icon" in low


def resolve_studio_logo_url(
    session: requests.Session,
    studio_id: Optional[int],
    studio_name: str,
    is_allowed_fn: Callable[[str], bool],
) -> str:
    """Resolve an official anime studio logo via MAL producer page (exact ID), Wikidata P154, or Jikan."""
    if studio_id and studio_id > 0:
        try:
            r = session.get(
                f"https://myanimelist.net/anime/producer/{int(studio_id)}",
                headers={"User-Agent": "Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36"},
                timeout=5,
            )
            if r.status_code == 200 and r.text:
                m = _MAL_COMPANY_LOGO_RE.search(r.text)
                if m:
                    img = m.group(0).replace("&amp;", "&")
                    if not _is_questionmark(img) and is_allowed_fn(img):
                        return img
        except Exception as exc:
            logger.debug("MAL producer page id=%s failed: %s", studio_id, exc)

    clean_name = (studio_name or "").strip()
    if clean_name:
        try:
            r = session.get(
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
                    ent_res = session.get(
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
                                    wm_url = (
                                        "https://commons.wikimedia.org/wiki/Special:FilePath/"
                                        f"{quote(fname.strip().replace(' ', '_'))}?width=240"
                                    )
                                    if is_allowed_fn(wm_url):
                                        return wm_url
        except Exception as exc:
            logger.debug("Wikidata studio logo lookup failed: %s", exc)

    if studio_id and studio_id > 0:
        try:
            r = session.get(
                f"https://api.jikan.moe/v4/producers/{int(studio_id)}",
                timeout=3,
            )
            if r.status_code == 200:
                data = (r.json() or {}).get("data") or {}
                img = ((data.get("images") or {}).get("jpg") or {}).get("image_url") or ""
                if img and not _is_questionmark(img) and is_allowed_fn(img):
                    return img
        except Exception as exc:
            logger.debug("Jikan producer by id=%s failed: %s", studio_id, exc)

    return ""


def get_cached_studio_logo(
    session: requests.Session,
    studio_id: Optional[int],
    studio_name: str,
    is_allowed_fn: Callable[[str], bool],
    sqlite_get_fn: Callable[[str], object],
    sqlite_set_fn: Callable[[str, object, int], None],
) -> str:
    """Return a cached proxied `/cache/img?url=...` logo URL (or `""` if none)."""
    if not studio_id and not studio_name:
        return ""

    cache_key = f"studio_logo_v2:{studio_id or studio_name.lower()}"
    now = time.time()

    mem = _studio_logo_cache.get(cache_key)
    if mem and now < mem["expires_at"]:
        return mem["url"]

    db_hit = sqlite_get_fn(cache_key)
    if isinstance(db_hit, dict) and "url" in db_hit:
        _studio_logo_cache[cache_key] = {
            "url": db_hit["url"],
            "expires_at": now + (_STUDIO_LOGO_TTL_FOUND if db_hit["url"] else _STUDIO_LOGO_TTL_MISS),
        }
        return str(db_hit["url"] or "")

    raw_url = resolve_studio_logo_url(session, studio_id, studio_name, is_allowed_fn)
    proxied = f"/cache/img?url={quote(raw_url, safe='')}" if raw_url else ""
    ttl = _STUDIO_LOGO_TTL_FOUND if proxied else _STUDIO_LOGO_TTL_MISS

    _studio_logo_cache[cache_key] = {"url": proxied, "expires_at": now + ttl}
    sqlite_set_fn(cache_key, {"url": proxied}, ttl)
    return proxied
