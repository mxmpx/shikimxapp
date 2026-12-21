"""Local SQLite-backed account service for Google-authenticated users.

Provides 1:1 API-compatible payloads with Shikimori for:
- User profile & computed statistics (StatsModal, ProfileSummarySection)
- Anime & Manga/Ranobe rates (lists, progress, scores, notes, rewatches)
- Favourites (animes, mangas, ranobe, characters, people)
- Watch/list change history
"""

from datetime import datetime, timezone
import logging
from typing import Any, Dict, List, Optional

from flask import session

from database import get_connection
from utils import fetch_graphql, fix_image_url

logger = logging.getLogger("shikimxapp.local_account")

_STATUS_LABELS_RU = {
    "planned": "Запланировано",
    "watching": "Смотрю",
    "rewatching": "Пересматриваю",
    "completed": "Просмотрено",
    "on_hold": "Отложено",
    "dropped": "Брошено",
}

_MANGA_STATUS_LABELS_RU = {
    "planned": "Запланировано",
    "watching": "Читаю",
    "rewatching": "Перечитываю",
    "completed": "Прочитано",
    "on_hold": "Отложено",
    "dropped": "Брошено",
}

_ALL_STATUSES = ("planned", "watching", "rewatching", "completed", "on_hold", "dropped")
_VALID_FAV_TYPES = frozenset({"animes", "mangas", "ranobe", "characters", "people"})


def is_google_session() -> bool:
    """Return True if the active Flask session is authenticated via Google."""
    return session.get("auth_provider") == "google" and bool(session.get("db_user_id"))


def get_google_db_user_id() -> Optional[int]:
    """Return the internal users.id for a Google session, or None."""
    if not is_google_session():
        return None
    try:
        uid = int(session.get("db_user_id"))
        return uid if uid > 0 else None
    except (TypeError, ValueError):
        return None


def get_user_by_id(db_user_id: int) -> Optional[Dict[str, Any]]:
    """Fetch a user row from users table by internal ID."""
    conn = get_connection()
    try:
        row = conn.execute("SELECT * FROM users WHERE id = ?", (int(db_user_id),)).fetchone()
        return dict(row) if row else None
    finally:
        conn.close()


def _now_iso() -> str:
    return datetime.now(timezone.utc).isoformat()


