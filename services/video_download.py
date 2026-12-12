from concurrent.futures import ThreadPoolExecutor
from dataclasses import dataclass, field
import logging
import os
import re
import shutil
import subprocess
import tempfile
import threading
import time
import uuid
from urllib.parse import parse_qs, quote, urljoin, urlparse

from flask import Response, jsonify, stream_with_context
import requests

from services.stream_resolver import _BROWSER_UA, get_proxy_session, is_safe_public_url

logger = logging.getLogger("shikimxapp.video_download")

MAX_SEGMENTS = 5000
MAX_TOTAL_BYTES = 4 * 1024 * 1024 * 1024  # 4 GiB
SEGMENT_TIMEOUT = 15
SEGMENT_RETRIES = 3
DOWNLOAD_WORKERS = 4
STREAM_CHUNK_SIZE = 262144

_INVALID_FILENAME_CHARS_RE = re.compile(r'[\\/:*?"<>|\x00-\x1f]+')
_VIDEO_EXT_RE = re.compile(r"\.(mp4|ts|webm|m3u8|mkv)$", re.IGNORECASE)
_SAFE_HEADER_KEY_RE = re.compile(r"^[A-Za-z0-9-]+$")


def _validated_public_url(raw_url: str) -> str:
    """Validate URL via is_safe_public_url and rebuild from parsed components."""
    if not raw_url or not is_safe_public_url(raw_url):
        raise ValueError("Disallowed or invalid upstream URL")
    parsed = urlparse(raw_url)
    scheme = "https" if parsed.scheme.lower() == "https" else "http"
    host = parsed.hostname or ""
    if not host or any(c in raw_url for c in ("\r", "\n", "\x00")):
        raise ValueError("Invalid URL characters")
    port = f":{parsed.port}" if parsed.port else ""
    path = parsed.path or "/"
    query = f"?{parsed.query}" if parsed.query else ""
    return f"{scheme}://{host}{port}{path}{query}"


@dataclass(frozen=True)
class HlsSegment:
    url: str
    seq: int
    key_url: str | None = None
    iv: bytes | None = None


def unwrap_source_url(raw_url: str, raw_ref: str = "") -> tuple[str, str]:
    """Unwrap /api/video/proxy?url=...&ref=... URLs into direct (url, referer)."""
    url = (raw_url or "").strip()
    ref = (raw_ref or "").strip()

    for _ in range(2):
        if url.startswith("//"):
            url = f"https:{url}"
        parsed = urlparse(url)
        if parsed.path.rstrip("/").endswith("/api/video/proxy"):
            qs = parse_qs(parsed.query, keep_blank_values=False)
            inner_url = (qs.get("url") or [""])[0].strip()
            inner_ref = (qs.get("ref") or [""])[0].strip()
            if not inner_url:
                break
            url = inner_url
            if not ref and inner_ref:
                ref = inner_ref
        else:
            break

    if ref.startswith("//"):
        ref = f"https:{ref}"
    return url, ref


def sanitize_filename(raw_name: str, ext: str) -> str:
    """Clean filename from OS-forbidden characters and enforce the target extension."""
    clean = _INVALID_FILENAME_CHARS_RE.sub(" ", raw_name or "")
    clean = re.sub(r"\s+", " ", clean).strip(" .")
    clean = _VIDEO_EXT_RE.sub("", clean).strip(" .")
    if not clean:
        clean = "episode"
    if len(clean) > 180:
        clean = clean[:180].rstrip(" .")
    return f"{clean}.{ext.lstrip('.')}"


def build_content_disposition(filename: str) -> str:
    """Build RFC 5987 Content-Disposition header with ASCII fallback and UTF-8 filename*."""
    ascii_only = re.sub(r"[^A-Za-z0-9._ -]+", "_", filename).strip(" ._")
    if not ascii_only or ascii_only.startswith("."):
        ext = os.path.splitext(filename)[1] or ".mp4"
        ascii_only = f"episode{ext}"
    elif "." not in ascii_only and "." in filename:
        ascii_only = f"{ascii_only}{os.path.splitext(filename)[1]}"
    utf8_encoded = quote(filename, safe="")
    return f'attachment; filename="{ascii_only}"; filename*=UTF-8\'\'{utf8_encoded}'


def _build_request_headers(referer: str = "") -> dict[str, str]:
    headers = {"User-Agent": _BROWSER_UA}
    if referer and is_safe_public_url(referer):
        headers["Referer"] = referer
    return headers


def _parse_attr_list(raw: str) -> dict[str, str]:
    """Linear-time parser for HLS KEY=VALUE attribute lists (ReDoS-safe)."""
    attrs: dict[str, str] = {}
    text = (raw or "")[:4096]
    n = len(text)
    i = 0
    while i < n:
        while i < n and text[i] in " ,\t":
            i += 1
        key_start = i
        while i < n and text[i] not in "=,\t ":
            i += 1
        key = text[key_start:i].strip().upper()
        if i >= n or text[i] != "=":
            while i < n and text[i] != ",":
                i += 1
            continue
        i += 1  # skip '='
        if i < n and text[i] == '"':
            i += 1
            val_start = i
            while i < n and text[i] != '"':
                i += 1
            val = text[val_start:i]
            if i < n and text[i] == '"':
                i += 1
        else:
            val_start = i
            while i < n and text[i] != ",":
                i += 1
            val = text[val_start:i].strip()
        if key:
            attrs[key] = val
    return attrs


