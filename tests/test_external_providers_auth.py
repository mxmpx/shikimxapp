"""Tests for AniList & MyAnimeList (MAL) OAuth 2.0 + 2-way list sync."""

from urllib.parse import parse_qs, urlparse
import uuid
import pytest
from app import app
from database import init_db
from services.external_providers_service import invalidate_external_rates_cache


class _FakeResponse:
    def __init__(self, status_code=200, payload=None, text=""):
        self.status_code = status_code
        self._payload = payload if payload is not None else {}
        self.text = text

    def json(self):
        return self._payload


@pytest.fixture()
def client(monkeypatch):
    app.config["TESTING"] = True
    init_db()
    monkeypatch.setenv("ANILIST_CLIENT_ID", "61987")
    monkeypatch.setenv("ANILIST_CLIENT_SECRET", "test_al_secret")
    monkeypatch.setenv("ANILIST_REDIRECT_URI", "https://shikimxapp.online/auth/anilist/callback")
    monkeypatch.setenv("MAL_CLIENT_ID", "test_mal_client")
    monkeypatch.setenv("MAL_CLIENT_SECRET", "test_mal_secret")
    monkeypatch.setenv("MAL_REDIRECT_URI", "https://shikimxapp.online/auth/mal/callback")
    with app.test_client() as c:
        yield c


def test_auth_status_reports_anilist_and_mal(client):
    res = client.get("/api/auth/status")
    assert res.status_code == 200
    data = res.get_json()
    assert data["anilist_enabled"] is True
    assert data["mal_enabled"] is True


def test_anilist_oauth_and_rates_flow(client, monkeypatch):
    # 1. Start AniList login
    login_res = client.get("/login/anilist")
    assert login_res.status_code == 302
    loc = login_res.headers["Location"]
    parsed = urlparse(loc)
    assert parsed.hostname == "anilist.co"
    qs = parse_qs(parsed.query)
    state = qs["state"][0]
    assert qs["client_id"][0] == "61987"
    assert qs["response_type"][0] == "code"

    # 2. Callback with mocked AniList token + Viewer + MediaListCollection + Save/Delete
    def fake_post(url, *args, **kwargs):
        if "anilist.co/api/v2/oauth/token" in url:
            return _FakeResponse(200, {"access_token": "al_tok_123", "expires_in": 31536000})
        if "graphql.anilist.co" in url:
            q = (kwargs.get("json") or {}).get("query", "")
            if "Viewer" in q and "favourites" not in q:
                return _FakeResponse(
                    200,
                    {"data": {"Viewer": {"id": 99001, "name": "ALUser", "avatar": {"large": "https://img/al.png"}}}},
                )
            if "MediaListCollection" in q:
                al_type = ((kwargs.get("json") or {}).get("variables") or {}).get("type")
                if al_type == "ANIME":
                    return _FakeResponse(
                        200,
                        {
                            "data": {
                                "MediaListCollection": {
                                    "lists": [
                                        {
                                            "entries": [
                                                {
                                                    "id": 7001,
                                                    "status": "CURRENT",
                                                    "score": 9,
                                                    "progress": 5,
                                                    "progressVolumes": 0,
                                                    "repeat": 0,
                                                    "notes": "Great!",
                                                    "createdAt": 1700000000,
                                                    "updatedAt": 1700001000,
                                                    "media": {
                                                        "id": 16498,
                                                        "idMal": 16498,
                                                        "format": "TV",
                                                        "status": "FINISHED",
                                                        "episodes": 25,
                                                        "duration": 24,
                                                        "averageScore": 84,
                                                        "title": {"romaji": "Shingeki no Kyojin"},
                                                        "coverImage": {"large": "https://img/aot.jpg"},
                                                        "genres": ["Action"],
                                                        "studios": {"nodes": [{"name": "Wit Studio"}]},
                                                    },
                                                }
                                            ]
                                        }
                                    ]
                                }
                            }
                        },
                    )
                return _FakeResponse(200, {"data": {"MediaListCollection": {"lists": []}}})
            if "ResolveMedia" in q:
                return _FakeResponse(200, {"data": {"Media": {"id": 16498}}})
            if "SaveMediaListEntry" in q:
                return _FakeResponse(200, {"data": {"SaveMediaListEntry": {"id": 7001}}})
            if "DeleteMediaListEntry" in q:
                return _FakeResponse(200, {"data": {"DeleteMediaListEntry": {"deleted": True}}})
        return _FakeResponse(404, {})

    monkeypatch.setattr("routes.auth.requests.post", fake_post)
    monkeypatch.setattr("services.external_providers_service.requests.post", fake_post)
    monkeypatch.setattr(
        "services.external_providers_service._fetch_targets_metadata",
        lambda a, m: ({}, {}),
    )

    cb_res = client.get(f"/auth/anilist/callback?code=al_code_{uuid.uuid4().hex[:8]}&state={state}")
    assert cb_res.status_code == 302
    assert cb_res.headers["Location"].endswith("/")

    # 3. Profile
    prof = client.get("/api/profile").get_json()
    assert prof["authenticated"] is True
    assert prof["auth_provider"] == "anilist"
    assert prof["nickname"] == "ALUser"

    # 4. Rates GET
    rates = client.get("/api/tab/rates").get_json()
    assert len(rates) == 1
    assert rates[0]["target_id"] == 16498
    assert rates[0]["status"] == "watching"
    assert rates[0]["episodes"] == 5

    # 5. Rates POST (upsert)
    save_res = client.post(
        "/api/rate",
        json={"target_id": 16498, "target_type": "Anime", "status": "completed", "score": 10, "episodes": 25},
    )
    assert save_res.status_code == 200
    assert save_res.get_json()["success"] is True

    # 6. Rates DELETE
    del_res = client.delete("/api/rate/7001", json={"target_id": 16498, "target_type": "Anime"})
    assert del_res.status_code == 200
    assert del_res.get_json()["success"] is True

    # 7. Friends unsupported message
    fr = client.get("/api/tab/friends").get_json()
    assert fr["unsupported_for_provider"] == "anilist"


