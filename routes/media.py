import os
import re
import time
import uuid
import hashlib
import logging
import threading
import ipaddress
import socket
import requests
from urllib.parse import urlparse, unquote, urljoin
from flask import Blueprint, jsonify, request, send_from_directory, current_app
from utils import APP_NAME, unwrap_camo_url, background_executor, fetch_graphql
from services.cache_utils import BoundedDict

logger = logging.getLogger("shikimxapp.media")
media_bp = Blueprint('media', __name__)

# Очистка img_cache: максимальный возраст файла (секунд)
IMG_CACHE_MAX_AGE_SEC = 30 * 24 * 3600   # 30 дней
# Очистка запускается, если кэш превышает данный порог (байт)
IMG_CACHE_MAX_SIZE_BYTES = 500 * 1024 * 1024  # 500 МБ
# Интервал между запусками очистки (секунд)
IMG_CACHE_CLEANUP_INTERVAL = 3600  # 1 час
FAILED_IMAGE_TTL_SEC = 900  # 15 минут

_img_cache_last_cleanup = 0.0
_img_cache_cleanup_lock = threading.Lock()
_failed_image_urls = BoundedDict(maxsize=2000)
_fallback_poster_cache = BoundedDict(maxsize=2000)
_FALLBACK_POSTER_TTL_FOUND = 24 * 3600
_FALLBACK_POSTER_TTL_MISS = 900

_SHIKI_POSTER_ID_RE = re.compile(
    r"/(?:uploads/poster|system)/(animes|mangas|characters|people)/(?:(?:original|preview|x96|x48|main|main_2x)/)?(\d+)(?:[/.?]|$)",
    re.IGNORECASE,
)

_FALLBACK_KIND_MAP = {
    "anime": "ANIME",
    "animes": "ANIME",
    "manga": "MANGA",
    "mangas": "MANGA",
    "character": "CHARACTER",
    "characters": "CHARACTER",
    "person": "PERSON",
    "people": "PERSON",
}


def _extract_shikimori_media_id(url: str) -> tuple[str, int] | None:
    """Extract ('ANIME'|'MANGA'|'CHARACTER'|'PERSON', mal_id) from a Shikimori poster URL."""
    if not url:
        return None
    m = _SHIKI_POSTER_ID_RE.search(url)
    if not m:
        return None
    kind = _FALLBACK_KIND_MAP.get(m.group(1).lower())
    if not kind:
        return None
    try:
        mid = int(m.group(2))
        return (kind, mid) if mid > 0 else None
    except (ValueError, TypeError):
        return None


def _is_mal_questionmark(url: str) -> bool:
    low = url.lower()
    return "questionmark" in low or "qm_50" in low or "apple-touch-icon" in low


