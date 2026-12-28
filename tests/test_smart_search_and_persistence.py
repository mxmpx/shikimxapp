import time
from datetime import timedelta

import pytest

from app import app
from database import get_or_create_user, get_user_by_shikimori_id, update_user_tokens
from routes.media import _media_sqlite_get, _media_sqlite_set
from security import InboundRateLimiter
from services.smart_search_service import (
    build_query_variants,
    detect_query_season_intent,
    extract_item_season_number,
    fix_keyboard_layout,
    normalize_search_text,
    rank_search_results,
)


def test_normalize_and_punctuation_stripping():
    assert normalize_search_text("Re:Zero — Жизнь с нуля!") == "re zero жизнь с нуля"
    assert normalize_search_text("Ёжик, в тумане... (2024)") == "ежик в тумане 2024"


def test_keyboard_layout_and_typo_variants():
    assert fix_keyboard_layout("yfhenj") == "наруто"
    variants = build_query_variants("атака титаноф")
    assert "shingeki no kyojin" in variants
    variants2 = build_query_variants("ре зеро")
    assert "re zero" in variants2


def test_season_ordering_puts_season_1_first_then_chronological():
    items = [
        {
            "id": 40028,
            "name": "Shingeki no Kyojin: The Final Season",
            "russian": "Атака титанов: Финал",
            "kind": "TV",
            "score": 8.8,
            "year": "2020",
            "_aired_tuple": (2020, 12, 7),
        },
        {
            "id": 35760,
            "name": "Shingeki no Kyojin Season 3",
            "russian": "Атака титанов 3",
            "kind": "TV",
            "score": 8.63,
            "year": "2018",
            "_aired_tuple": (2018, 7, 23),
        },
        {
            "id": 25777,
            "name": "Shingeki no Kyojin Season 2",
            "russian": "Атака титанов 2",
            "kind": "TV",
            "score": 8.51,
            "year": "2017",
            "_aired_tuple": (2017, 4, 1),
        },
        {
            "id": 18397,
            "name": "Shingeki no Kyojin OVA",
            "russian": "Атака титанов OVA",
            "kind": "OVA",
            "score": 7.9,
            "year": "2013",
            "_aired_tuple": (2013, 12, 9),
        },
        {
            "id": 16498,
            "name": "Shingeki no Kyojin",
            "russian": "Атака титанов",
            "kind": "TV",
            "score": 8.55,
            "year": "2013",
            "_aired_tuple": (2013, 4, 7),
        },
    ]

    ranked = rank_search_results(items, "атака титанов")
    assert [it["id"] for it in ranked] == [16498, 25777, 35760, 40028, 18397]


def test_explicit_season_query_prioritizes_requested_season():
    assert detect_query_season_intent("Атака титанов 3") == (3, False)
    assert detect_query_season_intent("Магическая битва 2 сезон") == (2, False)
    assert extract_item_season_number("Атака титанов 3", "Shingeki no Kyojin Season 3") == 3

    items = [
        {
            "id": 16498,
            "name": "Shingeki no Kyojin",
            "russian": "Атака титанов",
            "kind": "TV",
            "score": 8.55,
            "year": "2013",
            "_aired_tuple": (2013, 4, 7),
        },
        {
            "id": 35760,
            "name": "Shingeki no Kyojin Season 3",
            "russian": "Атака титанов 3",
            "kind": "TV",
            "score": 8.63,
            "year": "2018",
            "_aired_tuple": (2018, 7, 23),
        },
    ]
    ranked = rank_search_results(items, "Атака титанов 3")
    assert ranked[0]["id"] == 35760


def test_cache_img_rate_limit_allows_heavy_catalog_browsing():
    limiter = InboundRateLimiter()
    assert limiter.route_limits["/cache/img"] >= 1000
    with app.test_request_context("/cache/img?url=https://shikimori.io/test.jpg"):
        for _ in range(150):
            allowed, _ = limiter.check_rate_limit()
            assert allowed is True


def test_media_sqlite_cache_roundtrip():
    key = f"poster_fb:test:{time.time()}"
    _media_sqlite_set(key, {"url": "https://s4.anilist.co/file/anilistcdn/media/anime/cover/large/1.jpg"}, 300)
    loaded = _media_sqlite_get(key)
    assert loaded == {"url": "https://s4.anilist.co/file/anilistcdn/media/anime/cover/large/1.jpg"}


def test_persistent_session_config_and_token_storage():
    assert app.config["PERMANENT_SESSION_LIFETIME"] == timedelta(days=365)
    assert app.config["SESSION_REFRESH_EACH_REQUEST"] is True

    shiki_id = 99887766
    exp = time.time() + 86400
    user = get_or_create_user(
        shikimori_id=shiki_id,
        name="TestPersistUser",
        access_token="tok_initial",
        refresh_token="ref_initial",
        token_expires_at=exp,
    )
    assert user["refresh_token"] == "ref_initial"

    update_user_tokens(shiki_id, access_token="tok_refreshed", refresh_token="ref_rotated", token_expires_at=exp + 3600)
    reloaded = get_user_by_shikimori_id(shiki_id)
    assert reloaded is not None
    assert reloaded["access_token"] == "tok_refreshed"
    assert reloaded["refresh_token"] == "ref_rotated"
    assert float(reloaded["token_expires_at"]) == pytest.approx(exp + 3600, rel=1e-3)
