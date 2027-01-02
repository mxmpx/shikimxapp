import asyncio
import logging
import os
import time
import threading
from urllib.parse import urlparse, quote
from services.cache_utils import BoundedDict
from services.anime_enrich_service import (
    get_fribb_mapping,
    get_watch_order,
    _localize_watch_order_ru,
    _HTTP_HEADERS,
)
from .google import read_cache, store_cache

logger = logging.getLogger(__name__)


async def optional(call, arg):
    if arg:
        return await call(arg)


_enrich_ram = BoundedDict(maxsize=400)
_artwork_ram = BoundedDict(maxsize=600)
_section_ram = BoundedDict(maxsize=800)
_anizip_ram = BoundedDict(maxsize=400)
_aniskip_ram = BoundedDict(maxsize=1200)
_sakuga_ram = BoundedDict(maxsize=300)
_ram_lock = threading.Lock()


async def get_anizip_data(state, mal_id: int) -> dict:
    now = time.time()
    with _ram_lock:
        cached = _anizip_ram.get(mal_id)
        if cached and cached["exp"] > now:
            return cached["data"]

    cache_key = f"anizip:v1:{mal_id}"
    disk = await read_cache(state, cache_key)
    if isinstance(disk, dict):
        with _ram_lock:
            _anizip_ram[mal_id] = {"data": disk, "exp": now + 3600}
        return disk

    result: dict = {
        "anime_id": int(mal_id),
        "mappings": {},
        "poster": "",
        "clearlogo": "",
        "fanart": "",
        "banner": "",
        "episodes": {},
    }
    try:
        resp = await state.http.get(
            "https://api.ani.zip/mappings",
            params={"mal_id": mal_id},
            headers=_HTTP_HEADERS,
            timeout=3.5,
        )
        if resp.status_code == 200:
            raw = resp.json()
            if isinstance(raw, dict):
                mappings = (
                    raw.get("mappings") if isinstance(raw.get("mappings"), dict) else {}
                )
                result["mappings"] = {
                    "mal_id": mappings.get("mal_id") or mal_id,
                    "anilist_id": mappings.get("anilist_id"),
                    "anidb_id": mappings.get("anidb_id"),
                    "kitsu_id": mappings.get("kitsu_id"),
                    "themoviedb_id": mappings.get("themoviedb_id"),
                    "thetvdb_id": mappings.get("thetvdb_id"),
                    "imdb_id": mappings.get("imdb_id"),
                }
                for img in raw.get("images") or []:
                    if not isinstance(img, dict):
                        continue
                    ctype = str(img.get("coverType") or "").lower()
                    url = str(img.get("url") or "").strip()
                    if not url.startswith(("http://", "https://")):
                        continue
                    if ctype == "poster" and not result["poster"]:
                        result["poster"] = url
                    elif ctype == "clearlogo" and not result["clearlogo"]:
                        result["clearlogo"] = url
                    elif ctype == "fanart" and not result["fanart"]:
                        result["fanart"] = url
                    elif ctype == "banner" and not result["banner"]:
                        result["banner"] = url

                eps_out: dict[str, dict] = {}
                raw_eps = (
                    raw.get("episodes") if isinstance(raw.get("episodes"), dict) else {}
                )
                for ep_key, ep in raw_eps.items():
                    if not isinstance(ep, dict):
                        continue
                    if not str(ep_key).isdigit():
                        continue
                    ep_num = int(ep_key)
                    titles = (
                        ep.get("title") if isinstance(ep.get("title"), dict) else {}
                    )
                    ep_title = (
                        titles.get("ru")
                        or titles.get("en")
                        or titles.get("x-jat")
                        or titles.get("ja")
                        or ""
                    )
                    img_url = str(ep.get("image") or "").strip()
                    overview = str(
                        ep.get("overview") or ep.get("summary") or ""
                    ).strip()
                    if len(overview) > 260:
                        overview = overview[:257].rstrip() + "…"
                    eps_out[str(ep_num)] = {
                        "number": ep_num,
                        "title": str(ep_title).strip(),
                        "image": img_url
                        if img_url.startswith(("http://", "https://"))
                        else "",
                        "overview": overview,
                        "runtime": int(ep.get("runtime") or ep.get("length") or 0),
                        "air_date": str(ep.get("airDate") or "")[:10],
                    }
                result["episodes"] = eps_out
    except Exception as exc:
        logger.debug("Ani.zip fetch failed for %s: %s", mal_id, exc)

    ttl = (
        86400
        if (
            result["episodes"]
            or result["poster"]
            or result["clearlogo"]
            or result["fanart"]
        )
        else 1800
    )
    with _ram_lock:
        _anizip_ram[mal_id] = {"data": result, "exp": now + ttl}
    await store_cache(state, cache_key, result, ttl)
    return result