def _fetch_targets_metadata(anime_ids: List[int], manga_ids: List[int]) -> tuple[Dict[int, Dict[str, Any]], Dict[int, Dict[str, Any]]]:
    """Batch-fetch anime & manga metadata from public Shikimori GraphQL (cached 1h)."""
    anime_map: Dict[int, Dict[str, Any]] = {}
    manga_map: Dict[int, Dict[str, Any]] = {}

    uniq_anime = [str(x) for x in dict.fromkeys(anime_ids) if x > 0]
    for i in range(0, len(uniq_anime), 50):
        chunk = uniq_anime[i : i + 50]
        query = """
        query LocalRatesAnimes($ids: String!) {
          animes(ids: $ids, limit: 50) {
            id
            name
            russian
            kind
            score
            status
            episodes
            episodesAired
            duration
            season
            airedOn { date year }
            poster { mainUrl originalUrl }
            genres { russian name }
            studios { name }
          }
        }
        """
        try:
            data = fetch_graphql(query, {"ids": ",".join(chunk)}, ttl=3600)
            for a in (data or {}).get("animes") or []:
                aid = int(a["id"])
                p = a.get("poster") or {}
                aired = (a.get("airedOn") or {}).get("date") or str((a.get("airedOn") or {}).get("year") or "")
                anime_map[aid] = {
                    "id": aid,
                    "name": a.get("name") or "",
                    "russian": a.get("russian") or a.get("name") or "",
                    "kind": a.get("kind") or "",
                    "score": a.get("score"),
                    "status": a.get("status") or "",
                    "episodes": int(a.get("episodes") or 0),
                    "episodes_aired": int(a.get("episodesAired") or 0),
                    "chapters": 0,
                    "volumes": 0,
                    "duration": int(a.get("duration") or 0),
                    "season": a.get("season") or "",
                    "aired_on": aired,
                    "licensors": [],
                    "genres": [g.get("russian") or g.get("name") for g in (a.get("genres") or []) if g],
                    "studios": [s.get("name") for s in (a.get("studios") or []) if s and s.get("name")],
                    "image": fix_image_url(p.get("mainUrl") or p.get("originalUrl") or ""),
                }
        except Exception as exc:
            logger.debug("Failed enriching local anime rates chunk: %s", exc)

    uniq_manga = [str(x) for x in dict.fromkeys(manga_ids) if x > 0]
    for i in range(0, len(uniq_manga), 50):
        chunk = uniq_manga[i : i + 50]
        query = """
        query LocalRatesMangas($ids: String!) {
          mangas(ids: $ids, limit: 50) {
            id
            name
            russian
            kind
            score
            status
            chapters
            volumes
            airedOn { date year }
            poster { mainUrl originalUrl }
            genres { russian name }
          }
        }
        """
        try:
            data = fetch_graphql(query, {"ids": ",".join(chunk)}, ttl=3600)
            for m in (data or {}).get("mangas") or []:
                mid = int(m["id"])
                p = m.get("poster") or {}
                aired = (m.get("airedOn") or {}).get("date") or str((m.get("airedOn") or {}).get("year") or "")
                manga_map[mid] = {
                    "id": mid,
                    "name": m.get("name") or "",
                    "russian": m.get("russian") or m.get("name") or "",
                    "kind": m.get("kind") or "",
                    "score": m.get("score"),
                    "status": m.get("status") or "",
                    "episodes": 0,
                    "episodes_aired": 0,
                    "chapters": int(m.get("chapters") or 0),
                    "volumes": int(m.get("volumes") or 0),
                    "duration": 0,
                    "season": "",
                    "aired_on": aired,
                    "licensors": [],
                    "genres": [g.get("russian") or g.get("name") for g in (m.get("genres") or []) if g],
                    "studios": [],
                    "image": fix_image_url(p.get("mainUrl") or p.get("originalUrl") or ""),
                }
        except Exception as exc:
            logger.debug("Failed enriching local manga rates chunk: %s", exc)

    return anime_map, manga_map


def _row_to_rate_dict(row: Dict[str, Any], target_data: Optional[Dict[str, Any]] = None) -> Dict[str, Any]:
    tid = int(row["target_id"])
    ttype = row["target_type"]
    fallback_td = {
        "id": tid,
        "name": f"#{tid}",
        "russian": f"#{tid}",
        "kind": "",
        "score": None,
        "status": "",
        "episodes": 0,
        "episodes_aired": 0,
        "chapters": 0,
        "volumes": 0,
        "duration": 0,
        "season": "",
        "aired_on": "",
        "licensors": [],
        "genres": [],
        "studios": [],
        "image": "",
    }
    return {
        "id": int(row["id"]),
        "user_id": int(row["user_id"]),
        "target_id": tid,
        "target_type": ttype,
        "score": int(row["score"] or 0),
        "status": row["status"] or "planned",
        "episodes": int(row["episodes"] or 0),
        "chapters": int(row["chapters"] or 0),
        "volumes": int(row["volumes"] or 0),
        "text": row["text"] or "",
        "rewatches": int(row["rewatches"] or 0),
        "created_at": row["created_at"],
        "updated_at": row["updated_at"],
        "target_data": target_data or fallback_td,
    }


def get_local_user_rates(db_user_id: int) -> List[Dict[str, Any]]:
    """Return all anime & manga rates for a Google user in Shikimori-compatible format."""
    conn = get_connection()
    try:
        rows = conn.execute(
            """SELECT * FROM local_user_rates
               WHERE user_id = ?
               ORDER BY updated_at DESC""",
            (int(db_user_id),),
        ).fetchall()
    finally:
        conn.close()

    if not rows:
        return []

    raw_rows = [dict(r) for r in rows]
    anime_ids = [int(r["target_id"]) for r in raw_rows if r["target_type"] == "Anime"]
    manga_ids = [int(r["target_id"]) for r in raw_rows if r["target_type"] == "Manga"]
    anime_map, manga_map = _fetch_targets_metadata(anime_ids, manga_ids)

    result = []
    for r in raw_rows:
        tid = int(r["target_id"])
        td = anime_map.get(tid) if r["target_type"] == "Anime" else manga_map.get(tid)
        result.append(_row_to_rate_dict(r, td))
    return result


