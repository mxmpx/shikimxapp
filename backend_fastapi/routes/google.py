import asyncio
from fastapi.responses import ORJSONResponse
from errors import AppError
from backend_fastapi.services.google import (
    recommend_anime_with_gemini,
    translate_text_with_gemini,
    fetch_youtube_trailer,
    fetch_pagespeed_insights,
)


async def youtube(request):
    anime_id = request.path_params["anime_id"]
    if anime_id <= 0:
        raise AppError("Некорректный ID аниме", 400)
    return ORJSONResponse(
        await fetch_youtube_trailer(
            request.app.state,
            anime_id,
            request.query_params.get("title", "").strip()[:140],
            request.query_params.get("name", "").strip()[:140],
        )
    )


async def translate(request):
    body = request.state.payload
    return ORJSONResponse(
        await translate_text_with_gemini(
            request.app.state,
            str(body.get("text") or "").strip(),
            str(body.get("target_lang") or "ru").strip()[:10] or "ru",
        )
    )


async def recommend(request):
    body = request.state.payload
    prompt = str(body.get("prompt") or "").strip()
    limit = int(body.get("limit") or 6)
    favorite_titles = (
        body.get("favorites") if isinstance(body.get("favorites"), list) else []
    )

    db_user_id = request.state.user_id
    if db_user_id and not favorite_titles:
        try:
            conn = request.app.state.db
            rows = await conn.execute_fetchall(
                """
                SELECT COALESCE(t.russian, t.name) AS title
                FROM local_user_rates r
                JOIN anime_ru_titles t ON t.mal_id = r.target_id
                WHERE r.user_id = ? AND r.target_type = 'Anime' AND r.score >= 8
                ORDER BY r.score DESC, r.updated_at DESC
                LIMIT 10
                """,
                (int(db_user_id),),
            )
            favorite_titles = [r[0] for r in rows if r[0]]
        except Exception:
            pass

    recs = await recommend_anime_with_gemini(
        request.app.state, prompt, favorite_titles=favorite_titles, limit=limit
    )

    # Resolve each recommendation to a clickable Shikimori/local catalog card
    from utils import SHIKIMORI_BASE, APP_NAME

    resolved = []
    seen_ids = set()
    for rec in recs:
        card = None
        for q in (rec["title_en"], rec["title_ru"]):
            if not q:
                continue
            try:
                response = await request.app.state.http.get(
                    f"{SHIKIMORI_BASE}/api/animes",
                    params={"search": q, "limit": 3, "order": "popularity"},
                    headers={"User-Agent": APP_NAME},
                    timeout=4,
                )
                res = response.json()
                if isinstance(res, list) and res:
                    cand = res[0]
                    cid = int(cand.get("id") or 0)
                    if cid and cid not in seen_ids:
                        img = (
                            ((cand.get("image") or {}).get("original") or "")
                            if isinstance(cand.get("image"), dict)
                            else str(cand.get("image") or "")
                        )
                        if img and img.startswith("/"):
                            img = f"https://shikimori.io{img}"
                        card = {
                            "id": cid,
                            "name": cand.get("name") or rec["title_en"],
                            "russian": cand.get("russian") or rec["title_ru"],
                            "image": img,
                            "score": cand.get("score") or "",
                            "kind": cand.get("kind") or "",
                            "episodes": cand.get("episodes") or 0,
                            "status": cand.get("status") or "",
                        }
                        seen_ids.add(cid)
                        break
            except Exception:
                continue
        resolved.append(
            {
                **rec,
                "anime": card,
            }
        )

    return ORJSONResponse({"recommendations": resolved, "count": len(resolved)})


async def pagespeed(request):
    """Run Google PageSpeed Insights audit for https://shikimxapp.online."""

    strategy = (request.query_params.get("strategy") or "mobile").strip().lower()
    force_refresh = request.query_params.get("refresh") in ("1", "true", "yes")
    return ORJSONResponse(
        await fetch_pagespeed_insights(
            request.app.state, strategy=strategy, force_refresh=force_refresh
        )
    )
