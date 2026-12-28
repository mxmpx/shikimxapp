"""
Unified, exact-ID fallback service (AniList GraphQL + Jikan/MAL + Russian title localization).

Strict zero-mismatch guarantees:
- Single-entity fallbacks (anime, manga, character, person) match ONLY by exact MAL ID
  (`idMal == requested_id` on AniList, `/v4/<type>/<requested_id>` on Jikan).
- List/catalog/calendar/grid fallbacks drop every record without a valid positive `idMal`,
  ensuring 1-to-1 ID compatibility with Shikimori and zero broken/mismatched cards.
"""

from __future__ import annotations

import logging
import re
import time
from datetime import datetime, timezone
from typing import Any, Dict, List, Optional, Sequence

import requests
from requests.adapters import HTTPAdapter

from services.ru_titles_service import localize_anime_items_ru

logger = logging.getLogger("shikimxapp.fallback_catalog")

_ANILIST_URL = "https://graphql.anilist.co"
_JIKAN_BASE = "https://api.jikan.moe/v4"

_http = requests.Session()
_adapter = HTTPAdapter(pool_connections=16, pool_maxsize=32)
_http.mount("https://", _adapter)
_http.headers.update({"User-Agent": "ShikiMXApp/1.0", "Accept": "application/json"})

_GENRE_RU_MAP: Dict[str, str] = {
    "Action": "Экшен",
    "Adventure": "Приключения",
    "Comedy": "Комедия",
    "Drama": "Драма",
    "Ecchi": "Этти",
    "Fantasy": "Фэнтези",
    "Hentai": "Хентай",
    "Horror": "Ужасы",
    "Mahou Shoujo": "Махо-сёдзё",
    "Mecha": "Меха",
    "Music": "Музыка",
    "Mystery": "Детектив",
    "Psychological": "Психологическое",
    "Romance": "Романтика",
    "Sci-Fi": "Фантастика",
    "Slice of Life": "Повседневность",
    "Sports": "Спорт",
    "Supernatural": "Сверхъестественное",
    "Thriller": "Триллер",
    "Suspense": "Триллер",
    "Award Winning": "Награды",
    "Gourmet": "Гурман",
    "Avant Garde": "Авангард",
}

_STATUS_TO_SHIKI = {
    "FINISHED": "released",
    "RELEASING": "ongoing",
    "NOT_YET_RELEASED": "anons",
    "HIATUS": "paused",
    "CANCELLED": "discontinued",
}

_STATUS_TO_RU = {
    "FINISHED": "Вышло",
    "RELEASING": "Онгоинг",
    "NOT_YET_RELEASED": "Анонс",
    "HIATUS": "Приостановлено",
    "CANCELLED": "Прекращено",
}

_ANIME_KIND_RU = {
    "TV": "ТВ Сериал",
    "TV_SHORT": "ТВ Сериал",
    "MOVIE": "Фильм",
    "OVA": "OVA",
    "ONA": "ONA",
    "SPECIAL": "Спешл",
    "MUSIC": "Клип",
}

_MANGA_KIND_RU = {
    "MANGA": "Манга",
    "NOVEL": "Ранобэ",
    "ONE_SHOT": "Ваншот",
}

_RELATION_RU = {
    "ADAPTATION": "Адаптация",
    "PREQUEL": "Предыстория",
    "SEQUEL": "Продолжение",
    "PARENT": "Основная история",
    "SIDE_STORY": "Побочная история",
    "CHARACTER": "Персонажи",
    "SUMMARY": "Обобщение",
    "ALTERNATIVE": "Альтернативная версия",
    "SPIN_OFF": "Спин-офф",
    "OTHER": "Другое",
}

_DAYS_RU = ["Понедельник", "Вторник", "Среда", "Четверг", "Пятница", "Суббота", "Воскресенье"]
_DAYS_EN = ["Monday", "Tuesday", "Wednesday", "Thursday", "Friday", "Saturday", "Sunday"]

_ORDER_TO_ANILIST = {
    "ranked": "SCORE_DESC",
    "popularity": "POPULARITY_DESC",
    "aired_on": "START_DATE_DESC",
    "name": "TITLE_ROMAJI",
    "episodes": "EPISODES_DESC",
    "status": "TRENDING_DESC",
    "id": "ID_DESC",
}

_KIND_TO_ANILIST_FORMAT = {
    "tv": "TV",
    "movie": "MOVIE",
    "ova": "OVA",
    "ona": "ONA",
    "special": "SPECIAL",
    "music": "MUSIC",
    "manga": "MANGA",
    "one_shot": "ONE_SHOT",
    "light_novel": "NOVEL",
    "novel": "NOVEL",
}

_STATUS_TO_ANILIST = {
    "ongoing": "RELEASING",
    "released": "FINISHED",
    "anons": "NOT_YET_RELEASED",
    "paused": "HIATUS",
    "discontinued": "CANCELLED",
}


def _anilist_post(query: str, variables: Dict[str, Any], timeout: float = 5.0) -> Optional[Dict[str, Any]]:
    try:
        r = _http.post(_ANILIST_URL, json={"query": query, "variables": variables}, timeout=timeout)
        if r.status_code != 200:
            logger.debug("AniList HTTP %s", r.status_code)
            return None
        payload = r.json() or {}
        data = payload.get("data")
        return data if isinstance(data, dict) else None
    except Exception as exc:
        logger.debug("AniList request error: %s", exc)
        return None


