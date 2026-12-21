import time
from unittest.mock import MagicMock, patch

import pytest

from app import app


@pytest.fixture
def client():
    app.config["TESTING"] = True
    with app.test_client() as c:
        yield c


def test_google_onetap_success(client, monkeypatch):
    monkeypatch.setenv("GOOGLE_CLIENT_ID", "test-client-id.apps.googleusercontent.com")
    monkeypatch.setenv("GOOGLE_CLIENT_SECRET", "test-secret")

    mock_resp = MagicMock()
    mock_resp.status_code = 200
    mock_resp.json.return_value = {
        "aud": "test-client-id.apps.googleusercontent.com",
        "iss": "https://accounts.google.com",
        "exp": str(int(time.time()) + 3600),
        "sub": "google-onetap-sub-12345",
        "email": "onetap@example.com",
        "name": "OneTap Tester",
        "picture": "https://lh3.googleusercontent.com/a/test",
    }

    with patch("routes.auth.requests.get", return_value=mock_resp):
        res = client.post(
            "/api/auth/google/onetap",
            json={"credential": "header.payload.signature_token_value"},
            headers={"X-Requested-With": "XMLHttpRequest"},
        )
    assert res.status_code == 200
    data = res.get_json()
    assert data["success"] is True
    assert data["auth_provider"] == "google"

    status_res = client.get("/api/auth/status")
    st = status_res.get_json()
    assert st["authenticated"] is True
    assert st["auth_provider"] == "google"
    assert st["google_client_id"] == "test-client-id.apps.googleusercontent.com"


def test_google_onetap_rejects_wrong_audience(client, monkeypatch):
    monkeypatch.setenv("GOOGLE_CLIENT_ID", "expected-client-id")
    monkeypatch.setenv("GOOGLE_CLIENT_SECRET", "test-secret")

    mock_resp = MagicMock()
    mock_resp.status_code = 200
    mock_resp.json.return_value = {
        "aud": "different-client-id",
        "iss": "https://accounts.google.com",
        "exp": str(int(time.time()) + 3600),
        "sub": "sub-1",
    }

    with patch("routes.auth.requests.get", return_value=mock_resp):
        res = client.post(
            "/api/auth/google/onetap",
            json={"credential": "header.payload.signature_token_value"},
            headers={"X-Requested-With": "XMLHttpRequest"},
        )
    assert res.status_code == 401


def test_fcm_push_config_and_subscribe_lifecycle(client, monkeypatch):
    monkeypatch.setenv("FIREBASE_API_KEY", "test-api-key")
    monkeypatch.setenv("FIREBASE_PROJECT_ID", "test-proj")
    monkeypatch.setenv("FIREBASE_MESSAGING_SENDER_ID", "123456")
    monkeypatch.setenv("FIREBASE_APP_ID", "1:123456:web:abcdef")
    monkeypatch.setenv("FIREBASE_VAPID_KEY", "BTestVapidKey1234567890")

    # Guest can read public config, sees authenticated=False
    cfg_res = client.get("/api/push/config")
    assert cfg_res.status_code == 200
    cfg = cfg_res.get_json()
    assert cfg["enabled"] is True
    assert cfg["authenticated"] is False
    assert cfg["vapid_key"] == "BTestVapidKey1234567890"

    # Guest cannot subscribe
    sub_guest = client.post(
        "/api/push/subscribe",
        json={"token": "fcm_token_placeholder_1234567890"},
        headers={"X-Requested-With": "XMLHttpRequest"},
    )
    assert sub_guest.status_code == 401

    # Authenticate via One Tap first
    monkeypatch.setenv("GOOGLE_CLIENT_ID", "test-client-id")
    monkeypatch.setenv("GOOGLE_CLIENT_SECRET", "test-secret")
    mock_resp = MagicMock()
    mock_resp.status_code = 200
    mock_resp.json.return_value = {
        "aud": "test-client-id",
        "iss": "https://accounts.google.com",
        "exp": str(int(time.time()) + 3600),
        "sub": "google-push-sub-777",
        "email": "push@example.com",
        "name": "Push User",
    }
    with patch("routes.auth.requests.get", return_value=mock_resp):
        assert (
            client.post(
                "/api/auth/google/onetap",
                json={"credential": "header.payload.signature_token_value"},
                headers={"X-Requested-With": "XMLHttpRequest"},
            ).status_code
            == 200
        )

    # Subscribe token
    sub_res = client.post(
        "/api/push/subscribe",
        json={"token": "fcm_device_token_1234567890abcdef"},
        headers={"X-Requested-With": "XMLHttpRequest"},
    )
    assert sub_res.status_code == 200
    assert sub_res.get_json()["subscribed"] is True
    assert sub_res.get_json()["devices_count"] >= 1

    # Unsubscribe token
    unsub_res = client.post(
        "/api/push/unsubscribe",
        json={"token": "fcm_device_token_1234567890abcdef"},
        headers={"X-Requested-With": "XMLHttpRequest"},
    )
    assert unsub_res.status_code == 200
    assert unsub_res.get_json()["removed"] == 1