def get_local_user_rate_for_target(
    db_user_id: int, target_id: int, target_type: str = "Anime"
) -> Optional[Dict[str, Any]]:
    """Return a single rate dict for (user, target_id, target_type) or None."""
    conn = get_connection()
    try:
        row = conn.execute(
            """SELECT * FROM local_user_rates
               WHERE user_id = ? AND target_id = ? AND target_type = ?""",
            (int(db_user_id), int(target_id), str(target_type)),
        ).fetchone()
    finally:
        conn.close()
    if not row:
        return None
    d = dict(row)
    return {
        "id": int(d["id"]),
        "user_id": int(d["user_id"]),
        "target_id": int(d["target_id"]),
        "target_type": d["target_type"],
        "score": int(d["score"] or 0),
        "status": d["status"] or "planned",
        "episodes": int(d["episodes"] or 0),
        "chapters": int(d["chapters"] or 0),
        "volumes": int(d["volumes"] or 0),
        "text": d["text"] or "",
        "rewatches": int(d["rewatches"] or 0),
        "created_at": d["created_at"],
        "updated_at": d["updated_at"],
    }


def _record_history(
    conn, db_user_id: int, target_id: int, target_type: str, description: str
) -> None:
    conn.execute(
        """INSERT INTO local_user_history (user_id, target_id, target_type, description, created_at)
           VALUES (?, ?, ?, ?, ?)""",
        (int(db_user_id), int(target_id), str(target_type), description, _now_iso()),
    )


def upsert_local_user_rate(
    db_user_id: int, target_id: int, validated: Dict[str, Any]
) -> Dict[str, Any]:
    """Create or update a rate in local_user_rates and log to local_user_history."""
    now = _now_iso()
    ttype = validated["target_type"]
    status = validated["status"]
    score = int(validated.get("score", 0))
    episodes = int(validated.get("episodes", 0)) if ttype == "Anime" else 0
    chapters = int(validated.get("chapters", 0)) if ttype == "Manga" else 0
    volumes = int(validated.get("volumes", 0)) if ttype == "Manga" else 0
    rewatches = int(validated.get("rewatches", 0))
    text = validated.get("text", "") or ""

    conn = get_connection()
    try:
        existing = conn.execute(
            """SELECT * FROM local_user_rates
               WHERE user_id = ? AND target_id = ? AND target_type = ?""",
            (int(db_user_id), int(target_id), ttype),
        ).fetchone()

        if existing:
            conn.execute(
                """UPDATE local_user_rates
                   SET status = ?, score = ?, episodes = ?, chapters = ?, volumes = ?,
                       rewatches = ?, text = ?, updated_at = ?
                   WHERE id = ? AND user_id = ?""",
                (status, score, episodes, chapters, volumes, rewatches, text, now, existing["id"], int(db_user_id)),
            )
            rate_id = int(existing["id"])
            created_at = existing["created_at"]
        else:
            cur = conn.execute(
                """INSERT INTO local_user_rates
                   (user_id, target_id, target_type, status, score, episodes, chapters, volumes, rewatches, text, created_at, updated_at)
                   VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)""",
                (int(db_user_id), int(target_id), ttype, status, score, episodes, chapters, volumes, rewatches, text, now, now),
            )
            rate_id = int(cur.lastrowid)
            created_at = now

        labels = _STATUS_LABELS_RU if ttype == "Anime" else _MANGA_STATUS_LABELS_RU
        parts = [f"Статус: «{labels.get(status, status)}»"]
        if ttype == "Anime" and episodes > 0:
            parts.append(f"{episodes} эп.")
        elif ttype == "Manga" and chapters > 0:
            parts.append(f"{chapters} гл.")
        if score > 0:
            parts.append(f"оценка {score}/10")
        _record_history(conn, db_user_id, target_id, ttype, " · ".join(parts))
        conn.commit()
    finally:
        conn.close()

    return {
        "id": rate_id,
        "user_id": int(db_user_id),
        "target_id": int(target_id),
        "target_type": ttype,
        "status": status,
        "score": score,
        "episodes": episodes,
        "chapters": chapters,
        "volumes": volumes,
        "rewatches": rewatches,
        "text": text,
        "created_at": created_at,
        "updated_at": now,
    }


