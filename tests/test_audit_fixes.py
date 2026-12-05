import json
import time
from unittest.mock import MagicMock, patch

import requests

import database
from errors import AppError


def test_tab_friends_cache_miss_parallel_fetch(client):
    """Ensure /api/tab/friends works on cold cache miss using ThreadPoolExecutor."""
    from routes.friends import _friends_mem_cache

    _friends_mem_cache.clear()
    with client.session_transaction() as sess:
        sess["user_id"] = 4242
        sess["access_token"] = "tok"

    def fake_fetch(url, headers, ttl=900):
        if url.endswith("/friends"):
            return [{"id": 1, "nickname": "FriendOne"}]
        if url.endswith("/clubs"):
            return [{"id": 10, "name": "ClubOne"}]
        return []

    with patch("routes.friends.fetch_cached_api", side_effect=fake_fetch):
        res = client.get("/api/tab/friends")
        assert res.status_code == 200
        data = res.get_json()
        assert len(data["friends"]) == 1
        assert data["friends"][0]["nickname"] == "FriendOne"
        assert len(data["clubs"]) == 1
        assert data["clubs"][0]["name"] == "ClubOne"


def test_users_search_supports_search_page_limit_and_last_online_at(client):
    """Verify /api/users/search accepts search/q, empty query, page/limit, and returns last_online_at."""
    mock_users = [
        {
            "id": 7,
            "nickname": "Kirito",
            "avatar": "/a.png",
            "last_online_at": "2026-10-01T12:00:00Z",
        }
    ]
    with patch("routes.search.fetch_cached_api", return_value=mock_users) as mock_fetch:
        res = client.get("/api/users/search?search=&page=2&limit=30")
        assert res.status_code == 200
        data = res.get_json()
        assert len(data) == 1
        assert data[0]["last_online_at"] == "2026-10-01T12:00:00Z"
        assert "last_online" not in data[0]
        called_url = mock_fetch.call_args[0][0]
        assert "page=2" in called_url
        assert "limit=30" in called_url


def test_manga_rest_fallback_empty_roles_russian(client):
    """Ensure REST fallback in /api/manga/<id> handles roles_russian: [] without IndexError."""
    from routes.manga import _manga_base_cache

    _manga_base_cache.clear()
    mock_manga = {
        "id": 9991,
        "name": "Test Manga",
        "russian": "Тест Манга",
        "kind": "manga",
        "status": "released",
        "image": {"original": "/m.jpg"},
        "genres": [],
        "publishers": [],
    }
    mock_roles = [
        {
            "roles_russian": [],
            "roles": ["Main"],
            "character": {"id": 5, "name": "Hero", "image": {"preview": "/c.jpg"}},
        }
    ]

    def fake_rest(url, headers, ttl=3600):
        if url.endswith("/roles"):
            return mock_roles
        if url.endswith("/related"):
            return []
        return mock_manga

    with patch("routes.manga.fetch_graphql", return_value=None), \
         patch("routes.manga.fetch_cached_api", side_effect=fake_rest):
        res = client.get("/api/manga/9991")
        assert res.status_code == 200
        data = res.get_json()
        assert data["characters"][0]["role"] == "Main"


def test_rate_delete_and_manga_payload_without_episodes(client):
    """Verify DELETE /api/rate works and POST /api/rate for Manga omits episodes."""
    with client.session_transaction() as sess:
        sess["user_id"] = 555
        sess["access_token"] = "tok"

    post_resp = MagicMock()
    post_resp.status_code = 201
    post_resp.json.return_value = {"id": 888, "status": "rewatching", "chapters": 12}

    with patch("routes.rates.requests.get") as mock_get, \
         patch("routes.rates.requests.post", return_value=post_resp) as mock_post:
        mock_get.return_value = MagicMock(status_code=200, json=lambda: [])
        res = client.post(
            "/api/rate",
            json={
                "target_id": 100,
                "target_type": "Manga",
                "status": "rereading",
                "chapters": 12,
                "volumes": 2,
                "score": 9,
            },
            headers={"X-Requested-With": "XMLHttpRequest"},
        )
        assert res.status_code == 200
        sent_payload = mock_post.call_args.kwargs["json"]["user_rate"]
        assert "episodes" not in sent_payload
        assert sent_payload["chapters"] == 12
        assert sent_payload["volumes"] == 2
        assert sent_payload["status"] == "rewatching"

    del_resp = MagicMock(status_code=204)
    with patch("routes.rates._verify_rate_ownership", return_value=True), \
         patch("routes.rates.requests.delete", return_value=del_resp):
        res = client.delete(
            "/api/rate/888",
            headers={"X-Requested-With": "XMLHttpRequest"},
        )
        assert res.status_code == 200
        assert res.get_json()["deleted_id"] == 888


def test_increment_rate_network_error_returns_502(client):
    """Verify increment_user_rate returns 502 instead of overwriting rate when lookup fails."""
    with client.session_transaction() as sess:
        sess["user_id"] = 555
        sess["access_token"] = "tok"

    with patch("routes.rates.requests.get", side_effect=requests.RequestException("timeout")):
        res = client.post(
            "/api/rate/increment",
            json={"target_id": 100, "target_type": "Anime", "total_count": 12},
            headers={"X-Requested-With": "XMLHttpRequest"},
        )
        assert res.status_code == 502


