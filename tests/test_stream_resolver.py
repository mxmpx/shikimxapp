from types import SimpleNamespace
from unittest.mock import MagicMock, patch

from services import stream_resolver
from services.video_aggregator import _canonical_player_key, match_score


def _mock_probe_response(status_code=200, content_type="application/vnd.apple.mpegurl", body=b"#EXTM3U\n#EXTINF:4,\nseg.ts\n"):
    resp = MagicMock()
    resp.status_code = status_code
    resp.headers = {"Content-Type": content_type}
    resp.iter_content.return_value = iter([body])
    resp.close = MagicMock()
    return resp


def test_resolve_filters_dead_404_quality_and_keeps_working_ones():
    """Dead 720p (404 HTML) is dropped while alive 480p and 360p (200 M3U8) are returned."""
    stream_resolver._RESOLVE_CACHE.clear()

    fake_videos = [
        SimpleNamespace(type="m3u8", quality=720, url="https://cdn.example.com/720.m3u8", headers={}),
        SimpleNamespace(type="m3u8", quality=480, url="https://cdn.example.com/480.m3u8", headers={}),
        SimpleNamespace(type="m3u8", quality=360, url="https://cdn.example.com/360.m3u8", headers={}),
    ]

    class FakeKodikParser:
        def parse(self, _url):
            return fake_videos

    def _fake_get(url, headers=None, stream=True, timeout=3.5):
        if "720.m3u8" in url:
            return _mock_probe_response(status_code=404, content_type="text/html", body=b"<html>404</html>")
        return _mock_probe_response(status_code=200)

    mock_session = MagicMock()
    mock_session.get.side_effect = _fake_get

    with patch.object(stream_resolver, "is_safe_public_url", return_value=True), \
         patch.object(stream_resolver, "_pick_player_parsers", return_value=[FakeKodikParser]), \
         patch.object(stream_resolver, "get_proxy_session", return_value=mock_session):
        res = stream_resolver.resolve_embed_to_direct("https://kodik.info/seria/12345/abcdef/720p")

    assert res["resolved"] is True
    labels = [s["label"] for s in res["sources"]]
    assert labels == ["480p", "360p"]


def test_resolve_filters_html_stub_with_200_status():
    """A 200 OK HTML error page masquerading as m3u8 is rejected by the probe."""
    stream_resolver._RESOLVE_CACHE.clear()

    fake_videos = [
        SimpleNamespace(type="m3u8", quality=720, url="https://cdn.example.com/stub.m3u8", headers={}),
        SimpleNamespace(type="m3u8", quality=480, url="https://cdn.example.com/good.m3u8", headers={}),
    ]

    class FakeParser:
        def parse(self, _url):
            return fake_videos

    def _fake_get(url, headers=None, stream=True, timeout=3.5):
        if "stub.m3u8" in url:
            return _mock_probe_response(status_code=200, content_type="text/html; charset=utf-8", body=b"<html>Blocked</html>")
        return _mock_probe_response(status_code=200)

    mock_session = MagicMock()
    mock_session.get.side_effect = _fake_get

    with patch.object(stream_resolver, "is_safe_public_url", return_value=True), \
         patch.object(stream_resolver, "_pick_player_parsers", return_value=[FakeParser]), \
         patch.object(stream_resolver, "get_proxy_session", return_value=mock_session):
        res = stream_resolver.resolve_embed_to_direct("https://kodik.info/seria/999/xyz/720p")

    assert res["resolved"] is True
    assert [s["label"] for s in res["sources"]] == ["480p"]


def test_canonical_kodik_dedup_key_merges_mirrors():
    """Kodik mirrors on kodik.info and kodikplayer.com with the same seria ID/hash share one key."""
    k1 = _canonical_player_key("https://kodik.info/seria/103280/5938d74eff305b3cd30a27188b2cc323/720p")
    k2 = _canonical_player_key("https://kodikplayer.com/seria/103280/5938d74eff305b3cd30a27188b2cc323/720p?translations=false")
    k3 = _canonical_player_key("https://aniqit.com/seria/103280/5938d74eff305b3cd30a27188b2cc323/480p")
    assert k1 == k2 == k3 == "kodik:seria:103280:5938d74eff305b3cd30a27188b2cc323"


def test_unrelated_detective_title_does_not_match_conan():
    """Unrelated titles sharing only one generic word score well below the 0.55 acceptance threshold."""
    score = match_score("Детектив Конан", "Детектив-оборотень Инаба")
    assert score < 0.45
