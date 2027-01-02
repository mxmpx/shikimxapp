from typing import Any
from services.manga_bridge import _BRIDGE_URL, is_valid_source_name, is_safe_manga_url


async def list_sources(
    state, lang: str | None = None, include_nsfw: bool = False
) -> list[dict[str, Any]]:
    """List available manga sources from kotatsu-parsers-redo."""
    norm_lang = (lang or "").strip().lower()[:8]
    if not await state.bridge.ready():
        raise RuntimeError("Сервис манги недоступен")

    params: dict[str, str] = {"nsfw": "true" if include_nsfw else "false"}
    if norm_lang:
        params["lang"] = norm_lang

    resp = await state.http.get(f"{_BRIDGE_URL}/sources", params=params, timeout=15)
    resp.raise_for_status()
    data = resp.json()
    sources = data.get("sources") if isinstance(data, dict) else []
    if not isinstance(sources, list):
        sources = []

    return sources


async def search_manga(
    state,
    query: str,
    source: str | None = None,
    lang: str = "ru",
    limit: int = 20,
    alt_query: str | None = None,
) -> dict[str, Any]:
    """Search manga across a specific Kotatsu source or top sources for a language."""
    clean_q = (query or "").strip()[:120]
    clean_alt = (alt_query or "").strip()[:120]
    if not clean_q and not clean_alt:
        return {"results": [], "errors": []}

    clean_source = (source or "").strip()
    if clean_source and not is_valid_source_name(clean_source):
        raise ValueError("Invalid manga source identifier")

    clean_lang = (lang or "ru").strip().lower()[:8]
    safe_limit = max(1, min(int(limit or 20), 40))

    if not await state.bridge.ready():
        raise RuntimeError("Сервис манги недоступен")

    params: dict[str, str] = {
        "q": clean_q,
        "lang": clean_lang,
        "limit": str(safe_limit),
    }
    if clean_alt:
        params["alt"] = clean_alt
    if clean_source:
        params["source"] = clean_source

    resp = await state.http.get(f"{_BRIDGE_URL}/search", params=params, timeout=28)
    resp.raise_for_status()
    raw = resp.json()
    if isinstance(raw, dict):
        items = raw.get("results")
        if items is None:
            items = raw.get("items")
        payload = {
            "results": items if isinstance(items, list) else [],
            "errors": raw.get("errors") if isinstance(raw.get("errors"), list) else [],
        }
    else:
        payload = {"results": [], "errors": []}

    return payload


async def get_chapters(state, source: str, url: str, title: str = "") -> dict[str, Any]:
    """Fetch chapter list for a specific manga on a Kotatsu source."""
    if not is_valid_source_name(source):
        raise ValueError("Invalid manga source identifier")
    if not is_safe_manga_url(url):
        raise ValueError("Invalid manga URL")

    if not await state.bridge.ready():
        raise RuntimeError("Сервис манги недоступен")

    params = {"source": source, "url": url, "title": (title or "")[:160]}
    resp = await state.http.get(f"{_BRIDGE_URL}/chapters", params=params, timeout=25)
    resp.raise_for_status()
    payload = resp.json()
    if not isinstance(payload, dict):
        payload = {"chapters": []}

    return payload


async def get_pages(state, source: str, url: str) -> dict[str, Any]:
    """Fetch page list for a specific chapter on a Kotatsu source."""
    if not is_valid_source_name(source):
        raise ValueError("Invalid manga source identifier")
    if not is_safe_manga_url(url):
        raise ValueError("Invalid chapter URL")

    if not await state.bridge.ready():
        raise RuntimeError("Сервис манги недоступен")

    params = {"source": source, "url": url}
    resp = await state.http.get(f"{_BRIDGE_URL}/pages", params=params, timeout=25)
    resp.raise_for_status()
    payload = resp.json()
    if not isinstance(payload, dict):
        payload = {"pages": []}

    return payload