# ─── 3. AniList GraphQL (Banner, Accent Color, Weighted Spoiler-Guarded Tags) ───


async def _fetch_anilist_artwork(state, mal_id: int) -> dict:
    """Минимальный GraphQL-запрос к AniList только за баннером и акцентным цветом."""
    query = """
    query ($idMal: Int) {
      Media(idMal: $idMal, type: ANIME) {
        bannerImage
        coverImage { color }
      }
    }
    """
    try:
        resp = await state.http.post(
            "https://graphql.anilist.co",
            json={"query": query, "variables": {"idMal": int(mal_id)}},
            headers=_HTTP_HEADERS,
            timeout=3.5,
        )
        if resp.status_code != 200:
            return {}
        media = ((resp.json() or {}).get("data") or {}).get("Media")
        if not isinstance(media, dict):
            return {}
        cover = (
            media.get("coverImage") if isinstance(media.get("coverImage"), dict) else {}
        )
        return {
            "banner_image": str(media.get("bannerImage") or "").strip(),
            "accent_color": str(cover.get("color") or "").strip(),
        }
    except Exception as exc:
        logger.debug("AniList artwork fetch failed for %s: %s", mal_id, exc)
        return {}


async def _fetch_anilist_meta(state, mal_id: int) -> dict:
    query = """
    query ($idMal: Int) {
      Media(idMal: $idMal, type: ANIME) {
        id
        source
        bannerImage
        coverImage { color extraLarge }
        tags { name description rank isMediaSpoiler isGeneralSpoiler category }
      }
    }
    """
    try:
        resp = await state.http.post(
            "https://graphql.anilist.co",
            json={"query": query, "variables": {"idMal": int(mal_id)}},
            headers=_HTTP_HEADERS,
            timeout=4.5,
        )
        if resp.status_code != 200:
            return {}
        media = ((resp.json() or {}).get("data") or {}).get("Media")
        if not isinstance(media, dict):
            return {}
        cover = (
            media.get("coverImage") if isinstance(media.get("coverImage"), dict) else {}
        )
        tags = []
        for t in media.get("tags") or []:
            if not isinstance(t, dict) or not t.get("name"):
                continue
            rank = int(t.get("rank") or 0)
            if rank < 40:
                continue
            tags.append(
                {
                    "name": str(t["name"]).strip(),
                    "description": str(t.get("description") or "").strip()[:180],
                    "rank": rank,
                    "spoiler": bool(
                        t.get("isMediaSpoiler") or t.get("isGeneralSpoiler")
                    ),
                    "category": str(t.get("category") or "").strip(),
                }
            )
        tags.sort(key=lambda x: (-x["rank"], x["name"]))
        return {
            "anilist_id": media.get("id"),
            "source": str(media.get("source") or "").upper(),
            "banner_image": str(media.get("bannerImage") or "").strip(),
            "accent_color": str(cover.get("color") or "").strip(),
            "tags": tags[:16],
        }
    except Exception as exc:
        logger.debug("AniList meta fetch failed for %s: %s", mal_id, exc)
        return {}


# ─── 4. Optional Fanart.tv & TMDB Clearlogo / 4K Backdrop ───


