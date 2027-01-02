import os
import tempfile
import pytest_asyncio
import httpx

sandbox = tempfile.TemporaryDirectory()
os.environ.update(
    DB_PATH=sandbox.name + "/test.db",
    PYTHON_DOTENV_DISABLED="1",
    DISABLE_CACHE_WARMUP="1",
    DISABLE_FCM_POLLER="1",
    DISABLE_CUSTOM_LOGGING="1",
    FLASK_SECRET_KEY="temporary-testing-only",
)
for name in ("GOOGLE_API_KEY", "GEMINI_API_KEY", "YOUTUBE_API_KEY"):
    os.environ.pop(name, None)


@pytest_asyncio.fixture
async def client():
    from backend_fastapi.app import create_app

    app = create_app()
    async with (
        app.router.lifespan_context(app),
        httpx.AsyncClient(
            transport=httpx.ASGITransport(app=app), base_url="http://localhost"
        ) as c,
    ):
        yield c, app
