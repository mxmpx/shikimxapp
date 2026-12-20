from concurrent.futures import Future, ThreadPoolExecutor
import ipaddress
import logging
import re
import socket
import threading
import time
from urllib.parse import quote, unquote, urljoin, urlparse

import requests
from requests.adapters import HTTPAdapter
from urllib3.util.retry import Retry

from services.cache_utils import BoundedDict

logger = logging.getLogger("shikimxapp.stream_resolver")

_RESOLVE_CACHE = BoundedDict(maxsize=300)
_RESOLVE_LOCK = threading.Lock()
_RESOLVE_TTL = 900  # 15 minutes (CDN signed URLs expire)

# Cache safe public host DNS checks for 10 minutes so every .ts chunk skips socket.getaddrinfo
_SAFE_HOST_CACHE = BoundedDict(maxsize=500)
_SAFE_HOST_LOCK = threading.Lock()
_SAFE_HOST_TTL = 600

# Persistent keep-alive HTTP session for fast CDN segment proxying
_PROXY_SESSION_LOCK = threading.Lock()
_PROXY_SESSION: requests.Session | None = None

# Parallel HLS segment prefetcher + bounded RAM cache (~60-90 MB max)
_SEG_CACHE = BoundedDict(maxsize=48)
_SEG_LOCK = threading.Lock()
_SEG_INFLIGHT: dict[str, Future] = {}
_NEXT_SEGMENTS = BoundedDict(maxsize=2000)  # seg_url -> (referer, [next_url_1, ...])
_PREFETCH_POOL = ThreadPoolExecutor(max_workers=10, thread_name_prefix="hls-prefetch")
_SEG_TTL = 300  # 5 minutes
_SEG_MAX_BYTES = 12 * 1024 * 1024  # Only cache segments <= 12 MB
_PREFETCH_AHEAD = 6

_BROWSER_UA = (
    "Mozilla/5.0 (Windows NT 10.0; Win64; x64) "
    "AppleWebKit/537.36 (KHTML, like Gecko) Chrome/126.0.0.0 Safari/537.36"
)


def get_proxy_session() -> requests.Session:
    """Return a shared keep-alive requests.Session with connection pooling."""
    global _PROXY_SESSION
    with _PROXY_SESSION_LOCK:
        if _PROXY_SESSION is None:
            s = requests.Session()
            retry = Retry(
                total=2,
                connect=1,
                read=1,
                backoff_factor=0.2,
                status_forcelist=[502, 503, 504],
                allowed_methods=["GET", "HEAD"],
            )
            adapter = HTTPAdapter(pool_connections=32, pool_maxsize=64, max_retries=retry)
            s.mount("https://", adapter)
            s.mount("http://", adapter)
            s.headers.update({"User-Agent": _BROWSER_UA, "Connection": "keep-alive"})
            _PROXY_SESSION = s
        return _PROXY_SESSION


def is_safe_public_url(url: str) -> bool:
    """Block SSRF to localhost / private / link-local networks (with 10-min host cache)."""
    try:
        parsed = urlparse(url)
    except Exception:
        return False
    if parsed.scheme not in ("http", "https"):
        return False
    host = (parsed.hostname or "").strip().lower()
    if not host or host in ("localhost", "0.0.0.0") or host.endswith(".local"):
        return False
    port = parsed.port or (443 if parsed.scheme == "https" else 80)
    cache_key = (host, port)
    now = time.time()
    with _SAFE_HOST_LOCK:
        cached = _SAFE_HOST_CACHE.get(cache_key)
        if cached and now < cached[1]:
            return cached[0]

    is_safe = True
    try:
        ip = ipaddress.ip_address(host)
        is_safe = not (ip.is_private or ip.is_loopback or ip.is_link_local or ip.is_reserved)
    except ValueError:
        try:
            infos = socket.getaddrinfo(host, port)
            for info in infos:
                addr = info[4][0]
                ip = ipaddress.ip_address(addr)
                if ip.is_private or ip.is_loopback or ip.is_link_local or ip.is_reserved:
                    is_safe = False
                    break
        except Exception:
            # Allow if DNS is transient; requests will fail safely anyway
            is_safe = True

    with _SAFE_HOST_LOCK:
        _SAFE_HOST_CACHE[cache_key] = (is_safe, now + _SAFE_HOST_TTL)
    return is_safe


