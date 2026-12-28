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
    assert build_query_variants("yfhenj")[0] == "Naruto"
    assert build_query_variants("fbfrf nbn")[0] == "Shingeki no Kyojin"
    assert build_query_variants(",kbx")[0] == "Bleach"
    assert build_query_variants("ре зеро")[0] == "Re:Zero"
    assert build_query_variants("резеро")[0] == "Re:Zero"
    assert build_query_variants("ванпис")[0] == "One Piece"
    assert build_query_variants("атака титаноф")[0] == "Shingeki no Kyojin"
    assert build_query_variants("валибол")[0] == "Haikyuu!!"
    assert build_query_variants("берсирк")[0] == "Berserk"


def test_franchise_grouping_prevents_old_unrelated_anime_hijack():
    items = [
        {
            "id": 3834,
            "name": "Hoshi no Ko Chobin",
            "russian": "Звёздное дитя Чобин",
            "franchise": "chobin",
            "kind": "TV",
            "score": 6.2,
            "year": "1974",
            "_aired_tuple": (1974, 4, 5),
        },
        {
            "id": 52034,
            "name": "Oshi no Ko",
            "russian": "Звёздное дитя",
            "franchise": "oshi_no_ko",
            "kind": "TV",
            "score": 8.6,
            "year": "2023",
            "_aired_tuple": (2023, 4, 12),
        },
        {
            "id": 55791,
            "name": "Oshi no Ko 2nd Season",
            "russian": "Звёздное дитя 2",
            "franchise": "oshi_no_ko",
            "kind": "TV",
            "score": 8.7,
            "year": "2024",
            "_aired_tuple": (2024, 7, 3),
        },
    ]
    ranked = rank_search_results(items, "Звёздное дитя")
    assert [it["id"] for it in ranked] == [52034, 55791, 3834]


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


def test_ru_titles_cache_and_sequel_localization():
    from services.ru_titles_service import localize_anime_items_ru, save_ru_titles_batch

    save_ru_titles_batch(
        [{"id": 16498, "name": "Shingeki no Kyojin", "russian": "Атака титанов", "content_type": "anime"}],
        source="shikimori",
    )
    items = [
        {"id": 16498, "name": "Shingeki no Kyojin", "russian": "Attack on Titan", "content_type": "anime"},
        {"id": 38524, "name": "Shingeki no Kyojin Season 3 Part 2", "russian": "Attack on Titan Season 3 Part 2", "content_type": "anime"},
        {"id": 40028, "name": "Shingeki no Kyojin: The Final Season", "russian": "Attack on Titan Final Season", "content_type": "anime"},
    ]
    localized = localize_anime_items_ru(items, time_budget=0.0)
    assert localized[0]["russian"] == "Атака титанов"
    assert localized[1]["russian"] == "Атака титанов 3. Часть 2"
    assert localized[2]["russian"] == "Атака титанов: Финал"


def test_fallback_catalog_strict_exact_id_guarantees(monkeypatch):
    from services import fallback_catalog_service as fb

    # Records without positive idMal MUST be dropped (zero random/mismatched IDs)
    assert fb._parse_anilist_media_card({"idMal": None, "title": {"romaji": "NoMal"}}) is None
    assert fb._parse_anilist_media_card({"idMal": 0, "title": {"romaji": "ZeroMal"}}) is None
    card = fb._parse_anilist_media_card({
        "idMal": 16498,
        "title": {"romaji": "Shingeki no Kyojin", "english": "Attack on Titan"},
        "format": "TV",
        "status": "FINISHED",
        "averageScore": 85,
        "episodes": 25,
        "startDate": {"year": 2013},
        "coverImage": {"large": "https://s4.anilist.co/cover.jpg"},
        "genres": ["Action", "Drama"],
    })
    assert card is not None
    assert card["id"] == 16498
    assert card["genres"] == ["Экшен", "Драма"]
    assert card["score"] == 8.5

    # Mismatched idMal on single-entity anime fallback MUST be rejected
    monkeypatch.setattr(fb, "_anilist_post", lambda q, v, timeout=5.0: {"Media": {"idMal": 99999, "title": {"romaji": "Wrong"}}})
    monkeypatch.setattr(fb, "_jikan_get", lambda p, timeout=5.0: {"data": {"mal_id": 88888, "title": "AlsoWrong"}})
    assert fb.fetch_anime_details_fallback(16498) is None
    assert fb.fetch_character_details_fallback(12345) is None
    assert fb.fetch_person_details_fallback(54321) is None