def _resolve_fallback_poster_url(media_type: str, mal_id: int) -> str | None:
    """Resolve a cover/portrait URL from AniList, Jikan (MyAnimeList), or Shikimori GraphQL by MAL ID."""
    mtype = _FALLBACK_KIND_MAP.get(str(media_type).lower(), "ANIME")
    cache_key = f"{mtype}:{mal_id}"
    now = time.time()
    cached = _fallback_poster_cache.get(cache_key)
    if cached is not None and now < cached[1]:
        return cached[0]

    candidate_url: str | None = None

    if mtype in ("ANIME", "MANGA"):
        # 1. AniList GraphQL (fast, high-res extraLarge covers)
        try:
            resp = requests.post(
                "https://graphql.anilist.co",
                json={
                    "query": "query ($id: Int, $type: MediaType) { Media(idMal: $id, type: $type) { coverImage { extraLarge large } } }",
                    "variables": {"id": int(mal_id), "type": mtype},
                },
                headers={"User-Agent": APP_NAME, "Accept": "application/json"},
                timeout=4.5,
            )
            if resp.status_code == 200:
                media = ((resp.json() or {}).get("data") or {}).get("Media") or {}
                cover = media.get("coverImage") or {}
                raw = cover.get("extraLarge") or cover.get("large")
                if isinstance(raw, str) and is_allowed_image_url(raw):
                    candidate_url = raw
        except Exception as exc:
            logger.debug("AniList cover fallback failed for %s:%s: %s", mtype, mal_id, exc)

        # 2. Jikan v4 (MyAnimeList CDN fallback)
        if not candidate_url:
            jikan_kind = "manga" if mtype == "MANGA" else "anime"
            try:
                resp = requests.get(
                    f"https://api.jikan.moe/v4/{jikan_kind}/{int(mal_id)}",
                    headers={"User-Agent": APP_NAME, "Accept": "application/json"},
                    timeout=4.5,
                )
                if resp.status_code == 200:
                    imgs = ((resp.json() or {}).get("data") or {}).get("images") or {}
                    webp = imgs.get("webp") or {}
                    jpg = imgs.get("jpg") or {}
                    raw = (
                        webp.get("large_image_url")
                        or jpg.get("large_image_url")
                        or webp.get("image_url")
                        or jpg.get("image_url")
                    )
                    if isinstance(raw, str) and not _is_mal_questionmark(raw) and is_allowed_image_url(raw):
                        candidate_url = raw
            except Exception as exc:
                logger.debug("Jikan cover fallback failed for %s:%s: %s", mtype, mal_id, exc)
    else:
        # CHARACTER / PERSON: 1. Jikan v4 (MAL character/person IDs match Shikimori 1:1)
        jikan_kind = "characters" if mtype == "CHARACTER" else "people"
        try:
            resp = requests.get(
                f"https://api.jikan.moe/v4/{jikan_kind}/{int(mal_id)}",
                headers={"User-Agent": APP_NAME, "Accept": "application/json"},
                timeout=4.5,
            )
            if resp.status_code == 200:
                imgs = ((resp.json() or {}).get("data") or {}).get("images") or {}
                webp = imgs.get("webp") or {}
                jpg = imgs.get("jpg") or {}
                raw = (
                    webp.get("image_url")
                    or jpg.get("image_url")
                    or webp.get("large_image_url")
                    or jpg.get("large_image_url")
                )
                if isinstance(raw, str) and not _is_mal_questionmark(raw) and is_allowed_image_url(raw):
                    candidate_url = raw
        except Exception as exc:
            logger.debug("Jikan portrait fallback failed for %s:%s: %s", mtype, mal_id, exc)

        # 2. Shikimori GraphQL poster fallback
        if not candidate_url:
            gql_field = "characters" if mtype == "CHARACTER" else "people"
            try:
                gql_data = fetch_graphql(
                    f'query ($ids: String!) {{ {gql_field}(ids: $ids, limit: 1) {{ poster {{ originalUrl mainUrl }} }} }}',
                    {"ids": str(int(mal_id))},
                    headers={"User-Agent": APP_NAME},
                    ttl=3600,
                )
                rows = gql_data.get(gql_field) if isinstance(gql_data, dict) else None
                if isinstance(rows, list) and rows:
                    poster = (rows[0] or {}).get("poster") or {}
                    raw = poster.get("originalUrl") or poster.get("mainUrl")
                    if isinstance(raw, str) and "missing_" not in raw and is_allowed_image_url(raw):
                        candidate_url = raw
            except Exception as exc:
                logger.debug("Shikimori GraphQL portrait fallback failed for %s:%s: %s", mtype, mal_id, exc)

    ttl = _FALLBACK_POSTER_TTL_FOUND if candidate_url else _FALLBACK_POSTER_TTL_MISS
    _fallback_poster_cache[cache_key] = (candidate_url, now + ttl)
    return candidate_url