def _jikan_get(path: str, timeout: float = 5.0) -> Optional[Dict[str, Any]]:
    try:
        r = _http.get(f"{_JIKAN_BASE}{path}", timeout=timeout)
        if r.status_code != 200:
            return None
        payload = r.json() or {}
        return payload if isinstance(payload, dict) else None
    except Exception as exc:
        logger.debug("Jikan request error (%s): %s", path, exc)
        return None


def _translate_genres(genres: Sequence[str]) -> List[str]:
    return [_GENRE_RU_MAP.get(str(g), str(g)) for g in (genres or []) if g]


def _fmt_date(d: Optional[Dict[str, Any]]) -> str:
    if not isinstance(d, dict) or not d.get("year"):
        return ""
    y = int(d["year"])
    m = d.get("month")
    day = d.get("day")
    if m and day:
        return f"{y:04d}-{int(m):02d}-{int(day):02d}"
    if m:
        return f"{y:04d}-{int(m):02d}"
    return f"{y:04d}"


def _clean_html_synopsis(text: Optional[str]) -> str:
    if not text:
        return "Описание отсутствует."
    return str(text).strip()


def _score_from_anilist(raw: Any) -> Optional[float]:
    if isinstance(raw, (int, float)) and raw > 0:
        return round(float(raw) / 10.0, 2)
    return None


def _cover_from_anilist(m: Dict[str, Any]) -> str:
    c = m.get("coverImage") or {}
    return str(c.get("extraLarge") or c.get("large") or c.get("medium") or "")


def _normalize_kind_code(fmt: Optional[str]) -> str:
    f = str(fmt or "").upper()
    if f == "TV_SHORT":
        return "TV"
    return f


def _parse_anilist_media_card(m: Dict[str, Any], is_manga: bool = False) -> Optional[Dict[str, Any]]:
    """Convert AniList Media to catalog card dict. Strictly requires valid positive idMal."""
    if not isinstance(m, dict):
        return None
    mal_id = m.get("idMal")
    if not isinstance(mal_id, int) or mal_id <= 0:
        return None

    title_obj = m.get("title") or {}
    romaji = str(title_obj.get("romaji") or title_obj.get("english") or "").strip()
    english = str(title_obj.get("english") or romaji).strip()
    sd = m.get("startDate") or {}
    year = str(sd.get("year") or m.get("seasonYear") or "")
    status_code = _STATUS_TO_SHIKI.get(str(m.get("status") or ""), str(m.get("status") or "").lower())
    kind_code = _normalize_kind_code(m.get("format"))

    card: Dict[str, Any] = {
        "id": mal_id,
        "name": romaji,
        "russian": english or romaji,
        "image": _cover_from_anilist(m),
        "score": _score_from_anilist(m.get("averageScore")),
        "kind": kind_code,
        "status": status_code,
        "year": year,
        "genres": _translate_genres(m.get("genres") or []),
    }
    if is_manga:
        card["chapters"] = m.get("chapters")
        card["volumes"] = m.get("volumes")
        card["is_manga"] = True
    else:
        next_ep = m.get("nextAiringEpisode") or {}
        eps_aired = (int(next_ep["episode"]) - 1) if isinstance(next_ep.get("episode"), int) and next_ep["episode"] > 1 else None
        card["episodes"] = m.get("episodes")
        card["episodes_aired"] = eps_aired
        card["is_manga"] = False
    return card


# ── 1. Anime Details Fallback (/api/anime/<id>) ──────────────────────────────


