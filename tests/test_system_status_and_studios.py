import time
from datetime import datetime, timezone
from unittest.mock import MagicMock, patch

import database
import routes.about as about_module
from services import studio_logo_service


def test_system_status_endpoint_and_refresh(client):
    """GET /api/system/status aggregates external probes + local services with TTL caching."""
    about_module._STATUS_CACHE["data"] = None
    about_module._STATUS_CACHE["expires_at"] = 0.0

    def fake_probe(spec):
        return {
            "id": spec["id"],
            "name": spec["name"],
            "category": spec["category"],
            "role": spec["role"],
            "host": spec["host"],
            "status": "operational",
            "latency_ms": 42,
            "http_status": 200,
            "detail": "Работает",
        }

    fake_local = [
        {
            "id": "local_sqlite",
            "name": "База данных SQLite",
            "category": "Сервисы Shiki MX",
            "role": "БД",
            "host": "local",
            "status": "operational",
            "latency_ms": 1,
            "http_status": None,
            "detail": "Работает",
        }
    ]

    with (
        patch.object(about_module, "_run_external_probe", side_effect=fake_probe) as mock_probe,
        patch.object(about_module, "_check_local_services", return_value=fake_local),
    ):
        r1 = client.get("/api/system/status")
        assert r1.status_code == 200
        d1 = r1.get_json()
        assert d1["overall"] == "operational"
        assert d1["cached"] is False
        assert d1["counts"]["total"] == len(about_module._EXTERNAL_PROBES) + 1
        first_call_count = mock_probe.call_count
        assert first_call_count == len(about_module._EXTERNAL_PROBES)

        # Cached hit does not re-probe external services
        r2 = client.get("/api/system/status")
        assert r2.status_code == 200
        assert r2.get_json()["cached"] is True
        assert mock_probe.call_count == first_call_count

        # Forced refresh bypasses cache
        r3 = client.get("/api/system/status?refresh=1")
        assert r3.status_code == 200
        assert r3.get_json()["cached"] is False
        assert mock_probe.call_count == first_call_count * 2


def test_studio_logo_endpoint_mal_and_wikidata(client):
    """GET /api/studio/logo resolves official studio logos from MAL producer HTML and Wikidata P154."""
    studio_logo_service._studio_logo_cache.clear()

    mal_resp = MagicMock()
    mal_resp.status_code = 200
    mal_resp.text = (
        '<html><body><img src="https://cdn.myanimelist.net/s/common/company_logos/'
        'ca5832_ufotable.png?s=abc" /></body></html>'
    )

    with patch("routes.media._meta_session.get", return_value=mal_resp):
        res = client.get("/api/studio/logo?id=43&name=ufotable")
        assert res.status_code == 200
        payload = res.get_json()
        assert payload["url"].startswith("/cache/img?url=https%3A%2F%2Fcdn.myanimelist.net%2F")
        assert "ca5832_ufotable.png" in payload["url"]

    # Wikidata P154 fallback when studio id is absent
    search_resp = MagicMock()
    search_resp.status_code = 200
    search_resp.json.return_value = {
        "search": [
            {
                "id": "Q1757245",
                "description": "Japanese animation studio",
            }
        ]
    }
    entity_resp = MagicMock()
    entity_resp.status_code = 200
    entity_resp.json.return_value = {
        "entities": {
            "Q1757245": {
                "claims": {
                    "P154": [
                        {
                            "mainsnak": {
                                "datavalue": {"value": "Kyoto Animation logo.svg"}
                            }
                        }
                    ]
                }
            }
        }
    }

    with patch("routes.media._meta_session.get", side_effect=[search_resp, entity_resp]):
        res2 = client.get("/api/studio/logo?name=Kyoto%20Animation")
        assert res2.status_code == 200
        payload2 = res2.get_json()
        assert payload2["url"].startswith("/cache/img?url=https%3A%2F%2Fcommons.wikimedia.org%2F")
        assert "Kyoto_Animation_logo.svg" in payload2["url"]


def test_periodic_db_maintenance_prunes_expired_cache_and_tokens(app):
    """run_periodic_db_maintenance deletes expired api_cache and api_tokens while keeping valid rows."""
    now = time.time()
    iso_now = datetime.now(timezone.utc).isoformat()
    user = database.get_or_create_user(google_id="maint_g_1", name="MaintUser")

    conn = database.get_connection()
    try:
        conn.execute(
            "INSERT OR REPLACE INTO api_cache (url, data, expires_at) VALUES (?, ?, ?)",
            ("cache:expired", '{"ok":0}', now - 60),
        )
        conn.execute(
            "INSERT OR REPLACE INTO api_cache (url, data, expires_at) VALUES (?, ?, ?)",
            ("cache:fresh", '{"ok":1}', now + 3600),
        )
        conn.execute(
            """INSERT INTO api_tokens
               (user_id, token_hash, auth_provider, device_name, created_at, last_used_at, expires_at)
               VALUES (?, ?, ?, ?, ?, ?, ?)""",
            (user["id"], "hash_expired_token", "google", "OldPhone", iso_now, iso_now, now - 60),
        )
        conn.execute(
            """INSERT INTO api_tokens
               (user_id, token_hash, auth_provider, device_name, created_at, last_used_at, expires_at)
               VALUES (?, ?, ?, ?, ?, ?, ?)""",
            (user["id"], "hash_fresh_token", "google", "NewPhone", iso_now, iso_now, now + 3600),
        )
        conn.commit()
    finally:
        conn.close()

    stats = database.run_periodic_db_maintenance()
    assert stats["cache_removed"] >= 1
    assert stats["tokens_removed"] == 1

    conn = database.get_connection()
    try:
        rem_cache = {
            r[0]
            for r in conn.execute(
                "SELECT url FROM api_cache WHERE url IN ('cache:expired', 'cache:fresh')"
            ).fetchall()
        }
        rem_tokens = {
            r[0]
            for r in conn.execute(
                "SELECT token_hash FROM api_tokens WHERE token_hash IN ('hash_expired_token', 'hash_fresh_token')"
            ).fetchall()
        }
    finally:
        conn.close()

    assert rem_cache == {"cache:fresh"}
    assert rem_tokens == {"hash_fresh_token"}