async def _fetch_fanart_tmdb_artwork(state, cross_ids: dict) -> dict:
    out = {"clearlogo": "", "backdrop": ""}
    fanart_key = os.getenv("FANART_API_KEY", "").strip()
    tmdb_key = os.getenv("TMDB_API_KEY", "").strip()

    tvdb_id = cross_ids.get("thetvdb_id")
    if fanart_key and tvdb_id:
        try:
            r = await state.http.get(
                f"https://webservice.fanart.tv/v3/tv/{int(tvdb_id)}",
                params={"api_key": fanart_key},
                headers=_HTTP_HEADERS,
                timeout=3.5,
            )
            if r.status_code == 200:
                data = r.json()
                for key in ("hdtvlogo", "clearlogo"):
                    arr = data.get(key) or []
                    if arr and isinstance(arr[0], dict) and arr[0].get("url"):
                        out["clearlogo"] = str(arr[0]["url"])
                        break
                bgs = data.get("showbackground") or []
                if bgs and isinstance(bgs[0], dict) and bgs[0].get("url"):
                    out["backdrop"] = str(bgs[0]["url"])
        except Exception as exc:
            logger.debug("Fanart.tv fetch failed for tvdb=%s: %s", tvdb_id, exc)

    tmdb_id = cross_ids.get("themoviedb_id")
    if tmdb_key and tmdb_id and (not out["backdrop"] or not out["clearlogo"]):
        try:
            r = await state.http.get(
                f"https://api.themoviedb.org/3/tv/{int(tmdb_id)}/images",
                params={"api_key": tmdb_key},
                headers=_HTTP_HEADERS,
                timeout=3.5,
            )
            if r.status_code == 200:
                data = r.json()
                if not out["backdrop"]:
                    bds = data.get("backdrops") or []
                    if bds and isinstance(bds[0], dict) and bds[0].get("file_path"):
                        out["backdrop"] = (
                            f"https://image.tmdb.org/t/p/original{bds[0]['file_path']}"
                        )
                if not out["clearlogo"]:
                    logos = data.get("logos") or []
                    if (
                        logos
                        and isinstance(logos[0], dict)
                        and logos[0].get("file_path")
                    ):
                        out["clearlogo"] = (
                            f"https://image.tmdb.org/t/p/original{logos[0]['file_path']}"
                        )
        except Exception as exc:
            logger.debug("TMDB images fetch failed for tmdb=%s: %s", tmdb_id, exc)

    return out


# ─── 5. AniSkip API (Universal OP/ED/Recap Timestamps) ───


async def get_aniskip_times(state, mal_id: int, episode: int) -> dict:
    key = (int(mal_id), int(episode))
    now = time.time()
    with _ram_lock:
        cached = _aniskip_ram.get(key)
        if cached and cached["exp"] > now:
            return cached["data"]

    cache_key = f"aniskip:v1:{mal_id}:{episode}"
    disk = await read_cache(state, cache_key)
    if isinstance(disk, dict):
        with _ram_lock:
            _aniskip_ram[key] = {"data": disk, "exp": now + 3600}
        return disk

    result: dict = {
        "anime_id": int(mal_id),
        "episode": int(episode),
        "opening": None,
        "ending": None,
        "recap": None,
    }
    try:
        resp = await state.http.get(
            f"https://api.aniskip.com/v2/skip-times/{int(mal_id)}/{int(episode)}",
            params=[
                ("types[]", "op"),
                ("types[]", "mixed-op"),
                ("types[]", "ed"),
                ("types[]", "mixed-ed"),
                ("types[]", "recap"),
                ("episodeLength", "0"),
            ],
            headers=_HTTP_HEADERS,
            timeout=4,
        )
        if resp.status_code == 200:
            payload = resp.json()
            if isinstance(payload, dict) and payload.get("found"):
                for item in payload.get("results") or []:
                    if not isinstance(item, dict):
                        continue
                    st = str(item.get("skipType") or "").lower()
                    interval = (
                        item.get("interval")
                        if isinstance(item.get("interval"), dict)
                        else {}
                    )
                    start = interval.get("startTime")
                    end = interval.get("endTime")
                    if start is None or end is None:
                        continue
                    slot = {
                        "start": round(float(start), 2),
                        "stop": round(float(end), 2),
                    }
                    if st in ("op", "mixed-op") and result["opening"] is None:
                        result["opening"] = slot
                    elif st in ("ed", "mixed-ed") and result["ending"] is None:
                        result["ending"] = slot
                    elif st == "recap" and result["recap"] is None:
                        result["recap"] = slot
    except Exception as exc:
        logger.debug("AniSkip fetch failed for %s ep %s: %s", mal_id, episode, exc)

    has_any = bool(result["opening"] or result["ending"] or result["recap"])
    ttl = 86400 if has_any else 3600
    with _ram_lock:
        _aniskip_ram[key] = {"data": result, "exp": now + ttl}
    await store_cache(state, cache_key, result, ttl)
    return result


# ─── 6. MangaUpdates API v1 ("Anime Start / End Chapter") ───