def fetch_anime_details_fallback(anime_id: int) -> Optional[Dict[str, Any]]:
    """Fetch exact-ID anime details from AniList (idMal) + Jikan characters/backup."""
    query = """
    query AnimeByMal($id: Int!) {
      Media(idMal: $id, type: ANIME) {
        idMal
        title { romaji english native }
        synonyms
        format
        status
        description(asHtml: true)
        startDate { year month day }
        endDate { year month day }
        episodes
        duration
        averageScore
        nextAiringEpisode { airingAt episode }
        coverImage { extraLarge large }
        bannerImage
        genres
        studios(isMain: true) { nodes { name } }
        trailer { id site }
        relations {
          edges {
            relationType
            node {
              idMal
              type
              title { romaji english }
              coverImage { large medium }
            }
          }
        }
      }
    }
    """
    data = _anilist_post(query, {"id": int(anime_id)}, timeout=5.0)
    m = (data or {}).get("Media") if isinstance(data, dict) else None
    if isinstance(m, dict) and int(m.get("idMal") or 0) == int(anime_id):
        title_obj = m.get("title") or {}
        romaji = str(title_obj.get("romaji") or title_obj.get("english") or "").strip()
        english = str(title_obj.get("english") or "").strip()
        native = str(title_obj.get("native") or "").strip()

        next_ep = m.get("nextAiringEpisode") or {}
        next_ep_at = ""
        eps_aired = None
        if isinstance(next_ep.get("airingAt"), int):
            next_ep_at = datetime.fromtimestamp(next_ep["airingAt"], tz=timezone.utc).isoformat()
        if isinstance(next_ep.get("episode"), int) and next_ep["episode"] > 1:
            eps_aired = next_ep["episode"] - 1

        # Exact-ID related entries (skip any relation without valid positive idMal)
        related = []
        for edge in ((m.get("relations") or {}).get("edges") or [])[:16]:
            node = edge.get("node") if isinstance(edge, dict) else None
            if not isinstance(node, dict):
                continue
            rel_mal = node.get("idMal")
            if not isinstance(rel_mal, int) or rel_mal <= 0:
                continue
            is_manga_rel = str(node.get("type") or "").upper() == "MANGA"
            nt = node.get("title") or {}
            rel_name = str(nt.get("english") or nt.get("romaji") or "").strip()
            related.append({
                "id": rel_mal,
                "name": rel_name,
                "kind": _RELATION_RU.get(str(edge.get("relationType") or ""), str(edge.get("relationType") or "")),
                "image": _cover_from_anilist(node),
                "url": f"https://shikimori.io/{'mangas' if is_manga_rel else 'animes'}/{rel_mal}",
            })

        # Exact MAL-ID characters from Jikan (AniList character IDs != MAL IDs)
        characters = []
        j_chars = _jikan_get(f"/anime/{int(anime_id)}/characters", timeout=3.5)
        for entry in ((j_chars or {}).get("data") or [])[:30]:
            ch = entry.get("character") if isinstance(entry, dict) else None
            if not isinstance(ch, dict) or not ch.get("mal_id"):
                continue
            c_img = ((ch.get("images") or {}).get("webp") or {}).get("image_url") or ((ch.get("images") or {}).get("jpg") or {}).get("image_url") or ""
            role_en = str(entry.get("role") or "")
            role_ru = "Главный" if role_en == "Main" else ("Второстепенный" if role_en == "Supporting" else role_en)
            characters.append({
                "id": int(ch["mal_id"]),
                "name": str(ch.get("name") or ""),
                "japanese": "",
                "image": c_img,
                "role": role_ru,
                "url": f"https://shikimori.io/characters/{int(ch['mal_id'])}",
            })

        videos = []
        tr = m.get("trailer") or {}
        if tr.get("site") == "youtube" and tr.get("id"):
            videos.append({
                "id": tr["id"],
                "url": f"https://www.youtube.com/watch?v={tr['id']}",
                "name": "Трейлер (YouTube)",
                "kind": "pv",
            })

        # Localize Russian title via 5-layer resolver
        tmp_item = [{"id": int(anime_id), "name": romaji, "russian": english or romaji, "content_type": "anime"}]
        localize_anime_items_ru(tmp_item, time_budget=1.8)
        ru_title = tmp_item[0]["russian"]

        # Localize related anime titles from local SQLite/AniDB cache (0 ms)
        rel_anime_stubs = [
            {"id": r["id"], "name": r["name"], "russian": r["name"], "content_type": "anime"}
            for r in related if "/animes/" in r.get("url", "")
        ]
        if rel_anime_stubs:
            localize_anime_items_ru(rel_anime_stubs, time_budget=0.0)
            ru_by_id = {s["id"]: s["russian"] for s in rel_anime_stubs}
            for r in related:
                if r["id"] in ru_by_id:
                    r["name"] = ru_by_id[r["id"]]

        # Fallback screenshots (disk-cached)
        screenshots: List[str] = []
        try:
            from routes.media import resolve_anime_fallback_screenshots
            fb_shots = resolve_anime_fallback_screenshots(int(anime_id), limit=8)
            screenshots = [s["url"] for s in (fb_shots.get("screenshots") or []) if isinstance(s, dict) and s.get("url")]
        except Exception:
            pass
        if not screenshots and m.get("bannerImage"):
            screenshots = [str(m["bannerImage"])]

        fmt = str(m.get("format") or "").upper()
        st = str(m.get("status") or "").upper()
        studios = [str(s["name"]) for s in ((m.get("studios") or {}).get("nodes") or []) if isinstance(s, dict) and s.get("name")]

        return {
            "id": int(anime_id),
            "name": romaji,
            "russian": ru_title,
            "image": _cover_from_anilist(m),
            "kind": _ANIME_KIND_RU.get(fmt, fmt),
            "score": _score_from_anilist(m.get("averageScore")),
            "scored_by": None,
            "status": _STATUS_TO_RU.get(st, st),
            "episodes": m.get("episodes"),
            "episodes_aired": eps_aired,
            "next_episode_at": next_ep_at,
            "duration": m.get("duration"),
            "aired_on": _fmt_date(m.get("startDate")),
            "released_on": _fmt_date(m.get("endDate")),
            "rating": "",
            "genres": _translate_genres(m.get("genres") or []),
            "themes": [],
            "studios": studios,
            "fandate": None,
            "franchise": None,
            "description": _clean_html_synopsis(m.get("description")),
            "shikimori_url": f"https://shikimori.io/animes/{int(anime_id)}",
            "user_rate": None,
            "synonyms": list(m.get("synonyms") or []),
            "japanese": [native] if native else [],
            "english": [english] if english else [],
            "statuses_stats": [],
            "scores_stats": [],
            "related": related[:12],
            "characters": characters[:30],
            "screenshots": screenshots,
            "external_scores": [],
            "video": videos,
            "licensed_by": [],
            "external_links": [],
        }

    # Secondary exact-ID fallback via Jikan/MAL
    j_full = _jikan_get(f"/anime/{int(anime_id)}/full", timeout=5.0)
    jd = (j_full or {}).get("data") if isinstance(j_full, dict) else None
    if isinstance(jd, dict) and int(jd.get("mal_id") or 0) == int(anime_id):
        romaji = str(jd.get("title") or "").strip()
        english = str(jd.get("title_english") or romaji).strip()
        tmp_item = [{"id": int(anime_id), "name": romaji, "russian": english, "content_type": "anime"}]
        localize_anime_items_ru(tmp_item, time_budget=1.5)
        img = ((jd.get("images") or {}).get("webp") or {}).get("large_image_url") or ((jd.get("images") or {}).get("jpg") or {}).get("large_image_url") or ""
        return {
            "id": int(anime_id),
            "name": romaji,
            "russian": tmp_item[0]["russian"],
            "image": img,
            "kind": _ANIME_KIND_RU.get(str(jd.get("type") or "").upper(), str(jd.get("type") or "")),
            "score": jd.get("score"),
            "scored_by": jd.get("scored_by"),
            "status": str(jd.get("status") or ""),
            "episodes": jd.get("episodes"),
            "episodes_aired": None,
            "next_episode_at": "",
            "duration": None,
            "aired_on": ((jd.get("aired") or {}).get("from") or "")[:10],
            "released_on": ((jd.get("aired") or {}).get("to") or "")[:10],
            "rating": str(jd.get("rating") or ""),
            "genres": _translate_genres([g.get("name") for g in (jd.get("genres") or []) if isinstance(g, dict)]),
            "themes": [],
            "studios": [s.get("name") for s in (jd.get("studios") or []) if isinstance(s, dict) and s.get("name")],
            "fandate": None,
            "franchise": None,
            "description": _clean_html_synopsis(jd.get("synopsis")),
            "shikimori_url": f"https://shikimori.io/animes/{int(anime_id)}",
            "user_rate": None,
            "synonyms": list(jd.get("title_synonyms") or []),
            "japanese": [jd["title_japanese"]] if jd.get("title_japanese") else [],
            "english": [jd["title_english"]] if jd.get("title_english") else [],
            "statuses_stats": [],
            "scores_stats": [],
            "related": [],
            "characters": [],
            "screenshots": [],
            "external_scores": [],
            "video": [],
            "licensed_by": [],
            "external_links": [],
        }
    return None


