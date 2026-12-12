from unittest.mock import MagicMock, patch
from urllib.parse import quote

from services import video_download


def _make_mock_response(
    status_code=200,
    content=b"",
    text="",
    headers=None,
    url="https://cdn.example.com/video.mp4",
):
    resp = MagicMock()
    resp.status_code = status_code
    resp.headers = headers or {}
    resp.url = url
    resp.text = text if text else content.decode("utf-8", errors="ignore")

    def _iter_content(chunk_size=262144):
        if not content:
            return iter([])
        return iter(
            [content[i : i + chunk_size] for i in range(0, len(content), chunk_size)]
        )

    resp.iter_content.side_effect = _iter_content
    resp.close = MagicMock()
    return resp


def test_download_mp4_attachment_and_utf8_filename(client):
    """MP4 stream returns 200 with attachment Content-Disposition and RFC 5987 filename*."""
    payload = b"\x00\x00\x00\x18ftypmp42" + b"video-bytes"
    mock_resp = _make_mock_response(
        status_code=200,
        content=payload,
        headers={
            "Content-Type": "video/mp4",
            "Content-Length": str(len(payload)),
        },
        url="https://cdn.example.com/ep1.mp4",
    )
    mock_session = MagicMock()
    mock_session.get.return_value = mock_resp

    with patch.object(video_download, "is_safe_public_url", return_value=True), \
         patch.object(video_download, "get_proxy_session", return_value=mock_session):
        res = client.get(
            "/api/video/download",
            query_string={
                "url": "https://cdn.example.com/ep1.mp4",
                "filename": "Атака титанов: Финал - Серия 1 [1080p]",
            },
        )
        body = res.data

    assert res.status_code == 200
    assert body == payload
    cd = res.headers.get("Content-Disposition", "")
    assert cd.startswith("attachment;")
    assert "filename*=UTF-8''" in cd
    assert quote("Атака титанов Финал - Серия 1 [1080p].mp4", safe="") in cd
    mock_resp.close.assert_called()


def test_download_hls_master_picks_highest_bandwidth(client):
    """Master HLS playlist selects the variant with maximum BANDWIDTH."""
    master_m3u8 = "\n".join([
        "#EXTM3U",
        "#EXT-X-STREAM-INF:BANDWIDTH=800000,RESOLUTION=640x360",
        "low/index.m3u8",
        "#EXT-X-STREAM-INF:BANDWIDTH=5000000,RESOLUTION=1920x1080",
        "high/index.m3u8",
        "#EXT-X-STREAM-INF:BANDWIDTH=2000000,RESOLUTION=1280x720",
        "mid/index.m3u8",
    ])
    media_m3u8 = "\n".join([
        "#EXTM3U",
        "#EXTINF:5.0,",
        "seg1.ts",
    ])

    requested_urls = []

    def _fake_get(url, headers=None, stream=False, timeout=15):
        requested_urls.append(url)
        if url.endswith("master.m3u8"):
            return _make_mock_response(
                text=master_m3u8,
                headers={"Content-Type": "application/vnd.apple.mpegurl"},
                url=url,
            )
        if url.endswith("high/index.m3u8"):
            return _make_mock_response(
                text=media_m3u8,
                headers={"Content-Type": "application/vnd.apple.mpegurl"},
                url=url,
            )
        if url.endswith("high/seg1.ts"):
            return _make_mock_response(
                content=b"HIGH_QUALITY_SEGMENT",
                headers={"Content-Type": "video/mp2t"},
                url=url,
            )
        return _make_mock_response(status_code=404, url=url)

    mock_session = MagicMock()
    mock_session.get.side_effect = _fake_get

    with patch.object(video_download, "is_safe_public_url", return_value=True), \
         patch.object(video_download, "get_proxy_session", return_value=mock_session), \
         patch.object(video_download.shutil, "which", return_value=None):
        res = client.get(
            "/api/video/download",
            query_string={
                "url": "https://cdn.example.com/hls/master.m3u8",
                "filename": "Тест - Серия 1 [1080p]",
            },
        )
        body = res.data

    assert res.status_code == 200
    assert body == b"HIGH_QUALITY_SEGMENT"
    assert "https://cdn.example.com/hls/high/index.m3u8" in requested_urls
    assert "https://cdn.example.com/hls/low/index.m3u8" not in requested_urls


