"""
Local JVM sidecar client for `kotatsu-parsers-redo` (`manga-bridge`).

Manages lazy startup, health checking, caching, and HTTP communication with
the local `manga-bridge-all.jar` service (127.0.0.1:8091), exposing 1,300+
manga sources from the Kotatsu/Futon parser ecosystem.
"""

from __future__ import annotations

import atexit
import glob
import logging
import os
import re
import shutil
import subprocess
import threading
import time
from typing import Any
from urllib.parse import urlparse

import requests

from services.cache_utils import BoundedDict

logger = logging.getLogger("shikimxapp.manga_bridge")

_PROJECT_ROOT = os.path.dirname(os.path.dirname(os.path.abspath(__file__)))
_DEFAULT_PORT = int(os.getenv("MANGA_BRIDGE_PORT", "8091"))
_DEFAULT_BRIDGE_URL = f"http://127.0.0.1:{_DEFAULT_PORT}"
_BRIDGE_URL = (os.getenv("MANGA_BRIDGE_URL") or _DEFAULT_BRIDGE_URL).rstrip("/")
_JAR_PATH = os.path.join(_PROJECT_ROOT, "manga-bridge", "build", "libs", "manga-bridge-all.jar")

_SOURCE_NAME_RE = re.compile(r"^[A-Za-z0-9_-]{1,64}$")

_start_lock = threading.Lock()
_bridge_proc: subprocess.Popen | None = None
_last_start_attempt = 0.0
_START_RETRY_COOLDOWN = 15.0

_sources_cache = BoundedDict(maxsize=32)
_search_cache = BoundedDict(maxsize=256)
_chapters_cache = BoundedDict(maxsize=256)
_pages_cache = BoundedDict(maxsize=256)

_SOURCES_TTL = 3600.0
_SEARCH_TTL = 300.0
_CHAPTERS_TTL = 300.0
_PAGES_TTL = 600.0


def is_valid_source_name(source: str) -> bool:
    return bool(source and _SOURCE_NAME_RE.match(source))


def is_safe_manga_url(raw_url: str) -> bool:
    """Validate that a manga/chapter/page URL is a safe relative path or public http(s) URL."""
    if not raw_url or len(raw_url) > 2048:
        return False
    url = raw_url.strip()
    if any(ch in url for ch in ("\r", "\n", "\x00")):
        return False
    # Relative URLs (e.g. "/manga/berserk" or "12345") are resolved by Kotatsu parsers against their own domain
    if not "://" in url:
        return not url.startswith("//")
    parsed = urlparse(url)
    if parsed.scheme not in ("http", "https"):
        return False
    host = (parsed.hostname or "").lower()
    if not host:
        return False
    if host in ("localhost", "127.0.0.1", "0.0.0.0", "::1") or host.endswith(".local"):
        return False
    return True


def _find_java_executable() -> str | None:
    """Locate a Java 17+ executable across JAVA_HOME, PATH, and standard Windows JDK paths."""
    java_home = os.getenv("JAVA_HOME")
    if java_home:
        candidate = os.path.join(java_home, "bin", "java.exe" if os.name == "nt" else "java")
        if os.path.isfile(candidate):
            return candidate

    in_path = shutil.which("java")
    if in_path:
        return in_path

    if os.name == "nt":
        patterns = [
            r"C:\Program Files\Eclipse Adoptium\jdk-*\bin\java.exe",
            r"C:\Program Files\Java\jdk-*\bin\java.exe",
            r"C:\Program Files\Microsoft\jdk-*\bin\java.exe",
            r"C:\Program Files\Zulu\zulu-*\bin\java.exe",
        ]
        for pattern in patterns:
            matches = sorted(glob.glob(pattern), reverse=True)
            if matches:
                return matches[0]
    return None


def _is_bridge_healthy(timeout: float = 1.5) -> dict[str, Any] | None:
    try:
        resp = requests.get(f"{_BRIDGE_URL}/health", timeout=timeout)
        if resp.status_code == 200:
            data = resp.json()
            if isinstance(data, dict) and data.get("ok"):
                return data
    except Exception as exc:
        logger.debug("manga-bridge health probe failed: %s", exc)
    return None


def _shutdown_bridge() -> None:
    global _bridge_proc
    proc = _bridge_proc
    _bridge_proc = None
    if proc is not None and proc.poll() is None:
        try:
            proc.terminate()
            proc.wait(timeout=3)
        except Exception as exc:
            logger.debug("Graceful manga-bridge terminate failed, forcing kill: %s", exc)
            try:
                proc.kill()
            except Exception as kill_exc:
                logger.debug("Failed to force-kill manga-bridge process: %s", kill_exc)