def _proxy_url(target_url: str, referer: str = "") -> str:
    qs = f"url={quote(target_url, safe='')}"
    if referer:
        qs += f"&ref={quote(referer, safe='')}"
    return f"/api/video/proxy?{qs}"


def _pick_player_parsers(url: str):
    """Return candidate anicli_api.player parser classes matching the embed URL."""
    u = url.lower()
    parsers = []
    try:
        if "kodik" in u or "aniqit" in u:
            from anicli_api.player.kodik import Kodik
            parsers.append(Kodik)
        if "cdn-iframe" in u or "cdnvideohub" in u or "videoframe" in u:
            from anicli_api.player.cdnvideohub import CdnVideoHub
            parsers.append(CdnVideoHub)
        if "aksor" in u:
            from anicli_api.player.aksor import Aksor
            parsers.append(Aksor)
        if "sibnet" in u:
            from anicli_api.player.sibnet import Sibnet
            parsers.append(Sibnet)
        if "aniboom" in u:
            from anicli_api.player.aniboom import Aniboom
            parsers.append(Aniboom)
    except Exception as exc:
        logger.debug("Failed to import anicli_api player parser for %s: %s", url, exc)
    return parsers


def _resolve_cdnvideohub(clean_url: str) -> list:
    """Resilient extractor for animego.me/cdn-iframe/... (handles missing voiceStudio keys and HLS-only responses)."""
    from types import SimpleNamespace
    from anicli_api.player.cdnvideohub import CdnVideoHub, CdnVideoHubAPI, PageParseCdnVideoData

    if "cdn-iframe/" not in clean_url:
        return []
    path = clean_url.split("cdn-iframe/", 1)[-1].strip("/")
    parts = path.split("/")
    if len(parts) < 4:
        return []
    dubber_name = unquote(parts[1]).strip().lower()
    try:
        season_num = int(parts[2])
        episode_num = int(parts[3])
    except ValueError:
        return []

    client = CdnVideoHub()
    headers = {"referer": "https://animego.me/", "User-Agent": _BROWSER_UA}
    resp = client.http.get(clean_url, headers=headers)
    opts = PageParseCdnVideoData(resp.text).parse()
    api_resp = CdnVideoHubAPI.get_params_from_page(
        client.http,
        pub=opts["data_publisher_id"],
        aggr=opts["data_aggregator"],
        id=opts["data_title_id"],
        headers=headers,
    )
    if not api_resp.is_ok:
        return []
    items = (api_resp.value or {}).get("items") or []
    vkid = None
    partial_vkid = None
    for item in items:
        if not isinstance(item, dict):
            continue
        if item.get("episode") == episode_num and item.get("season") == season_num:
            studio_l = str(item.get("voiceStudio") or "").strip().lower()
            if studio_l == dubber_name:
                vkid = item.get("vkId")
                break
            if not partial_vkid and studio_l and dubber_name and (dubber_name in studio_l or studio_l in dubber_name):
                partial_vkid = item.get("vkId")
    vkid = vkid or partial_vkid
    if not vkid:
        return []

    vid_resp = requests.get(
        f"https://plapi.cdnvideohub.com/api/v1/player/sv/video/{vkid}",
        headers=headers,
        timeout=10,
    )
    if vid_resp.status_code != 200:
        return []
    sources_map = (vid_resp.json() or {}).get("sources") or {}
    out = []
    mp4_keys = [
        ("mpegFullHdUrl", 1080),
        ("mpegHighUrl", 720),
        ("mpegMediumUrl", 480),
        ("mpegLowUrl", 360),
    ]
    for key, qual in mp4_keys:
        u = sources_map.get(key)
        if u:
            out.append(SimpleNamespace(type="mp4", quality=qual, url=u, headers={"Referer": "https://animego.me/"}))
    hls_url = sources_map.get("hlsUrl")
    if hls_url:
        out.append(SimpleNamespace(type="m3u8", quality=1080 if not out else 0, url=hls_url, headers={"Referer": "https://animego.me/"}))
    return out