def test_download_hls_media_without_ffmpeg_preserves_order(client):
    """HLS media playlist without ffmpeg streams concatenated TS segments in exact order."""
    media_m3u8 = "\n".join([
        "#EXTM3U",
        "#EXT-X-VERSION:3",
        "#EXTINF:4.0,",
        "seg_0.ts",
        "#EXTINF:4.0,",
        "seg_1.ts",
        "#EXTINF:4.0,",
        "seg_2.ts",
        "#EXTINF:4.0,",
        "seg_3.ts",
        "#EXT-X-ENDLIST",
    ])
    seg_payloads = {
        "seg_0.ts": b"[SEG-0]",
        "seg_1.ts": b"[SEG-1]",
        "seg_2.ts": b"[SEG-2]",
        "seg_3.ts": b"[SEG-3]",
    }

    def _fake_get(url, headers=None, stream=False, timeout=15):
        if url.endswith("playlist.m3u8"):
            return _make_mock_response(
                text=media_m3u8,
                headers={"Content-Type": "application/vnd.apple.mpegurl"},
                url=url,
            )
        for name, data in seg_payloads.items():
            if url.endswith(name):
                return _make_mock_response(
                    content=data,
                    headers={"Content-Type": "video/mp2t"},
                    url=url,
                )
        return _make_mock_response(status_code=404, url=url)

    mock_session = MagicMock()
    mock_session.get.side_effect = _fake_get

    with patch.object(video_download, "is_safe_public_url", return_value=True), \
         patch.object(video_download, "get_proxy_session", return_value=mock_session), \
         patch.object(video_download.shutil, "which", return_value=None):
        res = client.get(
            "/api/video/download",
            query_string={
                "url": "https://cdn.example.com/hls/playlist.m3u8",
                "filename": "Блич - Серия 2 [720p]",
            },
        )
        body = res.data

    assert res.status_code == 200
    assert res.content_type.startswith("video/mp2t")
    assert body == b"[SEG-0][SEG-1][SEG-2][SEG-3]"
    assert ".ts" in res.headers.get("Content-Disposition", "")


def test_download_blocks_unsafe_private_urls(client):
    """SSRF protection blocks localhost and private network addresses with 403."""
    for bad_url in (
        "http://127.0.0.1/secret.mp4",
        "http://192.168.0.1/video.m3u8",
        "http://localhost:5000/api/health",
    ):
        res = client.get("/api/video/download", query_string={"url": bad_url})
        assert res.status_code == 403


def test_download_unwraps_proxied_url_and_referer(client):
    """Proxied /api/video/proxy?url=...&ref=... URL is unwrapped and Referer is forwarded."""
    direct_url = "https://cdn.example.com/movie.mp4"
    ref_url = "https://animego.me/"
    proxied_url = (
        f"/api/video/proxy?url={quote(direct_url, safe='')}"
        f"&ref={quote(ref_url, safe='')}"
    )

    mock_resp = _make_mock_response(
        content=b"PROXIED_MP4_DATA",
        headers={"Content-Type": "video/mp4"},
        url=direct_url,
    )
    mock_session = MagicMock()
    mock_session.get.return_value = mock_resp

    with patch.object(video_download, "is_safe_public_url", return_value=True), \
         patch.object(video_download, "get_proxy_session", return_value=mock_session):
        res = client.get(
            "/api/video/download",
            query_string={"url": proxied_url, "filename": "Фильм - Серия 1 [HD]"},
        )
        body = res.data

    assert res.status_code == 200
    assert body == b"PROXIED_MP4_DATA"
    called_url = mock_session.get.call_args[0][0]
    called_headers = mock_session.get.call_args[1]["headers"]
    assert called_url == direct_url
    assert called_headers.get("Referer") == ref_url


def test_download_rejects_excessive_segments_with_413(client):
    """Playlists exceeding MAX_SEGMENTS return 413."""
    lines = ["#EXTM3U"]
    for idx in range(video_download.MAX_SEGMENTS + 1):
        lines.append("#EXTINF:2.0,")
        lines.append(f"seg_{idx}.ts")
    huge_m3u8 = "\n".join(lines)

    mock_resp = _make_mock_response(
        text=huge_m3u8,
        headers={"Content-Type": "application/vnd.apple.mpegurl"},
        url="https://cdn.example.com/huge.m3u8",
    )
    mock_session = MagicMock()
    mock_session.get.return_value = mock_resp

    with patch.object(video_download, "is_safe_public_url", return_value=True), \
         patch.object(video_download, "get_proxy_session", return_value=mock_session):
        res = client.get(
            "/api/video/download",
            query_string={"url": "https://cdn.example.com/huge.m3u8"},
        )

    assert res.status_code == 413


