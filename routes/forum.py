import logging
from concurrent.futures import ThreadPoolExecutor
import requests
from flask import Blueprint, jsonify, request
from utils import (
    SHIKIMORI_BASE, APP_NAME, fetch_cached_api, fix_image_url, build_topic_url, get_auth_headers
)
from services.formatters import resolve_topic_title_ru
from errors import AppError, api_route

logger = logging.getLogger("shikimxapp.forum")
forum_bp = Blueprint('forum', __name__)

ALLOWED_FORUMS = {
    "all", "cosplay", "animanga", "site", "games", "vn",
    "critiques", "news", "clubs", "my_clubs", "reviews", "offtopic"
}


@forum_bp.route("/api/forum/topics", methods=["GET"])
@api_route
def get_forum_topics():
    """Get forum topics by category."""
    raw_forum = request.args.get("forum", "all")
    forum = raw_forum if raw_forum in ALLOWED_FORUMS else "all"

    page = max(1, request.args.get("page", 1, type=int) or 1)
    limit = max(1, min(request.args.get("limit", 20, type=int) or 20, 30))

    headers = {"User-Agent": APP_NAME}
    forum_param = f"&forum={requests.utils.quote(forum)}" if forum and forum != "all" else ""
    url = f"{SHIKIMORI_BASE}/api/topics?page={page}&limit={limit}{forum_param}"
    data = fetch_cached_api(url, headers, ttl=300) or []

    results = []
    if isinstance(data, list):
        for t in data:
            title = resolve_topic_title_ru(t)
            href = build_topic_url(t)
            created_at = t.get("created_at", "")
            user = t.get("user") or {}
            forum_info = t.get("forum") or {}

            results.append({
                "id": t.get("id"),
                "title": title,
                "url": href,
                "created_at": created_at,
                "comments_count": t.get("comments_count", 0),
                "author": user.get("nickname", "Пользователь"),
                "author_avatar": fix_image_url(
                    user.get("avatar") or (user.get("image", {}).get("x48") if isinstance(user.get("image"), dict) else "")
                ),
                "forum_name": forum_info.get("name", "Форум"),
                "forum_permalink": forum_info.get("permalink", "animanga"),
                "type": t.get("type", "")
            })

    return jsonify(results)


@forum_bp.route("/api/clubs/popular", methods=["GET"])
@api_route
def get_popular_clubs():
    """Get list of clubs with multi-page support."""
    page = max(1, request.args.get("page", 1, type=int) or 1)
    limit = max(1, min(request.args.get("limit", 30, type=int) or 30, 60))
    search_q = request.args.get("search") or request.args.get("q")

    headers = {"User-Agent": APP_NAME}
    search_param = f"&search={requests.utils.quote(search_q.strip())}" if search_q and search_q.strip() else ""

    if limit > 30:
        url1 = f"{SHIKIMORI_BASE}/api/clubs?page={(page - 1) * 2 + 1}&limit=30{search_param}"
        url2 = f"{SHIKIMORI_BASE}/api/clubs?page={(page - 1) * 2 + 2}&limit=30{search_param}"
        with ThreadPoolExecutor(max_workers=2) as pool:
            f1 = pool.submit(fetch_cached_api, url1, headers, 1800)
            f2 = pool.submit(fetch_cached_api, url2, headers, 1800)
            r1 = f1.result() or []
            r2 = f2.result() or []
        data = (r1 if isinstance(r1, list) else []) + (r2 if isinstance(r2, list) else [])
    else:
        url = f"{SHIKIMORI_BASE}/api/clubs?page={page}&limit={limit}{search_param}"
        data = fetch_cached_api(url, headers, ttl=1800) or []

    results = []
    if isinstance(data, list):
        for c in data:
            logo = c.get("logo") or {}
            logo_url = (
                logo.get("main") or logo.get("original") or logo.get("x96") or ""
                if isinstance(logo, dict)
                else str(logo or "")
            )
            join_policy = c.get("join_policy", "free")
            members_label = "Открытый клуб" if join_policy == "free" else "По заявкам"
            results.append({
                "id": c.get("id"),
                "name": c.get("name", ""),
                "logo": fix_image_url(logo_url, high_res=True),
                "members_label": members_label,
                "is_censored": c.get("is_censored", False),
                "comment_policy": c.get("comment_policy", "free"),
                "url": f"{SHIKIMORI_BASE}/clubs/{c.get('id')}"
            })

    return jsonify(results)


