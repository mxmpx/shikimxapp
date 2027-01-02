import asyncio
import httpx
from fastapi.responses import ORJSONResponse
from ..services.google import read_cache, store_cache

QUERY = """query AnimeDetails($id: String!) {
      animes(ids: $id, limit: 1) {
        id
        name
        russian
        kind
        score
        status
        episodes
        episodesAired
        nextEpisodeAt
        duration
        rating
        descriptionHtml
        description
        airedOn { year date }
        releasedOn { year date }
        poster { originalUrl mainUrl }
        genres { id name russian kind }
        studios { id name }
        synonyms
        japanese
        english
        scoresStats { score count }
        statusesStats { status count }
        licensors
        franchise
        url
        screenshots { id originalUrl x332Url }
        characterRoles {
          rolesRu
          rolesEn
          character {
            id
            name
            russian
            japanese
            poster { mainUrl originalUrl }
            url
          }
        }
        related {
          relationRu
          anime { id name russian poster { mainUrl originalUrl } url }
          manga { id name russian poster { mainUrl originalUrl } url }
        }
        videos {
          id
          name
          url
          kind
        }
      }
    }
    """


async def details(request):
    from routes.anime import (
        SHIKIMORI_BASE,
        APP_NAME,
        _build_anime_from_graphql,
        _get_cached_external_links_or_fetch_bg,
    )

    aid = request.path_params["anime_id"]
    state = request.app.state
    key = f"anime_full:{aid}"

    async def fetch():
        data = await read_cache(state, key)
        if data:
            return data
        response = await state.http.post(
            f"{SHIKIMORI_BASE}/api/graphql",
            headers={"User-Agent": APP_NAME},
            json={"query": QUERY, "variables": {"id": str(aid)}},
            timeout=6,
        )
        response.raise_for_status()
        anime = response.json()["data"]["animes"][0]
        data = await asyncio.to_thread(_build_anime_from_graphql, anime, aid)
        data["external_links"] = await asyncio.to_thread(
            _get_cached_external_links_or_fetch_bg, aid
        )
        data.pop("user_rate", None)
        await store_cache(state, key, data, 86400)
        return data

    try:
        data = await state.cache.load(key, fetch, ttl=90)
    except (httpx.HTTPError, KeyError, TypeError, ValueError, IndexError):
        return None  # existing REST and multi-provider fallback
    return ORJSONResponse({**data, "user_rate": request.state.rate})