def _select_best_master_variant(playlist_text: str, base_url: str) -> str | None:
    """Pick the variant stream with the highest BANDWIDTH (tie-break by RESOLUTION)."""
    lines = playlist_text.splitlines()
    best_url: str | None = None
    best_score: tuple[int, int] = (-1, -1)

    i = 0
    while i < len(lines):
        line = lines[i].strip()
        if line.startswith("#EXT-X-STREAM-INF:"):
            attrs = _parse_attr_list(line.split(":", 1)[1])
            try:
                bandwidth = int(attrs.get("BANDWIDTH", "0"))
            except ValueError:
                bandwidth = 0
            pixels = 0
            res = attrs.get("RESOLUTION", "")
            if "x" in res.lower():
                parts = res.lower().split("x", 1)
                try:
                    pixels = int(parts[0]) * int(parts[1])
                except ValueError:
                    pixels = 0

            # Next non-empty non-comment line is the variant URI
            j = i + 1
            while j < len(lines):
                cand = lines[j].strip()
                if cand and not cand.startswith("#"):
                    score = (bandwidth, pixels)
                    if score > best_score:
                        best_score = score
                        best_url = urljoin(base_url, cand)
                    i = j
                    break
                j += 1
        i += 1

    return best_url


def _parse_iv(iv_str: str | None) -> bytes | None:
    if not iv_str:
        return None
    hex_val = iv_str.strip()
    if hex_val.lower().startswith("0x"):
        hex_val = hex_val[2:]
    hex_val = hex_val.zfill(32)
    try:
        return bytes.fromhex(hex_val)[-16:]
    except ValueError:
        return None


def _parse_media_playlist(
    playlist_text: str, base_url: str
) -> tuple[list[HlsSegment], str | None, str | None]:
    """Parse HLS media playlist into (segments, init_map_url, unsupported_drm_method)."""
    segments: list[HlsSegment] = []
    init_map_url: str | None = None
    seq = 0
    current_key_url: str | None = None
    current_iv: bytes | None = None

    for raw_line in playlist_text.splitlines():
        line = raw_line.strip()
        if not line:
            continue
        if line.startswith("#EXT-X-MEDIA-SEQUENCE:"):
            try:
                seq = int(line.split(":", 1)[1].strip())
            except ValueError:
                seq = 0
        elif line.startswith("#EXT-X-MAP:"):
            attrs = _parse_attr_list(line.split(":", 1)[1])
            uri = attrs.get("URI")
            if uri and init_map_url is None:
                init_map_url = urljoin(base_url, uri)
        elif line.startswith("#EXT-X-KEY:"):
            attrs = _parse_attr_list(line.split(":", 1)[1])
            method = attrs.get("METHOD", "NONE").upper()
            if method == "NONE":
                current_key_url = None
                current_iv = None
            elif method == "AES-128":
                uri = attrs.get("URI")
                current_key_url = urljoin(base_url, uri) if uri else None
                current_iv = _parse_iv(attrs.get("IV"))
            else:
                return [], None, method
        elif not line.startswith("#"):
            seg_url = urljoin(base_url, line)
            segments.append(
                HlsSegment(
                    url=seg_url,
                    seq=seq,
                    key_url=current_key_url,
                    iv=current_iv,
                )
            )
            seq += 1

    return segments, init_map_url, None


def _has_aes_crypto() -> bool:
    try:
        from cryptography.hazmat.primitives.ciphers import Cipher, algorithms, modes  # noqa: F401
        return True
    except ImportError:
        return False


def _decrypt_aes128(data: bytes, key: bytes, iv: bytes) -> bytes:
    from cryptography.hazmat.primitives import padding
    from cryptography.hazmat.primitives.ciphers import Cipher, algorithms, modes

    cipher = Cipher(algorithms.AES(key), modes.CBC(iv))
    decryptor = cipher.decryptor()
    padded = decryptor.update(data) + decryptor.finalize()
    try:
        unpadder = padding.PKCS7(128).unpadder()
        return unpadder.update(padded) + unpadder.finalize()
    except ValueError:
        # Some non-compliant encoders omit PKCS7 padding on TS streams
        return padded


def _fetch_bytes_with_retries(url: str, headers: dict[str, str]) -> bytes:
    safe_url = _validated_public_url(url)
    last_exc: Exception | None = None
    session = get_proxy_session()
    for attempt in range(SEGMENT_RETRIES):
        resp = None
        try:
            resp = session.get(safe_url, headers=headers, stream=True, timeout=SEGMENT_TIMEOUT)
            if resp.status_code != 200:
                last_exc = RuntimeError(f"HTTP {resp.status_code}")
                continue
            chunks = []
            for chunk in resp.iter_content(chunk_size=STREAM_CHUNK_SIZE):
                if chunk:
                    chunks.append(chunk)
            return b"".join(chunks)
        except requests.RequestException as exc:
            last_exc = exc
        finally:
            if resp is not None:
                resp.close()
        logger.debug(
            "Retry %d/%d failed for segment %s: %s",
            attempt + 1,
            SEGMENT_RETRIES,
            url[:80],
            last_exc,
        )
    raise RuntimeError(f"Failed downloading segment {url[:80]}: {last_exc}")


def _download_single_segment(
    seg: HlsSegment,
    headers: dict[str, str],
    keys_map: dict[str, bytes],
) -> bytes:
    data = _fetch_bytes_with_retries(seg.url, headers)
    if seg.key_url:
        key = keys_map[seg.key_url]
        iv = seg.iv if seg.iv is not None else seg.seq.to_bytes(16, "big")
        data = _decrypt_aes128(data, key, iv)
    return data