async def _fetch_mangaupdates_adaptation(state, anime_name: str) -> dict | None:
    query = (anime_name or "").strip()
    if not query:
        return None
    try:
        r1 = await state.http.post(
            "https://api.mangaupdates.com/v1/series/search",
            json={"search": query, "perpage": 3},
            headers=_HTTP_HEADERS,
            timeout=5,
        )
        if r1.status_code != 200:
            return None
        results = (r1.json() or {}).get("results") or []
        if not results:
            return None
        rec = results[0].get("record") if isinstance(results[0], dict) else None
        sid = rec.get("series_id") if isinstance(rec, dict) else None
        if not sid:
            return None

        r2 = await state.http.get(
            f"https://api.mangaupdates.com/v1/series/{int(sid)}",
            headers=_HTTP_HEADERS,
            timeout=5,
        )
        if r2.status_code != 200:
            return None
        detail = r2.json()
        if not isinstance(detail, dict):
            return None
        anime_info = (
            detail.get("anime") if isinstance(detail.get("anime"), dict) else {}
        )
        start = str(anime_info.get("start") or "").strip()
        end = str(anime_info.get("end") or "").strip()
        if not start and not end:
            return None
        return {
            "series_id": int(sid),
            "title": str(detail.get("title") or "").strip(),
            "start": start,
            "end": end,
            "status": str(detail.get("status") or "").strip(),
            "completed": bool(detail.get("completed")),
            "url": str(detail.get("url") or "").strip(),
        }
    except Exception as exc:
        logger.debug("MangaUpdates fetch failed for %s: %s", query, exc)
        return None


# ─── 7. VNDB API v2 (Visual Novel Source Info) ───


async def _fetch_vndb_info(state, anime_name: str) -> dict | None:
    query = (anime_name or "").strip()
    if not query:
        return None
    try:
        resp = await state.http.post(
            "https://api.vndb.org/kana/vn",
            json={
                "filters": ["search", "=", query],
                "fields": "id,title,rating,votecount,length_minutes,released,languages",
                "results": 1,
            },
            headers=_HTTP_HEADERS,
            timeout=5,
        )
        if resp.status_code != 200:
            return None
        items = (resp.json() or {}).get("results") or []
        if not items or not isinstance(items[0], dict):
            return None
        vn = items[0]
        vn_id = str(vn.get("id") or "").strip()
        if not vn_id:
            return None
        rating_raw = vn.get("rating")
        rating = round(float(rating_raw) / 10.0, 2) if rating_raw else None
        length_min = int(vn.get("length_minutes") or 0)
        langs = [str(x) for x in (vn.get("languages") or []) if x]
        return {
            "id": vn_id,
            "title": str(vn.get("title") or "").strip(),
            "rating": rating,
            "votecount": int(vn.get("votecount") or 0),
            "length_hours": round(length_min / 60.0, 1) if length_min > 0 else None,
            "released": str(vn.get("released") or "").strip(),
            "has_russian": "ru" in langs,
            "url": f"https://vndb.org/{vn_id}",
        }
    except Exception as exc:
        logger.debug("VNDB fetch failed for %s: %s", query, exc)
        return None


# ─── 8. Sakugabooru JSON API (SFW Key Animation Clips) ───


def _to_sakuga_tag(name: str) -> str:
    out: list[str] = []
    prev_u = True
    for ch in (name or "").lower():
        if ch.isalnum():
            out.append(ch)
            prev_u = False
        elif not prev_u:
            out.append("_")
            prev_u = True
    return "".join(out).strip("_")