def _fetch_and_cache_allowed_image(fetch_url: str, cache_dir: str, filename: str):
    """Safely download an allowlisted image URL, validate it, atomically cache it, and return Flask response."""
    if not is_allowed_image_url(fetch_url):
        return None
    if not filename or not re.fullmatch(r"[A-Za-z0-9_.-]{1,128}", filename) or ".." in filename:
        return None
    safe_cache_dir = os.path.normpath(os.path.realpath(cache_dir))
    filepath = os.path.normpath(os.path.join(safe_cache_dir, filename))
    if not filepath.startswith(safe_cache_dir + os.sep):
        return None

    parsed_cur = urlparse(fetch_url)
    cur_host = (parsed_cur.hostname or "").lower()
    cur_port = f":{parsed_cur.port}" if parsed_cur.port else ""
    cur_query = f"?{parsed_cur.query}" if parsed_cur.query else ""
    safe_fetch_url = f"{parsed_cur.scheme}://{cur_host}{cur_port}{parsed_cur.path or '/'}{cur_query}"

    max_img_bytes = 15 * 1024 * 1024
    sess = _get_safe_media_session()
    try:
        with sess.get(
            safe_fetch_url,
            headers={"User-Agent": APP_NAME},
            timeout=5.0,
            stream=True,
            allow_redirects=False,
        ) as r:
            if r.status_code != 200:
                return None
            content_type = r.headers.get("Content-Type", "")
            chunks = []
            total_bytes = 0
            for chunk in r.iter_content(chunk_size=64 * 1024):
                if chunk:
                    chunks.append(chunk)
                    total_bytes += len(chunk)
                    if total_bytes > max_img_bytes:
                        return None
            content = b"".join(chunks)
            if not is_valid_image_content(content, content_type):
                return None

            tmp_name = f"{filename}.{uuid.uuid4().hex}.tmp"
            tmp_path = os.path.normpath(os.path.join(safe_cache_dir, tmp_name))
            if not tmp_path.startswith(safe_cache_dir + os.sep):
                return None
            try:
                with open(tmp_path, "wb") as f:
                    f.write(content)
                os.replace(tmp_path, filepath)
            finally:
                if os.path.exists(tmp_path):
                    try:
                        os.remove(tmp_path)
                    except OSError:
                        pass
            response = send_from_directory(safe_cache_dir, filename)
            response.headers["Cache-Control"] = "public, max-age=31536000, immutable"
            return response
    except Exception as exc:
        logger.debug("Fallback image download failed for %s: %s", fetch_url, exc)
        return None
    finally:
        sess.close()


def _is_failed_image_cached(url):
    expires_at = _failed_image_urls.get(url)
    if expires_at is None:
        return False
    if time.time() < expires_at:
        return True
    _failed_image_urls.pop(url, None)
    return False


def _mark_failed_image(url, reason):
    _failed_image_urls[url] = time.time() + FAILED_IMAGE_TTL_SEC
    logger.info(
        "Cached failed image URL (reason=%s, ttl=%ds, active=%d): %s",
        reason,
        FAILED_IMAGE_TTL_SEC,
        len(_failed_image_urls),
        url,
    )

ALLOWED_IMAGE_HOSTS = {
    "shikimori.one",
    "shikimori.io",
    "shikimori.me",
    "desu.shikimori.one",
    "desu.shikimori.io",
    "desu.shikimori.me",
    "dere.shikimori.one",
    "dere.shikimori.io",
    "dere.shikimori.me",
    "camo-v3.shikimori.io",
    "camo-v3.shikimori.one",
    "camo-v3.shikimori.me",
    "nyaa.si",
    "nyaa.iss.one",
    "img.youtube.com",
    "i.ytimg.com",
    "i9.ytimg.com",
    "youtube.com",
    "www.youtube.com",
    "cdn.myanimelist.net",
    "s4.anilist.co",
    "artworks.thetvdb.com",
    "assets.fanart.tv",
    "image.tmdb.org",
    "media.kitsu.app",
    "media.kitsu.io",
    "raw.githubusercontent.com",
    "images.weserv.nl",
    "imgur.com",
    "i.imgur.com",
    "vk.com",
    "userapi.com",
    "vkuser.net",
    "i.redd.it",
    "preview.redd.it",
    "cdn.discordapp.com",
    "media.discordapp.net",
    "okcdn.ru",
    "iv.okcdn.ru",
}

ALLOWED_HOST_SUFFIXES = (
    ".shikimori.one",
    ".shikimori.io",
    ".shikimori.me",
    ".youtube.com",
    ".ytimg.com",
    ".myanimelist.net",
    ".anilist.co",
    ".thetvdb.com",
    ".fanart.tv",
    ".tmdb.org",
    ".kitsu.app",
    ".kitsu.io",
    ".imgur.com",
    ".userapi.com",
    ".vk.me",
    ".vk.com",
    ".redd.it",
    ".discordapp.com",
    ".discordapp.net",
    ".okcdn.ru",
    ".ok.ru",
)


import urllib3.util.connection as urllib_conn
from requests.adapters import HTTPAdapter
from urllib3.connection import HTTPConnection, HTTPSConnection
from urllib3.connectionpool import HTTPConnectionPool, HTTPSConnectionPool
from urllib3.poolmanager import PoolManager


