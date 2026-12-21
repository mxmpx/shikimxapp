from unittest.mock import patch


def test_api_catalog_endpoint(client):
    """Test /api/catalog returns 200 and valid JSON with anime items."""
    mock_gql_data = {
        "animes": [
            {
                "id": 21,
                "name": "One Piece",
                "russian": "Ван-Пис",
                "score": 8.7,
                "kind": "tv",
                "status": "ongoing",
                "episodes": 1100,
                "episodesAired": 1090,
                "poster": {"mainUrl": "https://shikimori.one/posters/21.jpg"},
                "genres": [{"russian": "Приключения"}],
            }
        ]
    }
    with patch("routes.catalog.fetch_graphql", return_value=mock_gql_data):
        res = client.get("/api/catalog?page=1&limit=24")
        assert res.status_code == 200
        data = res.get_json()
        assert isinstance(data, (list, dict))
        if isinstance(data, dict):
            assert "animes" in data
            assert len(data["animes"]) == 1
            assert data["animes"][0]["id"] == 21
        else:
            assert len(data) == 1
            assert data[0]["id"] == 21


def test_api_calendar_endpoint(client):
    """Test /api/calendar returns 200 and schedule items."""
    mock_calendar_data = [
        {
            "next_episode_at": "2026-11-15T12:00:00Z",
            "duration": 24,
            "next_episode": 1091,
            "anime": {
                "id": 21,
                "name": "One Piece",
                "russian": "Ван-Пис",
                "image": {"original": "/test.jpg"},
                "kind": "tv",
                "score": "8.7"
            }
        }
    ]
    with patch("routes.calendar.fetch_cached_api", return_value=mock_calendar_data):
        res = client.get("/api/calendar")
        assert res.status_code == 200
        data = res.get_json()
        assert isinstance(data, list)
        assert len(data) >= 1
        assert data[0]["id"] == 21


def test_api_news_endpoint(client):
    """Test /api/news returns 200 and parsed topics."""
    mock_news_data = [
        {
            "id": 101,
            "topic_title": "Анонсирован новый аниме-сезон",
            "body": "Подробности читайте в источнике.",
            "created_at": "2026-11-15T10:00:00Z",
            "comments_count": 5,
            "forum": {"name": "news"}
        }
    ]
    with patch("routes.news.fetch_cached_api", return_value=mock_news_data):
        res = client.get("/api/news")
        assert res.status_code == 200
        data = res.get_json()
        assert isinstance(data, list)
        assert len(data) == 1
        assert data[0]["id"] == 101


def test_api_search_endpoint(client):
    """Test /api/search returns 200 and search results via GraphQL."""
    mock_search_data = {
        "animes": [
            {
                "id": 21,
                "name": "One Piece",
                "russian": "Ван-Пис",
                "kind": "tv",
                "score": "8.72",
                "status": "ongoing",
                "airedOn": {"year": 1999},
                "poster": {"mainUrl": "/21.jpg"},
                "genres": [{"name": "Action", "russian": "Экшен"}]
            }
        ],
        "mangas": []
    }
    with patch("routes.search.fetch_graphql", return_value=mock_search_data):
        res = client.get("/api/search?q=one")
        assert res.status_code == 200
        data = res.get_json()
        assert isinstance(data, list)
        assert len(data) == 1
        assert data[0]["id"] == 21
        assert data[0]["name"] == "One Piece"


def test_api_anime_community_members(client):
    """Test /api/anime/<id>/members returns 200 and real community avatars."""
    mock_rates = [{"user_id": 999, "status": "watching", "score": 10}]
    mock_users_gql = {
        "u999": [
            {
                "id": "999",
                "nickname": "ShikiMaster",
                "avatarUrl": "https://shikimori.one/system/users/x160/999.png"
            }
        ]
    }
    with patch("routes.anime.fetch_cached_api", return_value=mock_rates), \
         patch("routes.anime.fetch_graphql", return_value=mock_users_gql):
        res = client.get("/api/anime/21/members")
        assert res.status_code == 200
        data = res.get_json()
        assert "community_watchers" in data
        assert "favorites" in data
        assert "friends" in data
        assert len(data["community_watchers"]) == 1
        assert data["community_watchers"][0]["name"] == "ShikiMaster"
        assert data["community_watchers"][0]["avatar"] == "https://shikimori.one/system/users/x160/999.png"


