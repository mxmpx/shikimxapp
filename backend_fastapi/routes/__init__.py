"""Map the original URL contract onto FastAPI, keeping a WSGI escape hatch."""

import asyncio
import io
import os
import re
from pathlib import Path
from collections import defaultdict

from a2wsgi import WSGIMiddleware
from a2wsgi.wsgi import build_environ
from fastapi import APIRouter, Request
from fastapi.responses import ORJSONResponse
from flask import session
from starlette.responses import Response, FileResponse

from errors import AppError
from . import media, google, manga, enrich, anime
from ..services.aggregator import aggregate


class Fallback(Response):
    def __init__(self, handler):
        super().__init__()
        self.handler = handler

    async def __call__(self, scope, receive, send):
        await self.handler(scope, receive, send)


def prepare(legacy, request, body):
    # Same CSRF, rate limiter, signed sessions, OAuth and Bearer hydration as Flask.
    environ = build_environ(request.scope, io.BytesIO(body))
    with legacy.request_context(environ):
        from flask import request as incoming

        denied = legacy.preprocess_request()
        response = legacy.process_response(
            legacy.make_response(denied if denied is not None else "")
        )
        headers = response.headers.to_wsgi_list()
        reject = None
        if denied is not None:
            reject = Response(response.get_data(), response.status_code)
            reject.raw_headers = [
                (k.lower().encode(), v.encode("latin1")) for k, v in headers
            ]
        if (
            not reject
            and incoming.endpoint
            and incoming.endpoint.endswith(".get_anime_details")
        ):
            from services.api_client import fetch_user_rate

            request.state.rate = fetch_user_rate(
                request.path_params["anime_id"], "Anime"
            )
        payload = incoming.get_json(silent=True) if body and not reject else None
        return (
            reject,
            headers,
            session.get("db_user_id"),
            payload if isinstance(payload, dict) else {},
        )


async def health(request):
    try:
        await request.app.state.db.execute_fetchall("PRAGMA journal_mode")
        return ORJSONResponse({"status": "ok"})
    except Exception:
        return ORJSONResponse({"status": "degraded"}, 503)


async def about(request):
    from routes.about import load_app_info

    return ORJSONResponse(await asyncio.to_thread(load_app_info))


async def start(request):
    from ..services.downloads import start_download_job

    args = [
        str(request.state.payload.get(k) or "").strip()
        for k in ("url", "ref", "filename")
    ]
    data, status = await asyncio.to_thread(start_download_job, *args)
    return ORJSONResponse(data, status)


async def job_control(request):
    from services.video_download import _DOWNLOAD_JOBS, _JOBS_LOCK, _cleanup_job_files

    job_id = request.path_params["job_id"]
    with _JOBS_LOCK:
        job = _DOWNLOAD_JOBS.get(job_id)
    if not job:
        return ORJSONResponse({"error": "Задача загрузки не найдена"}, 404)
    if request.method == "GET":
        return ORJSONResponse(await asyncio.to_thread(job.to_dict))
    job.cancel_event.set()
    if job.stage in ("ready", "error", "cancelled"):
        job.stage = "cancelled"
        await asyncio.to_thread(_cleanup_job_files, job)
    return ORJSONResponse({"ok": True, "id": job_id})


async def download(request):
    from services.video_download import (
        _DOWNLOAD_JOBS,
        _JOBS_LOCK,
        build_content_disposition,
    )

    with _JOBS_LOCK:
        job = _DOWNLOAD_JOBS.get(request.path_params["job_id"])
    if not job:
        return ORJSONResponse({"error": "Задача загрузки не найдена"}, 404)
    if job.stage != "ready" or not job.file_path or not Path(job.file_path).is_file():
        return ORJSONResponse({"error": "Файл ещё не готов или был удалён"}, 409)
    headers = {
        "Content-Disposition": build_content_disposition(job.filename),
        "Cache-Control": "no-store",
    }
    root = os.getenv("ASGI_DOWNLOAD_DIR")
    if root and os.getenv("ASGI_X_ACCEL") == "1":
        relative = Path(job.file_path).resolve().relative_to(Path(root).resolve())
        from urllib.parse import quote

        headers["X-Accel-Redirect"] = "/_downloads/" + quote(relative.as_posix())
        return Response(headers=headers, media_type=job.content_type)
    return FileResponse(job.file_path, headers=headers, media_type=job.content_type)


DIST = Path(__file__).resolve().parents[2] / "static" / "dist"


async def index(request):
    path = DIST / "index.html"
    if not await asyncio.to_thread(path.is_file):
        return None
    return FileResponse(path, headers={"Cache-Control": "no-cache"})


async def static(request):
    from starlette.staticfiles import StaticFiles
    from starlette.exceptions import HTTPException

    filename = request.path_params.get("filename", "")
    if not filename.startswith("dist/"):
        return None
    try:
        return await StaticFiles(directory=DIST, check_dir=False).get_response(
            filename[5:], request.scope
        )
    except HTTPException:
        return None


NATIVE = {
    "index": index,
    "static": static,
    "get_anime_details": anime.details,
    "health": health,
    "get_about_info": about,
    "proxy_video_stream": media.video,
    "api_manga_reader_image": media.manga,
    "cache_img": media.cached_cover,
    "get_anicli_stream": aggregate,
    "ai_translate": google.translate,
    "ai_recommend": google.recommend,
    "anime_youtube_trailer": google.youtube,
    "get_system_pagespeed": google.pagespeed,
    "download_video_start": start,
    "download_video_status": job_control,
    "download_video_cancel": job_control,
    "download_video_file": download,
}


for module in (manga, enrich):
    NATIVE.update(
        {
            name: fn
            for name, fn in vars(module).items()
            if name.endswith("_route") or name.startswith("api_manga_reader_")
        }
    )


def endpoint(name, legacy, fallback):
    handler = NATIVE.get(name)

    async def dispatch(request: Request):
        if not handler or request.method in ("OPTIONS", "HEAD"):
            return Fallback(fallback)
        body = await request.body() if request.method == "POST" else b""
        denied, headers, user_id, payload = await asyncio.to_thread(
            prepare, legacy, request, body
        )
        if denied is not None:
            return denied
        request.state.user_id = user_id
        request.state.payload = payload
        try:
            response = await handler(request)
        except AppError as exc:
            response = ORJSONResponse({"error": exc.message}, exc.status_code)
        if response is None:
            return Fallback(fallback)
        for key, value in headers:
            if key.lower() == "set-cookie":
                response.headers.append(key, value)
            elif key.lower() not in {
                "content-length",
                "content-type",
                "content-encoding",
                "etag",
            }:
                response.headers.setdefault(key, value)
        return response

    dispatch.__name__ = name
    return dispatch


def register(app, legacy):
    fallback = WSGIMiddleware(legacy, workers=32, send_queue_size=2)
    app.state.fallback = fallback
    groups = defaultdict(APIRouter)
    app.state.contract = []
    for rule in legacy.url_map.iter_rules():
        group, _, name = rule.endpoint.rpartition(".")
        path = re.sub(
            r"<(?:(\w+):)?(\w+)>",
            lambda m: (
                "{" + m[2] + (":" + m[1] if m[1] in ("int", "path") else "") + "}"
            ),
            rule.rule,
        )
        methods = sorted(rule.methods)
        groups[group].add_api_route(
            path, endpoint(name, legacy, fallback), methods=methods, response_model=None
        )
        app.state.contract.append((rule.rule, methods, name in NATIVE))
    for router in groups.values():
        app.include_router(router)
    app.mount("/", fallback)
