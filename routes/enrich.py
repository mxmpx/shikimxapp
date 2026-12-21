import re
from urllib.parse import quote, urlparse

import requests
from flask import Blueprint, Response, jsonify, request, stream_with_context

from errors import AppError, api_route
from services.anime_enrich_service import (
    get_anime_artwork,
    get_anime_enrich_section,
    get_anime_enrichment,
    get_aniskip_times,
    get_anizip_data,
    get_sakugabooru_clips,
)
from services.op_ed_service import search_songs_by_artist

from routes.media import _get_safe_media_session

enrich_bp = Blueprint("enrich", __name__)

_ALLOWED_CLIP_HOST_MAP = {
    "www.sakugabooru.com": "www.sakugabooru.com",
    "sakugabooru.com": "sakugabooru.com",
    "eudist.animemusicquiz.com": "eudist.animemusicquiz.com",
    "nawdist.animemusicquiz.com": "nawdist.animemusicquiz.com",
    "naedist.animemusicquiz.com": "naedist.animemusicquiz.com",
    "v.animethemes.moe": "v.animethemes.moe",
    "a.animethemes.moe": "a.animethemes.moe",
}
_ALLOWED_CLIP_HOSTS = frozenset(_ALLOWED_CLIP_HOST_MAP.keys())
_ALLOWED_CLIP_EXTS = frozenset({".mp4", ".webm", ".mp3", ".ogg"})
_SAFE_CLIP_PATH_RE = re.compile(r"^/[A-Za-z0-9._/%-]+$")
_SAFE_FILENAME_RE = re.compile(r"[^A-Za-zА-Яа-яЁё0-9 _().-]+")


_ARTWORK_CACHE_HEADER = "public, max-age=3600, s-maxage=86400, stale-while-revalidate=604800"
_ENRICH_CACHE_HEADER = "public, max-age=1800, s-maxage=43200, stale-while-revalidate=86400"
_ALLOWED_ENRICH_SECTIONS = frozenset({"manga", "tropes", "watch_order"})


@enrich_bp.route("/api/anime/<int:anime_id>/artwork")
@api_route
def get_anime_artwork_route(anime_id):
    """Быстрый эндпоинт для Hero-баннера и clearlogo аниме (только Ani.zip + AniList)."""
    resp = jsonify(get_anime_artwork(anime_id))
    resp.headers["Cache-Control"] = _ARTWORK_CACHE_HEADER
    return resp


@enrich_bp.route("/api/anime/<int:anime_id>/enrich")
@api_route
def get_anime_enrich_route(anime_id):
    """Расширенные метаданные аниме (полные или по секциям: manga, tropes, watch_order)."""
    anime_name = (request.args.get("name") or "").strip()
    source = (request.args.get("source") or "").strip()
    section = (request.args.get("section") or "").strip().lower()
    if section in _ALLOWED_ENRICH_SECTIONS:
        data = get_anime_enrich_section(anime_id, section, anime_name=anime_name, source=source)
    else:
        data = get_anime_enrichment(anime_id, anime_name=anime_name, source=source)
    resp = jsonify(data)
    resp.headers["Cache-Control"] = _ENRICH_CACHE_HEADER
    return resp


@enrich_bp.route("/api/anime/<int:anime_id>/episodes_rich")
@api_route
def get_anime_episodes_rich_route(anime_id):
    """Превью-кадры, синопсисы и длительность серий из Ani.zip."""
    data = get_anizip_data(anime_id)
    return jsonify({
        "anime_id": int(anime_id),
        "episodes": data.get("episodes") or {},
    })


@enrich_bp.route("/api/anime/<int:anime_id>/skip_times/<int:episode>")
@api_route
def get_anime_skip_times_route(anime_id, episode):
    """Таймкоды пропуска OP/ED/рекапа через AniSkip API."""
    return jsonify(get_aniskip_times(anime_id, episode))


@enrich_bp.route("/api/anime/<int:anime_id>/sakuga")
@api_route
def get_anime_sakuga_route(anime_id):
    """SFW-клипы ключевой анимации (сакуга) из Sakugabooru."""
    anime_name = (request.args.get("name") or "").strip()
    resp = jsonify(get_sakugabooru_clips(anime_id, anime_name=anime_name))
    resp.headers["Cache-Control"] = _ENRICH_CACHE_HEADER
    return resp


@enrich_bp.route("/api/music/search")
@api_route
def search_music_by_artist_route():
    """Поиск OP/ED/Insert-треков по исполнителю или композитору через AniSongDB."""
    artist = (request.args.get("artist") or "").strip()
    return jsonify(search_songs_by_artist(artist))


@enrich_bp.route("/api/media/download_clip")
@api_route
def download_clip_route():
    """Безопасное скачивание OP/ED и сакуга-клипов с проверкой белого списка доменов."""
    raw_url = (request.args.get("url") or "").strip()
    raw_name = (request.args.get("filename") or "clip").strip()
    if not raw_url:
        raise AppError("Не указан URL файла", 400)

    parsed = urlparse(raw_url)
    host = (parsed.hostname or "").lower()
    canonical_host = _ALLOWED_CLIP_HOST_MAP.get(host)
    if parsed.scheme != "https" or not canonical_host or parsed.port is not None:
        raise AppError("Недопустимый источник файла", 403)

    path = parsed.path or ""
    if not _SAFE_CLIP_PATH_RE.fullmatch(path) or ".." in path or "//" in path:
        raise AppError("Недопустимый путь файла", 400)

    ext = ""
    for candidate in _ALLOWED_CLIP_EXTS:
        if path.lower().endswith(candidate):
            ext = candidate
            break
    if not ext:
        raise AppError("Неподдерживаемый формат файла", 400)

    rebuilt_url = f"https://{canonical_host}{path}"
    safe_base = _SAFE_FILENAME_RE.sub("", raw_name).strip(" ._-") or "clip"
    if not safe_base.lower().endswith(ext):
        safe_base = f"{safe_base[:110]}{ext}"

    sess = _get_safe_media_session()
    try:
        upstream = sess.get(
            rebuilt_url,
            headers={"User-Agent": "ShikiMXApp/2.15"},
            stream=True,
            timeout=(6, 60),
            allow_redirects=False,
        )
    except requests.RequestException:
        sess.close()
        raise AppError("Не удалось загрузить файл с удалённого сервера", 502)
    if upstream.status_code != 200:
        upstream.close()
        sess.close()
        raise AppError("Не удалось загрузить файл с удалённого сервера", 502)

    content_type = upstream.headers.get("Content-Type") or "application/octet-stream"
    content_length = upstream.headers.get("Content-Length")

    def _generate():
        try:
            for chunk in upstream.iter_content(chunk_size=65536):
                if chunk:
                    yield chunk
        finally:
            upstream.close()
            sess.close()

    headers = {
        "Content-Disposition": f"attachment; filename*=UTF-8''{quote(safe_base)}",
        "Cache-Control": "no-store",
    }
    if content_length and content_length.isdigit():
        headers["Content-Length"] = content_length

    return Response(
        stream_with_context(_generate()),
        status=200,
        content_type=content_type,
        headers=headers,
    )