def test_api_forum_topics_endpoint(client):
    """Test /api/forum/topics returns 200 and topics list."""
    mock_topics = [
        {
            "id": 500,
            "topic_title": "Обсуждение новинок осени",
            "body": "Текст топика",
            "created_at": "2026-11-15T09:00:00Z",
            "comments_count": 12,
            "forum": {"name": "animanga"}
        }
    ]
    with patch("routes.forum.fetch_cached_api", return_value=mock_topics):
        res = client.get("/api/forum/topics")
        assert res.status_code == 200
        data = res.get_json()
        assert isinstance(data, list)
        assert len(data) == 1
        assert data[0]["id"] == 500


def test_api_clubs_popular_endpoint(client):
    """Test /api/clubs/popular returns 200 and popular clubs."""
    mock_clubs = [
        {
            "id": 1,
            "name": "Клуб любителей сёнэнов",
            "members_count": 1500,
            "logo": {"original": "/logo.jpg"}
        }
    ]
    with patch("routes.forum.fetch_cached_api", return_value=mock_clubs):
        res = client.get("/api/clubs/popular")
        assert res.status_code == 200
        data = res.get_json()
        assert isinstance(data, list)
        assert len(data) == 1
        assert data[0]["id"] == 1


def test_api_tab_explore_endpoint(client):
    """Test /api/tab/explore returns 200 without deadlock."""
    mock_gql = {
        "on_screens": [
            {
                "id": 100,
                "name": "Test Ongoing",
                "russian": "Тестовый Онгоинг",
                "kind": "tv",
                "score": 8.0,
                "studios": [{"id": 1, "name": "Studio A"}],
                "poster": {"mainUrl": "https://shikimori.one/posters/100.jpg"}
            }
        ],
        "updates": []
    }
    with patch("routes.explore.fetch_graphql", return_value=mock_gql), \
         patch("routes.explore.fetch_cached_api", return_value=[]):
        res = client.get("/api/tab/explore")
        assert res.status_code == 200
        data = res.get_json()
        assert isinstance(data, dict)
        assert "on_screens" in data
        assert len(data["on_screens"]) == 1
        assert data["on_screens"][0]["id"] == 100


def test_anime_episodes_meta_endpoint(client):
    """Test /api/anime/<id>/episodes_meta parses MAL HTML titles, air dates, and filler/recap flags."""
    from unittest.mock import MagicMock
    import routes.anime as anime_routes

    anime_routes._episodes_meta_cache.clear()
    mock_resp = MagicMock()
    mock_resp.status_code = 200
    mock_resp.text = """
    <table>
      <tr class="episode-list-data">
        <td class="episode-number nowrap" data-raw="1">1</td>
        <td class="episode-title fs12"><a href="#" class="fl-l fw-b ">Departure x And x Friends</a></td>
        <td class="episode-aired nowrap">Oct 2, 2011</td>
      </tr>
      <tr class="episode-list-data">
        <td class="episode-number nowrap" data-raw="13">13</td>
        <td class="episode-title fs12"><span class="fl-r di-ib pr4 icon-episode-type-bg">Recap</span><a href="#" class="fl-l fw-b ">Letter x From x Gon</a></td>
        <td class="episode-aired nowrap">Dec 25, 2011</td>
      </tr>
      <tr class="episode-list-data">
        <td class="episode-number nowrap" data-raw="57">57</td>
        <td class="episode-title fs12"><span class="fl-r di-ib pr4 icon-episode-type-bg">Filler</span><a href="#" class="fl-l fw-b ">Robbed of Sleep</a></td>
        <td class="episode-aired nowrap">May 8, 2008</td>
      </tr>
    </table>
    """

    with patch("routes.anime.requests.get", return_value=mock_resp):
        res = client.get("/api/anime/9911062/episodes_meta")
        assert res.status_code == 200
        data = res.get_json()
        assert data["anime_id"] == 9911062
        assert data["filler_count"] == 1
        assert data["recap_count"] == 1
        assert data["episodes"]["1"]["title"] == "Departure x And x Friends"
        assert data["episodes"]["1"]["aired"] == "2011-10-02"
        assert data["episodes"]["13"]["recap"] is True
        assert data["episodes"]["57"]["filler"] is True
        assert data["episodes"]["57"]["aired"] == "2008-05-08"


