"""Tests for Google OAuth 2.0 login and local SQLite-backed lists, favourites, history, profile, and settings."""

from urllib.parse import parse_qs, urlparse
from unittest.mock import MagicMock, patch


def test_google_login_unconfigured_returns_503(client, monkeypatch):
    monkeypatch.delenv("GOOGLE_CLIENT_ID", raising=False)
    monkeypatch.delenv("GOOGLE_CLIENT_SECRET", raising=False)

    res = client.get("/api/auth/google/login")
    assert res.status_code == 503


def test_google_oauth_flow_and_local_account_crud(client, monkeypatch):
    monkeypatch.setenv("GOOGLE_CLIENT_ID", "test-google-client-id")
    monkeypatch.setenv("GOOGLE_CLIENT_SECRET", "test-google-client-secret")
    monkeypatch.setenv("GOOGLE_REDIRECT_URI", "http://127.0.0.1:5000/auth/google/callback")

    # 1. Status reflects google_enabled=True
    status_res = client.get("/api/auth/status")
    assert status_res.status_code == 200
    status_data = status_res.get_json()
    assert status_data["google_enabled"] is True
    assert status_data["authenticated"] is False

    # 2. Initiate Google OAuth login -> redirects to accounts.google.com with state
    login_res = client.get("/api/auth/google/login")
    assert login_res.status_code == 302
    loc = login_res.headers["Location"]
    parsed = urlparse(loc)
    assert parsed.hostname == "accounts.google.com"
    state = parse_qs(parsed.query)["state"][0]
    assert len(state) >= 16

    # 3. Complete callback with mocked Google token & userinfo endpoints
    token_resp = MagicMock()
    token_resp.status_code = 200
    token_resp.json.return_value = {"access_token": "google-access-token-123"}

    userinfo_resp = MagicMock()
    userinfo_resp.status_code = 200
    userinfo_resp.json.return_value = {
        "sub": "google-sub-999111",
        "email": "musa.test@gmail.com",
        "name": "Musa Test",
        "picture": "https://lh3.googleusercontent.com/a/test-avatar",
    }

    with patch("routes.auth.requests.post", return_value=token_resp), \
         patch("routes.auth.requests.get", return_value=userinfo_resp):
        cb_res = client.get(f"/auth/google/callback?code=google-code-1&state={state}")
        assert cb_res.status_code == 302
        assert cb_res.headers["Location"].endswith("/")

    # 4. Auth status & /api/profile reflect Google session
    st2 = client.get("/api/auth/status").get_json()
    assert st2["authenticated"] is True
    assert st2["auth_provider"] == "google"
    assert st2["db_user_id"] > 0

    prof = client.get("/api/profile").get_json()
    assert prof["authenticated"] is True
    assert prof["auth_provider"] == "google"
    assert prof["nickname"] == "Musa Test"
    assert prof["email"] == "musa.test@gmail.com"
    assert prof["avatar"] == "https://lh3.googleusercontent.com/a/test-avatar"

    # 5. Save, increment, read, and delete local anime & manga rates
    save_res = client.post(
        "/api/rate",
        json={
            "target_id": 40748,
            "target_type": "Anime",
            "status": "watching",
            "episodes": 5,
            "score": 9,
            "text": "Топ тайтл",
        },
    )
    assert save_res.status_code == 200
    saved_rate = save_res.get_json()["rate"]
    assert saved_rate["status"] == "watching"
    assert saved_rate["episodes"] == 5
    assert saved_rate["score"] == 9

    inc_res = client.post(
        "/api/rate/increment",
        json={"target_id": 40748, "target_type": "Anime", "total_count": 24},
    )
    assert inc_res.status_code == 200
    assert inc_res.get_json()["rate"]["episodes"] == 6

    with patch("services.local_account_service.fetch_graphql", return_value={"animes": []}):
        rates_res = client.get("/api/tab/rates")
        assert rates_res.status_code == 200
        rates = rates_res.get_json()
        assert len(rates) == 1
        assert rates[0]["target_id"] == 40748
        assert rates[0]["episodes"] == 6
        assert rates[0]["score"] == 9

    # Stats in /api/profile reflect the saved rate
    prof2 = client.get("/api/profile").get_json()
    watching_bucket = next(
        s for s in prof2["stats"]["statuses"]["anime"] if s["name"] == "watching"
    )
    assert watching_bucket["size"] == 1

    # 6. History contains the logged changes
    with patch("routes.history.fetch_graphql", return_value={"animes": []}):
        hist_res = client.get("/api/tab/history")
        assert hist_res.status_code == 200
        hist = hist_res.get_json()
        assert len(hist) >= 2
        assert hist[0]["target"]["id"] == 40748

    # 7. Favourites toggle & read
    fav_add = client.post(
        "/api/favourites/toggle",
        json={
            "target_id": 40748,
            "target_type": "animes",
            "name": "Jujutsu Kaisen",
            "russian": "Магическая битва",
        },
    )
    assert fav_add.status_code == 200
    assert fav_add.get_json()["favourited"] is True

    favs = client.get("/api/tab/favourites").get_json()
    assert len(favs["animes"]) == 1
    assert favs["animes"][0]["id"] == 40748

    # 8. Friends returns unsupported_for_google cleanly
    friends_res = client.get("/api/tab/friends")
    assert friends_res.status_code == 200
    assert friends_res.get_json()["unsupported_for_google"] is True

    # 9. Settings & Continue Watching persist in SQLite for Google user
    set_res = client.post("/api/settings", json={"appearance": {"accent": "rose"}})
    assert set_res.status_code == 200
    get_set = client.get("/api/settings").get_json()
    assert get_set["appearance"]["accent"] == "rose"

    # 10. Delete local rate
    del_res = client.delete(
        f"/api/rate/{saved_rate['id']}",
        headers={"X-Requested-With": "XMLHttpRequest"},
    )
    assert del_res.status_code == 200
    with patch("services.local_account_service.fetch_graphql", return_value={"animes": []}):
        assert client.get("/api/tab/rates").get_json() == []