def _stream_direct_file(
    upstream: requests.Response,
    target_url: str,
    raw_filename: str,
) -> Response:
    cl = upstream.headers.get("Content-Length")
    if cl and cl.isdigit() and int(cl) > MAX_TOTAL_BYTES:
        upstream.close()
        return jsonify({"error": "Размер файла превышает допустимый лимит (4 ГБ)"}), 413

    ctype = (upstream.headers.get("Content-Type") or "").lower()
    if "webm" in ctype or ".webm" in target_url.lower():
        ext = "webm"
        resp_ctype = "video/webm"
    else:
        ext = "mp4"
        resp_ctype = upstream.headers.get("Content-Type") or "video/mp4"
        if not resp_ctype.lower().startswith("video/"):
            resp_ctype = "video/mp4"

    filename = sanitize_filename(raw_filename, ext)
    resp_headers = {
        "Content-Disposition": build_content_disposition(filename),
        "Cache-Control": "no-store",
    }
    if cl and cl.isdigit():
        resp_headers["Content-Length"] = cl

    def _generate():
        total = 0
        try:
            for chunk in upstream.iter_content(chunk_size=STREAM_CHUNK_SIZE):
                if not chunk:
                    continue
                total += len(chunk)
                if total > MAX_TOTAL_BYTES:
                    logger.warning(
                        "Direct download exceeded size limit for %s", target_url[:80]
                    )
                    break
                yield chunk
        finally:
            upstream.close()

    return Response(
        stream_with_context(_generate()),
        status=200,
        content_type=resp_ctype,
        headers=resp_headers,
    )


def _remux_with_ffmpeg(
    ffmpeg_bin: str,
    segments: list[HlsSegment],
    init_map_url: str | None,
    headers: dict[str, str],
    keys_map: dict[str, bytes],
    raw_filename: str,
) -> Response:
    tmpdir = tempfile.mkdtemp(prefix="shiki_dl_")
    try:
        total_bytes = 0
        out_path = os.path.join(tmpdir, "out.mp4")

        init_data: bytes | None = None
        if init_map_url:
            init_data = _fetch_bytes_with_retries(init_map_url, headers)
            total_bytes += len(init_data)
            if total_bytes > MAX_TOTAL_BYTES:
                shutil.rmtree(tmpdir, ignore_errors=True)
                return jsonify({"error": "Размер видео превышает допустимый лимит (4 ГБ)"}), 413

        seg_paths: list[str] = []
        with ThreadPoolExecutor(max_workers=DOWNLOAD_WORKERS) as executor:
            futures = [
                executor.submit(_download_single_segment, seg, headers, keys_map)
                for seg in segments
            ]
            if init_data is not None:
                combined_path = os.path.join(tmpdir, "combined.mp4")
                with open(combined_path, "wb") as f_comb:
                    f_comb.write(init_data)
                    for fut in futures:
                        data = fut.result()
                        total_bytes += len(data)
                        if total_bytes > MAX_TOTAL_BYTES:
                            shutil.rmtree(tmpdir, ignore_errors=True)
                            return jsonify({"error": "Размер видео превышает допустимый лимит (4 ГБ)"}), 413
                        f_comb.write(data)
                cmd = [
                    ffmpeg_bin,
                    "-y",
                    "-i",
                    combined_path,
                    "-c",
                    "copy",
                    "-movflags",
                    "+faststart",
                    out_path,
                ]
                proc = subprocess.run(cmd, capture_output=True, timeout=600)
                if proc.returncode != 0 or not os.path.exists(out_path):
                    raise RuntimeError(
                        f"ffmpeg fMP4 remux failed (rc={proc.returncode})"
                    )
            else:
                list_path = os.path.join(tmpdir, "concat.txt")
                for idx, fut in enumerate(futures):
                    data = fut.result()
                    total_bytes += len(data)
                    if total_bytes > MAX_TOTAL_BYTES:
                        shutil.rmtree(tmpdir, ignore_errors=True)
                        return jsonify({"error": "Размер видео превышает допустимый лимит (4 ГБ)"}), 413
                    seg_file = os.path.join(tmpdir, f"seg_{idx:05d}.ts")
                    with open(seg_file, "wb") as f_seg:
                        f_seg.write(data)
                    seg_paths.append(seg_file)

                with open(list_path, "w", encoding="utf-8") as f_list:
                    for p in seg_paths:
                        safe_p = p.replace("\\", "/").replace("'", "'\\''")
                        f_list.write(f"file '{safe_p}'\n")

                cmd = [
                    ffmpeg_bin,
                    "-y",
                    "-f",
                    "concat",
                    "-safe",
                    "0",
                    "-i",
                    list_path,
                    "-c",
                    "copy",
                    "-bsf:a",
                    "aac_adtstoasc",
                    "-movflags",
                    "+faststart",
                    out_path,
                ]
                proc = subprocess.run(cmd, capture_output=True, timeout=600)
                if proc.returncode != 0 or not os.path.exists(out_path):
                    # Retry without aac_adtstoasc in case audio stream is not ADTS AAC
                    cmd_fallback = [
                        ffmpeg_bin,
                        "-y",
                        "-f",
                        "concat",
                        "-safe",
                        "0",
                        "-i",
                        list_path,
                        "-c",
                        "copy",
                        "-movflags",
                        "+faststart",
                        out_path,
                    ]
                    proc = subprocess.run(cmd_fallback, capture_output=True, timeout=600)
                    if proc.returncode != 0 or not os.path.exists(out_path):
                        raise RuntimeError(
                            f"ffmpeg TS remux failed (rc={proc.returncode})"
                        )

        file_size = os.path.getsize(out_path)
        filename = sanitize_filename(raw_filename, "mp4")

        def _stream_out():
            try:
                with open(out_path, "rb") as f_out:
                    while True:
                        chunk = f_out.read(STREAM_CHUNK_SIZE)
                        if not chunk:
                            break
                        yield chunk
            finally:
                shutil.rmtree(tmpdir, ignore_errors=True)

        resp = Response(
            stream_with_context(_stream_out()),
            status=200,
            content_type="video/mp4",
            headers={
                "Content-Disposition": build_content_disposition(filename),
                "Content-Length": str(file_size),
                "Cache-Control": "no-store",
            },
        )
        resp.call_on_close(lambda: shutil.rmtree(tmpdir, ignore_errors=True))
        return resp
    except Exception as exc:
        shutil.rmtree(tmpdir, ignore_errors=True)
        logger.warning("HLS ffmpeg download error: %s", exc)
        return jsonify({"error": "Не удалось собрать видеофайл из HLS-потока"}), 502


