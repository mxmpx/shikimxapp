def test_health_endpoint(client):
    """Public health check returns minimal payload without internal details."""
    res = client.get("/health")
    assert res.status_code == 200
    data = res.get_json()
    assert data == {"status": "ok"}
    body = res.get_data(as_text=True).lower()
    for leaked in ("app.db", "wal", "uptime", "cached_entries", "database", "path"):
        assert leaked not in body


def test_api_health_endpoint(client):
    """Test /api/health alias endpoint returns identical minimal payload."""
    res = client.get("/api/health")
    assert res.status_code == 200
    assert res.get_json() == {"status": "ok"}


def test_hsts_only_over_https(client):
    """HSTS is sent only for HTTPS requests (direct or via proxy header)."""
    http_res = client.get("/health")
    assert "Strict-Transport-Security" not in http_res.headers

    https_res = client.get("/health", headers={"X-Forwarded-Proto": "https"})
    assert https_res.status_code == 200
    assert https_res.headers.get("Strict-Transport-Security") == "max-age=86400"
    assert "includeSubDomains" not in https_res.headers["Strict-Transport-Security"]
    assert "preload" not in https_res.headers["Strict-Transport-Security"]


def test_additional_security_headers(client):
    """Permissions-Policy and COOP are present on responses."""
    res = client.get("/health")
    assert res.status_code == 200
    assert res.headers.get("Permissions-Policy") == "camera=(), microphone=(), geolocation=()"
    assert res.headers.get("Cross-Origin-Opener-Policy") == "same-origin-allow-popups"


def test_csp_preserved_for_external_players(client):
    """CSP directives required by external players and manga-bridge images remain intact."""
    res = client.get("/health")
    csp = res.headers["Content-Security-Policy"]
    assert "img-src 'self' data: blob: https:" in csp
    assert "frame-src 'self' https:" in csp
    assert "style-src 'self' 'unsafe-inline'" in csp
