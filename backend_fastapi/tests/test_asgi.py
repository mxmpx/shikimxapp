import asyncio
import httpx
import pytest
from unittest.mock import AsyncMock
from backend_fastapi.database import connect, SharedCache
from backend_fastapi.services import aggregator

pytestmark = pytest.mark.asyncio


@pytest.mark.parametrize("status", [200, 404, 429])
async def test_gemini_recommendations(client, monkeypatch, status):
    from backend_fastapi.services import google

    c, app = client
    monkeypatch.setenv("GOOGLE_API_KEY", "test-only")

    async def handler(req):
        if req.url.host == "generativelanguage.googleapis.com":
            assert req.url.path.endswith(f"/{google.GEMINI_MODEL}:generateContent")
            assert req.headers["x-goog-api-key"] == "test-only"
            assert "key" not in req.url.params
            return httpx.Response(
                status,
                json={
                    "candidates": [
                        {"content": {"parts": [{"text": '[{"title_en":"Example"}]'}]}}
                    ]
                },
            )
        return httpx.Response(200, json=[{"id": 42, "name": "Example"}])

    async with httpx.AsyncClient(transport=httpx.MockTransport(handler)) as upstream:
        app.state.http = upstream
        r = await c.post("/api/ai/recommend", json={"prompt": "romance"})
        assert r.status_code == {200: 200, 404: 503, 429: 429}[status]
        if status == 200:
            assert r.json()["recommendations"][0]["anime"]["id"] == 42
        else:
            assert "Gemini" in r.json()["error"]


async def test_contract(client):
    c, app = client
    from app import app as old

    assert [(x.rule, sorted(x.methods)) for x in old.url_map.iter_rules()] == [
        (p, m) for p, m, _ in app.state.contract
    ]
    for path in [
        "/health",
        "/api/about",
        "/api/auth/status",
        "/api/video/proxy",
        "/api/video/download/status/nonexistent",
        "/api/video/download/file/nonexistent",
        "/api/manga_reader/search",
        "/api/manga_reader/image",
        "/api/notfound",
        "/sw.js",
        "/",
    ]:
        expected = await asyncio.to_thread(old.test_client().get, path)
        actual = await c.get(path)
        assert actual.status_code == expected.status_code, path
        assert actual.headers.get("content-security-policy") == expected.headers.get(
            "Content-Security-Policy"
        ), path
        if expected.is_json:
            assert actual.json() == expected.json, path
        elif path != "/":
            assert actual.content == expected.data, path
        expected.close()


async def test_stream(client, monkeypatch):
    c, app = client
    from backend_fastapi.routes import media

    monkeypatch.setattr(media, "public_url", AsyncMock(return_value=True))

    async def handler(req):
        assert req.headers["range"] == "bytes=1-3"
        return httpx.Response(
            206,
            headers={"Content-Range": "bytes 1-3/5"},
            stream=httpx.ByteStream(b"abc"),
        )

    async with httpx.AsyncClient(transport=httpx.MockTransport(handler)) as upstream:
        app.state.http = upstream
        r = await c.get(
            "/api/video/proxy",
            params={"url": "https://example.org/a.ts"},
            headers={"Range": "bytes=1-3"},
        )
        assert (r.status_code, r.content, r.headers["Content-Range"]) == (
            206,
            b"abc",
            "bytes 1-3/5",
        )


async def test_hls(client):
    from backend_fastapi.routes.media import playlist

    base = "https://example.org/a.m3u8"
    for ref, direct in [("", False), (base, True), ("", True)]:
        result = playlist("#EXTM3U\na.ts\nb.m3u8", base, ref, direct).splitlines()
        assert (result[1] == "https://example.org/a.ts") == bool(direct and not ref)
        assert "/api/video/proxy" in result[2]


async def test_timeout():
    assert await aggregator.gather_sources(
        [lambda: asyncio.sleep(1), lambda: asyncio.sleep(0, result=42)], timeout=0.05
    ) == [None, 42]


async def test_negative(client, monkeypatch):
    _, app = client
    monkeypatch.setattr(aggregator, "public_url", AsyncMock(return_value=True))
    mock = AsyncMock(return_value=httpx.Response(404))
    async with httpx.AsyncClient(transport=httpx.MockTransport(mock)) as http:
        for _ in range(2):
            assert not await aggregator.probe(
                http, app.state.cache, "https://example.org/test"
            )
    assert mock.await_count == 1


async def test_cache(tmp_path):
    p = tmp_path / "shared.db"
    async with connect(p) as a, connect(p) as b:
        x, y = SharedCache(a), SharedCache(b)
        await x.init()
        await y.init()
        loader = AsyncMock(return_value={"value": 1})
        assert (
            await asyncio.gather(x.load("a", loader), y.load("a", loader))
            == [{"value": 1}] * 2
        )
        assert loader.await_count == 1


async def test_migrations(client, tmp_path):
    import database, sqlite3

    path = tmp_path / "migration.db"

    def migrate():
        db = sqlite3.connect(path)
        try:
            database.run_migrations(db)
            database.run_migrations(db)
        finally:
            db.close()

    await asyncio.to_thread(migrate)
    async with connect(path) as db:
        assert await db.execute_fetchall(
            "select version from schema_migrations order by version"
        ) == [(v,) for v, _, _ in database.MIGRATIONS]
        for name, value in [
            ("journal_mode", "wal"),
            ("synchronous", 1),
            ("temp_store", 2),
            ("cache_size", -64000),
        ]:
            assert await db.execute_fetchall("pragma " + name) == [(value,)]


async def test_cookie(client):
    from app import app

    c, _ = client
    signed = app.session_interface.get_signing_serializer(app).dumps({"db_user_id": 99})
    c.cookies.set(app.config["SESSION_COOKIE_NAME"], signed)
    r = await c.get("/health")
    cookie = r.headers["set-cookie"]
    assert "HttpOnly" in cookie and "SameSite=Lax" in cookie and "Expires=" in cookie


async def test_cancel_ffmpeg(monkeypatch):
    from backend_fastapi.services import processes
    from unittest.mock import Mock

    proc = Mock(
        returncode=None, stderr=asyncio.StreamReader(), wait=AsyncMock(return_value=0)
    )
    proc.stderr.feed_data(b"speed=2x\n")
    monkeypatch.setattr(asyncio, "create_subprocess_exec", AsyncMock(return_value=proc))
    ready = asyncio.Event()

    def progress(key, value):
        assert (key, value) == ("speed", "2x")
        ready.set()

    task = asyncio.create_task(processes.ffmpeg(["ffmpeg"], progress))
    await asyncio.wait_for(ready.wait(), 1)
    task.cancel()
    with pytest.raises(asyncio.CancelledError):
        await task
    proc.terminate.assert_called_once()
    proc.wait.assert_awaited_once()


async def test_spa(client):
    from backend_fastapi.routes import DIST

    if not (DIST / "index.html").exists():
        pytest.skip("Frontend build required")
    c, _ = client
    for path in ("/catalog", "/static/dist/index.html", "/animes/42"):
        response = await c.get(path)
        assert response.content == (DIST / "index.html").read_bytes(), path


async def test_translation_storage(client):
    from backend_fastapi.services.google import store_cache, read_cache

    _, app = client
    await store_cache(app.state, "test:translation", {"text": "sample"}, 60)
    assert await read_cache(app.state, "test:translation") == {"text": "sample"}
