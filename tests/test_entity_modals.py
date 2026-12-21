from unittest.mock import patch


def test_character_details_endpoint(client):
    mock_char = {
        "id": 42,
        "name": "Guts",
        "russian": "Гатс",
        "japanese": "ガッツ",
        "altname": "Black Swordsman",
        "synonyms": ["Чёрный Мечник"],
        "image": {"original": "/system/characters/original/42.jpg"},
        "description_html": "<p>Главный герой <b>Берсерка</b>.</p>",
        "url": "/characters/42-guts",
        "animes": [{"id": 33, "name": "Berserk", "russian": "Берсерк", "role": "Main", "kind": "tv", "score": "8.6"}],
        "mangas": [{"id": 2, "name": "Berserk", "russian": "Берсерк", "role": "Main", "kind": "manga", "score": "9.47"}],
        "seyu": [{"id": 100, "name": "Nobutoshi Canna", "russian": "Нобутоси Канна", "url": "/people/100"}],
    }
    with patch("routes.anime.fetch_cached_api", return_value=mock_char):
        resp = client.get("/api/character/42")
        assert resp.status_code == 200
        body = resp.get_json()
        assert body["id"] == 42
        assert body["russian"] == "Гатс"
        assert body["altname"] == "Black Swordsman"
        assert len(body["seyu"]) == 1
        assert body["seyu"][0]["id"] == 100
        assert len(body["animes"]) == 1
        assert len(body["mangas"]) == 1


def test_person_details_endpoint(client):
    mock_person = {
        "id": 100,
        "name": "Nobutoshi Canna",
        "russian": "Нобутоси Канна",
        "japanese": "神奈 延年",
        "job_title": "Сэйю",
        "birth_on": {"year": 1968, "month": 6, "day": 10},
        "deceased_on": None,
        "website": "javascript:alert(1)",
        "image": {"original": "/system/people/original/100.jpg"},
        "url": "/people/100-nobutoshi-canna",
        "groupped_roles": [["Сэйю", 95]],
        "roles": [
            {
                "characters": [{"id": 42, "name": "Guts", "russian": "Гатс"}],
                "animes": [{"id": 33, "name": "Berserk", "russian": "Берсерк", "kind": "tv", "score": "8.6"}],
            }
        ],
        "works": [
            {
                "anime": {"id": 33, "name": "Berserk", "russian": "Берсерк", "kind": "tv", "score": "8.6"},
                "manga": None,
                "role": "Voice Actor",
            }
        ],
    }
    with patch("routes.anime.fetch_cached_api", return_value=mock_person):
        resp = client.get("/api/person/100")
        assert resp.status_code == 200
        body = resp.get_json()
        assert body["id"] == 100
        assert body["russian"] == "Нобутоси Канна"
        assert body["birth_on"] == "10.06.1968"
        assert body["website"] == ""  # unsafe scheme rejected
        assert body["grouped_roles"] == [{"role": "Сэйю", "count": 95}]
        assert len(body["roles"]) == 1
        assert body["roles"][0]["characters"][0]["id"] == 42
        assert len(body["works"]) == 1
        assert body["works"][0]["media_type"] == "anime"


def test_person_details_unavailable_returns_502(client):
    with patch("routes.anime.fetch_cached_api", return_value=None):
        resp = client.get("/api/person/999999")
        assert resp.status_code == 502


def test_user_info_and_sub_endpoints(client):
    mock_user = {
        "id": 77,
        "nickname": "ShikiFan",
        "name": "Shiki Fan",
        "image": {"x160": "/system/users/x160/77.png"},
        "last_online_at": "2026-12-13T10:00:00+03:00",
        "last_online": "сейчас на сайте",
        "sex": "male",
        "full_years": 24,
        "website": "https://example.com",
        "common_info": ["муж", "24 года"],
        "about": "Люблю аниме",
        "about_html": "<p>Люблю аниме</p>",
        "stats": {
            "statuses": {
                "anime": [{"name": "completed", "size": 50}, {"name": "watching", "size": 5}],
                "manga": [{"name": "completed", "size": 12}],
            }
        },
    }
    with patch("routes.friends.fetch_cached_api", return_value=mock_user):
        resp = client.get("/api/user_info/77")
        assert resp.status_code == 200
        body = resp.get_json()
        assert body["nickname"] == "ShikiFan"
        assert body["total_anime"] == 55
        assert body["total_manga"] == 12
        assert body["about_html"] == "<p>Люблю аниме</p>"

    mock_favs = {
        "animes": [{"id": 33, "name": "Berserk", "russian": "Берсерк"}],
        "mangas": [],
        "characters": [{"id": 42, "name": "Guts", "russian": "Гатс"}],
        "seyu": [{"id": 100, "name": "Nobutoshi Canna", "russian": "Нобутоси Канна"}],
    }
    with patch("routes.friends.fetch_cached_api", return_value=mock_favs):
        resp = client.get("/api/user_info/77/favourites")
        assert resp.status_code == 200
        body = resp.get_json()
        assert len(body["animes"]) == 1
        assert len(body["characters"]) == 1
        assert len(body["people"]) == 1

    mock_rates = [
        {
            "id": 900,
            "status": "completed",
            "score": 9,
            "episodes": 25,
            "anime": {"id": 33, "name": "Berserk", "russian": "Берсерк", "kind": "tv", "episodes": 25},
        }
    ]
    with patch("routes.friends.fetch_cached_api", return_value=mock_rates):
        resp = client.get("/api/user_info/77/rates?type=anime&status=completed")
        assert resp.status_code == 200
        body = resp.get_json()
        assert len(body) == 1
        assert body[0]["target_id"] == 33
        assert body[0]["score"] == 9