async def get_sakugabooru_clips(
    state, anime_id: int, anime_name: str = "", limit: int = 8
) -> dict:
    now = time.time()
    tag = _to_sakuga_tag(anime_name)
    ram_key = (int(anime_id), tag)
    with _ram_lock:
        cached = _sakuga_ram.get(ram_key)
        if cached and cached["exp"] > now:
            return cached["data"]

    cache_key = f"sakuga:v2:{anime_id}:{tag[:64]}"
    disk = await read_cache(state, cache_key)
    if isinstance(disk, dict):
        with _ram_lock:
            _sakuga_ram[ram_key] = {"data": disk, "exp": now + 3600}
        return disk

    clips: list[dict] = []
    if tag:
        try:
            resp = await state.http.get(
                "https://www.sakugabooru.com/post.json",
                params={"tags": f"{tag} rating:s order:score", "limit": limit},
                headers=_HTTP_HEADERS,
                timeout=5,
            )
            if resp.status_code == 200:
                posts = resp.json()
                if isinstance(posts, list):
                    for p in posts:
                        if not isinstance(p, dict):
                            continue
                        if str(p.get("rating") or "").lower() != "s":
                            continue
                        ext = str(p.get("file_ext") or "").lower()
                        file_url = str(p.get("file_url") or "").strip()
                        if ext not in ("mp4", "webm") or not file_url.startswith(
                            "https://"
                        ):
                            continue
                        preview_url = str(p.get("preview_url") or "").strip()
                        raw_tags = str(p.get("tags") or "").split()
                        # Filter out generic meta tags to highlight animator/effect tags
                        skip_tags = {
                            tag,
                            f"{tag}_series",
                            "animated",
                            "artist_unknown",
                            "presumed",
                        }
                        clean_tags = [
                            t.replace("_", " ") for t in raw_tags if t not in skip_tags
                        ][:5]
                        clips.append(
                            {
                                "id": int(p.get("id") or 0),
                                "file_url": file_url,
                                "preview_url": preview_url
                                if preview_url.startswith("https://")
                                else "",
                                "ext": ext,
                                "score": int(p.get("score") or 0),
                                "tags": clean_tags,
                                "post_url": f"https://www.sakugabooru.com/post/show/{int(p.get('id') or 0)}",
                            }
                        )
        except Exception as exc:
            logger.debug("Sakugabooru fetch failed for %s (%s): %s", anime_id, tag, exc)

    result = {"anime_id": int(anime_id), "tag": tag, "clips": clips}
    ttl = 86400 if clips else 3600
    with _ram_lock:
        _sakuga_ram[ram_key] = {"data": result, "exp": now + ttl}
    await store_cache(state, cache_key, result, ttl)
    return result


# ─── 9. Anime-Watch-Order-Api (Franchise Watch Order) ───


async def _fetch_animeschedule_status(state, anime_name: str) -> dict | None:
    api_key = os.getenv("ANIMESCHEDULE_API_KEY", "").strip()
    if not api_key or not anime_name:
        return None
    try:
        r = await state.http.get(
            "https://animeschedule.net/api/v3/anime",
            params={"q": anime_name},
            headers={**_HTTP_HEADERS, "Authorization": f"Bearer {api_key}"},
            timeout=5,
        )
        if r.status_code != 200:
            return None
        animes = (r.json() or {}).get("anime") or []
        if not animes or not isinstance(animes[0], dict):
            return None
        item = animes[0]
        return {
            "status": str(item.get("status") or "").strip(),
            "delayed": bool(item.get("delayedFrom") or item.get("delayedUntil")),
            "delayed_text": str(item.get("delayedText") or "").strip(),
            "sub_time": str(item.get("subTime") or "").strip(),
            "raw_time": str(item.get("rawTime") or "").strip(),
        }
    except Exception as exc:
        logger.debug("AnimeSchedule fetch failed for %s: %s", anime_name, exc)
        return None