def _probe_stream_source(v_url: str, v_type: str, referer: str = "") -> str:
    """Fast liveness check for a resolved direct stream URL.

    Returns:
      - 'ok'      : HTTP 200/206 with valid media/playlist content
      - 'dead'    : explicit HTTP 4xx/5xx or HTML error page instead of m3u8/video
      - 'unknown' : transient network timeout/error (keep as lower-priority fallback)
    """
    headers = {"User-Agent": _BROWSER_UA}
    if referer and is_safe_public_url(referer):
        headers["Referer"] = referer
    is_hls = v_type == "m3u8" or ".m3u8" in v_url.lower()
    if not is_hls:
        headers["Range"] = "bytes=0-1023"

    resp = None
    try:
        resp = get_proxy_session().get(v_url, headers=headers, stream=True, timeout=3.5)
        if resp.status_code >= 400:
            return "dead"
        ctype = (resp.headers.get("Content-Type") or "").lower()
        if "text/html" in ctype:
            return "dead"
        if is_hls:
            # Read first chunk to verify valid HLS manifest (#EXTM3U)
            head = b""
            for chunk in resp.iter_content(chunk_size=256):
                if chunk:
                    head += chunk
                    if len(head) >= 32:
                        break
            if head and b"#EXTM3U" not in head[:64]:
                return "dead"
        return "ok"
    except requests.RequestException:
        return "unknown"
    finally:
        if resp is not None:
            resp.close()


def _run_with_timeout(fn, *args, timeout_sec: float = 8.0):
    """Execute a blocking parser call with a hard timeout so hung hosts cannot stall /api/video/resolve."""
    ex = ThreadPoolExecutor(max_workers=1)
    fut = ex.submit(fn, *args)
    try:
        return fut.result(timeout=timeout_sec)
    finally:
        ex.shutdown(wait=False, cancel_futures=True)


def register_direct_sources(primary_url: str, raw_videos: list) -> None:
    """Pre-populate resolve cache with multi-quality direct .m3u8/.mp4 streams (e.g. SameBand, AnimeVost, DreamCast)."""
    clean_primary = (primary_url or "").strip()
    if clean_primary.startswith("//"):
        clean_primary = f"https:{clean_primary}"
    if not clean_primary or not is_safe_public_url(clean_primary):
        return

    def _q_key(v):
        try:
            return int(getattr(v, "quality", 0) or 0)
        except (ValueError, TypeError):
            return 0

    seen_labels = set()
    sources = []
    for v in sorted(raw_videos or [], key=_q_key, reverse=True):
        v_url = str(getattr(v, "url", "") or "").strip()
        if v_url.startswith("//"):
            v_url = f"https:{v_url}"
        if not v_url or not is_safe_public_url(v_url):
            continue
        v_type = str(getattr(v, "type", "") or "").lower()
        if v_type == "mpd" or re.search(r"\.mpd(\?|$)", v_url, re.IGNORECASE):
            continue
        q_num = _q_key(v)
        label = f"{q_num}p" if q_num > 0 else ("HLS" if v_type == "m3u8" or ".m3u8" in v_url.lower() else "HD")
        if label in seen_labels:
            continue
        seen_labels.add(label)
        v_headers = getattr(v, "headers", None) or {}
        referer = v_headers.get("Referer") or v_headers.get("referer") or ""
        resolved_type = v_type or ("m3u8" if ".m3u8" in v_url.lower() else "mp4")
        sources.append({
            "label": label,
            "url": _proxy_url(v_url, referer),
            "type": resolved_type,
        })

    if sources:
        with _RESOLVE_LOCK:
            _RESOLVE_CACHE[clean_primary] = {
                "data": {"resolved": True, "sources": sources},
                "expires_at": time.time() + _RESOLVE_TTL,
            }