# ── 2. Manga Details Fallback (/api/manga/<id>) ──────────────────────────────


def fetch_manga_details_fallback(manga_id: int) -> Optional[Dict[str, Any]]:
    """Fetch exact-ID manga/ranobe details from AniList (idMal) + Jikan backup."""
    from utils import format_aired

    query = """
    query MangaByMal($id: Int!) {
      Media(idMal: $id, type: MANGA) {
        idMal
        title { romaji english native }
        format
        status
        description(asHtml: true)
        startDate { year month day }
        endDate { year month day }
        chapters
        volumes
        averageScore
        coverImage { extraLarge large }
        genres
        relations {
          edges {
            relationType
            node {
              idMal
              type
              format
              startDate { year }
              title { romaji english }
              coverImage { large medium }
            }
          }
        }
      }
    }
    """
    data = _anilist_post(query, {"id": int(manga_id)}, timeout=5.0)
    m = (data or {}).get("Media") if isinstance(data, dict) else None
    if isinstance(m, dict) and int(m.get("idMal") or 0) == int(manga_id):
        t = m.get("title") or {}
        romaji = str(t.get("romaji") or t.get("english") or "").strip()
        english = str(t.get("english") or romaji).strip()
        fmt = str(m.get("format") or "MANGA").upper()
        st = str(m.get("status") or "").upper()
        kind_ru = _MANGA_KIND_RU.get(fmt, "Манга")
        status_ru = _STATUS_TO_RU.get(st, st or "—")
        aired_on = _fmt_date(m.get("startDate"))
        released_on = _fmt_date(m.get("endDate"))

        related = []
        for edge in ((m.get("relations") or {}).get("edges") or [])[:20]:
            node = edge.get("node") if isinstance(edge, dict) else None
            if not isinstance(node, dict):
                continue
            rel_mal = node.get("idMal")
            if not isinstance(rel_mal, int) or rel_mal <= 0:
                continue
            is_anime = str(node.get("type") or "").upper() == "ANIME"
            nt = node.get("title") or {}
            rel_ru = _RELATION_RU.get(str(edge.get("relationType") or ""), "")
            year = str((node.get("startDate") or {}).get("year") or "")
            year_str = f"{year} год" if year else ""
            t_kind = "TV" if is_anime else _MANGA_KIND_RU.get(str(node.get("format") or "").upper(), "Манга")
            meta_text = " • ".join(p for p in (year_str, t_kind, rel_ru) if p)
            related.append({
                "id": rel_mal,
                "name": str(nt.get("english") or nt.get("romaji") or ""),
                "original_name": str(nt.get("romaji") or ""),
                "is_anime": is_anime,
                "kind": t_kind,
                "relation": rel_ru,
                "year": year_str,
                "meta_text": meta_text,
                "image": _cover_from_anilist(node),
            })

        return {
            "id": int(manga_id),
            "name": romaji,
            "russian": english or romaji,
            "image": _cover_from_anilist(m),
            "kind": kind_ru,
            "score": _score_from_anilist(m.get("averageScore")) or "—",
            "status": status_ru,
            "type_and_status": f"{kind_ru} • {status_ru}",
            "volumes": m.get("volumes"),
            "chapters": m.get("chapters"),
            "aired_on": aired_on,
            "aired_on_formatted": format_aired(aired_on),
            "released_on": released_on,
            "genres": _translate_genres(m.get("genres") or []),
            "publishers": [],
            "description": _clean_html_synopsis(m.get("description")),
            "rates_statuses_stats": [],
            "characters": [],
            "characters_total": 0,
            "related": related[:20],
            "related_total": len(related),
            "shikimori_url": f"https://shikimori.io/mangas/{int(manga_id)}",
            "user_rate": None,
        }
    return None