atexit.register(_shutdown_bridge)


def ensure_bridge_running() -> tuple[bool, str]:
    """Ensure the local `manga-bridge` JVM process is running and healthy."""
    global _bridge_proc, _last_start_attempt

    if _is_bridge_healthy(timeout=1.0):
        return True, "ok"

    # Only auto-spawn when targeting localhost
    parsed = urlparse(_BRIDGE_URL)
    if (parsed.hostname or "") not in ("127.0.0.1", "localhost"):
        return False, "Внешний сервис manga-bridge недоступен"

    with _start_lock:
        if _is_bridge_healthy(timeout=1.0):
            return True, "ok"

        if not os.path.isfile(_JAR_PATH):
            return False, "Сервис manga-bridge не собран (отсутствует manga-bridge-all.jar)"

        java_bin = _find_java_executable()
        if not java_bin:
            return False, "Не найдена Java (JDK 17+) для запуска manga-bridge"

        now = time.time()
        if _bridge_proc is not None and _bridge_proc.poll() is None:
            # Already starting up — wait briefly
            pass
        elif now - _last_start_attempt < _START_RETRY_COOLDOWN:
            return False, "manga-bridge запускается или временно недоступен"
        else:
            _last_start_attempt = now
            env = os.environ.copy()
            env["MANGA_BRIDGE_PORT"] = str(parsed.port or _DEFAULT_PORT)
            creationflags = 0
            if os.name == "nt":
                creationflags = getattr(subprocess, "CREATE_NO_WINDOW", 0)
            try:
                logger.info("Starting manga-bridge JVM service via %s", java_bin)
                _bridge_proc = subprocess.Popen(
                    [java_bin, "-Xms64m", "-Xmx512m", "-jar", _JAR_PATH],
                    cwd=os.path.join(_PROJECT_ROOT, "manga-bridge"),
                    env=env,
                    stdout=subprocess.DEVNULL,
                    stderr=subprocess.DEVNULL,
                    creationflags=creationflags,
                )
            except Exception as exc:
                logger.error("Failed to start manga-bridge: %s", exc)
                return False, f"Ошибка запуска manga-bridge: {exc}"

        deadline = time.time() + 18.0
        while time.time() < deadline:
            if _is_bridge_healthy(timeout=1.0):
                logger.info("manga-bridge is ready at %s", _BRIDGE_URL)
                return True, "ok"
            if _bridge_proc is not None and _bridge_proc.poll() is not None:
                return False, f"manga-bridge завершился с кодом {_bridge_proc.returncode}"
            time.sleep(0.4)

    return False, "Превышено время ожидания запуска manga-bridge"


def get_status() -> dict[str, Any]:
    """Return current status of the manga-bridge service."""
    health = _is_bridge_healthy(timeout=1.0)
    if health:
        return {
            "available": True,
            "sources_count": health.get("sources_total") or health.get("sources_count") or 0,
            "sources_ru": health.get("sources_ru", 0),
            "engine": health.get("engine", "kotatsu-parsers-redo"),
            "revision": health.get("revision", ""),
            "jar_exists": os.path.isfile(_JAR_PATH),
        }
    return {
        "available": False,
        "sources_count": 0,
        "engine": "kotatsu-parsers-redo",
        "jar_exists": os.path.isfile(_JAR_PATH),
        "java_found": bool(_find_java_executable()),
    }


def list_sources(lang: str | None = None, include_nsfw: bool = False) -> list[dict[str, Any]]:
    """List available manga sources from kotatsu-parsers-redo."""
    norm_lang = (lang or "").strip().lower()[:8]
    cache_key = f"{norm_lang}:{int(include_nsfw)}"
    now = time.time()
    cached = _sources_cache.get(cache_key)
    if cached is not None and now < cached[1]:
        return cached[0]

    ok, err = ensure_bridge_running()
    if not ok:
        raise RuntimeError(err)

    params: dict[str, str] = {"nsfw": "true" if include_nsfw else "false"}
    if norm_lang:
        params["lang"] = norm_lang

    resp = requests.get(f"{_BRIDGE_URL}/sources", params=params, timeout=15)
    resp.raise_for_status()
    data = resp.json()
    sources = data.get("sources") if isinstance(data, dict) else []
    if not isinstance(sources, list):
        sources = []

    _sources_cache[cache_key] = (sources, now + _SOURCES_TTL)
    return sources


