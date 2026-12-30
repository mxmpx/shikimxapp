from unittest.mock import MagicMock, patch

import database
from services.google_workspace_service import (
    SHEETS_SCOPE,
    TASKS_SCOPE,
    save_google_integration_tokens,
)


def _login_user_with_google_scopes(client, scopes: str) -> int:
    user = database.get_or_create_user(google_id=f"gcp_test_{hash(scopes) & 0xffff}", name="GcpTester")
    save_google_integration_tokens(
        user["id"],
        access_token="fake_google_token",
        refresh_token="fake_refresh",
        expires_in=3600,
        granted_scopes=scopes,
    )
    with client.session_transaction() as sess:
        sess["db_user_id"] = user["id"]
        sess["auth_provider"] = "google"
        sess["google_id"] = user["google_id"]
    return user["id"]


def test_youtube_trailer_endpoint(client, monkeypatch):
    monkeypatch.setenv("GOOGLE_API_KEY", "test_key_123")
    mock_resp = MagicMock()
    mock_resp.status_code = 200
    mock_resp.json.return_value = {
        "items": [
            {
                "id": {"videoId": "dQw4w9WgXcQ"},
                "snippet": {
                    "title": "Frieren Official Trailer PV",
                    "channelTitle": "TOHO animation",
                    "thumbnails": {"high": {"url": "https://i.ytimg.com/vi/dQw4w9WgXcQ/hqdefault.jpg"}},
                },
            }
        ]
    }
    with patch("services.google_cloud_ai_service.requests.get", return_value=mock_resp):
        r = client.get("/api/anime/52991/youtube_trailer?title=Фрирен&name=Sousou+no+Frieren")
        assert r.status_code == 200
        data = r.get_json()
        assert data["found"] is True
        assert data["video_id"] == "dQw4w9WgXcQ"
        assert "youtube-nocookie.com/embed/dQw4w9WgXcQ" in data["embed_url"]


def test_gemini_translate_and_recommend_endpoints(client, monkeypatch):
    monkeypatch.setenv("GOOGLE_API_KEY", "test_key_123")

    tr_resp = MagicMock()
    tr_resp.status_code = 200
    tr_resp.json.return_value = {
        "candidates": [{"content": {"parts": [{"text": "История о маге-эльфе Фрирен."}]}}]
    }
    with patch("services.google_cloud_ai_service.requests.post", return_value=tr_resp):
        r = client.post("/api/ai/translate", json={"text": "A story about elf mage Frieren."})
        assert r.status_code == 200
        assert r.get_json()["translated"] == "История о маге-эльфе Фрирен."

    rec_resp = MagicMock()
    rec_resp.status_code = 200
    rec_resp.json.return_value = {
        "candidates": [
            {
                "content": {
                    "parts": [
                        {
                            "text": '[{"title_ru": "Врата Штейна", "title_en": "Steins;Gate", "reason": "Сильный научно-фантастический триллер."}]'
                        }
                    ]
                }
            }
        ]
    }
    fake_shiki = [
        {
            "id": 9253,
            "name": "Steins;Gate",
            "russian": "Врата Штейна",
            "image": {"original": "/system/animes/original/9253.jpg"},
            "score": "9.07",
            "kind": "tv",
            "episodes": 24,
            "status": "released",
        }
    ]
    with (
        patch("services.google_cloud_ai_service.requests.post", return_value=rec_resp),
        patch("services.api_client.fetch_cached_api", return_value=fake_shiki),
    ):
        r2 = client.post("/api/ai/recommend", json={"prompt": "крутой сай-фай про время"})
        assert r2.status_code == 200
        payload = r2.get_json()
        assert payload["count"] == 1
        assert payload["recommendations"][0]["anime"]["id"] == 9253


def test_google_sheets_export_and_tasks_add(client):
    uid = _login_user_with_google_scopes(client, f"{SHEETS_SCOPE} {TASKS_SCOPE}")
    conn = database.get_connection()
    conn.execute(
        """INSERT INTO local_user_rates
           (user_id, target_id, target_type, status, score, episodes, chapters, volumes, text, created_at, updated_at)
           VALUES (?, 9253, 'Anime', 'completed', 10, 24, 0, 0, 'Шедевр', '2026-12-30', '2026-12-30')""",
        (uid,),
    )
    conn.commit()

    create_sheet_resp = MagicMock()
    create_sheet_resp.status_code = 200
    create_sheet_resp.json.return_value = {
        "spreadsheetId": "sheet_abc123",
        "spreadsheetUrl": "https://docs.google.com/spreadsheets/d/sheet_abc123/edit",
    }
    batch_resp = MagicMock()
    batch_resp.status_code = 200
    batch_resp.json.return_value = {}

    with patch("services.google_workspace_service.requests.post", side_effect=[create_sheet_resp, batch_resp]):
        r = client.post("/api/google/sheets/export", json={})
        assert r.status_code == 200
        data = r.get_json()
        assert data["success"] is True
        assert data["anime_count"] == 1
        assert "sheet_abc123" in data["spreadsheet_url"]

    task_resp = MagicMock()
    task_resp.status_code = 200
    task_resp.json.return_value = {"id": "task_xyz"}
    with patch("services.google_workspace_service.requests.post", return_value=task_resp):
        r2 = client.post("/api/google/tasks/add", json={"anime_id": 9253, "title": "Врата Штейна"})
        assert r2.status_code == 200
        assert r2.get_json()["success"] is True


def test_pagespeed_and_remote_config_endpoints(client):
    psi_resp = MagicMock()
    psi_resp.status_code = 200
    psi_resp.json.return_value = {
        "lighthouseResult": {
            "categories": {
                "performance": {"score": 0.94},
                "accessibility": {"score": 0.98},
                "best-practices": {"score": 1.0},
                "seo": {"score": 0.92},
            },
            "audits": {
                "first-contentful-paint": {"displayValue": "0.9 s"},
                "largest-contentful-paint": {"displayValue": "1.6 s"},
                "cumulative-layout-shift": {"displayValue": "0.01"},
                "total-blocking-time": {"displayValue": "40 ms"},
                "speed-index": {"displayValue": "1.3 s"},
            },
        }
    }
    with patch("services.google_cloud_ai_service.requests.get", return_value=psi_resp):
        r = client.get("/api/system/pagespeed?strategy=desktop")
        assert r.status_code == 200
        data = r.get_json()
        assert data["scores"]["performance"] == 94
        assert data["metrics"]["lcp"] == "1.6 s"

    r_cfg = client.get("/api/remote_config")
    assert r_cfg.status_code == 200
    cfg = r_cfg.get_json()
    assert cfg["player"]["source_priority"][0] == "Kodik"
    assert "features" in cfg