def test_club_details_and_content_endpoints(client):
    mock_club = {
        "id": 55,
        "name": "Berserk Club",
        "logo": {"original": "/system/clubs/main/55.jpg"},
        "join_policy": "free",
        "is_censored": False,
        "members": [{"id": 77, "nickname": "ShikiFan"}],
        "description_html": "<p>Клуб фанатов</p>",
    }
    with patch("routes.anime.fetch_cached_api", return_value=mock_club):
        resp = client.get("/api/club/55")
        assert resp.status_code == 200
        body = resp.get_json()
        assert body["name"] == "Berserk Club"
        assert body["members_count"] == 1
        assert body["members"][0]["id"] == 77

    with patch(
        "routes.anime.fetch_cached_api",
        side_effect=[
            [{"id": 33, "name": "Berserk", "russian": "Берсерк", "kind": "tv", "score": "8.6"}],
            [],
            [{"id": 42, "name": "Guts", "russian": "Гатс"}],
        ],
    ):
        resp = client.get("/api/club/55/content")
        assert resp.status_code == 200
        body = resp.get_json()
        assert len(body["animes"]) == 1
        assert len(body["characters"]) == 1


def test_topic_details_and_comments_endpoints(client):
    mock_topic = {
        "id": 5001,
        "topic_title": "Обзор сезона",
        "html_body": "<p>Отличный сезон!</p>",
        "created_at": "2026-12-13T12:00:00+03:00",
        "comments_count": 1,
        "type": "Topic",
        "forum": {"name": "Статьи", "permalink": "articles"},
        "user": {"id": 77, "nickname": "ShikiFan"},
        "linked_type": "Anime",
        "linked": {"id": 33, "name": "Berserk", "russian": "Берсерк", "kind": "tv", "score": "8.6"},
    }
    with patch("routes.forum.fetch_cached_api", return_value=mock_topic):
        resp = client.get("/api/topic/5001")
        assert resp.status_code == 200
        body = resp.get_json()
        assert body["title"] == "Обзор сезона"
        assert body["forum_name"] == "Статьи"
        assert body["user"]["id"] == 77
        assert body["linked"]["id"] == 33
        assert body["linked"]["media_type"] == "anime"

    mock_comments = [
        {
            "id": 9001,
            "html_body": "<p>Согласен!</p>",
            "created_at": "2026-12-13T13:00:00+03:00",
            "is_offtopic": False,
            "user": {"id": 88, "nickname": "ReaderOne"},
        }
    ]
    with patch("routes.forum.fetch_cached_api", return_value=mock_comments):
        resp = client.get("/api/topic/5001/comments?page=1&limit=20")
        assert resp.status_code == 200
        body = resp.get_json()
        assert len(body) == 1
        assert body[0]["user"]["nickname"] == "ReaderOne"


def test_topic_details_unavailable_returns_502(client):
    with patch("routes.forum.fetch_cached_api", return_value=None):
        resp = client.get("/api/topic/999999")
        assert resp.status_code == 502