def search_manga(
    query: str,
    source: str | None = None,
    lang: str = "ru",
    limit: int = 20,
    alt_query: str | None = None,
) -> dict[str, Any]:
    """Search manga across a specific Kotatsu source or top sources for a language."""
    clean_q = (query or "").strip()[:120]
    clean_alt = (alt_query or "").strip()[:120]
    if not clean_q and not clean_alt:
        return {"results": [], "errors": []}

    clean_source = (source or "").strip()
    if clean_source and not is_valid_source_name(clean_source):
        raise ValueError("Invalid manga source identifier")

    clean_lang = (lang or "ru").strip().lower()[:8]
    safe_limit = max(1, min(int(limit or 20), 40))

    cache_key = f"{clean_source}|{clean_lang}|{safe_limit}|{clean_q.lower()}|{clean_alt.lower()}"
    now = time.time()
    cached = _search_cache.get(cache_key)
    if cached is not None and now < cached[1]:
        return cached[0]

    ok, err = ensure_bridge_running()
    if not ok:
        raise RuntimeError(err)

    params: dict[str, str] = {
        "q": clean_q,
        "lang": clean_lang,
        "limit": str(safe_limit),
    }
    if clean_alt:
        params["alt"] = clean_alt
    if clean_source:
        params["source"] = clean_source

    resp = requests.get(f"{_BRIDGE_URL}/search", params=params, timeout=28)
    resp.raise_for_status()
    raw = resp.json()
    if isinstance(raw, dict):
        items = raw.get("results")
        if items is None:
            items = raw.get("items")
        payload = {
            "results": items if isinstance(items, list) else [],
            "errors": raw.get("errors") if isinstance(raw.get("errors"), list) else [],
        }
    else:
        payload = {"results": [], "errors": []}

    _search_cache[cache_key] = (payload, now + _SEARCH_TTL)
    return payload


def get_chapters(source: str, url: str, title: str = "") -> dict[str, Any]:
    """Fetch chapter list for a specific manga on a Kotatsu source."""
    if not is_valid_source_name(source):
        raise ValueError("Invalid manga source identifier")
    if not is_safe_manga_url(url):
        raise ValueError("Invalid manga URL")

    cache_key = f"{source}|{url}"
    now = time.time()
    cached = _chapters_cache.get(cache_key)
    if cached is not None and now < cached[1]:
        return cached[0]

    ok, err = ensure_bridge_running()
    if not ok:
        raise RuntimeError(err)

    params = {"source": source, "url": url, "title": (title or "")[:160]}
    resp = requests.get(f"{_BRIDGE_URL}/chapters", params=params, timeout=25)
    resp.raise_for_status()
    payload = resp.json()
    if not isinstance(payload, dict):
        payload = {"chapters": []}

    _chapters_cache[cache_key] = (payload, now + _CHAPTERS_TTL)
    return payload


def get_pages(source: str, url: str) -> dict[str, Any]:
    """Fetch page list for a specific chapter on a Kotatsu source."""
    if not is_valid_source_name(source):
        raise ValueError("Invalid manga source identifier")
    if not is_safe_manga_url(url):
        raise ValueError("Invalid chapter URL")

    cache_key = f"{source}|{url}"
    now = time.time()
    cached = _pages_cache.get(cache_key)
    if cached is not None and now < cached[1]:
        return cached[0]

    ok, err = ensure_bridge_running()
    if not ok:
        raise RuntimeError(err)

    params = {"source": source, "url": url}
    resp = requests.get(f"{_BRIDGE_URL}/pages", params=params, timeout=25)
    resp.raise_for_status()
    payload = resp.json()
    if not isinstance(payload, dict):
        payload = {"pages": []}

    _pages_cache[cache_key] = (payload, now + _PAGES_TTL)
    return payload


def fetch_page_image(source: str, url: str) -> tuple[bytes, str] | None:
    """Proxy a manga page image through manga-bridge (applies source headers/Referer/descrambling)."""
    if not is_valid_source_name(source):
        raise ValueError("Invalid manga source identifier")
    if not is_safe_manga_url(url):
        raise ValueError("Invalid page image URL")

    ok, err = ensure_bridge_running()
    if not ok:
        raise RuntimeError(err)

    resp = requests.get(
        f"{_BRIDGE_URL}/image",
        params={"source": source, "url": url},
        timeout=25,
    )
    if resp.status_code != 200:
        return None

    content_type = resp.headers.get("Content-Type", "image/jpeg").split(";")[0].strip().lower()
    if not content_type.startswith("image/"):
        content_type = "image/jpeg"
    return resp.content, content_type
