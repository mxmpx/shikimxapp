import time
from unittest.mock import MagicMock, patch

import pytest

from app import app
from services.google_workspace_service import (
    CALENDAR_EVENTS_SCOPE,
    DRIVE_APPDATA_SCOPE,
    save_google_integration_tokens,
)


@pytest.fixture
def client():
    app.config["TESTING"] = True
    with app.test_client() as c:
        yield c


def _login_google_user(client, monkeypatch, sub="google-ws-user-1"):
    monkeypatch.setenv("GOOGLE_CLIENT_ID", "test-ws-client-id")
    monkeypatch.setenv("GOOGLE_CLIENT_SECRET", "test-ws-secret")
    mock_resp = MagicMock()
    mock_resp.status_code = 200
    mock_resp.json.return_value = {
        "aud": "test-ws-client-id",
        "iss": "https://accounts.google.com",
        "exp": str(int(time.time()) + 3600),
        "sub": sub,
        "email": f"{sub}@example.com",
        "name": "Workspace User",
    }
    with patch("routes.auth.requests.get", return_value=mock_resp):
        res = client.post(
            "/api/auth/google/onetap",
            json={"credential": "header.payload.signature_token_value"},
            headers={"X-Requested-With": "XMLHttpRequest"},
        )
    assert res.status_code == 200
    return res.get_json()["db_user_id"]


def test_google_integrations_status_and_needs_connect(client, monkeypatch):
    db_uid = _login_google_user(client, monkeypatch, sub="ws-status-1")
    client.post(
        "/api/google/drive/disconnect",
        json={},
        headers={"X-Requested-With": "XMLHttpRequest"},
    )

    st = client.get("/api/google/integrations/status").get_json()
    assert st["enabled"] is True
    assert st["authenticated"] is True
    assert st["drive_connected"] is False
    assert st["calendar_connected"] is False

    # Backup before connecting asks to connect
    res = client.post(
        "/api/google/drive/backup",
        json={},
        headers={"X-Requested-With": "XMLHttpRequest"},
    )
    assert res.status_code == 200
    assert res.get_json()["needs_connect"] is True

    # Connect Drive + Calendar tokens
    save_google_integration_tokens(
        db_uid,
        access_token="ya29.test_access_token",
        refresh_token="1//test_refresh_token",
        expires_in=3600,
        granted_scopes=f"{DRIVE_APPDATA_SCOPE} {CALENDAR_EVENTS_SCOPE}",
    )

    st2 = client.get("/api/google/integrations/status").get_json()
    assert st2["drive_connected"] is True
    assert st2["calendar_connected"] is True


def test_google_drive_backup_and_restore(client, monkeypatch):
    db_uid = _login_google_user(client, monkeypatch, sub="ws-drive-1")
    save_google_integration_tokens(
        db_uid,
        access_token="ya29.drive_token",
        refresh_token="1//drive_refresh",
        expires_in=3600,
        granted_scopes=DRIVE_APPDATA_SCOPE,
    )

    list_resp = MagicMock()
    list_resp.status_code = 200
    list_resp.json.return_value = {"files": []}

    upload_resp = MagicMock()
    upload_resp.status_code = 200
    upload_resp.json.return_value = {"id": "drive-file-123"}

    with (
        patch("services.google_workspace_service.requests.get", return_value=list_resp),
        patch("services.google_workspace_service.requests.post", return_value=upload_resp),
    ):
        res = client.post(
            "/api/google/drive/backup",
            json={},
            headers={"X-Requested-With": "XMLHttpRequest"},
        )
    assert res.status_code == 200
    data = res.get_json()
    assert data["success"] is True
    assert data["last_drive_backup_at"]

    # Now mock restore
    list_found = MagicMock()
    list_found.status_code = 200
    list_found.json.return_value = {"files": [{"id": "drive-file-123"}]}

    download_resp = MagicMock()
    download_resp.status_code = 200
    download_resp.json.return_value = {
        "schema_version": 1,
        "exported_at": "2026-12-21T10:00:00+00:00",
        "settings": {"appearance": '{"accent":"violet"}'},
        "continue_watching": [
            {
                "anime_id": 1535,
                "title": "Death Note",
                "image": "",
                "episode": 5,
                "translation": "AniLibria",
                "time_sec": 120,
                "duration_sec": 1400,
            }
        ],
        "rates": [
            {
                "target_id": 1535,
                "target_type": "Anime",
                "status": "watching",
                "score": 9,
                "episodes": 5,
            }
        ],
        "favourites": [],
    }

    with patch(
        "services.google_workspace_service.requests.get",
        side_effect=[list_found, download_resp],
    ):
        r_res = client.post(
            "/api/google/drive/restore",
            json={},
            headers={"X-Requested-With": "XMLHttpRequest"},
        )
    assert r_res.status_code == 200
    r_data = r_res.get_json()
    assert r_data["success"] is True
    assert r_data["counts"]["rates"] == 1
    assert r_data["counts"]["continue_watching"] == 1


def test_google_calendar_add_episode(client, monkeypatch):
    db_uid = _login_google_user(client, monkeypatch, sub="ws-cal-1")
    save_google_integration_tokens(
        db_uid,
        access_token="ya29.cal_token",
        refresh_token="1//cal_refresh",
        expires_in=3600,
        granted_scopes=CALENDAR_EVENTS_SCOPE,
    )

    cal_resp = MagicMock()
    cal_resp.status_code = 200
    cal_resp.json.return_value = {
        "id": "evt_123",
        "htmlLink": "https://calendar.google.com/event?eid=evt_123",
    }

    with patch("services.google_workspace_service.requests.post", return_value=cal_resp):
        res = client.post(
            "/api/google/calendar/add_episode",
            json={
                "anime_id": 21,
                "title": "One Piece",
                "next_episode_at": "2026-12-27T01:30:00Z",
                "episode": 1123,
                "recurring_weekly": True,
            },
            headers={"X-Requested-With": "XMLHttpRequest"},
        )
    assert res.status_code == 200
    data = res.get_json()
    assert data["success"] is True
    assert data["event_id"] == "evt_123"
    assert "One Piece" in data["summary"]