def _remux_encrypted_hls_via_ffmpeg(
    ffmpeg_bin: str,
    playlist_url: str,
    headers: dict[str, str],
    raw_filename: str,
) -> Response:
    """Fallback for AES-128 HLS when Python crypto library is unavailable but ffmpeg is installed."""
    safe_playlist_url = _validated_public_url(playlist_url)
    if safe_playlist_url.startswith("-"):
        raise ValueError("Invalid playlist URL")
    resolved_ffmpeg = shutil.which(ffmpeg_bin) or (ffmpeg_bin if os.path.isfile(ffmpeg_bin) else None)
    if not resolved_ffmpeg:
        raise RuntimeError("ffmpeg binary not found")

    tmpdir = tempfile.mkdtemp(prefix="shiki_dl_")
    try:
        out_path = os.path.join(tmpdir, "out.mp4")
        safe_header_lines: list[str] = []
        for k, v in headers.items():
            if not _SAFE_HEADER_KEY_RE.match(k):
                continue
            clean_v = str(v).replace("\r", "").replace("\n", "").replace("\x00", "")
            safe_header_lines.append(f"{k}: {clean_v}\r\n")
        cmd = [
            resolved_ffmpeg,
            "-y",
            "-protocol_whitelist",
            "file,http,https,tcp,tls,crypto",
            "-headers",
            "".join(safe_header_lines),
            "-i",
            safe_playlist_url,
            "-c",
            "copy",
            "-bsf:a",
            "aac_adtstoasc",
            "-movflags",
            "+faststart",
            out_path,
        ]
        proc = subprocess.run(cmd, capture_output=True, timeout=600, shell=False)
        if proc.returncode != 0 or not os.path.exists(out_path):
            raise RuntimeError(f"ffmpeg encrypted HLS download failed (rc={proc.returncode})")

        file_size = os.path.getsize(out_path)
        if file_size > MAX_TOTAL_BYTES:
            shutil.rmtree(tmpdir, ignore_errors=True)
            return jsonify({"error": "Размер видео превышает допустимый лимит (4 ГБ)"}), 413

        filename = sanitize_filename(raw_filename, "mp4")

        def _stream_out():
            try:
                with open(out_path, "rb") as f_out:
                    while True:
                        chunk = f_out.read(STREAM_CHUNK_SIZE)
                        if not chunk:
                            break
                        yield chunk
            finally:
                shutil.rmtree(tmpdir, ignore_errors=True)

        resp = Response(
            stream_with_context(_stream_out()),
            status=200,
            content_type="video/mp4",
            headers={
                "Content-Disposition": build_content_disposition(filename),
                "Content-Length": str(file_size),
                "Cache-Control": "no-store",
            },
        )
        resp.call_on_close(lambda: shutil.rmtree(tmpdir, ignore_errors=True))
        return resp
    except Exception as exc:
        shutil.rmtree(tmpdir, ignore_errors=True)
        logger.warning("Encrypted HLS ffmpeg fallback error: %s", exc)
        return jsonify({"error": "Не удалось расшифровать и собрать HLS-поток"}), 502


def _stream_hls_segments(
    segments: list[HlsSegment],
    init_map_url: str | None,
    headers: dict[str, str],
    keys_map: dict[str, bytes],
    raw_filename: str,
) -> Response:
    is_fmp4 = init_map_url is not None
    ext = "mp4" if is_fmp4 else "ts"
    ctype = "video/mp4" if is_fmp4 else "video/mp2t"
    filename = sanitize_filename(raw_filename, ext)

    def _generate():
        total_bytes = 0
        executor = ThreadPoolExecutor(max_workers=DOWNLOAD_WORKERS)
        try:
            if init_map_url:
                init_data = _fetch_bytes_with_retries(init_map_url, headers)
                total_bytes += len(init_data)
                if total_bytes > MAX_TOTAL_BYTES:
                    logger.warning("HLS stream exceeded size limit at init segment")
                    return
                yield init_data

            # Bounded sliding window to keep memory low while preserving strict segment order
            window_size = DOWNLOAD_WORKERS * 2
            pending = []
            seg_iter = iter(segments)

            for _ in range(window_size):
                seg = next(seg_iter, None)
                if seg is None:
                    break
                pending.append(
                    executor.submit(_download_single_segment, seg, headers, keys_map)
                )

            while pending:
                fut = pending.pop(0)
                nxt = next(seg_iter, None)
                if nxt is not None:
                    pending.append(
                        executor.submit(_download_single_segment, nxt, headers, keys_map)
                    )
                data = fut.result()
                total_bytes += len(data)
                if total_bytes > MAX_TOTAL_BYTES:
                    logger.warning("HLS stream exceeded 4 GiB size limit, aborting")
                    return
                yield data
        except Exception as exc:
            logger.warning("HLS streaming download interrupted: %s", exc)
        finally:
            executor.shutdown(wait=False, cancel_futures=True)

    return Response(
        stream_with_context(_generate()),
        status=200,
        content_type=ctype,
        headers={
            "Content-Disposition": build_content_disposition(filename),
            "Cache-Control": "no-store",
        },
    )


