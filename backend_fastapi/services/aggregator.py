import asyncio
import hashlib
from functools import partial

import httpx
from fastapi.responses import ORJSONResponse
from backend_fastapi.security import public_url


async def gather_sources(calls, timeout=8):
    async def run(call):
        try:
            return await asyncio.wait_for(call(), timeout)
        except Exception:
            return None

    return await asyncio.gather(*(run(call) for call in calls))


async def probe(client, cache, url):
    async def check():
        if not await public_url(url):
            return False
        try:
            response = await client.head(url, timeout=2)
            return response.status_code not in (404, 410)
        except httpx.HTTPError:
            return True  # HEAD may be blocked even when the player works.

    key = "probe:" + hashlib.sha256(url.encode()).hexdigest()
    return await cache.load(key, check, ttl=lambda ok: 300 if ok else 1200)


async def aggregate(request):
    from routes.anime import (
        video_aggregator as engine,
        SHIKIMORI_BASE,
        fetch_cached_api,
        APP_NAME,
    )

    if engine is None:
        return None
    anime_id = int(request.path_params["anime_id"])
    title = request.query_params.get("title", "").strip()
    state = request.app.state

    async def collect():
        url = f"{SHIKIMORI_BASE}/api/animes/{anime_id}"
        info = (
            await asyncio.to_thread(
                fetch_cached_api, url, {"User-Agent": APP_NAME}, ttl=3600
            )
            or {}
        )
        titles = list(
            dict.fromkeys(filter(None, (title, info.get("russian"), info.get("name"))))
        )
        if len(titles) < 2:
            titles.extend(info.get("synonyms") or [])
        titles = [t for t in titles if t and len(t.strip()) > 1][:3] or [
            f"Anime {anime_id}"
        ]
        calls = [
            partial(
                asyncio.to_thread,
                engine.fetch_single_anicli_source,
                name,
                titles,
                info.get("episodes"),
                anime_id,
            )
            for name in engine.extractors
        ]
        if engine.kodik_token:
            calls.insert(
                0,
                partial(asyncio.to_thread, engine.fetch_kodik_direct, anime_id, titles),
            )
        results = await gather_sources(calls)
        sources = [r for r in results if r and r.get("episodes")]
        # Only probe one representative URL per mirror. A missing episode
        # must not invalidate all other episodes hosted on the same domain.
        samples = {}
        for result in sources:
            for translations in result["episodes"].values():
                for players in translations.values():
                    for player in players:
                        samples.setdefault(player.get("player"), player["url"])
        urls = list(set(samples.values()))
        checks = await gather_sources(
            [partial(probe, state.http, state.cache, u) for u in urls], 3
        )
        dead = {u for u, ok in zip(urls, checks) if ok is False}
        for result in sources:
            result["episodes"] = {
                num: {
                    name: [p for p in players if p["url"] not in dead]
                    for name, players in groups.items()
                    if any(p["url"] not in dead for p in players)
                }
                for num, groups in result["episodes"].items()
            }
            result["episodes"] = {k: v for k, v in result["episodes"].items() if v}
        payload = merge([s for s in sources if s["episodes"]])
        return (
            payload
            if payload["episodes"]
            else {"error": f"Не удалось найти доступные плееры для '{titles[0]}'"}
        )

    key = f"streams:{anime_id}:" + hashlib.sha256(title.encode()).hexdigest()
    result = await state.cache.load(
        key, collect, ttl=lambda data: 30 if "error" in data else 300
    )
    return ORJSONResponse(result, status_code=404 if "error" in result else 200)


def merge(sources):
    from urllib.parse import urlparse
    from services.video_aggregator import _canonical_player_key, clean_translation_name

    sources_found = set()
    max_episodes = 0
    merged_episodes = {}
    for res in sources:
        source_label = res.get("source_name", "Unknown")
        sources_found.add(source_label)
        max_episodes = max(max_episodes, res.get("total_episodes", 0))

        for ep_num, translations in res["episodes"].items():
            if ep_num not in merged_episodes:
                merged_episodes[ep_num] = {}

            for trans_name, player_list in translations.items():
                clean_trans = clean_translation_name(trans_name)
                if clean_trans not in merged_episodes[ep_num]:
                    merged_episodes[ep_num][clean_trans] = []

                for p in player_list:
                    p_key = _canonical_player_key(p["url"])
                    existing_idx = next(
                        (
                            idx
                            for idx, existing in enumerate(
                                merged_episodes[ep_num][clean_trans]
                            )
                            if _canonical_player_key(existing["url"]) == p_key
                        ),
                        None,
                    )
                    if existing_idx is None:
                        merged_episodes[ep_num][clean_trans].append(p)
                    else:
                        # Prefer kodik.info / kodik.cc / aniqit over kodikplayer.com
                        old_host = (
                            urlparse(
                                merged_episodes[ep_num][clean_trans][existing_idx][
                                    "url"
                                ]
                            ).hostname
                            or ""
                        ).lower()
                        new_host = (urlparse(p["url"]).hostname or "").lower()
                        old_is_kp = old_host == "kodikplayer.com" or old_host.endswith(
                            ".kodikplayer.com"
                        )
                        new_is_kp = new_host == "kodikplayer.com" or new_host.endswith(
                            ".kodikplayer.com"
                        )
                        if old_is_kp and not new_is_kp:
                            merged_episodes[ep_num][clean_trans][existing_idx] = p

    # Сортировка зеркал: Kodik, Aksor TV, AnimeGo CDN, Sibnet, AniLibria всегда первыми
    priority_order = {
        "Kodik": 1,
        "Aksor TV": 2,
        "AnimeGo CDN": 3,
        "Sibnet": 4,
        "AniLibria": 5,
    }

    sorted_episodes = {}
    for ep_key in sorted(
        merged_episodes.keys(), key=lambda x: int(x) if str(x).isdigit() else 9999
    ):
        sorted_episodes[ep_key] = {}
        for trans_name, players in merged_episodes[ep_key].items():
            sorted_players = sorted(
                players, key=lambda p: priority_order.get(p.get("player"), 10)
            )

            player_counts = {}
            for p in sorted_players:
                p_name = p.get("player", "Player")
                player_counts[p_name] = player_counts.get(p_name, 0) + 1

            player_indices = {}
            final_players = []
            for p in sorted_players:
                p_copy = dict(p)
                base_name = p.get("player", "Player")
                if player_counts[base_name] > 1:
                    idx = player_indices.get(base_name, 0) + 1
                    player_indices[base_name] = idx
                    p_copy["player"] = f"{base_name} #{idx}"
                final_players.append(p_copy)

            sorted_episodes[ep_key][trans_name] = final_players

    payload = {
        "episodes": sorted_episodes,
        "total_episodes": max_episodes or len(sorted_episodes),
        "sources_found": list(sources_found),
    }

    return payload
