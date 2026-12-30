"""Google Cloud AI, YouTube Data v3, PageSpeed Insights & Remote Config helpers."""

from __future__ import annotations

import hashlib
import json
import logging
import os
import re
import time
from datetime import datetime, timezone
from typing import Any, Dict, List, Optional

import requests

from database import get_connection
from errors import AppError

logger = logging.getLogger("shikimxapp.google_cloud_ai")

YOUTUBE_SEARCH_URL = "https://www.googleapis.com/youtube/v3/search"
GEMINI_MODEL = os.getenv("GEMINI_MODEL") or "gemini-2.5-flash"
GEMINI_URL_TMPL = (
    "https://generativelanguage.googleapis.com/v1beta/models/{model}:generateContent"
)
PAGESPEED_URL = "https://www.googleapis.com/pagespeedonline/v5/runPagespeed"
CANONICAL_SITE_URL = "https://shikimxapp.online"


def get_google_api_key() -> str:
    return (
        os.getenv("GOOGLE_API_KEY")
        or os.getenv("GEMINI_API_KEY")
        or os.getenv("YOUTUBE_API_KEY")
        or ""
    ).strip()


def _cache_get(key: str) -> Optional[Any]:
    try:
        conn = get_connection()
        row = conn.execute(
            "SELECT data, expires_at FROM api_cache WHERE url = ?",
            (key,),
        ).fetchone()
        if row and float(row["expires_at"]) > time.time():
            return json.loads(row["data"])
    except Exception as exc:
        logger.debug("Cache read failed for %s: %s", key, exc)
    return None


def _cache_set(key: str, value: Any, ttl_seconds: int) -> None:
    try:
        conn = get_connection()
        conn.execute(
            "INSERT OR REPLACE INTO api_cache (url, data, expires_at) VALUES (?, ?, ?)",
            (key, json.dumps(value, ensure_ascii=False), time.time() + ttl_seconds),
        )
        conn.commit()
    except Exception as exc:
        logger.debug("Cache write failed for %s: %s", key, exc)


def fetch_youtube_trailer(
    anime_id: int,
    title: str,
    original_name: str = "",
) -> Dict[str, Any]:
    """Find an official embeddable anime trailer via YouTube Data API v3 (cached 7 days)."""
    cache_key = f"yt_trailer_v1:{int(anime_id)}"
    cached = _cache_get(cache_key)
    if isinstance(cached, dict):
        return {**cached, "cached": True}

    api_key = get_google_api_key()
    if not api_key:
        return {"found": False, "configured": False, "reason": "GOOGLE_API_KEY не настроен"}

    query_base = (original_name or title or "").strip()
    if not query_base:
        return {"found": False, "configured": True}

    query = f"{query_base} official trailer PV anime"
    try:
        resp = requests.get(
            YOUTUBE_SEARCH_URL,
            params={
                "part": "snippet",
                "type": "video",
                "videoEmbeddable": "true",
                "maxResults": 5,
                "q": query,
                "key": api_key,
            },
            timeout=8,
        )
    except requests.RequestException as exc:
        logger.warning("YouTube trailer search network error: %s", exc)
        return {"found": False, "configured": True, "reason": "Ошибка сети YouTube API"}

    if resp.status_code != 200:
        logger.warning("YouTube API returned %s", resp.status_code)
        return {"found": False, "configured": True, "reason": f"YouTube API HTTP {resp.status_code}"}

    items = (resp.json() or {}).get("items") or []
    best_item = None
    best_score = -10
    for item in items:
        vid = ((item.get("id") or {}).get("videoId") or "").strip()
        if not vid:
            continue
        snippet = item.get("snippet") or {}
        vtitle = str(snippet.get("title") or "")
        low = vtitle.lower()
        score = 0
        if any(k in low for k in ("official", "pv", "trailer", "teaser", "трейлер")):
            score += 4
        if any(k in low for k in ("reaction", "review", "amv", "shorts", "обзор")):
            score -= 5
        if score > best_score:
            best_score = score
            best_item = (vid, snippet)

    if not best_item:
        miss = {"found": False, "configured": True}
        _cache_set(cache_key, miss, 12 * 3600)
        return miss

    vid, snippet = best_item
    thumbs = snippet.get("thumbnails") or {}
    thumb_url = (
        (thumbs.get("high") or {}).get("url")
        or (thumbs.get("medium") or {}).get("url")
        or f"https://i.ytimg.com/vi/{vid}/hqdefault.jpg"
    )
    result = {
        "found": True,
        "configured": True,
        "video_id": vid,
        "title": str(snippet.get("title") or "Трейлер"),
        "channel": str(snippet.get("channelTitle") or ""),
        "thumbnail": thumb_url,
        "embed_url": f"https://www.youtube-nocookie.com/embed/{vid}?autoplay=1&rel=0",
        "watch_url": f"https://www.youtube.com/watch?v={vid}",
    }
    _cache_set(cache_key, result, 7 * 24 * 3600)
    return {**result, "cached": False}