def build_video_download_response(
    raw_url: str,
    raw_ref: str = "",
    raw_filename: str = "",
):
    """Handle GET /api/video/download for MP4/WebM and HLS (.m3u8) streams."""
    target_url, referer = unwrap_source_url(raw_url, raw_ref)
    if not target_url or not is_safe_public_url(target_url):
        return jsonify({"error": "Запрещённый или некорректный URL источника"}), 403
    if referer and not is_safe_public_url(referer):
        return jsonify({"error": "Запрещённый Referer"}), 403

    headers = _build_request_headers(referer)
    session = get_proxy_session()

    try:
        safe_target_url = _validated_public_url(target_url)
    except ValueError:
        return jsonify({"error": "Запрещённый или некорректный URL источника"}), 403

    try:
        upstream = session.get(
            safe_target_url, headers=headers, stream=True, timeout=SEGMENT_TIMEOUT
        )
    except requests.RequestException as exc:
        logger.warning("Video download upstream error for %s: %s", target_url[:80], exc)
        return jsonify({"error": "Не удалось подключиться к источнику видео"}), 502

    if upstream.status_code != 200:
        status = upstream.status_code
        upstream.close()
        logger.warning(
            "Video download upstream returned HTTP %s for %s", status, target_url[:80]
        )
        return jsonify({"error": f"Источник видео вернул ошибку (HTTP {status})"}), 502

    ctype = (upstream.headers.get("Content-Type") or "").lower()
    is_m3u8 = (
        ".m3u8" in target_url.lower()
        or "mpegurl" in ctype
        or "application/vnd.apple" in ctype
    )

    if not is_m3u8:
        return _stream_direct_file(upstream, target_url, raw_filename)

    # HLS playlist path
    try:
        playlist_text = upstream.text
        base_url = upstream.url or target_url
    except Exception as exc:
        logger.warning("Failed reading HLS playlist %s: %s", target_url[:80], exc)
        return jsonify({"error": "Не удалось прочитать HLS-плейлист"}), 502
    finally:
        upstream.close()

    # If master playlist, pick best quality variant and load its media playlist
    if "#EXT-X-STREAM-INF" in playlist_text:
        variant_url = _select_best_master_variant(playlist_text, base_url)
        if not variant_url:
            return jsonify({"error": "В master-плейлисте не найдены варианты потока"}), 502
        if not is_safe_public_url(variant_url):
            return jsonify({"error": "Запрещённый URL варианта в плейлисте"}), 403
        try:
            safe_variant_url = _validated_public_url(variant_url)
        except ValueError:
            return jsonify({"error": "Запрещённый URL варианта в плейлисте"}), 403
        variant_resp = None
        try:
            variant_resp = session.get(
                safe_variant_url, headers=headers, timeout=SEGMENT_TIMEOUT
            )
            if variant_resp.status_code != 200:
                return (
                    jsonify(
                        {
                            "error": f"Ошибка загрузки медиа-плейлиста (HTTP {variant_resp.status_code})"
                        }
                    ),
                    502,
                )
            playlist_text = variant_resp.text
            base_url = variant_resp.url or variant_url
        except requests.RequestException as exc:
            logger.warning(
                "HLS media playlist error for %s: %s", variant_url[:80], exc
            )
            return jsonify({"error": "Не удалось загрузить медиа-плейлист"}), 502
        finally:
            if variant_resp is not None:
                variant_resp.close()

    segments, init_map_url, drm_method = _parse_media_playlist(playlist_text, base_url)
    if drm_method:
        return (
            jsonify(
                {
                    "error": f"Поток защищён DRM ({drm_method}), скачивание не поддерживается"
                }
            ),
            501,
        )
    if not segments:
        return jsonify({"error": "Плейлист не содержит видеосегментов"}), 502
    if len(segments) > MAX_SEGMENTS:
        return (
            jsonify(
                {
                    "error": f"Слишком много сегментов ({len(segments)} > {MAX_SEGMENTS})"
                }
            ),
            413,
        )

    # SSRF validation for init segment and all media segments/keys
    if init_map_url and not is_safe_public_url(init_map_url):
        return jsonify({"error": "Запрещённый URL init-сегмента"}), 403
    key_urls: set[str] = set()
    for seg in segments:
        if not is_safe_public_url(seg.url):
            return jsonify({"error": "Запрещённый URL сегмента"}), 403
        if seg.key_url:
            if not is_safe_public_url(seg.key_url):
                return jsonify({"error": "Запрещённый URL ключа шифрования"}), 403
            key_urls.add(seg.key_url)

    ffmpeg_bin = shutil.which("ffmpeg")
    keys_map: dict[str, bytes] = {}
    if key_urls:
        if not _has_aes_crypto():
            if ffmpeg_bin:
                return _remux_encrypted_hls_via_ffmpeg(
                    ffmpeg_bin, base_url, headers, raw_filename
                )
            return (
                jsonify(
                    {
                        "error": "Поток зашифрован AES-128, для скачивания требуется библиотека cryptography или ffmpeg"
                    }
                ),
                501,
            )
        try:
            for k_url in key_urls:
                key_bytes = _fetch_bytes_with_retries(k_url, headers)
                if len(key_bytes) != 16:
                    return jsonify({"error": "Некорректный ключ шифрования AES-128"}), 502
                keys_map[k_url] = key_bytes
        except Exception as exc:
            logger.warning("Failed downloading AES-128 key: %s", exc)
            return jsonify({"error": "Не удалось загрузить ключ расшифровки потока"}), 502

    if ffmpeg_bin:
        return _remux_with_ffmpeg(
            ffmpeg_bin, segments, init_map_url, headers, keys_map, raw_filename
        )

    return _stream_hls_segments(segments, init_map_url, headers, keys_map, raw_filename)