def _safe_create_connection(address, *args, **kwargs):
    """Enforce socket-level IP validation right at connection time to defeat DNS rebinding attacks."""
    host, port = address
    try:
        addrinfo = socket.getaddrinfo(host, port, socket.AF_UNSPEC, socket.SOCK_STREAM)
        for *_, sockaddr in addrinfo:
            ip = ipaddress.ip_address(sockaddr[0])
            if (
                ip.is_private
                or ip.is_loopback
                or ip.is_link_local
                or ip.is_reserved
                or ip.is_multicast
                or ip.is_unspecified
            ):
                raise OSError(f"SSRF blocked: connection to private address {ip} forbidden")
    except (socket.gaierror, ValueError) as exc:
        raise OSError(f"SSRF DNS resolution failed for {host}: {exc}") from exc

    return urllib_conn.create_connection(address, *args, **kwargs)


class SafeHTTPConnection(HTTPConnection):
    def _new_conn(self) -> socket.socket:
        return _safe_create_connection(
            (self._dns_host, self.port),
            self.timeout,
            source_address=self.source_address,
            socket_options=self.socket_options,
        )


class SafeHTTPSConnection(HTTPSConnection):
    def _new_conn(self) -> socket.socket:
        return _safe_create_connection(
            (self._dns_host, self.port),
            self.timeout,
            source_address=self.source_address,
            socket_options=self.socket_options,
        )


class SafeHTTPConnectionPool(HTTPConnectionPool):
    ConnectionCls = SafeHTTPConnection


class SafeHTTPSConnectionPool(HTTPSConnectionPool):
    ConnectionCls = SafeHTTPSConnection


class SafeHTTPAdapter(HTTPAdapter):
    def init_poolmanager(self, connections, maxsize, block=False, **pool_kwargs):
        self.poolmanager = PoolManager(
            num_pools=connections,
            maxsize=maxsize,
            block=block,
            **pool_kwargs
        )
        self.poolmanager.pool_classes_by_scheme = {
            "http": SafeHTTPConnectionPool,
            "https": SafeHTTPSConnectionPool,
        }


def _get_safe_media_session() -> requests.Session:
    """Session equipped with per-socket SSRF DNS rebinding protection."""
    sess = requests.Session()
    adapter = SafeHTTPAdapter()
    sess.mount("http://", adapter)
    sess.mount("https://", adapter)
    return sess


def _is_private_host(hostname: str) -> bool:
    """Return True if hostname is a private/loopback/link-local/multicast/reserved address."""
    if not hostname:
        return True
    h = hostname.strip().lower().strip("[]")
    if h in ("localhost", "0.0.0.0"):
        return True
    try:
        ip = ipaddress.ip_address(h)
        return (
            ip.is_private
            or ip.is_loopback
            or ip.is_link_local
            or ip.is_reserved
            or ip.is_multicast
            or ip.is_unspecified
        )
    except ValueError:
        try:
            resolved_ip = socket.gethostbyname(h)
            ip = ipaddress.ip_address(resolved_ip)
            return (
                ip.is_private
                or ip.is_loopback
                or ip.is_link_local
                or ip.is_reserved
                or ip.is_multicast
                or ip.is_unspecified
            )
        except (socket.gaierror, ValueError):
            return False


def is_valid_image_content(content: bytes, content_type: str = "") -> bool:
    """Validate image magic bytes and content-type header."""
    if not content or len(content) < 8:
        return False

    if content_type:
        ct = content_type.lower().split(";")[0].strip()
        if not ct.startswith("image/"):
            return False

    # JPEG: \xff\xd8\xff
    if content[:3] == b"\xff\xd8\xff":
        return True
    # PNG: \x89PNG\r\n\x1a\n
    if content[:8] == b"\x89PNG\r\n\x1a\n":
        return True
    # GIF: GIF87a or GIF89a
    if content[:6] in (b"GIF87a", b"GIF89a"):
        return True
    # WebP: RIFF ... WEBP
    if len(content) >= 12 and content[:4] == b"RIFF" and content[8:12] == b"WEBP":
        return True
    # AVIF: ISO-BMFF container with an avif/avis brand
    if (
        len(content) >= 12
        and content[4:8] == b"ftyp"
        and content[8:12] in (b"avif", b"avis")
    ):
        return True

    return False