# ── 3. Character & Person Fallbacks (Exact MAL ID via Jikan) ─────────────────


def fetch_character_details_fallback(char_id: int) -> Optional[Dict[str, Any]]:
    """Fetch exact-ID character details from Jikan/MAL (/v4/characters/{id}/full)."""
    payload = _jikan_get(f"/characters/{int(char_id)}/full", timeout=5.0)
    d = (payload or {}).get("data") if isinstance(payload, dict) else None
    if not isinstance(d, dict) or int(d.get("mal_id") or 0) != int(char_id):
        return None

    poster = ((d.get("images") or {}).get("webp") or {}).get("image_url") or ((d.get("images") or {}).get("jpg") or {}).get("image_url") or ""
    animes = []
    for a in (d.get("anime") or [])[:30]:
        ao = a.get("anime") if isinstance(a, dict) else None
        if not isinstance(ao, dict) or not ao.get("mal_id"):
            continue
        img = ((ao.get("images") or {}).get("webp") or {}).get("image_url") or ((ao.get("images") or {}).get("jpg") or {}).get("image_url") or ""
        animes.append({
            "id": int(ao["mal_id"]),
            "name": str(ao.get("title") or ""),
            "original_name": str(ao.get("title") or ""),
            "role": str(a.get("role") or ""),
            "kind": "",
            "score": "",
            "image": img,
        })

    if animes:
        stubs = [{"id": a["id"], "name": a["name"], "russian": a["name"], "content_type": "anime"} for a in animes]
        localize_anime_items_ru(stubs, time_budget=0.0)
        ru_map = {s["id"]: s["russian"] for s in stubs}
        for a in animes:
            if a["id"] in ru_map:
                a["name"] = ru_map[a["id"]]

    mangas = []
    for m in (d.get("manga") or [])[:20]:
        mo = m.get("manga") if isinstance(m, dict) else None
        if not isinstance(mo, dict) or not mo.get("mal_id"):
            continue
        img = ((mo.get("images") or {}).get("webp") or {}).get("image_url") or ((mo.get("images") or {}).get("jpg") or {}).get("image_url") or ""
        mangas.append({
            "id": int(mo["mal_id"]),
            "name": str(mo.get("title") or ""),
            "original_name": str(mo.get("title") or ""),
            "role": str(m.get("role") or ""),
            "kind": "",
            "score": "",
            "image": img,
        })

    seyu = []
    for v in (d.get("voices") or [])[:15]:
        if str(v.get("language") or "") != "Japanese":
            continue
        p = v.get("person") if isinstance(v, dict) else None
        if not isinstance(p, dict) or not p.get("mal_id"):
            continue
        img = ((p.get("images") or {}).get("jpg") or {}).get("image_url") or ""
        seyu.append({
            "id": int(p["mal_id"]),
            "name": str(p.get("name") or ""),
            "original_name": str(p.get("name") or ""),
            "image": img,
            "url": f"https://shikimori.io/people/{int(p['mal_id'])}",
        })

    return {
        "id": int(char_id),
        "name": str(d.get("name") or ""),
        "russian": str(d.get("name") or ""),
        "japanese": str(d.get("name_kanji") or ""),
        "altname": "",
        "synonyms": list(d.get("nicknames") or []),
        "image": poster,
        "description": str(d.get("about") or ""),
        "animes": animes,
        "mangas": mangas,
        "seyu": seyu,
        "shikimori_url": f"https://shikimori.io/characters/{int(char_id)}",
    }