# ─── BACKGROUND DOWNLOAD MANAGER JOBS (REAL-TIME PROGRESS) ───

_JOB_TTL_SEC = 1800  # Keep finished files for 30 minutes for re-download
_MAX_JOBS = 30
_JOBS_LOCK = threading.Lock()


@dataclass
class DownloadJob:
    id: str
    url: str
    referer: str
    raw_filename: str
    filename: str = ""
    stage: str = "preparing"  # preparing | downloading | remuxing | ready | error | cancelled
    progress: int = 0
    done_segments: int = 0
    total_segments: int = 0
    bytes_downloaded: int = 0
    total_bytes: int = 0
    file_size: int = 0
    content_type: str = "video/mp4"
    error: str | None = None
    tmpdir: str | None = None
    file_path: str | None = None
    created_at: float = field(default_factory=time.time)
    finished_at: float | None = None
    cancel_event: threading.Event = field(default_factory=threading.Event)

    def to_dict(self) -> dict:
        return {
            "id": self.id,
            "filename": self.filename or self.raw_filename or "episode.mp4",
            "stage": self.stage,
            "progress": self.progress,
            "done_segments": self.done_segments,
            "total_segments": self.total_segments,
            "bytes_downloaded": self.bytes_downloaded,
            "total_bytes": self.total_bytes,
            "file_size": self.file_size,
            "error": self.error,
            "ready": self.stage == "ready" and bool(self.file_path and os.path.exists(self.file_path)),
        }


_DOWNLOAD_JOBS: dict[str, DownloadJob] = {}


def _cleanup_job_files(job: DownloadJob) -> None:
    if job.tmpdir:
        shutil.rmtree(job.tmpdir, ignore_errors=True)
        job.tmpdir = None
        job.file_path = None


def _prune_old_jobs() -> None:
    now = time.time()
    to_remove: list[DownloadJob] = []
    with _JOBS_LOCK:
        for jid, j in list(_DOWNLOAD_JOBS.items()):
            if j.finished_at is not None and now - j.finished_at > _JOB_TTL_SEC:
                to_remove.append(_DOWNLOAD_JOBS.pop(jid))
        if len(_DOWNLOAD_JOBS) > _MAX_JOBS:
            finished = sorted(
                (j for j in _DOWNLOAD_JOBS.values() if j.finished_at is not None),
                key=lambda x: x.finished_at or 0,
            )
            for j in finished[: max(0, len(_DOWNLOAD_JOBS) - _MAX_JOBS)]:
                _DOWNLOAD_JOBS.pop(j.id, None)
                to_remove.append(j)
    for j in to_remove:
        _cleanup_job_files(j)


