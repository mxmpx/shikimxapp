import ipaddress
import logging
import re
import socket
import threading
import time
from urllib.parse import quote, unquote, urljoin, urlparse

import requests

from services.cache_utils import BoundedDict

logger = logging.getLogger("shikimxapp.stream_resolver")

_RESOLVE_CACHE = BoundedDict(maxsize=300)
_RESOLVE_LOCK = threading.Lock()
_RESOLVE_TTL = 900  # 15 minutes (CDN signed URLs expire)

_BROWSER_UA = (
    "Mozilla/5.0 (Windows NT 10.0; Win64; x64) "
    "AppleWebKit/537.36 (KHTML, like Gecko) Chrome/126.0.0.0 Safari/537.36"
)


def is_safe_public_url(url: str) -> bool:
    """Block SSRF to localhost / private / link-local networks."""
    try:
        parsed = urlparse(url)
    except Exception:
        return False
    if parsed.scheme not in ("http", "https"):
        return False
    host = (parsed.hostname or "").strip().lower()
    if not host or host in ("localhost", "0.0.0.0") or host.endswith(".local"):
        return False
    try:
        ip = ipaddress.ip_address(host)
        return not (ip.is_private or ip.is_loopback or ip.is_link_local or ip.is_reserved)
    except ValueError:
        pass
    try:
        infos = socket.getaddrinfo(host, parsed.port or (443 if parsed.scheme == "https" else 80))
        for info in infos:
            addr = info[4][0]
            ip = ipaddress.ip_address(addr)
            if ip.is_private or ip.is_loopback or ip.is_link_local or ip.is_reserved:
                return False
    except Exception:
        # Allow if DNS is transient; requests will fail safely anyway
        pass
    return True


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
    if re.search(r"\.(m3u8|mp4)(\?|$)", clean_url, re.IGNORECASE):
        data = {
            "resolved": True,
            "sources": [{"label": "HD", "url": _proxy_url(clean_url)}],
        }
        with _RESOLVE_LOCK:
            _RESOLVE_CACHE[clean_url] = {"data": data, "expires_at": now + _RESOLVE_TTL}
        return data

    parsers = _pick_player_parsers(clean_url)
    videos = []
    if "cdn-iframe/" in clean_url.lower():
        try:
            videos = _resolve_cdnvideohub(clean_url)
        except Exception as exc:
            logger.debug("Resilient CdnVideoHub resolver failed for %s: %s", clean_url, exc)
    if not videos:
        for parser_cls in parsers:
            try:
                parser = parser_cls()
                vids = parser.parse(clean_url)
                if vids:
                    videos = vids
                    break
            except Exception as exc:
                logger.debug("Parser %s failed for %s: %s", parser_cls.__name__, clean_url, exc)

    if not videos:
        return {"resolved": False, "sources": []}

    seen_labels = set()
    sources = []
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
        sources.append({
            "label": label,
            "url": _proxy_url(v_url, referer),
            "type": v_type or ("m3u8" if ".m3u8" in v_url.lower() else "mp4"),
        })

    result = {"resolved": len(sources) > 0, "sources": sources}
    if result["resolved"]:
        with _RESOLVE_LOCK:
            _RESOLVE_CACHE[clean_url] = {"data": result, "expires_at": now + _RESOLVE_TTL}
    return result


def rewrite_m3u8_playlist(content: str, base_url: str, referer: str = "") -> str:
    """Rewrite relative and absolute URLs inside an HLS playlist to go through /api/video/proxy."""
    lines = content.splitlines()
    out = []
    uri_re = re.compile(r'URI="([^"]+)"')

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
    return "\n".join(out)
