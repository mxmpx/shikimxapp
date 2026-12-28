import time
from unittest.mock import MagicMock, patch

import pytest

from app import app
from services.mobile_auth_service import is_allowed_mobile_redirect


@pytest.fixture
def client():
    app.config["TESTING"] = True
    with app.test_client() as c:
        yield c


def test_mobile_redirect_validation():
    assert is_allowed_mobile_redirect("shikimx://auth/callback") is True
    assert is_allowed_mobile_redirect("shikimxapp://callback") is True
    assert is_allowed_mobile_redirect("http://127.0.0.1:43210/callback") is True
    assert is_allowed_mobile_redirect("http://localhost:8765/auth") is True
    assert is_allowed_mobile_redirect("https://evil.example.com/steal") is False
    assert is_allowed_mobile_redirect("javascript:alert(1)") is False
    assert is_allowed_mobile_redirect("http://127.0.0.1:80/low-port") is False


def test_mobile_google_id_token_and_bearer_api_access(client, monkeypatch):
    monkeypatch.setenv("GOOGLE_CLIENT_ID", "mob-client-id")
    monkeypatch.setenv("GOOGLE_CLIENT_SECRET", "mob-secret")

    mock_resp = MagicMock()
    mock_resp.status_code = 200
    mock_resp.json.return_value = {
        "aud": "mob-client-id",
        "iss": "https://accounts.google.com",
        "exp": str(int(time.time()) + 3600),
        "sub": "mobile-google-user-999",
        "email": "mobile@example.com",
        "name": "Android User",
        "picture": "https://lh3.googleusercontent.com/a/mob",
    }

    with patch("routes.auth.requests.get", return_value=mock_resp):
        res = client.post(
            "/api/mobile/auth/google",
            json={"id_token": "header.payload.signature_mobile_token", "device_name": "Pixel 9"},
        )
    assert res.status_code == 200
    data = res.get_json()
    token = data["token"]
    assert token.startswith("smx_")
    assert data["token_type"] == "Bearer"
    assert data["auth_provider"] == "google"

    # Use Bearer token WITHOUT cookies or CSRF headers on protected APIs
    with app.test_client() as stateless_client:
        headers = {"Authorization": f"Bearer {token}"}
        me = stateless_client.get("/api/mobile/auth/me", headers=headers)
        assert me.status_code == 200
        assert me.get_json()["user"]["name"] == "Android User"

        # Save a rate via existing /api/rate endpoint using Bearer token!
        rate_res = stateless_client.post(
            "/api/rate",
            json={"target_id": 1535, "target_type": "Anime", "status": "watching", "episodes": 4, "score": 9},
            headers=headers,
        )
        assert rate_res.status_code == 200

        # Logout revokes Bearer token
        out = stateless_client.post("/api/mobile/auth/logout", headers=headers)
        assert out.status_code == 200
        assert out.get_json()["revoked"] is True

        # Revoked token is rejected
        me_after = stateless_client.get("/api/mobile/auth/me", headers=headers)
        assert me_after.status_code == 401


def test_mobile_oauth_browser_flow_and_exchange(client, monkeypatch):
    monkeypatch.setenv("GOOGLE_CLIENT_ID", "mob-client-id")
    monkeypatch.setenv("GOOGLE_CLIENT_SECRET", "mob-secret")

    # 1. Start OAuth with Android deep link
    start_res = client.get(
        "/login/mobile?provider=google&redirect_uri=shikimx://auth/callback&device_name=Android"
    )
    # Extract state from redirect URL
    from urllib.parse import parse_qs, urlparse

    assert start_res.status_code == 302
    loc = start_res.headers["Location"]
    parsed_loc = urlparse(loc)
    assert parsed_loc.hostname == "accounts.google.com"

    state = parse_qs(parsed_loc.query)["state"][0]

    # 2. Simulate Google callback
    token_resp = MagicMock()
    token_resp.status_code = 200
    token_resp.json.return_value = {"access_token": "ya29.fake"}

    userinfo_resp = MagicMock()
    userinfo_resp.status_code = 200
    userinfo_resp.json.return_value = {
        "sub": "mobile-deeplink-user-777",
        "email": "deeplink@example.com",
        "name": "DeepLink User",
    }

    with (
        patch("routes.auth.requests.post", return_value=token_resp),
        patch("routes.auth.requests.get", return_value=userinfo_resp),
    ):
        import uuid
        cb = client.get(f"/auth/google/callback?code=fake_code_{uuid.uuid4().hex[:8]}&state={state}")
    assert cb.status_code == 302
    cb_loc = cb.headers["Location"]
    assert cb_loc.startswith("shikimx://auth/callback?")
    exchange_code = parse_qs(urlparse(cb_loc).query)["code"][0]
    assert exchange_code.startswith("mxc_")

    # 3. Exchange 1-time code for Bearer token
    ex = client.post("/api/mobile/auth/exchange", json={"code": exchange_code, "device_name": "Android"})
    assert ex.status_code == 200
    ex_data = ex.get_json()
    assert ex_data["token"].startswith("smx_")
    assert ex_data["user"]["name"] == "DeepLink User"

    # 4. Reusing the same 1-time code fails
    ex2 = client.post("/api/mobile/auth/exchange", json={"code": exchange_code})
    assert ex2.status_code == 401