def _run_download_job(job: DownloadJob) -> None:
    tmpdir = tempfile.mkdtemp(prefix="shiki_job_")
    job.tmpdir = tmpdir
    headers = _build_request_headers(job.referer)
    session = get_proxy_session()

    try:
        if job.cancel_event.is_set():
            job.stage = "cancelled"
            _cleanup_job_files(job)
            return

        upstream = session.get(
            job.url, headers=headers, stream=True, timeout=SEGMENT_TIMEOUT
        )
        if upstream.status_code != 200:
            st = upstream.status_code
            upstream.close()
            raise RuntimeError(f"Источник вернул ошибку (HTTP {st})")

        ctype = (upstream.headers.get("Content-Type") or "").lower()
        is_m3u8 = (
            ".m3u8" in job.url.lower()
            or "mpegurl" in ctype
            or "application/vnd.apple" in ctype
        )

        # Direct MP4 / WebM
        if not is_m3u8:
            cl = upstream.headers.get("Content-Length")
            if cl and cl.isdigit():
                total_len = int(cl)
                if total_len > MAX_TOTAL_BYTES:
                    upstream.close()
                    raise RuntimeError("Размер файла превышает лимит (4 ГБ)")
                job.total_bytes = total_len

            ext = "webm" if ("webm" in ctype or ".webm" in job.url.lower()) else "mp4"
            job.content_type = "video/webm" if ext == "webm" else "video/mp4"
            job.filename = sanitize_filename(job.raw_filename, ext)
            out_path = os.path.join(tmpdir, f"out.{ext}")
            job.stage = "downloading"

            try:
                with open(out_path, "wb") as f_out:
                    for chunk in upstream.iter_content(chunk_size=STREAM_CHUNK_SIZE):
                        if job.cancel_event.is_set():
                            job.stage = "cancelled"
                            return
                        if not chunk:
                            continue
                        job.bytes_downloaded += len(chunk)
                        if job.bytes_downloaded > MAX_TOTAL_BYTES:
                            raise RuntimeError("Размер файла превышает лимит (4 ГБ)")
                        f_out.write(chunk)
                        if job.total_bytes > 0:
                            job.progress = min(99, int(job.bytes_downloaded * 100 / job.total_bytes))
            finally:
                upstream.close()

            if job.cancel_event.is_set():
                job.stage = "cancelled"
                _cleanup_job_files(job)
                return

            job.file_path = out_path
            job.file_size = os.path.getsize(out_path)
            job.progress = 100
            job.stage = "ready"
            return

        # HLS playlist path
        try:
            playlist_text = upstream.text
            base_url = upstream.url or job.url
        finally:
            upstream.close()

        if "#EXT-X-STREAM-INF" in playlist_text:
            variant_url = _select_best_master_variant(playlist_text, base_url)
            if not variant_url or not is_safe_public_url(variant_url):
                raise RuntimeError("Не удалось выбрать вариант в master-плейлисте")
            v_resp = session.get(variant_url, headers=headers, timeout=SEGMENT_TIMEOUT)
            try:
                if v_resp.status_code != 200:
                    raise RuntimeError(f"Ошибка загрузки плейлиста (HTTP {v_resp.status_code})")
                playlist_text = v_resp.text
                base_url = v_resp.url or variant_url
            finally:
                v_resp.close()

        segments, init_map_url, drm_method = _parse_media_playlist(playlist_text, base_url)
        if drm_method:
            raise RuntimeError(f"Поток защищён DRM ({drm_method}), скачивание не поддерживается")
        if not segments:
            raise RuntimeError("Плейлист не содержит видеосегментов")
        if len(segments) > MAX_SEGMENTS:
            raise RuntimeError(f"Слишком много сегментов ({len(segments)} > {MAX_SEGMENTS})")
        if init_map_url and not is_safe_public_url(init_map_url):
            raise RuntimeError("Запрещённый URL init-сегмента")

        key_urls: set[str] = set()
        for seg in segments:
            if not is_safe_public_url(seg.url):
                raise RuntimeError("Запрещённый URL сегмента")
            if seg.key_url:
                if not is_safe_public_url(seg.key_url):
                    raise RuntimeError("Запрещённый URL ключа шифрования")
                key_urls.add(seg.key_url)

        keys_map: dict[str, bytes] = {}
        if key_urls:
            if not _has_aes_crypto():
                raise RuntimeError("Для расшифровки AES-128 требуется библиотека cryptography")
            for k_url in key_urls:
                key_bytes = _fetch_bytes_with_retries(k_url, headers)
                if len(key_bytes) != 16:
                    raise RuntimeError("Некорректный ключ шифрования AES-128")
                keys_map[k_url] = key_bytes

        ffmpeg_bin = shutil.which("ffmpeg")
        is_fmp4 = init_map_url is not None
        target_ext = "mp4" if (ffmpeg_bin or is_fmp4) else "ts"
        job.content_type = "video/mp4" if target_ext == "mp4" else "video/mp2t"
        job.filename = sanitize_filename(job.raw_filename, target_ext)
        job.total_segments = len(segments)
        job.stage = "downloading"

        init_data: bytes | None = None
        if init_map_url:
            init_data = _fetch_bytes_with_retries(init_map_url, headers)
            job.bytes_downloaded += len(init_data)

        dl_weight = 92 if ffmpeg_bin else 99
        seg_files: list[str] = [""] * len(segments)
        progress_lock = threading.Lock()

        def _fetch_and_store(idx: int, seg: HlsSegment) -> str:
            if job.cancel_event.is_set():
                return ""
            data = _download_single_segment(seg, headers, keys_map)
            seg_path = os.path.join(tmpdir, f"seg_{idx:05d}.bin")
            with open(seg_path, "wb") as f_s:
                f_s.write(data)
            with progress_lock:
                job.done_segments += 1
                job.bytes_downloaded += len(data)
                if job.bytes_downloaded > MAX_TOTAL_BYTES:
                    job.cancel_event.set()
                    raise RuntimeError("Размер видео превышает допустимый лимит (4 ГБ)")
                job.progress = min(
                    dl_weight,
                    int(job.done_segments * dl_weight / max(1, job.total_segments)),
                )
            return seg_path

        executor = ThreadPoolExecutor(max_workers=DOWNLOAD_WORKERS)
        try:
            futures = [
                (idx, executor.submit(_fetch_and_store, idx, seg))
                for idx, seg in enumerate(segments)
            ]
            for idx, fut in futures:
                if job.cancel_event.is_set():
                    break
                seg_files[idx] = fut.result()
        finally:
            executor.shutdown(wait=False, cancel_futures=True)

        if job.cancel_event.is_set():
            job.stage = "cancelled"
            _cleanup_job_files(job)
            return

        out_path = os.path.join(tmpdir, f"out.{target_ext}")
        if ffmpeg_bin:
            job.stage = "remuxing"
            job.progress = 95
            if is_fmp4:
                combined_path = os.path.join(tmpdir, "combined.mp4")
                with open(combined_path, "wb") as f_comb:
                    if init_data:
                        f_comb.write(init_data)
                    for sp in seg_files:
                        with open(sp, "rb") as f_in:
                            shutil.copyfileobj(f_in, f_comb)
                cmd = [
                    ffmpeg_bin, "-y", "-i", combined_path,
                    "-c", "copy", "-movflags", "+faststart", out_path,
                ]
                proc = subprocess.run(cmd, capture_output=True, timeout=600)
                if proc.returncode != 0 or not os.path.exists(out_path):
                    raise RuntimeError(f"Ошибка сборки fMP4 (ffmpeg rc={proc.returncode})")
            else:
                list_path = os.path.join(tmpdir, "concat.txt")
                with open(list_path, "w", encoding="utf-8") as f_list:
                    for sp in seg_files:
                        safe_p = sp.replace("\\", "/").replace("'", "'\\''")
                        f_list.write(f"file '{safe_p}'\n")
                cmd = [
                    ffmpeg_bin, "-y", "-f", "concat", "-safe", "0",
                    "-i", list_path, "-c", "copy", "-bsf:a", "aac_adtstoasc",
                    "-movflags", "+faststart", out_path,
                ]
                proc = subprocess.run(cmd, capture_output=True, timeout=600)
                if proc.returncode != 0 or not os.path.exists(out_path):
                    cmd_fb = [
                        ffmpeg_bin, "-y", "-f", "concat", "-safe", "0",
                        "-i", list_path, "-c", "copy", "-movflags", "+faststart", out_path,
                    ]
                    proc = subprocess.run(cmd_fb, capture_output=True, timeout=600)
                    if proc.returncode != 0 or not os.path.exists(out_path):
                        raise RuntimeError(f"Ошибка сборки MP4 (ffmpeg rc={proc.returncode})")
        else:
            with open(out_path, "wb") as f_out:
                if init_data:
                    f_out.write(init_data)
                for sp in seg_files:
                    with open(sp, "rb") as f_in:
                        shutil.copyfileobj(f_in, f_out)

        # Clean intermediate segment files right away to save disk space
        for sp in seg_files:
            if sp and os.path.exists(sp):
                try:
                    os.remove(sp)
                except OSError:
                    pass

        if job.cancel_event.is_set():
            job.stage = "cancelled"
            _cleanup_job_files(job)
            return

        job.file_path = out_path
        job.file_size = os.path.getsize(out_path)
        job.progress = 100
        job.stage = "ready"
    except Exception as exc:
        if job.cancel_event.is_set():
            job.stage = "cancelled"
        else:
            job.stage = "error"
            job.error = str(exc) or "Не удалось скачать серию"
            logger.warning("Download job %s failed for %s: %s", job.id, job.url[:80], exc)
        _cleanup_job_files(job)
    finally:
        job.finished_at = time.time()