def is_allowed_image_url(url_str):
    """Возвращает True, если URL разрешён для проксирования."""
    try:
        parsed = urlparse(url_str)
        if parsed.scheme not in ("http", "https"):
            return False
        hostname = (parsed.hostname or "").lower()
        if not hostname or _is_private_host(hostname):
            return False
        if hostname in ALLOWED_IMAGE_HOSTS or any(hostname.endswith(sfx) for sfx in ALLOWED_HOST_SUFFIXES):
            return True
        return False
    except Exception as exc:
        logger.debug("Ошибка проверки URL '%s': %s", url_str, exc)
        return False


def cleanup_img_cache(cache_dir: str, force: bool = False) -> None:
    """Удаляет старые файлы из img_cache/ по LRU-политике.

    Запускается автоматически раз в час (через IMG_CACHE_CLEANUP_INTERVAL) или force=True.
    Удаляет файлы старше IMG_CACHE_MAX_AGE_SEC и/или при превышении IMG_CACHE_MAX_SIZE_BYTES.
    """
    global _img_cache_last_cleanup
    if not force:
        if not _img_cache_cleanup_lock.acquire(blocking=False):
            return
        try:
            now = time.time()
            if now - _img_cache_last_cleanup < IMG_CACHE_CLEANUP_INTERVAL:
                return
            _img_cache_last_cleanup = now
        finally:
            _img_cache_cleanup_lock.release()

    try:
        if not os.path.isdir(cache_dir):
            return

        now = time.time()
        # Собираем все файлы с atime (время последнего обращения)
        entries = []
        total_size = 0
        for fname in os.listdir(cache_dir):
            fpath = os.path.join(cache_dir, fname)
            if not os.path.isfile(fpath):
                continue
            try:
                st = os.stat(fpath)
                entries.append((st.st_atime, fpath, st.st_size))
                total_size += st.st_size
            except OSError:
                continue

        removed_count = 0
        removed_size = 0

        # Шаг 1: удаляем файлы старше 30 дней
        for atime, fpath, size in entries:
            if now - atime > IMG_CACHE_MAX_AGE_SEC:
                try:
                    os.remove(fpath)
                    removed_count += 1
                    removed_size += size
                    total_size -= size
                except OSError:
                    pass

        # Шаг 2: если кэш всё ещё превышает лимит, удаляем наиболее старые (по atime)
        if total_size > IMG_CACHE_MAX_SIZE_BYTES:
            # Перестраиваем актуальные записи (исключаем уже удалённые)
            existing = [(a, p, s) for a, p, s in entries if os.path.exists(p)]
            existing.sort()  # самые старые atime — первые
            for atime, fpath, size in existing:
                if total_size <= IMG_CACHE_MAX_SIZE_BYTES:
                    break
                try:
                    os.remove(fpath)
                    removed_count += 1
                    removed_size += size
                    total_size -= size
                except OSError:
                    pass

        if removed_count:
            logger.info(
                "img_cache очищена: удалено %d файлов (%.1f МБ), осталось %.1f МБ",
                removed_count, removed_size / 1024 / 1024, total_size / 1024 / 1024
            )
        else:
            logger.debug("img_cache очистка: удалять нечего (%.1f МБ)", total_size / 1024 / 1024)

    except Exception as exc:
        logger.warning("Ошибка при очистке img_cache: %s", exc)