def test_download_rejects_sample_aes_drm_with_501(client):
    """SAMPLE-AES DRM streams return 501."""
    drm_m3u8 = "\n".join([
        "#EXTM3U",
        '#EXT-X-KEY:METHOD=SAMPLE-AES,URI="https://cdn.example.com/key"',
        "#EXTINF:5.0,",
        "seg1.ts",
    ])
    mock_resp = _make_mock_response(
        text=drm_m3u8,
        headers={"Content-Type": "application/vnd.apple.mpegurl"},
        url="https://cdn.example.com/drm.m3u8",
    )
    mock_session = MagicMock()
    mock_session.get.return_value = mock_resp

    with patch.object(video_download, "is_safe_public_url", return_value=True), \
         patch.object(video_download, "get_proxy_session", return_value=mock_session):
        res = client.get(
            "/api/video/download",
            query_string={"url": "https://cdn.example.com/drm.m3u8"},
        )

    assert res.status_code == 501


def test_download_fmp4_prepends_init_segment(client):
    """fMP4 HLS playlist with #EXT-X-MAP streams init segment first as .mp4."""
    fmp4_m3u8 = "\n".join([
        "#EXTM3U",
        '#EXT-X-MAP:URI="init.mp4"',
        "#EXTINF:4.0,",
        "chunk1.m4s",
        "#EXTINF:4.0,",
        "chunk2.m4s",
    ])

    def _fake_get(url, headers=None, stream=False, timeout=15):
        if url.endswith("index.m3u8"):
            return _make_mock_response(
                text=fmp4_m3u8,
                headers={"Content-Type": "application/vnd.apple.mpegurl"},
                url=url,
            )
        if url.endswith("init.mp4"):
            return _make_mock_response(content=b"INIT|", url=url)
        if url.endswith("chunk1.m4s"):
            return _make_mock_response(content=b"C1|", url=url)
        if url.endswith("chunk2.m4s"):
            return _make_mock_response(content=b"C2", url=url)
        return _make_mock_response(status_code=404, url=url)

    mock_session = MagicMock()
    mock_session.get.side_effect = _fake_get

    with patch.object(video_download, "is_safe_public_url", return_value=True), \
         patch.object(video_download, "get_proxy_session", return_value=mock_session), \
         patch.object(video_download.shutil, "which", return_value=None):
        res = client.get(
            "/api/video/download",
            query_string={
                "url": "https://cdn.example.com/fmp4/index.m3u8",
                "filename": "Серия 3",
            },
        )
        body = res.data

    assert res.status_code == 200
    assert res.content_type.startswith("video/mp4")
    assert body == b"INIT|C1|C2"
    assert ".mp4" in res.headers.get("Content-Disposition", "")


def test_download_manager_job_lifecycle(client):
    """Background download job tracks progress, serves finished file, and cleans up on cancel."""
    import time

    media_m3u8 = "\n".join([
        "#EXTM3U",
        "#EXTINF:4.0,",
        "seg_a.ts",
        "#EXTINF:4.0,",
        "seg_b.ts",
    ])

    def _fake_get(url, headers=None, stream=False, timeout=15):
        if url.endswith("list.m3u8"):
            return _make_mock_response(
                text=media_m3u8,
                headers={"Content-Type": "application/vnd.apple.mpegurl"},
                url=url,
            )
        if url.endswith("seg_a.ts"):
            return _make_mock_response(content=b"PART_A_", url=url)
        if url.endswith("seg_b.ts"):
            return _make_mock_response(content=b"PART_B", url=url)
        return _make_mock_response(status_code=404, url=url)

    mock_session = MagicMock()
    mock_session.get.side_effect = _fake_get

    with patch.object(video_download, "is_safe_public_url", return_value=True), \
         patch.object(video_download, "get_proxy_session", return_value=mock_session), \
         patch.object(video_download.shutil, "which", return_value=None):
        start_res = client.post(
            "/api/video/download/start",
            json={
                "url": "https://cdn.example.com/hls/list.m3u8",
                "filename": "Фрирен - Серия 1 [1080p]",
            },
            headers={"X-Requested-With": "XMLHttpRequest"},
        )
        assert start_res.status_code == 202
        job_id = start_res.get_json()["id"]

        status_data = None
        for _ in range(40):
            st_res = client.get(f"/api/video/download/status/{job_id}")
            assert st_res.status_code == 200
            status_data = st_res.get_json()
            if status_data["stage"] == "ready":
                break
            time.sleep(0.05)

        assert status_data is not None
        assert status_data["stage"] == "ready"
        assert status_data["progress"] == 100
        assert status_data["done_segments"] == 2
        assert status_data["total_segments"] == 2
        assert status_data["ready"] is True

        file_res = client.get(f"/api/video/download/file/{job_id}")
        assert file_res.status_code == 200
        assert file_res.data == b"PART_A_PART_B"
        assert "filename*=UTF-8''" in file_res.headers.get("Content-Disposition", "")

        cancel_res = client.post(
            f"/api/video/download/cancel/{job_id}",
            headers={"X-Requested-With": "XMLHttpRequest"},
        )
        assert cancel_res.status_code == 200