def start_download_job(raw_url: str, raw_ref: str = "", raw_filename: str = ""):
    """Start a background video download job and return its initial status."""
    _prune_old_jobs()
    target_url, referer = unwrap_source_url(raw_url, raw_ref)
    if not target_url or not is_safe_public_url(target_url):
        return jsonify({"error": "Запрещённый или некорректный URL источника"}), 403
    if referer and not is_safe_public_url(referer):
        return jsonify({"error": "Запрещённый Referer"}), 403

    job_id = uuid.uuid4().hex[:16]
    job = DownloadJob(
        id=job_id,
        url=target_url,
        referer=referer,
        raw_filename=raw_filename,
        filename=sanitize_filename(raw_filename, "mp4"),
    )
    with _JOBS_LOCK:
        _DOWNLOAD_JOBS[job_id] = job

    t = threading.Thread(
        target=_run_download_job, args=(job,), name=f"dl-job-{job_id}", daemon=True
    )
    t.start()
    return jsonify(job.to_dict()), 202


def get_download_job_status(job_id: str):
    with _JOBS_LOCK:
        job = _DOWNLOAD_JOBS.get(job_id)
    if not job:
        return jsonify({"error": "Задача загрузки не найдена"}), 404
    return jsonify(job.to_dict()), 200


def cancel_download_job(job_id: str):
    with _JOBS_LOCK:
        job = _DOWNLOAD_JOBS.get(job_id)
    if not job:
        return jsonify({"error": "Задача загрузки не найдена"}), 404
    job.cancel_event.set()
    if job.stage in ("ready", "error", "cancelled"):
        job.stage = "cancelled"
        _cleanup_job_files(job)
    return jsonify({"ok": True, "id": job_id}), 200


def serve_download_job_file(job_id: str):
    with _JOBS_LOCK:
        job = _DOWNLOAD_JOBS.get(job_id)
    if not job:
        return jsonify({"error": "Задача загрузки не найдена"}), 404
    if job.stage != "ready" or not job.file_path or not os.path.exists(job.file_path):
        return jsonify({"error": "Файл ещё не готов или был удалён"}), 409

    file_path = job.file_path
    file_size = os.path.getsize(file_path)

    def _stream_file():
        with open(file_path, "rb") as f_in:
            while True:
                chunk = f_in.read(STREAM_CHUNK_SIZE)
                if not chunk:
                    break
                yield chunk

    return Response(
        stream_with_context(_stream_file()),
        status=200,
        content_type=job.content_type,
        headers={
            "Content-Disposition": build_content_disposition(job.filename),
            "Content-Length": str(file_size),
            "Cache-Control": "no-store",
        },
    )