def increment_local_user_rate(
    db_user_id: int, target_id: int, target_type: str = "Anime", total_count: int = 0
) -> Dict[str, Any]:
    """Increment episode/chapter progress for a Google user in SQLite."""
    existing = get_local_user_rate_for_target(db_user_id, target_id, target_type)
    field = "episodes" if target_type == "Anime" else "chapters"

    if existing:
        new_val = int(existing.get(field) or 0) + 1
        new_status = existing.get("status") or "watching"
        if total_count > 0 and new_val >= total_count:
            new_status = "completed"
        elif new_status == "planned":
            new_status = "watching"
        payload = {
            "target_type": target_type,
            "status": new_status,
            "score": int(existing.get("score") or 0),
            "episodes": new_val if target_type == "Anime" else 0,
            "chapters": new_val if target_type == "Manga" else 0,
            "volumes": int(existing.get("volumes") or 0),
            "rewatches": int(existing.get("rewatches") or 0),
            "text": existing.get("text") or "",
        }
    else:
        new_val = 1
        new_status = "completed" if total_count > 0 and new_val >= total_count else "watching"
        payload = {
            "target_type": target_type,
            "status": new_status,
            "score": 0,
            "episodes": new_val if target_type == "Anime" else 0,
            "chapters": new_val if target_type == "Manga" else 0,
            "volumes": 0,
            "rewatches": 0,
            "text": "",
        }
    return upsert_local_user_rate(db_user_id, target_id, payload)


def delete_local_user_rate(
    db_user_id: int,
    rate_id: Optional[int] = None,
    target_id: Optional[int] = None,
    target_type: str = "Anime",
) -> Optional[int]:
    """Delete a local rate owned by db_user_id. Returns deleted rate_id or None."""
    conn = get_connection()
    try:
        row = None
        if rate_id:
            row = conn.execute(
                "SELECT id, target_id, target_type FROM local_user_rates WHERE id = ? AND user_id = ?",
                (int(rate_id), int(db_user_id)),
            ).fetchone()
        elif target_id:
            row = conn.execute(
                "SELECT id, target_id, target_type FROM local_user_rates WHERE user_id = ? AND target_id = ? AND target_type = ?",
                (int(db_user_id), int(target_id), str(target_type)),
            ).fetchone()
        if not row:
            return None
        deleted_id = int(row["id"])
        conn.execute(
            "DELETE FROM local_user_rates WHERE id = ? AND user_id = ?",
            (deleted_id, int(db_user_id)),
        )
        _record_history(
            conn, db_user_id, int(row["target_id"]), row["target_type"], "Удалено из списка"
        )
        conn.commit()
        return deleted_id
    finally:
        conn.close()


def get_local_user_favourites(db_user_id: int) -> Dict[str, List[Dict[str, Any]]]:
    """Return local favourites in exact Shikimori structure."""
    result: Dict[str, List[Dict[str, Any]]] = {
        "animes": [],
        "mangas": [],
        "ranobe": [],
        "characters": [],
        "people": [],
        "mangakas": [],
        "seyu": [],
        "producers": [],
    }
    conn = get_connection()
    try:
        rows = conn.execute(
            "SELECT * FROM local_user_favourites WHERE user_id = ? ORDER BY created_at DESC",
            (int(db_user_id),),
        ).fetchall()
    finally:
        conn.close()

    for r in rows:
        d = dict(r)
        bucket = d["target_type"]
        if bucket in result:
            result[bucket].append({
                "id": int(d["target_id"]),
                "name": d["name"] or d["russian"] or f"#{d['target_id']}",
                "russian": d["russian"] or d["name"] or f"#{d['target_id']}",
                "image": d["image"] or "",
                "url": d["url"] or "",
            })
    return result


