"""
Flask Blueprint for the built-in Manga Reader powered by `kotatsu-parsers-redo` (`manga-bridge`).
"""

from __future__ import annotations

import logging
from flask import Blueprint, Response, jsonify, request

from services import manga_bridge

logger = logging.getLogger("shikimxapp.manga_reader")
manga_reader_bp = Blueprint("manga_reader", __name__)


@manga_reader_bp.route("/api/manga_reader/status", methods=["GET"])
def api_manga_reader_status():
    return jsonify(manga_bridge.get_status())


@manga_reader_bp.route("/api/manga_reader/sources", methods=["GET"])
def api_manga_reader_sources():
    lang = (request.args.get("lang") or "").strip().lower() or None
    include_nsfw = (request.args.get("nsfw") or "false").strip().lower() in ("1", "true", "yes")
    try:
        sources = manga_bridge.list_sources(lang=lang, include_nsfw=include_nsfw)
        return jsonify({"sources": sources, "total": len(sources)})
    except RuntimeError as exc:
        logger.warning("Manga bridge unavailable while listing sources: %s", exc)
        return jsonify({"error": "Сервис источников манги временно недоступен", "sources": [], "total": 0}), 503
    except Exception as exc:
        logger.warning("Failed to list manga sources: %s", exc)
        return jsonify({"error": "Не удалось загрузить список источников", "sources": [], "total": 0}), 502


@manga_reader_bp.route("/api/manga_reader/search", methods=["GET"])
def api_manga_reader_search():
    q = (request.args.get("q") or "").strip()
    alt = (request.args.get("alt") or "").strip() or None
    source = (request.args.get("source") or "").strip() or None
    lang = (request.args.get("lang") or "ru").strip().lower()
    try:
        limit = int(request.args.get("limit") or 20)
    except ValueError:
        limit = 20

    if not q and not alt:
        return jsonify({"results": [], "errors": []})

    try:
        data = manga_bridge.search_manga(
            query=q, source=source, lang=lang, limit=limit, alt_query=alt
        )
        return jsonify(data)
    except ValueError as exc:
        logger.debug("Invalid manga search params: %s", exc)
        return jsonify({"error": "Некорректные параметры поиска", "results": []}), 400
    except RuntimeError as exc:
        logger.warning("Manga bridge unavailable during search: %s", exc)
        return jsonify({"error": "Сервис источников манги временно недоступен", "results": []}), 503
    except Exception as exc:
        logger.warning("Manga search failed (q=%r, source=%r): %s", q, source, exc)
        return jsonify({"error": "Ошибка поиска манги в источнике", "results": []}), 502


@manga_reader_bp.route("/api/manga_reader/chapters", methods=["GET"])
def api_manga_reader_chapters():
    source = (request.args.get("source") or "").strip()
    url = (request.args.get("url") or "").strip()
    title = (request.args.get("title") or "").strip()

    if not source or not url:
        return jsonify({"error": "Параметры source и url обязательны", "chapters": []}), 400

    try:
        data = manga_bridge.get_chapters(source=source, url=url, title=title)
        return jsonify(data)
    except ValueError as exc:
        logger.debug("Invalid manga chapters params: %s", exc)
        return jsonify({"error": "Некорректные параметры запроса глав", "chapters": []}), 400
    except RuntimeError as exc:
        logger.warning("Manga bridge unavailable while loading chapters: %s", exc)
        return jsonify({"error": "Сервис источников манги временно недоступен", "chapters": []}), 503
    except Exception as exc:
        logger.warning("Manga chapters failed (source=%r): %s", source, exc)
        return jsonify({"error": "Не удалось загрузить список глав", "chapters": []}), 502


@manga_reader_bp.route("/api/manga_reader/pages", methods=["GET"])
def api_manga_reader_pages():
    source = (request.args.get("source") or "").strip()
    url = (request.args.get("url") or "").strip()

    if not source or not url:
        return jsonify({"error": "Параметры source и url обязательны", "pages": []}), 400

    try:
        data = manga_bridge.get_pages(source=source, url=url)
        return jsonify(data)
    except ValueError as exc:
        logger.debug("Invalid manga pages params: %s", exc)
        return jsonify({"error": "Некорректные параметры запроса страниц", "pages": []}), 400
    except RuntimeError as exc:
        logger.warning("Manga bridge unavailable while loading pages: %s", exc)
        return jsonify({"error": "Сервис источников манги временно недоступен", "pages": []}), 503
    except Exception as exc:
        logger.warning("Manga pages failed (source=%r): %s", source, exc)
        return jsonify({"error": "Не удалось загрузить страницы главы", "pages": []}), 502


@manga_reader_bp.route("/api/manga_reader/image", methods=["GET"])
def api_manga_reader_image():
    source = (request.args.get("source") or "").strip()
    url = (request.args.get("url") or "").strip()

    if not source or not url:
        return Response("Bad Request", status=400)

    try:
        result = manga_bridge.fetch_page_image(source=source, url=url)
        if result is None:
            return Response("Image not found", status=502)
        content, content_type = result
        resp = Response(content, status=200, mimetype=content_type)
        resp.headers["Cache-Control"] = "public, max-age=86400"
        return resp
    except ValueError:
        return Response("Invalid parameters", status=400)
    except RuntimeError:
        return Response("Manga bridge unavailable", status=503)
    except Exception as exc:
        logger.debug("Manga page image proxy failed (source=%r): %s", source, exc)
        return Response("Proxy error", status=502)