def test_anime_themes_dataset_and_mal_fallback(client):
    """Test /api/anime/<id>/themes matches dataset by normalized title and falls back to MAL HTML."""
    from unittest.mock import MagicMock
    import services.op_ed_service as op_ed

    op_ed._themes_ram_cache.clear()
    fake_index = op_ed._build_dataset_index([
        {
            "anime": "Sousou no Frieren",
            "type": "opening",
            "theme_number": 1,
            "original_theme_text": '1: "Yuusha (勇者)" by YOASOBI (eps 1-16)',
            "video_id": "OIBODIPC_8Y",
            "duration": 204.0,
            "view_count": 179566380,
            "channel": "Ayase / YOASOBI",
        },
        {
            "anime": "Sousou no Frieren",
            "type": "ending",
            "theme_number": 1,
            "original_theme_text": '1: "Anytime Anywhere" by milet (eps 1-28)',
            "video_id": "r105CzDvoo0",
            "duration": 230.0,
            "view_count": 30000000,
            "channel": "milet",
        },
    ])

    with patch("services.op_ed_service._load_dataset_index", return_value=fake_index):
        res = client.get("/api/anime/9952991/themes?name=Sousou%20no%20Frieren")
        assert res.status_code == 200
        data = res.get_json()
        assert data["source"] == "dataset"
        assert len(data["openings"]) == 1
        assert data["openings"][0]["title"] == "Yuusha (勇者)"
        assert data["openings"][0]["artist"] == "YOASOBI"
        assert data["openings"][0]["episodes"] == "eps 1-16"
        assert data["openings"][0]["video_id"] == "OIBODIPC_8Y"
        assert len(data["endings"]) == 1

    # Now test MAL HTML fallback when not in dataset
    mock_mal = MagicMock()
    mock_mal.status_code = 200
    mock_mal.text = """
    <div class="theme-songs js-theme-songs opnening">
      <table><tr><td width="84%"><span class="theme-song-index">1:</span>&nbsp;"Test OP"<span class="theme-song-artist"> by Band A</span>&nbsp;<span class="theme-song-episode">(eps 1-12)</span></td></tr></table>
    </div>
    <div class="theme-songs js-theme-songs ending">
      <table><tr><td width="84%"><span class="theme-song-index">1:</span>&nbsp;"Test ED"<span class="theme-song-artist"> by Band B</span>&nbsp;<span class="theme-song-episode">(eps 1-12)</span></td></tr></table>
    </div>
    """
    with patch("services.op_ed_service._load_dataset_index", return_value={}), \
         patch("services.op_ed_service.requests.get", return_value=mock_mal):
        res = client.get("/api/anime/9952992/themes?name=Unknown%20Anime")
        assert res.status_code == 200
        data = res.get_json()
        assert data["source"] == "mal"
        assert data["openings"][0]["title"] == "Test OP"
        assert data["openings"][0]["artist"] == "Band A"
        assert data["endings"][0]["title"] == "Test ED"