def _call_gemini(
    prompt: str,
    response_mime_type: str = "text/plain",
    temperature: float = 0.4,
    max_output_tokens: int = 1024,
) -> str:
    api_key = get_google_api_key()
    if not api_key:
        raise AppError("Gemini API не настроен на сервере (отсутствует GOOGLE_API_KEY)", 503)

    url = GEMINI_URL_TMPL.format(model=GEMINI_MODEL)
    payload = {
        "contents": [{"parts": [{"text": prompt}]}],
        "generationConfig": {
            "temperature": temperature,
            "maxOutputTokens": max_output_tokens,
            "responseMimeType": response_mime_type,
        },
    }
    try:
        resp = requests.post(
            url,
            params={"key": api_key},
            json=payload,
            timeout=20,
        )
    except requests.RequestException as exc:
        logger.warning("Gemini API network error: %s", exc)
        raise AppError("Не удалось связаться с Gemini API", 502)

    if resp.status_code != 200:
        logger.warning("Gemini API error HTTP %s: %s", resp.status_code, resp.text[:200])
        if resp.status_code == 429:
            raise AppError("Превышен лимит запросов к Gemini API, попробуйте чуть позже", 429)
        raise AppError(f"Ошибка Gemini API (HTTP {resp.status_code})", 502)

    data = resp.json() or {}
    candidates = data.get("candidates") or []
    if not candidates:
        raise AppError("Gemini не вернул ответ", 502)
    parts = ((candidates[0].get("content") or {}).get("parts") or [])
    text = "".join(str(p.get("text") or "") for p in parts).strip()
    if not text:
        raise AppError("Пустой ответ от Gemini", 502)
    return text


def translate_text_with_gemini(text: str, target_lang: str = "ru") -> Dict[str, Any]:
    """Translate an anime/manga/character description into natural Russian via Gemini API."""
    clean = re.sub(r"<[^>]+>", " ", str(text or "")).strip()
    clean = re.sub(r"\s+", " ", clean)[:3500]
    if not clean:
        raise AppError("Пустой текст для перевода", 400)

    digest = hashlib.sha256(f"{target_lang}:{clean}".encode("utf-8")).hexdigest()[:24]
    cache_key = f"gemini_tr_v1:{digest}"
    cached = _cache_get(cache_key)
    if isinstance(cached, dict) and cached.get("translated"):
        return {**cached, "cached": True}

    prompt = (
        "Переведи описание аниме/манги/персонажа на естественный грамотный русский язык. "
        "Сохраняй имена и термины аниме-индустрии аккуратно. "
        "Верни ТОЛЬКО переведённый текст без пояснений, кавычек и заголовков.\n\n"
        f"{clean}"
    )
    translated = _call_gemini(prompt, response_mime_type="text/plain", temperature=0.25, max_output_tokens=1200)
    result = {
        "translated": translated,
        "model": GEMINI_MODEL,
    }
    _cache_set(cache_key, result, 30 * 24 * 3600)
    return {**result, "cached": False}


def recommend_anime_with_gemini(
    user_prompt: str,
    favorite_titles: Optional[List[str]] = None,
    limit: int = 6,
) -> List[Dict[str, str]]:
    """Generate structured anime recommendations or plot-based matches via Gemini API."""
    clean_prompt = str(user_prompt or "").strip()[:500]
    if not clean_prompt:
        raise AppError("Опишите, какое аниме вы ищете", 400)

    safe_limit = max(3, min(8, int(limit or 6)))
    favs_clean = [str(t).strip()[:80] for t in (favorite_titles or []) if str(t).strip()][:12]
    fav_block = (
        f"\nЛюбимые аниме пользователя (для учёта вкуса, не повторяй их в ответе): {', '.join(favs_clean)}."
        if favs_clean
        else ""
    )

    prompt = (
        f"Ты эксперт по аниме. Подбери {safe_limit} реально существующих аниме по запросу пользователя "
        f"(это может быть запрос на рекомендации по настроению/жанру ИЛИ поиск конкретного аниме по описанию сюжета).{fav_block}\n"
        f"Запрос пользователя: {clean_prompt}\n\n"
        "Верни строго JSON-массив объектов формата:\n"
        '[{"title_ru": "Русское название", "title_en": "Original/Romaji or English title", "reason": "1 короткое предложение на русском, почему подходит"}]'
    )
    raw = _call_gemini(
        prompt,
        response_mime_type="application/json",
        temperature=0.55,
        max_output_tokens=1400,
    )
    # Strip markdown fences if model wrapped JSON
    cleaned_json = re.sub(r"^```(?:json)?\s*|\s*```$", "", raw.strip(), flags=re.IGNORECASE)
    try:
        parsed = json.loads(cleaned_json)
    except Exception as exc:
        logger.warning("Failed to parse Gemini JSON recommendations: %s", exc)
        raise AppError("Не удалось разобрать ответ ИИ, попробуйте переформулировать запрос", 502)

    if not isinstance(parsed, list):
        raise AppError("Некорректный формат рекомендаций от ИИ", 502)

    out: List[Dict[str, str]] = []
    for item in parsed[:safe_limit]:
        if not isinstance(item, dict):
            continue
        title_ru = str(item.get("title_ru") or "").strip()
        title_en = str(item.get("title_en") or "").strip()
        reason = str(item.get("reason") or "").strip()
        if title_ru or title_en:
            out.append(
                {
                    "title_ru": title_ru or title_en,
                    "title_en": title_en or title_ru,
                    "reason": reason,
                }
            )
    return out