def resolve_embed_to_direct(embed_url: str) -> dict:
    """Resolve an embed player URL (Kodik, Sibnet, Aksor, CdnVideoHub, Aniboom)
    into direct proxied HLS/MP4 quality sources for ShikiPlayer."""
    clean_url = (embed_url or "").strip()
    if clean_url.startswith("//"):
        clean_url = f"https:{clean_url}"
    if not clean_url or not is_safe_public_url(clean_url):
        return {"resolved": False, "sources": []}

    now = time.time()
    with _RESOLVE_LOCK:
        cached = _RESOLVE_CACHE.get(clean_url)
        if cached and now < cached["expires_at"]:
            return cached["data"]

    # If the URL is already a direct .m3u8 or .mp4 stream
    direct_m = re.search(r"\.(m3u8|mp4)(\?|$)", clean_url, re.IGNORECASE)
    if direct_m:
        q_m = re.search(r"(?:_|/|\[)(2160|1440|1080|720|480|360)p?(?:_|/|\]|\.|$)", clean_url, re.IGNORECASE)
        label = f"{q_m.group(1)}p" if q_m else "HD"
        stream_type = direct_m.group(1).lower()
        data = {
            "resolved": True,
            "sources": [{"label": label, "url": _proxy_url(clean_url), "type": stream_type}],
        }
        with _RESOLVE_LOCK:
            _RESOLVE_CACHE[clean_url] = {"data": data, "expires_at": now + _RESOLVE_TTL}
        return data

    parsers = _pick_player_parsers(clean_url)
    videos = []
    if "cdn-iframe/" in clean_url.lower():
        try:
            videos = _run_with_timeout(_resolve_cdnvideohub, clean_url, timeout_sec=8.0) or []
        except Exception as exc:
            logger.debug("Resilient CdnVideoHub resolver failed for %s: %s", clean_url, exc)
    if not videos:
        for parser_cls in parsers:
            try:
                parser = parser_cls()
                vids = _run_with_timeout(parser.parse, clean_url, timeout_sec=8.0)
                if vids:
                    videos = vids
                    break
            except Exception as exc:
                logger.debug("Parser %s failed for %s: %s", parser_cls.__name__, clean_url, exc)

    if not videos:
        return {"resolved": False, "sources": []}

    seen_labels = set()
    candidates = []
    # Sort highest quality first (1080 -> 720 -> 480 -> 360)
    def _q_key(v):
        try:
            return int(getattr(v, "quality", 0) or 0)
        except (ValueError, TypeError):
            return 0

    for v in sorted(videos, key=_q_key, reverse=True):
        v_url = str(getattr(v, "url", "") or "").strip()
        if v_url.startswith("//"):
            v_url = f"https:{v_url}"
        if not v_url or not is_safe_public_url(v_url):
            continue
        v_type = str(getattr(v, "type", "") or "").lower()
        # ShikiPlayer plays HLS (.m3u8) and direct MP4/WebM; skip unsupported DASH (.mpd)
        if v_type == "mpd" or re.search(r"\.mpd(\?|$)", v_url, re.IGNORECASE):
            continue
        q_num = _q_key(v)
        label = f"{q_num}p" if q_num > 0 else ("HLS" if v_type == "m3u8" or ".m3u8" in v_url.lower() else "HD")
        if label in seen_labels:
            continue
        seen_labels.add(label)
        v_headers = getattr(v, "headers", None) or {}
        referer = v_headers.get("Referer") or v_headers.get("referer") or ""
        resolved_type = v_type or ("m3u8" if ".m3u8" in v_url.lower() else "mp4")
        candidates.append((v_url, resolved_type, referer, {
            "label": label,
            "url": _proxy_url(v_url, referer),
            "type": resolved_type,
        }))

    # Probe candidate streams in parallel so dead qualities (e.g. Kodik 720p returning 404)
    # are filtered out before reaching ShikiPlayer.
    ok_sources = []
    unknown_sources = []
    if candidates:
        probe_ex = ThreadPoolExecutor(max_workers=min(4, len(candidates)))
        try:
            probe_futs = [
                (probe_ex.submit(_probe_stream_source, u, t, ref), src_dict)
                for u, t, ref, src_dict in candidates
            ]
            for fut, src_dict in probe_futs:
                try:
                    status = fut.result(timeout=4.5)
                except Exception:
                    status = "unknown"
                if status == "ok":
                    ok_sources.append(src_dict)
                elif status == "unknown":
                    unknown_sources.append(src_dict)
                else:
                    logger.debug(
                        "Filtered dead stream quality %s for %s",
                        src_dict.get("label"),
                        clean_url[:80],
                    )
        finally:
            probe_ex.shutdown(wait=False, cancel_futures=True)

    sources = ok_sources + unknown_sources
    result = {"resolved": len(sources) > 0, "sources": sources}
    if result["resolved"]:
        with _RESOLVE_LOCK:
            _RESOLVE_CACHE[clean_url] = {"data": result, "expires_at": now + _RESOLVE_TTL}
    return result