def toggle_local_favourite(
    db_user_id: int,
    target_id: int,
    target_type: str,
    name: str = "",
    russian: str = "",
    image: str = "",
    url: str = "",
) -> bool:
    """Toggle a favourite item for a Google user. Returns True if now favourited, False if removed."""
    bucket = str(target_type).lower()
    if bucket not in _VALID_FAV_TYPES:
        raise ValueError("Invalid favourite target_type")
    conn = get_connection()
    try:
        existing = conn.execute(
            "SELECT id FROM local_user_favourites WHERE user_id = ? AND target_id = ? AND target_type = ?",
            (int(db_user_id), int(target_id), bucket),
        ).fetchone()
        if existing:
            conn.execute("DELETE FROM local_user_favourites WHERE id = ?", (existing["id"],))
            conn.commit()
            return False
        conn.execute(
            """INSERT INTO local_user_favourites (user_id, target_id, target_type, name, russian, image, url, created_at)
               VALUES (?, ?, ?, ?, ?, ?, ?, ?)""",
            (int(db_user_id), int(target_id), bucket, name[:200], russian[:200], image[:500], url[:300], _now_iso()),
        )
        conn.commit()
        return True
    finally:
        conn.close()


def get_local_user_history(db_user_id: int, limit: int = 40) -> List[Dict[str, Any]]:
    """Return local user history formatted identically to Shikimori's /api/users/<id>/history."""
    conn = get_connection()
    try:
        rows = conn.execute(
            """SELECT * FROM local_user_history
               WHERE user_id = ?
               ORDER BY created_at DESC, id DESC
               LIMIT ?""",
            (int(db_user_id), max(1, min(int(limit), 100))),
        ).fetchall()
    finally:
        conn.close()

    if not rows:
        return []

    items = []
    for r in rows:
        d = dict(r)
        tid = int(d["target_id"])
        ttype = d["target_type"]
        items.append({
            "id": int(d["id"]),
            "created_at": d["created_at"],
            "description": d["description"],
            "target_type": ttype,
            "target": {
                "id": tid,
                "name": f"#{tid}",
                "russian": f"#{tid}",
                "type": ttype,
                "url": f"/animes/{tid}" if ttype == "Anime" else f"/mangas/{tid}",
            },
        })

    from routes.history import enrich_history
    return enrich_history(items)


def get_local_user_profile(db_user_id: int) -> Optional[Dict[str, Any]]:
    """Build a Shikimori-compatible /api/profile payload (including stats) for a Google user."""
    user = get_user_by_id(db_user_id)
    if not user:
        return None

    conn = get_connection()
    try:
        rows = conn.execute(
            "SELECT target_type, status, score FROM local_user_rates WHERE user_id = ?",
            (int(db_user_id),),
        ).fetchall()
    finally:
        conn.close()

    anime_status_counts = {s: 0 for s in _ALL_STATUSES}
    manga_status_counts = {s: 0 for s in _ALL_STATUSES}
    anime_scores: Dict[int, int] = {}
    manga_scores: Dict[int, int] = {}

    for r in rows:
        ttype = r["target_type"]
        st = r["status"] if r["status"] in _ALL_STATUSES else "planned"
        sc = int(r["score"] or 0)
        if ttype == "Anime":
            anime_status_counts[st] += 1
            if sc > 0:
                anime_scores[sc] = anime_scores.get(sc, 0) + 1
        else:
            manga_status_counts[st] += 1
            if sc > 0:
                manga_scores[sc] = manga_scores.get(sc, 0) + 1

    def _status_list(counts: Dict[str, int], kind: str) -> List[Dict[str, Any]]:
        return [
            {"id": idx + 1, "grouped_id": st, "name": st, "size": counts[st], "type": kind}
            for idx, st in enumerate(_ALL_STATUSES)
        ]

    def _score_list(scores: Dict[int, int]) -> List[Dict[str, Any]]:
        return [{"name": str(k), "value": v} for k, v in sorted(scores.items())]

    anime_statuses = _status_list(anime_status_counts, "Anime")
    manga_statuses = _status_list(manga_status_counts, "Manga")

    nickname = (user.get("name") or "").strip()
    if not nickname and user.get("email"):
        nickname = str(user["email"]).split("@", 1)[0]
    if not nickname:
        nickname = f"Google #{user['id']}"

    return {
        "authenticated": True,
        "auth_provider": "google",
        "id": int(user["id"]),
        "nickname": nickname,
        "email": user.get("email") or "",
        "avatar": user.get("avatar") or "/static/icons/icon-192.png?v=2",
        "stats": {
            "statuses": {"anime": anime_statuses, "manga": manga_statuses},
            "full_statuses": {"anime": anime_statuses, "manga": manga_statuses},
            "scores": {"anime": _score_list(anime_scores), "manga": _score_list(manga_scores)},
        },
    }
