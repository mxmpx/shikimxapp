"""Anime detail DTO builders for Shikimori GraphQL and REST v1 responses."""

from typing import Any, Dict, List, Optional

from utils import fix_image_url, resolve_single_anime_poster_graphql, shiki_url

_STATUS_MAP = {"released": "Вышло", "ongoing": "Онгоинг", "anons": "Анонс"}
_KIND_MAP = {
    "tv": "ТВ Сериал",
    "movie": "Фильм",
    "ova": "OVA",
    "ona": "ONA",
    "special": "Спешл",
    "music": "Клип",
}


def build_anime_from_graphql(a: Dict[str, Any], anime_id: int) -> Dict[str, Any]:
    """Построить структуру карточки аниме из ответа Shikimori GraphQL."""
    poster_obj = a.get("poster") or {}
    poster = poster_obj.get("originalUrl") or poster_obj.get("mainUrl") or ""

    genres = [g.get("russian") or g.get("name") for g in a.get("genres", []) if g]
    studios = [s.get("name") for s in a.get("studios", []) if s and s.get("name")]
    studio_details = [
        {
            "id": int(s["id"]) if str(s.get("id") or "").isdigit() else None,
            "name": s["name"],
        }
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
            "japanese": c.get("japanese") or (
                c.get("name") if (c.get("russian") and c.get("name") != c.get("russian")) else ""
            ),
            "image": fix_image_url(c_poster),
            "role": ", ".join(roles) if isinstance(roles, list) else str(roles),
            "url": shiki_url(c.get("url")),
        })

    related = []
    for r in a.get("related", []) or []:
        rel_ru = r.get("relationRu") or ""
        target = r.get("anime") or r.get("manga")
        if target:
            is_anime = bool(r.get("anime"))
            t_url = target.get("url") or (
                f"/animes/{target.get('id')}" if is_anime else f"/mangas/{target.get('id')}"
            )
            p_obj = target.get("poster") or {}
            poster_url = fix_image_url(p_obj.get("mainUrl") or p_obj.get("originalUrl"))
            related.append({
                "id": target.get("id"),
                "name": target.get("russian") or target.get("name"),
                "kind": rel_ru,
                "image": poster_url,
                "url": shiki_url(t_url),
            })

    screenshots = [
        fix_image_url(s.get("originalUrl") or s.get("x332Url"), high_res=True)
        for s in a.get("screenshots", [])
        if s
    ]

    videos = [
        {
            "id": v.get("id"),
            "url": v.get("url"),
            "name": v.get("name"),
            "kind": v.get("kind"),
        }
        for v in a.get("videos", [])
        if v and v.get("url")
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
        "kind": _KIND_MAP.get(a.get("kind"), (a.get("kind") or "").upper()),
        "score": a.get("score"),
        "scored_by": scored_by,
        "status": _STATUS_MAP.get(a.get("status"), a.get("status")),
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
        "licensed_by": licensors,
    }


def build_anime_result(
    data: Dict[str, Any],
    anime_id: int,
    characters_data: Optional[List[Dict[str, Any]]] = None,
) -> Dict[str, Any]:
    """Построить структуру карточки аниме из ответа Shikimori REST v1."""
    poster = fix_image_url(data.get("image"), high_res=True)
    if not poster or "missing_" in poster:
        poster = resolve_single_anime_poster_graphql(anime_id)

    genres = [g.get("russian") or g.get("name") for g in data.get("genres", [])]
    studios = [s.get("name") for s in data.get("studios", [])]
    studio_details = [
        {
            "id": int(s["id"]) if str(s.get("id") or "").isdigit() else None,
            "name": s["name"],
        }
        for s in (data.get("studios") or [])
        if isinstance(s, dict) and s.get("name")
    ]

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
            "url": shiki_url(c.get("url")),
        })

    return {
        "id": data.get("id"),
        "name": data.get("name"),
        "russian": data.get("russian") or data.get("name"),
        "image": poster,
        "kind": _KIND_MAP.get(data.get("kind"), (data.get("kind") or "").upper()),
        "score": data.get("score"),
        "scored_by": data.get("scored_by"),
        "status": _STATUS_MAP.get(data.get("status"), data.get("status")),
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
                "name": (
                    r.get("anime") and r["anime"].get("russian")
                    or r.get("anime") and r["anime"].get("name")
                    or r.get("manga") and r["manga"].get("russian")
                    or r.get("manga") and r["manga"].get("name")
                ),
                "kind": r.get("relation") or r.get("relation_russian"),
                "image": fix_image_url(
                    (
                        r.get("anime")
                        and r["anime"].get("image")
                        and (r["anime"]["image"].get("original") or r["anime"]["image"].get("preview"))
                    )
                    or (
                        r.get("manga")
                        and r["manga"].get("image")
                        and (r["manga"]["image"].get("original") or r["manga"]["image"].get("preview"))
                    )
                ),
                "url": shiki_url((r.get("anime") or r.get("manga") or {}).get("url")),
            }
            for r in data.get("related", [])[:12]
            if r.get("anime") or r.get("manga")
        ],
        "characters": characters[:30],
        "screenshots": [fix_image_url(s, high_res=True) for s in data.get("screenshots", []) if s],
        "external_scores": data.get("external_scores", []),
        "video": data.get("video") or data.get("video_trailers") or [],
        "licensed_by": [l.get("name") for l in data.get("licensed_by", []) if l.get("name")],
    }