def test_mal_oauth_pkce_and_rates_flow(client, monkeypatch):
    # 1. Start MAL login
    login_res = client.get("/login/mal")
    assert login_res.status_code == 302
    loc = login_res.headers["Location"]
    parsed = urlparse(loc)
    assert parsed.hostname == "myanimelist.net"
    qs = parse_qs(parsed.query)
    state = qs["state"][0]
    assert qs["code_challenge_method"][0] == "plain"
    assert len(qs["code_challenge"][0]) >= 43

    def fake_post(url, *args, **kwargs):
        if "myanimelist.net/v1/oauth2/token" in url:
            data = kwargs.get("data") or {}
            assert data.get("code_verifier") == qs["code_challenge"][0]
            return _FakeResponse(
                200,
                {
                    "access_token": "mal_tok_123",
                    "refresh_token": "mal_ref_456",
                    "expires_in": 2592000,
                },
            )
        return _FakeResponse(404, {})

    def fake_get(url, *args, **kwargs):
        if "api.myanimelist.net/v2/users/@me/animelist" in url:
            return _FakeResponse(
                200,
                {
                    "data": [
                        {
                            "node": {
                                "id": 5114,
                                "title": "Fullmetal Alchemist: Brotherhood",
                                "media_type": "tv",
                                "num_episodes": 64,
                                "mean": 9.1,
                                "main_picture": {"large": "https://img/fmab.jpg"},
                            },
                            "list_status": {
                                "status": "completed",
                                "score": 10,
                                "num_episodes_watched": 64,
                                "is_rewatching": False,
                                "updated_at": "2026-12-20T10:00:00Z",
                            },
                        }
                    ]
                },
            )
        if "api.myanimelist.net/v2/users/@me/mangalist" in url:
            return _FakeResponse(200, {"data": []})
        if "api.myanimelist.net/v2/users/@me" in url:
            return _FakeResponse(200, {"id": 88002, "name": "MALUser", "picture": "https://img/mal.png"})
        return _FakeResponse(404, {})

    def fake_put(url, *args, **kwargs):
        assert "/anime/5114/my_list_status" in url
        return _FakeResponse(200, {"status": "completed", "score": 10})

    def fake_delete(url, *args, **kwargs):
        assert "/anime/5114/my_list_status" in url
        return _FakeResponse(200, {})

    monkeypatch.setattr("routes.auth.requests.post", fake_post)
    monkeypatch.setattr("routes.auth.requests.get", fake_get)
    monkeypatch.setattr("services.external_providers_service.requests.get", fake_get)
    monkeypatch.setattr("services.external_providers_service.requests.put", fake_put)
    monkeypatch.setattr("services.external_providers_service.requests.delete", fake_delete)
    monkeypatch.setattr(
        "services.external_providers_service._fetch_targets_metadata",
        lambda a, m: ({}, {}),
    )

    cb_res = client.get(f"/auth/mal/callback?code=mal_code_{uuid.uuid4().hex[:8]}&state={state}")
    assert cb_res.status_code == 302
    assert cb_res.headers["Location"].endswith("/")

    prof = client.get("/api/profile").get_json()
    assert prof["authenticated"] is True
    assert prof["auth_provider"] == "mal"
    assert prof["nickname"] == "MALUser"

    rates = client.get("/api/tab/rates").get_json()
    assert len(rates) == 1
    assert rates[0]["target_id"] == 5114
    assert rates[0]["score"] == 10

    save_res = client.post(
        "/api/rate",
        json={"target_id": 5114, "target_type": "Anime", "status": "completed", "score": 10, "episodes": 64},
    )
    assert save_res.status_code == 200

    del_res = client.delete("/api/rate/5114", json={"target_id": 5114, "target_type": "Anime"})
    assert del_res.status_code == 200

    fr = client.get("/api/tab/friends").get_json()
    assert fr["unsupported_for_provider"] == "mal"

    invalidate_external_rates_cache("mal", prof["id"])
