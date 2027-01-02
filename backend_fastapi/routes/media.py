import asyncio
import hashlib
import os
import re
from pathlib import Path
from urllib.parse import urljoin, urlsplit

import httpx
from starlette.responses import Response, StreamingResponse, FileResponse

from backend_fastapi.security import public_url
from services.stream_resolver import _proxy_url, _BROWSER_UA


def message(text, status):
    return Response(text, status, media_type="text/html")


class Stream(StreamingResponse):
    def __init__(self, upstream, headers):
        self.upstream = upstream
        super().__init__(
            upstream.aiter_bytes(65536), upstream.status_code, headers=headers
        )

    async def __call__(self, scope, receive, send):
        try:
            await super().__call__(scope, receive, send)
        finally:
            await self.upstream.aclose()
            await self.body_iterator.aclose()


def playlist(body, base, ref, direct):
    def link(value, segment=False):
        url = urljoin(base, value)
        parsed = urlsplit(url)
        if (
            segment
            and direct
            and not ref
            and parsed.scheme == "https"
            and parsed.netloc == urlsplit(base).netloc
            and parsed.path.lower().endswith((".ts", ".m4s"))
        ):
            return url
        return _proxy_url(url, ref)

    lines = []
    for line in body.splitlines():
        if line.startswith("#"):
            line = re.sub(r'URI="([^"]+)"', lambda m: 'URI="' + link(m[1]) + '"', line)
        elif line.strip():
            line = link(line.strip(), True)
        lines.append(line)
    return "\n".join(lines)


async def video(request):
    url = request.query_params.get("url", "").strip()
    ref = request.query_params.get("ref", "").strip()
    headers = {"User-Agent": _BROWSER_UA, "Accept-Encoding": "identity"}
    if ref and await public_url(ref):
        headers["Referer"] = ref
    if "range" in request.headers:
        headers["Range"] = request.headers["range"]
    client = request.app.state.http
    try:
        for _ in range(6):
            if not await public_url(url):
                return message("Forbidden URL", 403)
            upstream = await client.send(
                client.build_request("GET", url, headers=headers), stream=True
            )
            if not upstream.has_redirect_location:
                break
            await upstream.aclose()
            url = urljoin(url, upstream.headers["location"])
        else:
            return message("Upstream error", 502)
        kind = upstream.headers.get("content-type", "application/octet-stream")
        if upstream.status_code == 200 and (
            ".m3u8" in url.lower() or "mpegurl" in kind.lower()
        ):
            try:
                body = bytearray()
                async for chunk in upstream.aiter_bytes(65536):
                    if len(body) + len(chunk) > 4 * 1024 * 1024:
                        return message("Upstream error", 502)
                    body.extend(chunk)
                direct = (
                    "android" in request.headers.get("user-agent", "").lower()
                    or upstream.headers.get("access-control-allow-origin") == "*"
                )
                return Response(
                    playlist(body.decode("utf-8-sig", "replace"), url, ref, direct),
                    media_type="application/vnd.apple.mpegurl",
                    headers={"Cache-Control": "no-cache"},
                )
            finally:
                await upstream.aclose()
        out = {
            "Content-Type": kind,
            "X-Accel-Buffering": "no",
            "Cache-Control": "public, max-age=300",
        }
        for name in ("Content-Length", "Content-Range", "Accept-Ranges"):
            if name in upstream.headers and "content-encoding" not in upstream.headers:
                out[name] = upstream.headers[name]
        return Stream(upstream, out)
    except (httpx.HTTPError, httpx.InvalidURL, ValueError):
        return message("Upstream error", 502)


async def manga(request):
    from services import manga_bridge as bridge

    params = {k: request.query_params.get(k, "").strip() for k in ("source", "url")}
    if not all(params.values()):
        return message("Bad Request", 400)
    if not bridge.is_valid_source_name(params["source"]) or not await asyncio.to_thread(
        bridge.is_safe_manga_url, params["url"]
    ):
        return message("Invalid parameters", 400)
    try:
        if not await request.app.state.bridge.ready():
            return message("Manga bridge unavailable", 503)
        client = request.app.state.http
        resp = await client.send(
            client.build_request(
                "GET", bridge._BRIDGE_URL + "/image", params=params, timeout=25
            ),
            stream=True,
        )
        if resp.status_code != 200:
            await resp.aclose()
            return message("Image not found", 502)
        kind = resp.headers.get("content-type", "").split(";")[0].lower()
        return Stream(
            resp,
            {
                "Content-Type": kind if kind.startswith("image/") else "image/jpeg",
                "X-Accel-Buffering": "no",
                "Cache-Control": "public, max-age=86400",
            },
        )
    except (TimeoutError, OSError, httpx.HTTPError):
        return message("Manga bridge unavailable", 503)


async def cached_cover(request):
    from routes.media import unwrap_camo_url, is_allowed_image_url

    url = unwrap_camo_url(request.query_params.get("url", ""))
    if not url or not await asyncio.to_thread(is_allowed_image_url, url):
        return None
    ext = urlsplit(url).path.split(".")[-1].lower()
    if ext not in {"jpg", "jpeg", "png", "gif", "webp", "avif"}:
        ext = "jpg"
    root = Path(os.getenv("IMG_CACHE_DIR") or "static/img_cache")
    path = root / (
        hashlib.md5(url.encode(), usedforsecurity=False).hexdigest() + "." + ext
    )
    if await asyncio.to_thread(path.is_file):
        return FileResponse(
            path, headers={"Cache-Control": "public, max-age=31536000, immutable"}
        )
    from routes.media import is_valid_image_content
    from utils import APP_NAME

    if not await public_url(url):
        return None
    client = request.app.state.http
    upstream = None
    try:
        upstream = await client.send(
            client.build_request(
                "GET", url, headers={"User-Agent": APP_NAME}, timeout=6
            ),
            stream=True,
        )
        if (
            upstream.status_code != 200
            or int(upstream.headers.get("content-length", 0)) > 15 * 1024 * 1024
        ):
            await upstream.aclose()
            return None
        chunks = upstream.aiter_bytes(65536)
        first = await anext(chunks, b"")
        kind = upstream.headers.get("content-type", "")
        if not is_valid_image_content(first, kind):
            await upstream.aclose()
            return None
    except (ValueError, httpx.HTTPError):
        if upstream:
            await upstream.aclose()
        return None

    async def store():
        import tempfile

        await asyncio.to_thread(root.mkdir, parents=True, exist_ok=True)
        tmp = tempfile.NamedTemporaryFile(dir=root, delete=False)
        try:
            with tmp:
                await asyncio.to_thread(tmp.write, first)
                yield first
                size = len(first)
                async for part in chunks:
                    size += len(part)
                    if size > 15 * 1024 * 1024:
                        return
                    await asyncio.to_thread(tmp.write, part)
                    yield part
            await asyncio.to_thread(os.replace, tmp.name, path)
        finally:
            Path(tmp.name).unlink(missing_ok=True)

    response = Stream(
        upstream,
        {
            "Content-Type": kind,
            "X-Accel-Buffering": "no",
            "Cache-Control": "public, max-age=31536000, immutable",
        },
    )
    response.body_iterator = store()
    return response