@media_bp.route("/cache/img", methods=["GET"])
def cache_img():
    # Extract full URL while preserving unencoded nested query strings (e.g. camo HMAC tokens).
    qs = request.query_string.decode("utf-8", errors="ignore")
    if qs.startswith("url="):
        raw_target = qs[4:]
        if raw_target[:16].lower().startswith(("http%3a", "https%3a")):
            img_url = request.args.get("url")
        else:
            img_url = raw_target
    else:
        img_url = request.args.get("url")

    if not img_url:
        logger.warning("Image cache request without URL")
        return jsonify({"error": "Missing URL"}), 400

    img_url = unwrap_camo_url(img_url)

    # Быстрый возврат для ранее проверенных недоступных/битых картинок (с TTL)
    if _is_failed_image_cached(img_url):
        return jsonify({"error": "Image unavailable"}), 404

    # Защита от SSRF и Open Redirect: разрешены только домены из allowlist
    if not is_allowed_image_url(img_url):
        logger.warning("Disallowed image cache host attempted: %s", img_url)
        return jsonify({"error": "Forbidden host"}), 403

    _SAFE_EXTS = {
        "jpg": "jpg",
        "jpeg": "jpeg",
        "png": "png",
        "gif": "gif",
        "webp": "webp",
        "avif": "avif",
    }
    clean_url = img_url.split("?")[0]
    raw_ext = clean_url.split(".")[-1].lower()
    ext = _SAFE_EXTS.get(raw_ext, "jpg")

    cache_dir = os.path.realpath(
        os.getenv("IMG_CACHE_DIR") or os.path.join(current_app.root_path, "static", "img_cache")
    )
    os.makedirs(cache_dir, exist_ok=True)

    # Фоновая очистка старых файлов не чаще раза в час через управляемый thread pool
    global _img_cache_last_cleanup
    if time.time() - _img_cache_last_cleanup > IMG_CACHE_CLEANUP_INTERVAL:
        background_executor.submit(cleanup_img_cache, cache_dir)

    filename = f"{hashlib.md5(img_url.encode('utf-8')).hexdigest()}.{ext}"
    filepath = os.path.realpath(os.path.join(cache_dir, filename))
    if os.path.commonpath([cache_dir, filepath]) != cache_dir:
        return jsonify({"error": "Invalid cache path"}), 400

    if os.path.exists(filepath):
        logger.debug("Image cache hit: %s", filename)
        response = send_from_directory(cache_dir, filename)
        response.headers['Cache-Control'] = 'public, max-age=31536000, immutable'
        return response

    max_img_bytes = 15 * 1024 * 1024  # 15MB
    max_redirects = 3
    try:
        sess = _get_safe_media_session()
        try:
            current_url = img_url
            r = None
            for _hop in range(max_redirects + 1):
                if not is_allowed_image_url(current_url):
                    return jsonify({"error": "Forbidden host"}), 403
                parsed_cur = urlparse(current_url)
                cur_host = (parsed_cur.hostname or "").lower()
                cur_port = f":{parsed_cur.port}" if parsed_cur.port else ""
                cur_query = f"?{parsed_cur.query}" if parsed_cur.query else ""
                safe_fetch_url = f"{parsed_cur.scheme}://{cur_host}{cur_port}{parsed_cur.path or '/'}{cur_query}"

                req_headers = {"User-Agent": APP_NAME}
                if cur_host == "shikimori.one" or cur_host.endswith(".shikimori.one") or cur_host == "shikimori.io" or cur_host.endswith(".shikimori.io"):
                    req_headers["Referer"] = "https://shikimori.io/"

                r = sess.get(
                    safe_fetch_url,
                    headers=req_headers,
                    timeout=5.0,
                    stream=True,
                    allow_redirects=False,
                )
                if r.status_code in (301, 302, 303, 307, 308):
                    location = r.headers.get("Location")
                    r.close()
                    if not location:
                        _mark_failed_image(img_url, "invalid_redirect")
                        return jsonify({"error": "Invalid redirect"}), 404
                    next_url = unwrap_camo_url(urljoin(current_url, location))
                    if not is_allowed_image_url(next_url):
                        logger.warning(
                            "Blocked SSRF redirect from %s to disallowed host %s",
                            current_url,
                            next_url,
                        )
                        return jsonify({"error": "Forbidden host"}), 403
                    current_url = next_url
                    continue
                break
            else:
                logger.warning("Too many redirects fetching image: %s", img_url)
                _mark_failed_image(img_url, "too_many_redirects")
                return jsonify({"error": "Too many redirects"}), 404

            with r:
                if r.status_code != 200:
                    logger.warning("Image download failed (%s): %s", r.status_code, img_url)
                    media_info = _extract_shikimori_media_id(img_url)
                    if media_info:
                        fb_url = _resolve_fallback_poster_url(media_info[0], media_info[1])
                        if fb_url:
                            fb_resp = _fetch_and_cache_allowed_image(fb_url, cache_dir, filename)
                            if fb_resp is not None:
                                return fb_resp
                    if r.status_code != 429 and r.status_code < 500:
                        _mark_failed_image(img_url, f"http_{r.status_code}")
                    return jsonify({"error": "Image unavailable"}), 404

                # Проверка заголовка Content-Length заранее
                content_length = r.headers.get("Content-Length")
                if content_length:
                    try:
                        if int(content_length) > max_img_bytes:
                            logger.warning("Image too large according to Content-Length (%s bytes): %s", content_length, img_url)
                            _mark_failed_image(img_url, "too_large_header")
                            return jsonify({"error": "Image too large"}), 400
                    except (ValueError, TypeError):
                        pass

                content_type = r.headers.get("Content-Type", "")
                chunks = []
                total_bytes = 0
                for chunk in r.iter_content(chunk_size=64 * 1024):
                    if chunk:
                        chunks.append(chunk)
                        total_bytes += len(chunk)
                        if total_bytes > max_img_bytes:
                            logger.warning("Image exceeded 15MB limit during streaming: %s", img_url)
                            _mark_failed_image(img_url, "too_large_stream")
                            return jsonify({"error": "Image too large"}), 400

                content = b"".join(chunks)
                if not is_valid_image_content(content, content_type):
                    logger.warning("Invalid image content or MIME type (%s) for %s", content_type, img_url)
                    _mark_failed_image(img_url, "invalid_content")
                    return jsonify({"error": "Invalid image format"}), 400

                # Atomic write: concurrent requests must never observe a partial file.
                tmp_name = f"{filename}.{uuid.uuid4().hex}.tmp"
                tmp_path = os.path.realpath(os.path.join(cache_dir, tmp_name))
                if os.path.commonpath([cache_dir, tmp_path]) != cache_dir:
                    return jsonify({"error": "Invalid cache path"}), 400
                try:
                    with open(tmp_path, "wb") as f:
                        f.write(content)
                    os.replace(tmp_path, filepath)
                finally:
                    if os.path.exists(tmp_path):
                        try:
                            os.remove(tmp_path)
                        except OSError:
                            pass
                logger.debug("Image cached: %s", filename)
                response = send_from_directory(cache_dir, filename)
                response.headers['Cache-Control'] = 'public, max-age=31536000, immutable'
                return response
        finally:
            sess.close()

    except requests.RequestException as exc:
        logger.warning("Image cache network error for %s: %s", img_url, exc)
        media_info = _extract_shikimori_media_id(img_url)
        if media_info:
            fb_url = _resolve_fallback_poster_url(media_info[0], media_info[1])
            if fb_url:
                fb_resp = _fetch_and_cache_allowed_image(fb_url, cache_dir, filename)
                if fb_resp is not None:
                    return fb_resp
    except Exception as exc:
        logger.warning("Unexpected error caching image %s: %s", img_url, exc)

    return jsonify({"error": "Image error"}), 404


