from fastapi.responses import ORJSONResponse as jsonify
from ..services.enrich import (
    get_anime_artwork,
    get_anime_enrich_section,
    get_anime_enrichment,
    get_aniskip_times,
    get_anizip_data,
    get_sakugabooru_clips,
)

_ARTWORK_CACHE_HEADER = (
    "public, max-age=3600, s-maxage=86400, stale-while-revalidate=604800"
)
_ENRICH_CACHE_HEADER = (
    "public, max-age=1800, s-maxage=43200, stale-while-revalidate=86400"
)
_ALLOWED_ENRICH_SECTIONS = frozenset({"manga", "tropes", "watch_order"})


async def get_anime_artwork_route(request):
    anime_id = request.path_params["anime_id"]
    """Быстрый эндпоинт для Hero-баннера и clearlogo аниме (только Ani.zip + AniList)."""
    resp = jsonify(await get_anime_artwork(request.app.state, anime_id))
    resp.headers["Cache-Control"] = _ARTWORK_CACHE_HEADER
    return resp


async def get_anime_enrich_route(request):
    anime_id = request.path_params["anime_id"]
    """Расширенные метаданные аниме (полные или по секциям: manga, tropes, watch_order)."""
    anime_name = (request.query_params.get("name") or "").strip()
    source = (request.query_params.get("source") or "").strip()
    section = (request.query_params.get("section") or "").strip().lower()
    if section in _ALLOWED_ENRICH_SECTIONS:
        data = await get_anime_enrich_section(
            request.app.state, anime_id, section, anime_name=anime_name, source=source
        )
    else:
        data = await get_anime_enrichment(
            request.app.state, anime_id, anime_name=anime_name, source=source
        )
    resp = jsonify(data)
    resp.headers["Cache-Control"] = _ENRICH_CACHE_HEADER
    return resp


async def get_anime_episodes_rich_route(request):
    anime_id = request.path_params["anime_id"]
    """Превью-кадры, синопсисы и длительность серий из Ani.zip."""
    data = await get_anizip_data(request.app.state, anime_id)
    return jsonify(
        {
            "anime_id": int(anime_id),
            "episodes": data.get("episodes") or {},
        }
    )


async def get_anime_skip_times_route(request):
    anime_id = request.path_params["anime_id"]
    """Таймкоды пропуска OP/ED/рекапа через AniSkip API."""
    return jsonify(
        await get_aniskip_times(
            request.app.state, anime_id, request.path_params["episode"]
        )
    )


async def get_anime_sakuga_route(request):
    anime_id = request.path_params["anime_id"]
    """SFW-клипы ключевой анимации (сакуга) из Sakugabooru."""
    anime_name = (request.query_params.get("name") or "").strip()
    resp = jsonify(
        await get_sakugabooru_clips(request.app.state, anime_id, anime_name=anime_name)
    )
    resp.headers["Cache-Control"] = _ENRICH_CACHE_HEADER
    return resp