async def get_anime_enrichment(
    state,
    anime_id: int,
    anime_name: str = "",
    source: str = "",
) -> dict:
    """Агрегирует кросс-ID, баннер/clearlogo, тропы AniList, MangaUpdates, VNDB, WatchOrder и AnimeSchedule."""
    now = time.time()
    with _ram_lock:
        cached = _enrich_ram.get(anime_id)
        if cached and cached["exp"] > now:
            return cached["data"]

    cache_key = f"anime:enrich:v3:{anime_id}"
    disk = await read_cache(state, cache_key)
    if isinstance(disk, dict):
        with _ram_lock:
            _enrich_ram[anime_id] = {"data": disk, "exp": now + 3600}
        return disk

    src_l = (source or "").lower()
    want_manga = src_l in (
        "manga",
        "web_manga",
        "light_novel",
        "novel",
        "4_koma_manga",
        "",
    )
    want_vn = any(k in src_l for k in ("visual_novel", "визуальн", "новелл"))

    (
        anizip,
        fribb,
        anilist,
        order,
        manga_adaptation,
        vndb,
        schedule,
    ) = await asyncio.gather(
        get_anizip_data(state, anime_id),
        asyncio.to_thread(get_fribb_mapping, anime_id),
        _fetch_anilist_meta(state, anime_id),
        asyncio.to_thread(get_watch_order, anime_id),
        optional(
            lambda x: _fetch_mangaupdates_adaptation(state, x),
            anime_name if want_manga else "",
        ),
        optional(lambda x: _fetch_vndb_info(state, x), anime_name if want_vn else ""),
        optional(lambda x: _fetch_animeschedule_status(state, x), anime_name),
    )
    watch_order = await asyncio.to_thread(_localize_watch_order_ru, order)

    if vndb is None and anime_name and anilist.get("source") == "VISUAL_NOVEL":
        vndb = await _fetch_vndb_info(state, anime_name)

    cross_ids = {
        **fribb,
        **{k: v for k, v in (anizip.get("mappings") or {}).items() if v},
    }
    if anilist.get("anilist_id") and not cross_ids.get("anilist_id"):
        cross_ids["anilist_id"] = anilist["anilist_id"]

    # Optional Fanart.tv / TMDB fallback if Ani.zip didn't provide clearlogo or fanart backdrop
    clearlogo = anizip.get("clearlogo") or ""
    backdrop = (
        anizip.get("fanart")
        or anilist.get("banner_image")
        or anizip.get("banner")
        or ""
    )
    if not clearlogo or not backdrop:
        extra_art = await _fetch_fanart_tmdb_artwork(state, cross_ids)
        clearlogo = clearlogo or extra_art.get("clearlogo") or ""
        backdrop = backdrop or extra_art.get("backdrop") or ""

    result = {
        "anime_id": int(anime_id),
        "cross_ids": cross_ids,
        "banner_image": anilist.get("banner_image") or anizip.get("banner") or backdrop,
        "backdrop_image": backdrop,
        "clearlogo": clearlogo,
        "accent_color": anilist.get("accent_color") or "",
        "tags": anilist.get("tags") or [],
        "manga_adaptation": manga_adaptation,
        "vndb": vndb,
        "watch_order": watch_order,
        "schedule": schedule,
    }

    ttl = 86400
    with _ram_lock:
        _enrich_ram[anime_id] = {"data": result, "exp": now + ttl}
    await store_cache(state, cache_key, result, ttl)
    return result


_ARTWORK_PROXY_SUFFIXES = (
    ".anilist.co",
    ".thetvdb.com",
    ".fanart.tv",
    ".tmdb.org",
    ".kitsu.app",
    ".kitsu.io",
    ".myanimelist.net",
    ".shikimori.one",
    ".shikimori.io",
    ".shikimori.me",
)


def _proxy_artwork_url(url: str) -> str:
    """Оборачивает внешний URL баннера/логотипа в локальный дисковый кэш-прокси /cache/img."""
    raw = (url or "").strip()
    if not raw or raw.startswith("/"):
        return raw
    try:
        parsed = urlparse(raw)
        host = (parsed.hostname or "").lower()
        if parsed.scheme in ("http", "https") and any(
            host == s.lstrip(".") or host.endswith(s) for s in _ARTWORK_PROXY_SUFFIXES
        ):
            return f"/cache/img?url={quote(raw, safe='')}"
    except Exception:
        pass
    return raw


# ─── Fast Dedicated Artwork Endpoint (Banner & Clearlogo Only) ───