def _download_segment(seg_url: str, referer: str = "") -> tuple[bytes, str] | None:
    """Download a single HLS segment using the shared keep-alive session and store in RAM cache."""
    if not is_safe_public_url(seg_url):
        return None
    headers = {"User-Agent": _BROWSER_UA}
    if referer and is_safe_public_url(referer):
        headers["Referer"] = referer
    try:
        resp = get_proxy_session().get(seg_url, headers=headers, stream=True, timeout=15)
        if resp.status_code != 200:
            resp.close()
            return None
        cl = resp.headers.get("Content-Length")
        if cl and cl.isdigit() and int(cl) > _SEG_MAX_BYTES:
            resp.close()
            return None
        chunks = []
        total = 0
        for chunk in resp.iter_content(chunk_size=262144):
            if chunk:
                total += len(chunk)
                if total > _SEG_MAX_BYTES:
                    resp.close()
                    return None
                chunks.append(chunk)
        ctype = resp.headers.get("Content-Type", "video/mp2t")
        resp.close()
        data = b"".join(chunks)
        with _SEG_LOCK:
            _SEG_CACHE[seg_url] = (data, ctype, time.time() + _SEG_TTL)
        return (data, ctype)
    except Exception as exc:
        logger.debug("Segment download failed for %s: %s", seg_url[:80], exc)
        return None


def _schedule_prefetch(seg_url: str, referer: str = "") -> None:
    """Schedule a segment download in background if not already cached or in-flight."""
    now = time.time()
    with _SEG_LOCK:
        cached = _SEG_CACHE.get(seg_url)
        if cached and now < cached[2]:
            return
        if seg_url in _SEG_INFLIGHT:
            return
        fut = _PREFETCH_POOL.submit(_download_segment, seg_url, referer)
        _SEG_INFLIGHT[seg_url] = fut

    def _cleanup(_f):
        with _SEG_LOCK:
            if _SEG_INFLIGHT.get(seg_url) is _f:
                _SEG_INFLIGHT.pop(seg_url, None)

    fut.add_done_callback(_cleanup)


def trigger_next_prefetch(seg_url: str) -> None:
    """Trigger background prefetch for the next N segments after seg_url."""
    with _SEG_LOCK:
        entry = _NEXT_SEGMENTS.get(seg_url)
    if not entry:
        return
    referer, next_urls = entry
    for nxt in next_urls:
        _schedule_prefetch(nxt, referer)


def get_cached_or_inflight_segment(seg_url: str) -> tuple[bytes, str] | None:
    """Return cached segment bytes immediately, or await an already in-flight prefetch."""
    now = time.time()
    fut = None
    with _SEG_LOCK:
        cached = _SEG_CACHE.get(seg_url)
        if cached and now < cached[2]:
            return (cached[0], cached[1])
        fut = _SEG_INFLIGHT.get(seg_url)
    if fut is not None:
        try:
            return fut.result(timeout=25)
        except Exception:
            return None
    return None


def rewrite_m3u8_playlist(content: str, base_url: str, referer: str = "") -> str:
    """Rewrite relative and absolute URLs inside an HLS playlist to go through /api/video/proxy,
    and register segment sequence for parallel server-side prefetching."""
    lines = content.splitlines()
    out = []
    uri_re = re.compile(r'URI="([^"]+)"')
    media_segments: list[str] = []

    for line in lines:
        stripped = line.strip()
        if not stripped:
            out.append(line)
            continue
        if stripped.startswith("#"):
            # Rewrite URI="..." attributes (e.g. EXT-X-KEY, EXT-X-MEDIA, EXT-X-MAP)
            def _repl_uri(match):
                raw_uri = match.group(1)
                abs_uri = urljoin(base_url, raw_uri)
                return f'URI="{_proxy_url(abs_uri, referer)}"'

            out.append(uri_re.sub(_repl_uri, line))
        else:
            abs_url = urljoin(base_url, stripped)
            out.append(_proxy_url(abs_url, referer))
            if ".m3u8" not in abs_url.lower():
                media_segments.append(abs_url)

    # Register lookahead map and immediately warm up first few segments in parallel
    if media_segments:
        with _SEG_LOCK:
            for idx, seg_u in enumerate(media_segments):
                next_slice = media_segments[idx + 1 : idx + 1 + _PREFETCH_AHEAD]
                if next_slice:
                    _NEXT_SEGMENTS[seg_u] = (referer, next_slice)
        for first_seg in media_segments[:6]:
            _schedule_prefetch(first_seg, referer)

    return "\n".join(out)