def fetch_person_details_fallback(person_id: int) -> Optional[Dict[str, Any]]:
    """Fetch exact-ID person/seiyuu details from Jikan/MAL (/v4/people/{id}/full)."""
    payload = _jikan_get(f"/people/{int(person_id)}/full", timeout=5.0)
    d = (payload or {}).get("data") if isinstance(payload, dict) else None
    if not isinstance(d, dict) or int(d.get("mal_id") or 0) != int(person_id):
        return None

    poster = ((d.get("images") or {}).get("jpg") or {}).get("image_url") or ""
    voice_roles = []
    for v in (d.get("voices") or [])[:40]:
        ch = v.get("character") if isinstance(v, dict) else None
        an = v.get("anime") if isinstance(v, dict) else None
        if not isinstance(ch, dict) or not isinstance(an, dict) or not ch.get("mal_id") or not an.get("mal_id"):
            continue
        c_img = ((ch.get("images") or {}).get("webp") or {}).get("image_url") or ((ch.get("images") or {}).get("jpg") or {}).get("image_url") or ""
        a_img = ((an.get("images") or {}).get("webp") or {}).get("image_url") or ((an.get("images") or {}).get("jpg") or {}).get("image_url") or ""
        voice_roles.append({
            "characters": [{"id": int(ch["mal_id"]), "name": str(ch.get("name") or ""), "original_name": str(ch.get("name") or ""), "image": c_img}],
            "animes": [{"id": int(an["mal_id"]), "name": str(an.get("title") or ""), "original_name": str(an.get("title") or ""), "kind": "", "score": "", "image": a_img}],
        })

    works = []
    for a in (d.get("anime") or [])[:25]:
        ao = a.get("anime") if isinstance(a, dict) else None
        if not isinstance(ao, dict) or not ao.get("mal_id"):
            continue
        img = ((ao.get("images") or {}).get("webp") or {}).get("image_url") or ((ao.get("images") or {}).get("jpg") or {}).get("image_url") or ""
        works.append({
            "id": int(ao["mal_id"]),
            "media_type": "anime",
            "name": str(ao.get("title") or ""),
            "original_name": str(ao.get("title") or ""),
            "kind": "",
            "score": "",
            "role": str(a.get("position") or ""),
            "image": img,
        })

    bday_raw = str(d.get("birthday") or "")[:10]
    return {
        "id": int(person_id),
        "name": str(d.get("name") or ""),
        "russian": str(d.get("name") or ""),
        "japanese": f"{d.get('family_name') or ''} {d.get('given_name') or ''}".strip(),
        "job_title": "Сэйю" if voice_roles else "",
        "birthday": bday_raw,
        "deceased": "",
        "website": str(d.get("website_url") or ""),
        "image": poster,
        "is_seyu": bool(voice_roles),
        "is_mangaka": bool(d.get("manga")),
        "is_producer": bool(works),
        "grouped_roles": [],
        "voice_roles": voice_roles,
        "works": works,
        "shikimori_url": f"https://shikimori.io/people/{int(person_id)}",
    }


# ── 4. Explore, Catalog, Top-100, Recommendations, Calendar, Grid ────────────


def fetch_explore_fallback() -> Dict[str, Any]:
    """Fetch Explore tab on_screens + updates from AniList with exact MAL IDs & RU titles."""
    query = """
    query ExploreFallback {
      on_screens: Page(page: 1, perPage: 20) {
        media(type: ANIME, status: RELEASING, sort: [TRENDING_DESC, POPULARITY_DESC]) {
          idMal
          title { romaji english }
          format
          averageScore
          coverImage { extraLarge large }
          bannerImage
          studios(isMain: true) { nodes { name } }
        }
      }
      updates: Page(page: 1, perPage: 20) {
        media(type: ANIME, status_in: [RELEASING, FINISHED], sort: [UPDATED_AT_DESC, POPULARITY_DESC], format_in: [TV, MOVIE, ONA, OVA]) {
          idMal
          title { romaji english }
          format
          status
          startDate { year }
          updatedAt
          coverImage { extraLarge large }
          genres
        }
      }
    }
    """
    data = _anilist_post(query, {}, timeout=5.0)
    if not data:
        return {"on_screens": [], "anime_updates": []}

    on_screens: List[Dict[str, Any]] = []
    for m in ((data.get("on_screens") or {}).get("media") or []):
        mal_id = m.get("idMal")
        if not isinstance(mal_id, int) or mal_id <= 0:
            continue
        t = m.get("title") or {}
        romaji = str(t.get("romaji") or t.get("english") or "")
        english = str(t.get("english") or romaji)
        studios = ", ".join(s["name"] for s in ((m.get("studios") or {}).get("nodes") or []) if isinstance(s, dict) and s.get("name"))
        poster = _cover_from_anilist(m)
        on_screens.append({
            "id": mal_id,
            "name": romaji,
            "russian": english,
            "image": poster,
            "banner_image": str(m.get("bannerImage") or poster),
            "score": _score_from_anilist(m.get("averageScore")),
            "kind": _normalize_kind_code(m.get("format")),
            "studios": studios or "Студия не указана",
            "content_type": "anime",
        })
        if len(on_screens) >= 16:
            break

    anime_updates: List[Dict[str, Any]] = []
    for m in ((data.get("updates") or {}).get("media") or []):
        mal_id = m.get("idMal")
        if not isinstance(mal_id, int) or mal_id <= 0:
            continue
        t = m.get("title") or {}
        romaji = str(t.get("romaji") or t.get("english") or "")
        english = str(t.get("english") or romaji)
        upd_ts = m.get("updatedAt")
        upd_iso = datetime.fromtimestamp(upd_ts, tz=timezone.utc).isoformat() if isinstance(upd_ts, int) else ""
        anime_updates.append({
            "id": mal_id,
            "name": romaji,
            "russian": english,
            "image": _cover_from_anilist(m),
            "kind": _normalize_kind_code(m.get("format")),
            "status": _STATUS_TO_SHIKI.get(str(m.get("status") or ""), ""),
            "rating": "",
            "year": str((m.get("startDate") or {}).get("year") or ""),
            "updated_at": upd_iso,
            "genres": ", ".join(_translate_genres(m.get("genres") or [])[:2]),
            "content_type": "anime",
        })
        if len(anime_updates) >= 16:
            break

    localize_anime_items_ru(on_screens, time_budget=1.8)
    localize_anime_items_ru(anime_updates, time_budget=1.2)
    for it in on_screens:
        it.pop("content_type", None)
    for it in anime_updates:
        it.pop("content_type", None)
    return {"on_screens": on_screens, "anime_updates": anime_updates}