async def get_anime_artwork(state, anime_id: int) -> dict:
    """Быстрая загрузка только баннера и clearlogo без тяжёлых датасетов (Fribb/WatchOrder/MangaUpdates/VNDB)."""
    aid = int(anime_id)
    now = time.time()
    with _ram_lock:
        cached = _artwork_ram.get(aid)
        if cached and cached["exp"] > now:
            return cached["data"]
        full_cached = _enrich_ram.get(aid)
        if full_cached and full_cached["exp"] > now:
            fd = full_cached["data"]
            return {
                "anime_id": aid,
                "banner_image": _proxy_artwork_url(fd.get("banner_image") or ""),
                "backdrop_image": _proxy_artwork_url(fd.get("backdrop_image") or ""),
                "clearlogo": _proxy_artwork_url(fd.get("clearlogo") or ""),
                "accent_color": fd.get("accent_color") or "",
            }

    cache_key = f"anime:artwork:v2:{aid}"
    disk = await read_cache(state, cache_key)
    if isinstance(disk, dict):
        with _ram_lock:
            _artwork_ram[aid] = {"data": disk, "exp": now + 3600}
        return disk

    anizip, anilist = await asyncio.gather(
        get_anizip_data(state, aid), _fetch_anilist_artwork(state, aid)
    )

    clearlogo = anizip.get("clearlogo") or ""
    backdrop = (
        anizip.get("fanart")
        or anilist.get("banner_image")
        or anizip.get("banner")
        or ""
    )

    if (not clearlogo or not backdrop) and (
        os.getenv("FANART_API_KEY", "").strip() or os.getenv("TMDB_API_KEY", "").strip()
    ):
        extra_art = await _fetch_fanart_tmdb_artwork(
            state, anizip.get("mappings") or {}
        )
        clearlogo = clearlogo or extra_art.get("clearlogo") or ""
        backdrop = backdrop or extra_art.get("backdrop") or ""

    result = {
        "anime_id": aid,
        "banner_image": _proxy_artwork_url(
            anilist.get("banner_image") or anizip.get("banner") or backdrop
        ),
        "backdrop_image": _proxy_artwork_url(backdrop),
        "clearlogo": _proxy_artwork_url(clearlogo),
        "accent_color": anilist.get("accent_color") or "",
    }

    has_art = bool(
        result["backdrop_image"] or result["banner_image"] or result["clearlogo"]
    )
    ttl = 86400 if has_art else 1800
    with _ram_lock:
        _artwork_ram[aid] = {"data": result, "exp": now + ttl}
    await store_cache(state, cache_key, result, ttl)
    return result


# ─── On-Demand Section Enrichment (Manga / Tropes / Watch Order) ───


async def get_anime_enrich_section(
    state,
    anime_id: int,
    section: str,
    anime_name: str = "",
    source: str = "",
) -> dict:
    """Точечная загрузка одной секции метаданных по клику пользователя."""
    aid = int(anime_id)
    sec = (section or "").strip().lower()
    now = time.time()

    with _ram_lock:
        full_cached = _enrich_ram.get(aid)
        if full_cached and full_cached["exp"] > now:
            fd = full_cached["data"]
            if sec == "manga":
                return {
                    "anime_id": aid,
                    "manga_adaptation": fd.get("manga_adaptation"),
                    "vndb": fd.get("vndb"),
                }
            if sec == "tropes":
                return {"anime_id": aid, "tags": fd.get("tags") or []}
            if sec == "watch_order":
                return {"anime_id": aid, "watch_order": fd.get("watch_order")}

        ram_key = (aid, sec)
        sec_cached = _section_ram.get(ram_key)
        if sec_cached and sec_cached["exp"] > now:
            return sec_cached["data"]

    cache_key = f"anime:enrich:sec:{sec}:v1:{aid}"
    disk = await read_cache(state, cache_key)
    if isinstance(disk, dict):
        with _ram_lock:
            _section_ram[(aid, sec)] = {"data": disk, "exp": now + 3600}
        return disk

    if sec == "manga":
        src_l = (source or "").lower()
        want_vn = any(k in src_l for k in ("visual_novel", "визуальн", "новелл"))
        manga_adaptation, vndb = await asyncio.gather(
            optional(lambda x: _fetch_mangaupdates_adaptation(state, x), anime_name),
            optional(
                lambda x: _fetch_vndb_info(state, x), anime_name if want_vn else ""
            ),
        )
        result = {
            "anime_id": aid,
            "manga_adaptation": manga_adaptation,
            "vndb": vndb,
        }
        ttl = 86400 if (manga_adaptation or vndb) else 3600
    elif sec == "tropes":
        anilist = await _fetch_anilist_meta(state, aid)
        tags = anilist.get("tags") or []
        result = {
            "anime_id": aid,
            "tags": tags,
        }
        ttl = 86400 if tags else 3600
    elif sec == "watch_order":
        watch_order = await asyncio.to_thread(
            lambda: _localize_watch_order_ru(get_watch_order(aid))
        )
        result = {
            "anime_id": aid,
            "watch_order": watch_order,
        }
        ttl = 86400 if watch_order else 3600
    else:
        return get_anime_enrichment(aid, anime_name=anime_name, source=source)

    with _ram_lock:
        _section_ram[(aid, sec)] = {"data": result, "exp": now + ttl}
    await store_cache(state, cache_key, result, ttl)
    return result
