"""Unit tests for the Kotatsu manga-bridge integration and /api/manga_reader/* routes."""

from unittest.mock import patch

from services import manga_bridge


def test_source_and_url_validators():
    assert manga_bridge.is_valid_source_name("MANGALIB")
    assert manga_bridge.is_valid_source_name("REMANGA_RU")
    assert not manga_bridge.is_valid_source_name("")
    assert not manga_bridge.is_valid_source_name("../etc/passwd")
    assert not manga_bridge.is_valid_source_name("foo bar")

    assert manga_bridge.is_safe_manga_url("/manga/berserk")
    assert manga_bridge.is_safe_manga_url("https://mangadex.org/title/123")
    assert not manga_bridge.is_safe_manga_url("")
    assert not manga_bridge.is_safe_manga_url("http://127.0.0.1:8091/health")
    assert not manga_bridge.is_safe_manga_url("http://localhost/admin")
    assert not manga_bridge.is_safe_manga_url("file:///etc/passwd")
    assert not manga_bridge.is_safe_manga_url("//evil.com/x")


def test_manga_reader_status_route(client):
    with patch("services.manga_bridge.get_status", return_value={
        "available": True,
        "sources_count": 1350,
        "engine": "kotatsu-parsers-redo",
        "jar_exists": True,
    }):
        resp = client.get("/api/manga_reader/status")
        assert resp.status_code == 200
        data = resp.get_json()
        assert data["available"] is True
        assert data["sources_count"] == 1350


def test_manga_reader_sources_route(client):
    mock_sources = [
        {"name": "MANGALIB", "title": "MangaLib", "locale": "ru", "contentType": "MANGA", "nsfw": False},
        {"name": "MANGADEX", "title": "MangaDex", "locale": "", "contentType": "MANGA", "nsfw": False},
    ]
    with patch("services.manga_bridge.list_sources", return_value=mock_sources):
        resp = client.get("/api/manga_reader/sources?lang=ru")
        assert resp.status_code == 200
        data = resp.get_json()
        assert data["total"] == 2
        assert data["sources"][0]["name"] == "MANGALIB"


def test_manga_reader_search_validation_and_results(client):
    resp = client.get("/api/manga_reader/search?q=")
    assert resp.status_code == 200
    assert resp.get_json()["results"] == []

    resp_bad = client.get("/api/manga_reader/search?q=Berserk&source=../bad")
    assert resp_bad.status_code == 400

    mock_res = {
        "results": [
            {
                "id": 1,
                "title": "Берсерк",
                "url": "/berserk",
                "publicUrl": "https://example.org/berserk",
                "coverUrl": "",
                "source": "MANGALIB",
                "sourceTitle": "MangaLib",
                "locale": "ru",
            }
        ],
        "errors": [],
    }
    with patch("services.manga_bridge.search_manga", return_value=mock_res):
        resp_ok = client.get("/api/manga_reader/search?q=Берсерк&source=MANGALIB")
        assert resp_ok.status_code == 200
        assert len(resp_ok.get_json()["results"]) == 1


def test_manga_reader_chapters_and_pages_validation(client):
    assert client.get("/api/manga_reader/chapters").status_code == 400
    assert client.get("/api/manga_reader/chapters?source=BAD!&url=/x").status_code == 400
    assert client.get("/api/manga_reader/chapters?source=MANGALIB&url=http://127.0.0.1/x").status_code == 400

    assert client.get("/api/manga_reader/pages").status_code == 400
    assert client.get("/api/manga_reader/pages?source=MANGALIB&url=http://localhost/x").status_code == 400

    with patch("services.manga_bridge.get_chapters", return_value={"chapters": [{"id": 1, "name": "Глава 1", "number": 1.0, "volume": 1, "url": "/ch1"}]}):
        resp = client.get("/api/manga_reader/chapters?source=MANGALIB&url=/berserk")
        assert resp.status_code == 200
        assert len(resp.get_json()["chapters"]) == 1

    with patch("services.manga_bridge.get_pages", return_value={"pages": [{"index": 0, "url": "https://cdn.example.org/p1.jpg", "source": "MANGALIB"}]}):
        resp = client.get("/api/manga_reader/pages?source=MANGALIB&url=/ch1")
        assert resp.status_code == 200
        assert len(resp.get_json()["pages"]) == 1


def test_manga_reader_image_proxy(client):
    assert client.get("/api/manga_reader/image").status_code == 400
    assert client.get("/api/manga_reader/image?source=MANGALIB&url=http://127.0.0.1/a.jpg").status_code == 400

    with patch("services.manga_bridge.fetch_page_image", return_value=(b"\xff\xd8\xff", "image/jpeg")):
        resp = client.get("/api/manga_reader/image?source=MANGALIB&url=https://cdn.example.org/p1.jpg")
        assert resp.status_code == 200
        assert resp.mimetype == "image/jpeg"
        assert resp.data == b"\xff\xd8\xff"