def fetch_catalog_fallback(
    page: int = 1,
    limit: int = 48,
    order: str = "ranked",
    kind: str = "",
    status: str = "",
    season: str = "",
    score: str = "",
    search_q: str = "",
) -> List[Dict[str, Any]]:
    """Fetch anime catalog page from AniList with exact MAL IDs and Russian titles."""
    sort_enum = _ORDER_TO_ANILIST.get(str(order or "ranked"), "SCORE_DESC")
    vars_dict: Dict[str, Any] = {
        "page": max(1, int(page)),
        "perPage": min(50, max(1, int(limit))),
        "sort": [sort_enum, "POPULARITY_DESC"],
    }
    if kind:
        fmt = _KIND_TO_ANILIST_FORMAT.get(str(kind).split(",")[0].strip().lower())
        if fmt:
            vars_dict["format"] = fmt
    if status:
        st = _STATUS_TO_ANILIST.get(str(status).split(",")[0].strip().lower())
        if st:
            vars_dict["status"] = st
    if score and str(score).isdigit():
        vars_dict["scoreGreater"] = int(score) * 10
    if season:
        m_yr = re.search(r"(\d{4})", str(season))
        if m_yr:
            vars_dict["seasonYear"] = int(m_yr.group(1))
    if search_q:
        vars_dict["search"] = str(search_q).strip()

    query = """
    query CatalogFallback($page: Int, $perPage: Int, $sort: [MediaSort], $format: MediaFormat, $status: MediaStatus, $scoreGreater: Int, $seasonYear: Int, $search: String) {
      Page(page: $page, perPage: $perPage) {
        media(type: ANIME, sort: $sort, format: $format, status: $status, averageScore_greater: $scoreGreater, seasonYear: $seasonYear, search: $search) {
          idMal
          title { romaji english }
          format
          status
          episodes
          nextAiringEpisode { episode }
          averageScore
          startDate { year }
          seasonYear
          coverImage { extraLarge large }
          genres
        }
      }
    }
    """
    data = _anilist_post(query, vars_dict, timeout=5.0)
    media = ((data or {}).get("Page") or {}).get("media") or []
    results = []
    for m in media:
        card = _parse_anilist_media_card(m, is_manga=False)
        if card:
            card.pop("is_manga", None)
            results.append(card)
    localize_anime_items_ru(results, time_budget=1.8)
    return results


def fetch_top100_fallback(top_type: str = "anime", page: int = 1, limit: int = 50) -> List[Dict[str, Any]]:
    """Fetch Top-100 list from AniList with exact MAL IDs and Russian titles."""
    is_manga = top_type == "manga"
    per_page = min(50, max(1, int(limit)))
    vars_dict: Dict[str, Any] = {
        "page": max(1, int(page)),
        "perPage": per_page,
        "type": "MANGA" if is_manga else "ANIME",
    }
    if top_type == "movie":
        vars_dict["format"] = "MOVIE"
    elif top_type == "ongoing":
        vars_dict["status"] = "RELEASING"

    query = """
    query TopFallback($page: Int, $perPage: Int, $type: MediaType, $format: MediaFormat, $status: MediaStatus) {
      Page(page: $page, perPage: $perPage) {
        media(type: $type, sort: [SCORE_DESC, POPULARITY_DESC], format: $format, status: $status) {
          idMal
          title { romaji english }
          format
          status
          episodes
          chapters
          volumes
          nextAiringEpisode { episode }
          averageScore
          startDate { year }
          seasonYear
          coverImage { extraLarge large }
          genres
        }
      }
    }
    """
    data = _anilist_post(query, vars_dict, timeout=5.0)
    media = ((data or {}).get("Page") or {}).get("media") or []
    results = []
    base_rank = (max(1, int(page)) - 1) * int(limit)
    for m in media:
        card = _parse_anilist_media_card(m, is_manga=is_manga)
        if card:
            card["rank"] = base_rank + len(results) + 1
            results.append(card)
    if not is_manga:
        localize_anime_items_ru(results, time_budget=1.8)
    return results


def fetch_recommendations_fallback(page: int = 1, limit: int = 36) -> List[Dict[str, Any]]:
    return fetch_catalog_fallback(page=page, limit=limit, order="popularity", score="7")