def test_topic_auto_discussion_localizes_title_and_loads_stats(client):
    mock_topic = {
        "id": 587518,
        "topic_title": "Steel Ball Run: JoJo no Kimyou na Bouken",
        "html_body": "<p>Топик обсуждения аниме.</p>",
        "created_at": "2026-12-13T12:00:00+03:00",
        "comments_count": 200,
        "type": "Topics::EntryTopics::AnimeTopic",
        "forum": {"name": "Аниме и манга", "permalink": "animanga"},
        "user": {"id": 15, "nickname": "Минацу-тян"},
        "linked_type": "Anime",
        "linked": {
            "id": 61469,
            "name": "Steel Ball Run: JoJo no Kimyou na Bouken",
            "russian": "Невероятное приключение ДжоДжо: Гонка «Стальной шар»",
            "kind": "ona",
            "status": "ongoing",
            "score": "9.0",
        },
    }
    mock_anime_extra = {
        "id": 61469,
        "rates_scores_stats": [{"name": 10, "value": 5000}, {"name": 9, "value": 3000}],
        "rates_statuses_stats": [{"name": "Смотрю", "value": 12000}],
    }
    def fake_fetch(url, *args, **kwargs):
        if "/api/topics/587518" in url:
            return mock_topic
        if "/api/animes/61469" in url:
            return mock_anime_extra
        return []

    with patch("routes.forum.fetch_cached_api", side_effect=fake_fetch):
        resp = client.get("/api/topic/587518")
        assert resp.status_code == 200
        body = resp.get_json()
        assert body["title"] == "Невероятное приключение ДжоДжо: Гонка «Стальной шар»"
        assert body["original_title"] == "Steel Ball Run: JoJo no Kimyou na Bouken"
        assert len(body["linked"]["scores_stats"]) == 2
        assert body["linked"]["statuses_stats"][0]["name"] == "Смотрю"


def test_fix_image_url_handles_protocol_relative():
    from services.poster_resolver import fix_image_url
    assert fix_image_url("//64.media.tumblr.com/abc.jpg") == "https://64.media.tumblr.com/abc.jpg"
    assert fix_image_url("/system/animes/original/1.jpg", high_res=True) == "https://shikimori.io/system/animes/original/1.jpg"
    assert fix_image_url("https://sun9-68.userapi.com/img.jpg?a=1&amp;b=2") == "https://sun9-68.userapi.com/img.jpg?a=1&b=2"
    assert fix_image_url("https://shikimori.io/assets/globals/missing_x48.png") == ""
    assert fix_image_url("/assets/globals/missing_x160.png") == ""


def test_anime_tooltip_endpoint(client):
    mock_gql = {
        "animes": [
            {
                "id": "61987",
                "name": "Kusuriya no Hitorigoto 3",
                "russian": "Монолог фармацевта 3",
                "score": 8.3,
                "kind": "tv",
                "status": "ongoing",
                "rating": "pg_13",
                "episodes": 12,
                "episodesAired": 11,
                "airedOn": {"year": 2026},
                "description": "История про [character=1]Маомао[/character].",
                "studios": [{"name": "OLM"}],
                "genres": [
                    {"russian": "Драма", "name": "Drama", "kind": "genre"},
                    {"russian": "Медицина", "name": "Medical", "kind": "theme"},
                ],
            }
        ]
    }
    with patch("routes.anime.fetch_graphql", return_value=mock_gql), \
         patch("routes.anime.fetch_user_rate", return_value=None):
        resp = client.get("/api/anime/61987/tooltip")
        assert resp.status_code == 200
        body = resp.get_json()
        assert body["title"] == "Монолог фармацевта 3"
        assert body["description"] == "История про Маомао."
        assert body["rating"] == "PG-13"
        assert body["studios"] == ["OLM"]
        assert body["genres"] == ["Драма"]
        assert body["themes"] == ["Медицина"]


def test_poster_fallback_supports_character_and_person():
    from routes.media import _resolve_fallback_poster_url, _fallback_poster_cache

    _fallback_poster_cache.clear()
    mock_jikan_resp = type("Resp", (), {
        "status_code": 200,
        "json": lambda self: {
            "data": {"images": {"webp": {"image_url": "https://cdn.myanimelist.net/images/characters/1/42.webp"}}}
        },
    })()
    with patch("routes.media._meta_session.get", return_value=mock_jikan_resp), \
         patch("routes.media._media_sqlite_get", return_value=None), \
         patch("routes.media._media_sqlite_set"):
        url = _resolve_fallback_poster_url("character", 42)
        assert url == "https://cdn.myanimelist.net/images/characters/1/42.webp"

    _fallback_poster_cache.clear()
    mock_person_resp = type("Resp", (), {
        "status_code": 200,
        "json": lambda self: {
            "data": {"images": {"jpg": {"image_url": "https://cdn.myanimelist.net/images/voiceactors/1/100.jpg"}}}
        },
    })()
    with patch("routes.media._meta_session.get", return_value=mock_person_resp), \
         patch("routes.media._media_sqlite_get", return_value=None), \
         patch("routes.media._media_sqlite_set"):
        url = _resolve_fallback_poster_url("person", 100)
        assert url == "https://cdn.myanimelist.net/images/voiceactors/1/100.jpg"
