from fastapi.responses import ORJSONResponse as jsonify
from ..services import manga


async def api_manga_reader_sources(request):
    lang = (request.query_params.get("lang") or "").strip().lower() or None
    include_nsfw = (request.query_params.get("nsfw") or "false").strip().lower() in (
        "1",
        "true",
        "yes",
    )
    try:
        sources = await manga.list_sources(
            request.app.state, lang=lang, include_nsfw=include_nsfw
        )
        return jsonify({"sources": sources, "total": len(sources)})
    except RuntimeError:
        return jsonify(
            {
                "error": "Сервис источников манги временно недоступен",
                "sources": [],
                "total": 0,
            },
            503,
        )
    except Exception:
        return jsonify(
            {
                "error": "Не удалось загрузить список источников",
                "sources": [],
                "total": 0,
            },
            502,
        )


async def api_manga_reader_search(request):
    q = (request.query_params.get("q") or "").strip()
    alt = (request.query_params.get("alt") or "").strip() or None
    source = (request.query_params.get("source") or "").strip() or None
    lang = (request.query_params.get("lang") or "ru").strip().lower()
    try:
        limit = int(request.query_params.get("limit") or 20)
    except ValueError:
        limit = 20

    if not q and not alt:
        return jsonify({"results": [], "errors": []})

    try:
        data = await manga.search_manga(
            request.app.state,
            query=q,
            source=source,
            lang=lang,
            limit=limit,
            alt_query=alt,
        )
        return jsonify(data)
    except ValueError:
        return jsonify({"error": "Некорректные параметры поиска", "results": []}, 400)
    except RuntimeError:
        return jsonify(
            {"error": "Сервис источников манги временно недоступен", "results": []}, 503
        )
    except Exception:
        return jsonify({"error": "Ошибка поиска манги в источнике", "results": []}, 502)


async def api_manga_reader_chapters(request):
    source = (request.query_params.get("source") or "").strip()
    url = (request.query_params.get("url") or "").strip()
    title = (request.query_params.get("title") or "").strip()

    if not source or not url:
        return jsonify(
            {"error": "Параметры source и url обязательны", "chapters": []}, 400
        )

    try:
        data = await manga.get_chapters(
            request.app.state, source=source, url=url, title=title
        )
        return jsonify(data)
    except ValueError:
        return jsonify(
            {"error": "Некорректные параметры запроса глав", "chapters": []}, 400
        )
    except RuntimeError:
        return jsonify(
            {"error": "Сервис источников манги временно недоступен", "chapters": []},
            503,
        )
    except Exception:
        return jsonify(
            {"error": "Не удалось загрузить список глав", "chapters": []}, 502
        )


async def api_manga_reader_pages(request):
    source = (request.query_params.get("source") or "").strip()
    url = (request.query_params.get("url") or "").strip()

    if not source or not url:
        return jsonify(
            {"error": "Параметры source и url обязательны", "pages": []}, 400
        )

    try:
        data = await manga.get_pages(request.app.state, source=source, url=url)
        return jsonify(data)
    except ValueError:
        return jsonify(
            {"error": "Некорректные параметры запроса страниц", "pages": []}, 400
        )
    except RuntimeError:
        return jsonify(
            {"error": "Сервис источников манги временно недоступен", "pages": []}, 503
        )
    except Exception:
        return jsonify(
            {"error": "Не удалось загрузить страницы главы", "pages": []}, 502
        )