@forum_bp.route("/api/topic/<int:topic_id>", methods=["GET"])
@api_route
def get_topic_details(topic_id):
    """Get full details of a Shikimori topic (article, critique, news, collection, forum)."""
    headers = {"User-Agent": APP_NAME}
    url = f"{SHIKIMORI_BASE}/api/topics/{topic_id}"
    data = fetch_cached_api(url, headers, ttl=600)
    if not data or not isinstance(data, dict):
        logger.warning("Topic data unavailable for topic_id=%s", topic_id)
        raise AppError("Не удалось загрузить публикацию", 502)

    user = data.get("user") if isinstance(data.get("user"), dict) else {}
    forum_info = data.get("forum") if isinstance(data.get("forum"), dict) else {}
    linked_raw = data.get("linked") if isinstance(data.get("linked"), dict) else None
    linked_type_raw = str(data.get("linked_type") or "").lower()

    forum_permalink = forum_info.get("permalink") or ""

    # Fetch non-critical enrichments (linked stats + related forum topics) in parallel with fast timeout
    linked_extra = None
    rel_raw = []
    need_linked_stats = bool(linked_raw and linked_raw.get("id") and (
        "anime" in linked_type_raw or "manga" in linked_type_raw or "ranobe" in linked_type_raw
    ))
    need_related = bool(forum_permalink and forum_permalink in ALLOWED_FORUMS)

    if need_linked_stats or need_related:
        with ThreadPoolExecutor(max_workers=2) as pool:
            f_linked = None
            f_related = None
            if need_linked_stats:
                ep = "animes" if "anime" in linked_type_raw else "mangas"
                f_linked = pool.submit(
                    fetch_cached_api,
                    f"{SHIKIMORI_BASE}/api/{ep}/{linked_raw.get('id')}",
                    headers,
                    1800,
                    1,
                    4.0,
                )
            if need_related:
                f_related = pool.submit(
                    fetch_cached_api,
                    f"{SHIKIMORI_BASE}/api/topics?forum={requests.utils.quote(forum_permalink)}&limit=8",
                    headers,
                    300,
                    1,
                    4.0,
                )
            if f_linked is not None:
                try:
                    linked_extra = f_linked.result()
                except Exception as exc:
                    logger.debug("Could not load linked stats: %s", exc)
            if f_related is not None:
                try:
                    rel_raw = f_related.result() or []
                except Exception as exc:
                    logger.debug("Could not load related forum topics: %s", exc)

    linked = None
    if linked_raw and linked_raw.get("id"):
        media_type = ""
        if "anime" in linked_type_raw:
            media_type = "anime"
        elif "manga" in linked_type_raw or "ranobe" in linked_type_raw:
            media_type = "manga"
        raw_score = linked_raw.get("score")
        score_str = ""
        try:
            if raw_score is not None and float(raw_score) > 0:
                score_str = str(raw_score)
        except (ValueError, TypeError):
            score_str = ""

        scores_stats = []
        statuses_stats = []
        if isinstance(linked_extra, dict):
            raw_scores = linked_extra.get("rates_scores_stats")
            if isinstance(raw_scores, list):
                scores_stats = [
                    {"name": int(s["name"]), "value": int(s["value"])}
                    for s in raw_scores
                    if isinstance(s, dict)
                    and s.get("name") is not None
                    and s.get("value") is not None
                ]
            raw_statuses = linked_extra.get("rates_statuses_stats")
            if isinstance(raw_statuses, list):
                statuses_stats = [
                    {"name": str(s["name"]), "value": int(s["value"])}
                    for s in raw_statuses
                    if isinstance(s, dict)
                    and s.get("name")
                    and s.get("value") is not None
                ]

        linked = {
            "id": linked_raw.get("id"),
            "media_type": media_type,
            "name": linked_raw.get("russian") or linked_raw.get("name") or "",
            "original_name": linked_raw.get("name") or "",
            "kind": (linked_raw.get("kind") or "").upper(),
            "status": linked_raw.get("status") or "",
            "aired_on": linked_raw.get("aired_on") or "",
            "episodes": linked_raw.get("episodes") or 0,
            "chapters": linked_raw.get("chapters") or 0,
            "score": score_str,
            "image": fix_image_url(linked_raw.get("image"), high_res=True),
            "scores_stats": scores_stats,
            "statuses_stats": statuses_stats,
        }

    user_img = user.get("image") if isinstance(user.get("image"), dict) else {}
    user_avatar = fix_image_url(
        user.get("avatar") or user_img.get("x80") or user_img.get("x48") or ""
    )

    body_html = data.get("html_body") or data.get("body_html") or data.get("body") or ""
    cover_image = ""
    if linked and linked.get("image") and "missing_" not in linked["image"]:
        cover_image = linked["image"]
    if not cover_image and body_html:
        import html
        from html.parser import HTMLParser

        class _FirstImgParser(HTMLParser):
            def __init__(self):
                super().__init__()
                self.src = ""

            def handle_starttag(self, tag, attrs):
                if self.src or tag.lower() != "img":
                    return
                attr_map = {k.lower(): (v or "") for k, v in attrs}
                raw = attr_map.get("data-original") or attr_map.get("src") or ""
                if raw:
                    self.src = raw

        img_parser = _FirstImgParser()
        img_parser.feed(body_html)
        if img_parser.src:
            raw_cover = html.unescape(img_parser.src).strip()
            if raw_cover.startswith("//"):
                cover_image = f"https:{raw_cover}"
            elif raw_cover.startswith("/"):
                cover_image = f"{SHIKIMORI_BASE}{raw_cover}"
            elif raw_cover.startswith(("http://", "https://")):
                cover_image = raw_cover

    related_topics = []
    if isinstance(rel_raw, list):
        for rt in rel_raw:
            if not isinstance(rt, dict) or rt.get("id") == data.get("id"):
                continue
            related_topics.append({
                "id": rt.get("id"),
                "title": resolve_topic_title_ru(rt, "Тема"),
                "comments_count": rt.get("comments_count") or 0,
                "created_at": (rt.get("created_at") or "")[:10],
            })
            if len(related_topics) >= 5:
                break

    raw_title = (data.get("topic_title") or data.get("title") or "Публикация").strip()
    display_title = raw_title
    original_title = ""
    if (
        linked
        and linked.get("name")
        and linked.get("original_name")
        and raw_title.lower() == linked["original_name"].strip().lower()
        and linked["name"].strip().lower() != raw_title.lower()
    ):
        display_title = linked["name"].strip()
        original_title = raw_title

    return jsonify({
        "id": data.get("id"),
        "title": display_title,
        "original_title": original_title,
        "body_html": body_html,
        "cover_image": cover_image,
        "created_at": data.get("created_at") or "",
        "comments_count": data.get("comments_count") or 0,
        "type": data.get("type") or "",
        "forum_name": forum_info.get("name") or "Форум",
        "forum_permalink": forum_permalink,
        "related_topics": related_topics,
        "user": {
            "id": user.get("id"),
            "nickname": user.get("nickname") or "Пользователь",
            "avatar": user_avatar,
        } if user.get("id") else None,
        "linked": linked,
        "shikimori_url": build_topic_url(data),
    })