def test_enrich_endpoints(client):
    """Test /api/anime/<id>/enrich, /skip_times, /sakuga, /episodes_rich, and /api/music/search."""
    from unittest.mock import MagicMock
    import services.anime_enrich_service as enrich_svc

    enrich_svc._enrich_ram.clear()
    enrich_svc._aniskip_ram.clear()
    enrich_svc._sakuga_ram.clear()

    # 1. WatchOrder HTMLParser test
    steps = enrich_svc._parse_watch_order_steps(
        '<p><a href="https://myanimelist.net/anime/48">.hack//Sign</a> -&gt; '
        '<a href="https://myanimelist.net/anime/299">.hack//Liminality</a></p>'
    )
    assert len(steps) == 2
    assert steps[0]["mal_id"] == 48
    assert steps[1]["mal_id"] == 299

    # 2. AniSkip endpoint
    skip_resp = MagicMock()
    skip_resp.status_code = 200
    skip_resp.json.return_value = {
        "found": True,
        "results": [
            {"skipType": "op", "interval": {"startTime": 85.0, "endTime": 175.0}},
            {"skipType": "ed", "interval": {"startTime": 1320.0, "endTime": 1410.0}},
        ],
    }
    with patch("services.anime_enrich_service.requests.get", return_value=skip_resp):
        res = client.get("/api/anime/9952991/skip_times/1")
        assert res.status_code == 200
        d = res.get_json()
        assert d["opening"] == {"start": 85.0, "stop": 175.0}
        assert d["ending"] == {"start": 1320.0, "stop": 1410.0}

    # 3. Sakugabooru SFW filter
    sakuga_resp = MagicMock()
    sakuga_resp.status_code = 200
    sakuga_resp.json.return_value = [
        {
            "id": 1001,
            "rating": "s",
            "file_ext": "mp4",
            "file_url": "https://www.sakugabooru.com/data/clip.mp4",
            "preview_url": "https://www.sakugabooru.com/data/preview/clip.jpg",
            "score": 120,
            "tags": "animated effects fighting",
        },
        {
            "id": 1002,
            "rating": "e",
            "file_ext": "mp4",
            "file_url": "https://www.sakugabooru.com/data/nsfw.mp4",
            "preview_url": "",
            "score": 50,
            "tags": "nsfw",
        },
    ]
    with patch("services.anime_enrich_service.requests.get", return_value=sakuga_resp):
        res = client.get("/api/anime/9952991/sakuga?name=Sousou%20no%20Frieren")
        assert res.status_code == 200
        d = res.get_json()
        assert len(d["clips"]) == 1
        assert d["clips"][0]["id"] == 1001

    # 4. Music artist search (AniSongDB)
    asdb_resp = MagicMock()
    asdb_resp.status_code = 200
    asdb_resp.json.return_value = [
        {
            "linked_ids": {"myanimelist": 52991},
            "animeENName": "Frieren",
            "songType": "Opening 1",
            "songName": "Yuusha",
            "songArtist": "YOASOBI",
            "songComposer": "Ayase",
            "animeVintage": "Fall 2023",
            "HQ": "test.webm",
            "audio": "test.mp3",
        }
    ]
    with patch("services.op_ed_service.requests.post", return_value=asdb_resp):
        res = client.get("/api/music/search?artist=YOASOBI")
        assert res.status_code == 200
        d = res.get_json()
        assert len(d["songs"]) == 1
        assert d["songs"][0]["title"] == "Yuusha"


def test_artwork_and_section_enrich_endpoints(client):
    """Test fast /api/anime/<id>/artwork and section-scoped /api/anime/<id>/enrich?section=..."""
    from unittest.mock import MagicMock
    import services.anime_enrich_service as enrich_svc

    enrich_svc._artwork_ram.clear()
    enrich_svc._section_ram.clear()
    enrich_svc._enrich_ram.clear()
    enrich_svc._anizip_ram.clear()

    anizip_resp = MagicMock()
    anizip_resp.status_code = 200
    anizip_resp.json.return_value = {
        "mappings": {"mal_id": 9952995},
        "images": [
            {"coverType": "clearlogo", "url": "https://artworks.thetvdb.com/logo.png"},
            {"coverType": "fanart", "url": "https://artworks.thetvdb.com/fanart.jpg"},
        ],
        "episodes": {},
    }
    anilist_art_resp = MagicMock()
    anilist_art_resp.status_code = 200
    anilist_art_resp.json.return_value = {
        "data": {
            "Media": {
                "bannerImage": "https://s4.anilist.co/file/anilistcdn/media/anime/banner/test.jpg",
                "coverImage": {"color": "#e4a15d"},
            }
        }
    }

    with patch("services.anime_enrich_service._http_session.get", return_value=anizip_resp), \
         patch("services.anime_enrich_service._http_session.post", return_value=anilist_art_resp):
        res = client.get("/api/anime/9952995/artwork")
        assert res.status_code == 200
        assert "s-maxage=86400" in (res.headers.get("Cache-Control") or "")
        from urllib.parse import parse_qs, urlparse

        data = res.get_json()
        assert data["clearlogo"].startswith("/cache/img?url=")
        clearlogo_inner = parse_qs(urlparse(data["clearlogo"]).query)["url"][0]
        assert urlparse(clearlogo_inner).hostname == "artworks.thetvdb.com"
        assert data["backdrop_image"].startswith("/cache/img?url=")
        backdrop_inner = parse_qs(urlparse(data["backdrop_image"]).query)["url"][0]
        assert urlparse(backdrop_inner).path.endswith("/fanart.jpg")
        assert data["banner_image"].startswith("/cache/img?url=")
        banner_inner = parse_qs(urlparse(data["banner_image"]).query)["url"][0]
        assert urlparse(banner_inner).hostname == "s4.anilist.co"

    anilist_tags_resp = MagicMock()
    anilist_tags_resp.status_code = 200
    anilist_tags_resp.json.return_value = {
        "data": {
            "Media": {
                "id": 154587,
                "source": "MANGA",
                "bannerImage": "",
                "coverImage": {"color": ""},
                "tags": [
                    {
                        "name": "Magic",
                        "description": "Magic theme",
                        "rank": 92,
                        "isMediaSpoiler": False,
                        "isGeneralSpoiler": False,
                        "category": "Theme-Fantasy",
                    }
                ],
            }
        }
    }
    with patch("services.anime_enrich_service._http_session.post", return_value=anilist_tags_resp):
        res = client.get("/api/anime/9952996/enrich?section=tropes")
        assert res.status_code == 200
        data = res.get_json()
        assert len(data["tags"]) == 1
        assert data["tags"][0]["name"] == "Magic"
        assert "watch_order" not in data


