from services.video_download import (
    DOWNLOAD_WORKERS,
    DownloadJob,
    HlsSegment,
    MAX_SEGMENTS,
    MAX_TOTAL_BYTES,
    SEGMENT_TIMEOUT,
    STREAM_CHUNK_SIZE,
    _DOWNLOAD_JOBS,
    _JOBS_LOCK,
    _build_request_headers,
    _cleanup_job_files,
    _download_single_segment,
    _ensure_safe_local_path,
    _fetch_bytes_with_retries,
    _has_aes_crypto,
    _parse_media_playlist,
    _prune_old_jobs,
    _select_best_master_variant,
    get_proxy_session,
    is_safe_public_url,
    logger,
    sanitize_filename,
    unwrap_source_url,
)
import asyncio
import os
import shutil
import tempfile
import threading
import time
import uuid
from concurrent.futures import ThreadPoolExecutor
from types import SimpleNamespace
from .processes import ffmpeg

_context = threading.local()


def run_ffmpeg(command, timeout):
    job = _context.job

    def progress(key, value):
        if key == "total_size" and value.isdigit():
            job.file_size = int(value)

    async def run():
        task = asyncio.create_task(ffmpeg(command, progress, timeout))
        while not task.done():
            await asyncio.wait({task}, timeout=0.2)
            if job.cancel_event.is_set():
                task.cancel()
                await asyncio.gather(task, return_exceptions=True)
                raise RuntimeError("Загрузка отменена")
        return SimpleNamespace(returncode=await task)

    return asyncio.run(run())


def _remux_fmp4_file(
    ffmpeg_bin: str, combined_path: str, out_path: str, timeout: int = 600
) -> None:
    """Remux a concatenated fMP4 file with faststart using FFmpeg."""
    safe_in = _ensure_safe_local_path(combined_path)
    safe_out = _ensure_safe_local_path(out_path)
    cmd = [
        ffmpeg_bin,
        "-y",
        "-i",
        safe_in,
        "-c",
        "copy",
        "-movflags",
        "+faststart",
        safe_out,
    ]
    proc = run_ffmpeg(cmd, timeout)
    if proc.returncode != 0 or not os.path.exists(safe_out):
        raise RuntimeError(f"ffmpeg fMP4 remux failed (rc={proc.returncode})")


def _remux_ts_segments(
    ffmpeg_bin: str,
    tmpdir: str,
    seg_paths: list[str],
    out_path: str,
    timeout: int = 600,
) -> None:
    """Concatenate and remux MPEG-TS segment files into MP4 using FFmpeg."""
    list_path = _ensure_safe_local_path(os.path.join(tmpdir, "concat.txt"))
    safe_out = _ensure_safe_local_path(out_path)
    with open(list_path, "w", encoding="utf-8") as f_list:
        for p in seg_paths:
            safe_p = _ensure_safe_local_path(p).replace("\\", "/").replace("'", "'\\''")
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
        safe_out,
    ]
    proc = run_ffmpeg(cmd, timeout)
    if proc.returncode != 0 or not os.path.exists(safe_out):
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
            safe_out,
        ]
        proc = run_ffmpeg(cmd_fallback, timeout)
        if proc.returncode != 0 or not os.path.exists(safe_out):
            raise RuntimeError(f"ffmpeg TS remux failed (rc={proc.returncode})")


def _run_download_job(job: DownloadJob) -> None:
    _context.job = job
    tmpdir = tempfile.mkdtemp(
        prefix="shiki_job_", dir=os.getenv("ASGI_DOWNLOAD_DIR") or None
    )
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
                            job.progress = min(
                                99, int(job.bytes_downloaded * 100 / job.total_bytes)
                            )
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
                    raise RuntimeError(
                        f"Ошибка загрузки плейлиста (HTTP {v_resp.status_code})"
                    )
                playlist_text = v_resp.text
                base_url = v_resp.url or variant_url
            finally:
                v_resp.close()

        segments, init_map_url, drm_method = _parse_media_playlist(
            playlist_text, base_url
        )
        if drm_method:
            raise RuntimeError(
                f"Поток защищён DRM ({drm_method}), скачивание не поддерживается"
            )
        if not segments:
            raise RuntimeError("Плейлист не содержит видеосегментов")
        if len(segments) > MAX_SEGMENTS:
            raise RuntimeError(
                f"Слишком много сегментов ({len(segments)} > {MAX_SEGMENTS})"
            )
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
                raise RuntimeError(
                    "Для расшифровки AES-128 требуется библиотека cryptography"
                )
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
                _remux_fmp4_file(ffmpeg_bin, combined_path, out_path)
            else:
                _remux_ts_segments(ffmpeg_bin, tmpdir, seg_files, out_path)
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
            logger.warning(
                "Download job %s failed for %s: %s", job.id, job.url[:80], exc
            )
        _cleanup_job_files(job)
    finally:
        job.finished_at = time.time()


def start_download_job(raw_url: str, raw_ref: str = "", raw_filename: str = ""):
    """Start a background video download job and return its initial status."""
    _prune_old_jobs()
    target_url, referer = unwrap_source_url(raw_url, raw_ref)
    if not target_url or not is_safe_public_url(target_url):
        return ({"error": "Запрещённый или некорректный URL источника"}), 403
    if referer and not is_safe_public_url(referer):
        return ({"error": "Запрещённый Referer"}), 403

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
    return job.to_dict(), 202