@forum_bp.route("/api/topic/<int:topic_id>/comments", methods=["GET"])
@api_route
def get_topic_comments(topic_id):
    """Get paginated comments for a Shikimori topic."""
    page = max(1, request.args.get("page", 1, type=int) or 1)
    limit = max(1, min(request.args.get("limit", 20, type=int) or 20, 30))
    desc = "0" if request.args.get("desc") == "0" else "1"

    headers = {"User-Agent": APP_NAME}
    url = (
        f"{SHIKIMORI_BASE}/api/comments"
        f"?commentable_id={topic_id}&commentable_type=Topic&page={page}&limit={limit}&desc={desc}"
    )
    raw = fetch_cached_api(url, headers, ttl=180)
    if not isinstance(raw, list):
        return jsonify([])

    comments = []
    for c in raw:
        if not isinstance(c, dict):
            continue
        u = c.get("user") if isinstance(c.get("user"), dict) else {}
        u_img = u.get("image") if isinstance(u.get("image"), dict) else {}
        comments.append({
            "id": c.get("id"),
            "body_html": c.get("html_body") or c.get("body_html") or c.get("body") or "",
            "created_at": c.get("created_at") or "",
            "is_offtopic": bool(c.get("is_offtopic")),
            "user": {
                "id": u.get("id"),
                "nickname": u.get("nickname") or "Пользователь",
                "avatar": fix_image_url(u.get("avatar") or u_img.get("x48") or ""),
            } if u.get("id") else None,
        })
    return jsonify(comments)


@forum_bp.route("/api/topic/<int:topic_id>/comments", methods=["POST"])
@api_route
def post_topic_comment(topic_id):
    """Post a new comment to a Shikimori topic (requires OAuth session)."""
    auth_headers = get_auth_headers()
    if not auth_headers:
        raise AppError("Войдите через Shikimori, чтобы оставлять комментарии", 401)

    payload = request.get_json(silent=True) or {}
    body = str(payload.get("body") or "").strip()
    if not body:
        raise AppError("Текст комментария не может быть пустым", 400)
    if len(body) > 4000:
        raise AppError("Комментарий слишком длинный (максимум 4000 символов)", 400)

    resp = requests.post(
        f"{SHIKIMORI_BASE}/api/comments",
        headers={**auth_headers, "Content-Type": "application/json"},
        json={
            "comment": {
                "commentable_id": topic_id,
                "commentable_type": "Topic",
                "body": body,
                "is_offtopic": False,
            }
        },
        timeout=12,
    )
    if resp.status_code not in (200, 201):
        logger.warning("Failed to post comment on topic %s: HTTP %s", topic_id, resp.status_code)
        raise AppError("Shikimori отклонил комментарий. Проверьте права OAuth (comments).", 502)

    c = resp.json() if resp.content else {}
    u = c.get("user") if isinstance(c.get("user"), dict) else {}
    u_img = u.get("image") if isinstance(u.get("image"), dict) else {}
    return jsonify({
        "id": c.get("id") or int(topic_id * 1000),
        "body_html": c.get("html_body") or c.get("body_html") or c.get("body") or body,
        "created_at": c.get("created_at") or "",
        "is_offtopic": bool(c.get("is_offtopic")),
        "user": {
            "id": u.get("id"),
            "nickname": u.get("nickname") or "Вы",
            "avatar": fix_image_url(u.get("avatar") or u_img.get("x48") or ""),
        } if u.get("id") else None,
    }), 201