def fetch_calendar_fallback() -> List[Dict[str, Any]]:
    """Fetch 7-day airing schedule from AniList AiringSchedule with exact UTC timestamps and MAL IDs."""
    now_ts = int(time.time())
    end_ts = now_ts + 7 * 86400
    query = """
    query AiringCalendar($start: Int!, $end: Int!) {
      Page(page: 1, perPage: 50) {
        airingSchedules(airingAt_greater: $start, airingAt_lesser: $end, sort: TIME) {
          airingAt
          episode
          media {
            idMal
            type
            title { romaji english }
            format
            status
            episodes
            averageScore
            coverImage { extraLarge large }
          }
        }
      }
    }
    """
    data = _anilist_post(query, {"start": now_ts, "end": end_ts}, timeout=5.0)
    schedules = ((data or {}).get("Page") or {}).get("airingSchedules") or []
    items: List[Dict[str, Any]] = []
    seen_ids: set[int] = set()
    for s in schedules:
        m = s.get("media") if isinstance(s, dict) else None
        if not isinstance(m, dict) or str(m.get("type") or "").upper() != "ANIME":
            continue
        mal_id = m.get("idMal")
        if not isinstance(mal_id, int) or mal_id <= 0 or mal_id in seen_ids:
            continue
        seen_ids.add(mal_id)

        airing_at = s.get("airingAt")
        dt = datetime.fromtimestamp(airing_at, tz=timezone.utc) if isinstance(airing_at, int) else None
        dow = dt.weekday() if dt else None
        t = m.get("title") or {}
        romaji = str(t.get("romaji") or t.get("english") or "")
        english = str(t.get("english") or romaji)
        ep = s.get("episode")
        items.append({
            "id": mal_id,
            "name": romaji,
            "russian": english,
            "image": _cover_from_anilist(m),
            "score": _score_from_anilist(m.get("averageScore")),
            "kind": _normalize_kind_code(m.get("format")),
            "status": _STATUS_TO_SHIKI.get(str(m.get("status") or ""), "ongoing"),
            "episodes": m.get("episodes"),
            "episodes_aired": (ep - 1) if isinstance(ep, int) and ep > 1 else 0,
            "next_episode": ep,
            "next_episode_at": dt.isoformat() if dt else "",
            "day_of_week": dow,
            "day_name": _DAYS_RU[dow] if dow is not None else "Скоро",
            "day_name_en": _DAYS_EN[dow] if dow is not None else "Soon",
            "time_str": dt.strftime("%H:%M") if dt else "",
            "date_str": dt.strftime("%d.%m") if dt else "",
            "content_type": "anime",
        })
    localize_anime_items_ru(items, time_budget=1.8)
    for it in items:
        it.pop("content_type", None)
    return items


def fetch_manga_catalog_fallback(
    page: int = 1,
    limit: int = 48,
    order: str = "ranked",
    kind: Optional[str] = None,
    status: Optional[str] = None,
    search_q: Optional[str] = None,
    is_ranobe: bool = False,
) -> List[Dict[str, Any]]:
    """Fetch manga or ranobe catalog page from AniList with exact MAL IDs."""
    sort_enum = _ORDER_TO_ANILIST.get(str(order or "ranked"), "SCORE_DESC")
    vars_dict: Dict[str, Any] = {
        "page": max(1, int(page)),
        "perPage": min(50, max(1, int(limit))),
        "sort": [sort_enum, "POPULARITY_DESC"],
    }
    if is_ranobe:
        vars_dict["format"] = "NOVEL"
    elif kind:
        fmt = _KIND_TO_ANILIST_FORMAT.get(str(kind).split(",")[0].strip().lower())
        if fmt:
            vars_dict["format"] = fmt
    if status:
        st = _STATUS_TO_ANILIST.get(str(status).split(",")[0].strip().lower())
        if st:
            vars_dict["status"] = st
    if search_q:
        vars_dict["search"] = str(search_q).strip()

    query = """
    query MangaCatalogFallback($page: Int, $perPage: Int, $sort: [MediaSort], $format: MediaFormat, $status: MediaStatus, $search: String) {
      Page(page: $page, perPage: $perPage) {
        media(type: MANGA, sort: $sort, format: $format, status: $status, search: $search) {
          idMal
          title { romaji english }
          format
          status
          chapters
          volumes
          averageScore
          startDate { year }
          coverImage { extraLarge large }
          genres
        }
      }
    }
    """
    data = _anilist_post(query, vars_dict, timeout=5.0)
    media = ((data or {}).get("Page") or {}).get("media") or []
    results = []
    for m in media:
        card = _parse_anilist_media_card(m, is_manga=True)
        if card:
            card.pop("is_manga", None)
            if is_ranobe:
                card["kind"] = "РАНОБЭ"
            results.append(card)
    return results


def fetch_grid_data_fallback(grid_type: str, ids_list: Sequence[str]) -> Dict[str, Dict[str, Any]]:
    """Batch-resolve exact MAL IDs for /api/grid-data via AniList (`idMal_in`)."""
    is_manga = grid_type in ("mangas", "manga")
    media_type = "MANGA" if is_manga else "ANIME"
    int_ids = [int(i) for i in ids_list if str(i).isdigit() and int(i) > 0]
    if not int_ids:
        return {}

    query = """
    query GridFallback($ids: [Int], $type: MediaType) {
      Page(page: 1, perPage: 50) {
        media(idMal_in: $ids, type: $type) {
          idMal
          title { romaji english }
          format
          averageScore
          coverImage { large medium }
        }
      }
    }
    """
    out: Dict[str, Dict[str, Any]] = {}
    items_for_ru: List[Dict[str, Any]] = []
    for i in range(0, len(int_ids), 50):
        chunk = int_ids[i : i + 50]
        data = _anilist_post(query, {"ids": chunk, "type": media_type}, timeout=5.0)
        for m in (((data or {}).get("Page") or {}).get("media") or []):
            mal_id = m.get("idMal")
            if not isinstance(mal_id, int) or mal_id <= 0:
                continue
            t = m.get("title") or {}
            romaji = str(t.get("romaji") or t.get("english") or "")
            english = str(t.get("english") or romaji)
            entry = {
                "id": mal_id,
                "name": romaji,
                "russian": english,
                "kind": _normalize_kind_code(m.get("format")).lower(),
                "score": _score_from_anilist(m.get("averageScore")),
                "image": _cover_from_anilist(m),
            }
            out[str(mal_id)] = entry
            if not is_manga:
                items_for_ru.append(entry)

    if items_for_ru:
        localize_anime_items_ru(items_for_ru, time_budget=1.5)
    return out