def test_app_error_in_unhandled_handler_preserves_status():
    """Verify AppError routed through @app.errorhandler(Exception) and HTTPException keep status codes."""
    from flask import Flask, abort
    from errors import register_error_handlers

    isolated = Flask(__name__)
    register_error_handlers(isolated)

    @isolated.route("/api/_test_app_error")
    def _boom():
        raise AppError("Bad request test", 422)

    @isolated.route("/api/_test_http_exc")
    def _http_exc():
        abort(413)

    # Trigger Exception handler path directly via error_handler_spec
    test_client = isolated.test_client()
    res = test_client.get("/api/_test_app_error")
    assert res.status_code == 422
    assert res.get_json()["error"] == "Bad request test"

    res_http = test_client.get("/api/_test_http_exc")
    assert res_http.status_code == 413

    with isolated.test_request_context("/api/_test_app_error"):
        exc_handler = isolated.error_handler_spec[None][None][Exception]
        resp, status = exc_handler(AppError("Via exception handler", 409))
        assert status == 409
        assert resp.get_json()["error"] == "Via exception handler"


def test_media_proxy_blocks_ssrf_redirect(client):
    """Verify /cache/img blocks HTTP redirects to non-allowlisted hosts."""
    redirect_resp = MagicMock()
    redirect_resp.status_code = 302
    redirect_resp.headers = {"Location": "http://169.254.169.254/latest/meta-data/"}

    mock_session = MagicMock()
    mock_session.get.return_value = redirect_resp

    with patch("routes.media._get_safe_media_session", return_value=mock_session):
        res = client.get("/cache/img?url=https://shikimori.io/test_redirect.jpg")
        assert res.status_code == 403
        assert res.get_json()["error"] == "Forbidden host"
        assert mock_session.get.call_args.kwargs.get("allow_redirects") is False


def test_oauth_callback_allows_reauthentication(client):
    """Verify /auth/callback updates session tokens even when user is already logged in."""
    from routes.auth import _pending_oauth_states, _oauth_lock

    with client.session_transaction() as sess:
        sess["user_id"] = 111
        sess["access_token"] = "old_token"

    state = "reauth_state_token_123"
    with _oauth_lock:
        _pending_oauth_states[state] = time.time()

    mock_token_resp = MagicMock(
        status_code=200,
        json=lambda: {
            "access_token": "new_token",
            "refresh_token": "new_refresh",
            "expires_in": 3600,
        },
    )
    mock_whoami_resp = MagicMock(status_code=200, json=lambda: {"id": 222})

    with patch("routes.auth.requests.post", return_value=mock_token_resp), \
         patch("routes.auth.requests.get", return_value=mock_whoami_resp):
        res = client.get(f"/auth/callback?code=fresh_code_999&state={state}")
        assert res.status_code == 302

    with client.session_transaction() as sess:
        assert sess["user_id"] == 222
        assert sess["access_token"] == "new_token"
        assert sess["refresh_token"] == "new_refresh"


def test_settings_validation_and_guest_continue_watching(client):
    """Verify authenticated settings enforce allowlist and guest continue_watching returns slim list."""
    # Guest continue_watching truncation
    items = [{"id": i, "title": f"Anime {i}", "episode": i} for i in range(1, 15)]
    res = client.post(
        "/api/continue_watching",
        json=items,
        headers={"X-Requested-With": "XMLHttpRequest"},
    )
    assert res.status_code == 200
    body = res.get_json()
    assert len(body["data"]) == 5

    # Authenticated user disallowed key must be rejected
    with client.session_transaction() as sess:
        sess["user_id"] = 777

    res2 = client.post(
        "/api/settings",
        json={"disallowed_key": "evil"},
        headers={"X-Requested-With": "XMLHttpRequest"},
    )
    assert res2.status_code == 400


def test_tiered_cache_does_not_promote_expired_sqlite_to_fresh_ram(app):
    """Verify expired SQLite entries are not stored in _mem_cache with fresh TTL."""
    from services.tiered_cache import TieredCache

    cache = TieredCache(name="test_expiry", memory_ttl=1800)
    key = "expired_row"
    conn = database.get_connection()
    conn.execute(
        "INSERT OR REPLACE INTO api_cache (url, data, expires_at) VALUES (?, ?, ?)",
        (key, json.dumps({"v": 1}), time.time() - 50),
    )
    conn.commit()
    conn.close()

    # With background_refresh=False, expired entry must trigger synchronous refresh
    fresh = cache.get_or_fetch(
        key, fetch_fn=lambda: {"v": 2}, ttl=300, background_refresh=False
    )
    assert fresh == {"v": 2}
    assert cache.get(key) == {"v": 2}


def test_favourites_error_does_not_poison_cache(client):
    """Verify non-200 favourites API response does not cache empty dict for 1 hour."""
    from routes.favourites import _favs_mem_cache

    _favs_mem_cache.clear()
    with client.session_transaction() as sess:
        sess["user_id"] = 321
        sess["access_token"] = "tok"

    bad_resp = MagicMock(status_code=503)
    with patch("routes.favourites.requests.get", return_value=bad_resp):
        res = client.get("/api/tab/favourites")
        assert res.status_code == 502
        assert "321" not in _favs_mem_cache