def fetch_pagespeed_insights(
    strategy: str = "mobile",
    force_refresh: bool = False,
) -> Dict[str, Any]:
    """Run Google PageSpeed Insights audit for canonical https://shikimxapp.online (cached 6h)."""
    safe_strategy = "desktop" if str(strategy).lower() == "desktop" else "mobile"
    cache_key = f"pagespeed_v1:{safe_strategy}"

    if not force_refresh:
        cached = _cache_get(cache_key)
        if isinstance(cached, dict):
            return {**cached, "cached": True}

    params: List[tuple[str, str]] = [
        ("url", CANONICAL_SITE_URL),
        ("strategy", safe_strategy),
        ("category", "performance"),
        ("category", "accessibility"),
        ("category", "best-practices"),
        ("category", "seo"),
    ]
    api_key = get_google_api_key()
    if api_key:
        params.append(("key", api_key))

    try:
        resp = requests.get(PAGESPEED_URL, params=params, timeout=35)
    except requests.RequestException as exc:
        logger.warning("PageSpeed Insights network error: %s", exc)
        raise AppError("Не удалось выполнить проверку PageSpeed Insights", 502)

    if resp.status_code != 200:
        logger.warning("PageSpeed API HTTP %s: %s", resp.status_code, resp.text[:200])
        raise AppError(f"Ошибка PageSpeed Insights (HTTP {resp.status_code})", 502)

    data = resp.json() or {}
    lr = data.get("lighthouseResult") or {}
    cats = lr.get("categories") or {}
    audits = lr.get("audits") or {}

    def _score(cat_key: str) -> Optional[int]:
        raw_s = (cats.get(cat_key) or {}).get("score")
        if raw_s is None:
            return None
        return int(round(float(raw_s) * 100))

    def _metric(audit_key: str) -> str:
        return str((audits.get(audit_key) or {}).get("displayValue") or "—")

    result = {
        "url": CANONICAL_SITE_URL,
        "strategy": safe_strategy,
        "checked_at": datetime.now(timezone.utc).isoformat(),
        "scores": {
            "performance": _score("performance"),
            "accessibility": _score("accessibility"),
            "best_practices": _score("best-practices"),
            "seo": _score("seo"),
        },
        "metrics": {
            "fcp": _metric("first-contentful-paint"),
            "lcp": _metric("largest-contentful-paint"),
            "cls": _metric("cumulative-layout-shift"),
            "tbt": _metric("total-blocking-time"),
            "si": _metric("speed-index"),
        },
        "cached": False,
    }
    _cache_set(cache_key, result, 6 * 3600)
    return result


def get_remote_config(app_version: str) -> Dict[str, Any]:
    """Return live Remote Config for Web, Android, and Desktop clients."""
    has_google_api = bool(get_google_api_key())
    has_google_oauth = bool(
        (os.getenv("GOOGLE_CLIENT_ID") or "").strip()
        and (os.getenv("GOOGLE_CLIENT_SECRET") or "").strip()
    )
    has_fcm = bool((os.getenv("FIREBASE_PROJECT_ID") or "").strip())

    return {
        "version": app_version,
        "updated_at": datetime.now(timezone.utc).isoformat(),
        "player": {
            "source_priority": [
                "Kodik",
                "AniLibria CDN",
                "AnimeGo",
                "AnimeVost",
                "Dream Cast",
                "SameBand",
                "YummyAnime",
            ],
            "anime4k_enabled": True,
            "default_quality": "1080p",
        },
        "mirrors": {
            "shikimori": ["https://shikimori.io", "https://shikimori.one"],
            "aniliberty": ["https://aniliberty.top", "https://anilibria.top"],
        },
        "features": {
            "youtube_trailers": has_google_api,
            "ai_translate": has_google_api,
            "ai_recommendations": has_google_api,
            "pagespeed_audit": True,
            "google_drive_backup": has_google_oauth,
            "google_calendar": has_google_oauth,
            "google_sheets_export": has_google_oauth,
            "google_tasks": has_google_oauth,
            "fcm_push": has_fcm,
        },
    }