@media_bp.route("/api/poster_fallback/<media_type>/<int:mal_id>")
def poster_fallback(media_type, mal_id):
    """Fetch and cache a fallback cover/portrait from AniList, MyAnimeList (Jikan), or Shikimori GraphQL."""
    allowed_kinds = {
        "anime": "anime",
        "manga": "manga",
        "character": "character",
        "person": "person",
    }
    safe_kind = allowed_kinds.get(str(media_type).lower())
    if not safe_kind:
        return jsonify({"error": "Invalid media target"}), 400

    safe_id = int(mal_id)
    if safe_id <= 0:
        return jsonify({"error": "Invalid media target"}), 400

    cache_dir = os.path.normpath(
        os.path.realpath(
            os.getenv("IMG_CACHE_DIR") or os.path.join(current_app.root_path, "static", "img_cache")
        )
    )
    os.makedirs(cache_dir, exist_ok=True)
    filename = f"fallback_{safe_kind}_{safe_id}.jpg"
    filepath = os.path.normpath(os.path.join(cache_dir, filename))
    if not filepath.startswith(cache_dir + os.sep):
        return jsonify({"error": "Invalid cache path"}), 400

    if os.path.exists(filepath):
        response = send_from_directory(cache_dir, filename)
        response.headers["Cache-Control"] = "public, max-age=31536000, immutable"
        return response

    fb_url = _resolve_fallback_poster_url(safe_kind.upper(), safe_id)
    if not fb_url:
        return jsonify({"error": "Poster not found"}), 404

    fb_resp = _fetch_and_cache_allowed_image(fb_url, cache_dir, filename)
    if fb_resp is not None:
        return fb_resp
    return jsonify({"error": "Poster unavailable"}), 404