def test_poster_fallback_priority_and_disk_cache(client, tmp_path, monkeypatch):
    """Poster fallback walks prioritized sources (AniList -> Ani.zip -> Kitsu -> Jikan) and caches to disk."""
    from routes import media as media_mod

    monkeypatch.setenv("IMG_CACHE_DIR", str(tmp_path))
    media_mod._fallback_poster_cache.clear()
    fake_jpeg = b"\xff\xd8\xff\xe0" + b"\x00" * 32

    class _FakeResp:
        status_code = 200
        headers = {"Content-Type": "image/jpeg"}

        def __enter__(self):
            return self

        def __exit__(self, *args):
            return False

        def iter_content(self, chunk_size=65536):
            yield fake_jpeg

    class _FakeSession:
        def get(self, *args, **kwargs):
            return _FakeResp()

        def close(self):
            pass

    kitsu_url = "https://media.kitsu.app/anime/poster_images/9911/large.jpg"
    with patch("routes.media._fetch_anilist_cover", return_value=None) as m_al, \
         patch("routes.media._fetch_anizip_poster", return_value=None) as m_az, \
         patch("routes.media._fetch_kitsu_cover", return_value=kitsu_url) as m_kitsu, \
         patch("routes.media._fetch_jikan_cover", return_value="https://cdn.myanimelist.net/images/anime/1/1.jpg") as m_jikan, \
         patch("routes.media._get_safe_media_session", return_value=_FakeSession()), \
         patch("routes.media._media_sqlite_get", return_value=None), \
         patch("routes.media._media_sqlite_set"):
        res1 = client.get("/api/poster_fallback/anime/991122")
        assert res1.status_code == 200
        assert res1.data == fake_jpeg
        assert "immutable" in (res1.headers.get("Cache-Control") or "")
        assert m_al.called and m_az.called and m_kitsu.called
        assert not m_jikan.called

        # Second request must hit the local disk cache without calling any external providers
        m_al.reset_mock()
        m_kitsu.reset_mock()
        res2 = client.get("/api/poster_fallback/anime/991122")
        assert res2.status_code == 200
        assert res2.data == fake_jpeg
        assert not m_al.called
        assert not m_kitsu.called


def test_anime_screenshots_fallback_endpoint(client):
    """GET /api/anime/<id>/screenshots_fallback returns prioritized, /cache/img-proxied stills."""
    from routes import media as media_mod

    media_mod._fallback_screenshots_cache.clear()
    fake_anizip = {
        "anime_id": 991133,
        "episodes": {
            "1": {"image": "https://artworks.thetvdb.com/banners/episodes/ep1.jpg"},
            "2": {"image": "https://artworks.thetvdb.com/banners/episodes/ep2.jpg"},
            "3": {"image": "https://artworks.thetvdb.com/banners/episodes/ep3.jpg"},
            "4": {"image": "https://artworks.thetvdb.com/banners/episodes/ep4.jpg"},
            "5": {"image": "https://artworks.thetvdb.com/banners/episodes/ep5.jpg"},
            "6": {"image": "https://artworks.thetvdb.com/banners/episodes/ep6.jpg"},
        },
        "fanart": "https://artworks.thetvdb.com/banners/fanart/bg.jpg",
        "banner": "",
    }
    with patch("services.anime_enrich_service.get_anizip_data", return_value=fake_anizip), \
         patch("routes.media._media_sqlite_get", return_value=None), \
         patch("routes.media._media_sqlite_set"):
        res = client.get("/api/anime/991133/screenshots_fallback?limit=6")
        assert res.status_code == 200
        data = res.get_json()
        assert data["sources"] == ["anizip"]
        assert len(data["screenshots"]) == 6
        assert all(u.startswith("/cache/img?url=") for u in data["screenshots"])




