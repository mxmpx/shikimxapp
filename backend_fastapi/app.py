import asyncio
from contextlib import asynccontextmanager
from pathlib import Path

import httpx
from fastapi import FastAPI
from fastapi.responses import ORJSONResponse

from .database import SharedCache, connect
from .errors import internal_error


def legacy_app():
    # Import only after environment configuration. The original module applies
    # migrations and starts its configured FCM poller once per process.
    from app import app

    return app


async def strip_cookies(request):
    request.headers.pop("cookie", None)


@asynccontextmanager
async def lifespan(app):
    legacy = await asyncio.to_thread(legacy_app)
    from database import DB_PATH
    from .routes import register

    if not getattr(app.state, "registered", False):
        register(app, legacy)
        app.state.registered = True
    else:
        from concurrent.futures import ThreadPoolExecutor

        app.state.fallback.executor = ThreadPoolExecutor(max_workers=32)
    limits = httpx.Limits(
        max_connections=128, max_keepalive_connections=40, keepalive_expiry=30
    )
    async with (
        connect(DB_PATH) as db,
        connect(str(Path(DB_PATH)) + ".asgi-cache") as shared,
        httpx.AsyncClient(
            http2=True,
            limits=limits,
            timeout=httpx.Timeout(15, connect=5),
            trust_env=False,
            event_hooks={"request": [strip_cookies]},
        ) as client,
    ):
        app.state.db = db
        app.state.http = client
        app.state.cache = SharedCache(shared)
        await app.state.cache.init()
        from .services.processes import Bridge, stop

        app.state.bridge = Bridge()
        try:
            yield
        finally:
            await stop(app.state.bridge.process)
            app.state.fallback.executor.shutdown(wait=False)


def create_app():
    return FastAPI(
        lifespan=lifespan,
        default_response_class=ORJSONResponse,
        docs_url=None,
        redoc_url=None,
        openapi_url=None,
        exception_handlers={Exception: internal_error},
    )
