"""Google Drive (appDataFolder backup/restore) & Google Calendar (ongoing episode events).

Uses incremental OAuth 2.0 on the existing GOOGLE_CLIENT_ID / GOOGLE_CLIENT_SECRET.
Works for BOTH Google-authenticated and Shikimori-authenticated local DB users.
"""

from __future__ import annotations

import json
import logging
import os
import time
from datetime import datetime, timedelta, timezone
from typing import Any, Dict, List, Optional, Tuple

import requests

from database import get_connection
from errors import AppError

logger = logging.getLogger("shikimxapp.google_workspace")

GOOGLE_TOKEN_URL = "https://oauth2.googleapis.com/token"
DRIVE_FILES_URL = "https://www.googleapis.com/drive/v3/files"
DRIVE_UPLOAD_URL = "https://www.googleapis.com/upload/drive/v3/files"
CALENDAR_EVENTS_URL = "https://www.googleapis.com/calendar/v3/calendars/primary/events"
SHEETS_API_URL = "https://sheets.googleapis.com/v4/spreadsheets"
TASKS_API_URL = "https://tasks.googleapis.com/tasks/v1/lists/@default/tasks"

DRIVE_APPDATA_SCOPE = "https://www.googleapis.com/auth/drive.appdata"
CALENDAR_EVENTS_SCOPE = "https://www.googleapis.com/auth/calendar.events"
SHEETS_SCOPE = "https://www.googleapis.com/auth/spreadsheets"
TASKS_SCOPE = "https://www.googleapis.com/auth/tasks"
BACKUP_FILENAME = "shikimx_backup_v1.json"


def _now_iso() -> str:
    return datetime.now(timezone.utc).isoformat()


def get_google_integration_status(db_user_id: Optional[int]) -> Dict[str, Any]:
    google_id = (os.getenv("GOOGLE_CLIENT_ID") or "").strip()
    google_secret = (os.getenv("GOOGLE_CLIENT_SECRET") or "").strip()
    enabled = bool(google_id and google_secret)
    if not db_user_id:
        return {
            "enabled": enabled,
            "authenticated": False,
            "drive_connected": False,
            "calendar_connected": False,
            "sheets_connected": False,
            "tasks_connected": False,
            "last_drive_backup_at": "",
        }

    conn = get_connection()
    row = conn.execute(
        "SELECT scopes, refresh_token, access_token, last_drive_backup_at FROM google_integrations WHERE user_id = ?",
        (int(db_user_id),),
    ).fetchone()
    if not row or not (row["access_token"] or row["refresh_token"]):
        return {
            "enabled": enabled,
            "authenticated": True,
            "drive_connected": False,
            "calendar_connected": False,
            "sheets_connected": False,
            "tasks_connected": False,
            "last_drive_backup_at": "",
        }

    scopes = set((row["scopes"] or "").split())
    return {
        "enabled": enabled,
        "authenticated": True,
        "drive_connected": DRIVE_APPDATA_SCOPE in scopes,
        "calendar_connected": CALENDAR_EVENTS_SCOPE in scopes,
        "sheets_connected": SHEETS_SCOPE in scopes,
        "tasks_connected": TASKS_SCOPE in scopes,
        "last_drive_backup_at": row["last_drive_backup_at"] or "",
    }


def save_google_integration_tokens(
    db_user_id: int,
    access_token: str,
    refresh_token: str = "",
    expires_in: int = 3600,
    granted_scopes: str = "",
) -> None:
    now = time.time()
    expires_at = now + max(60, int(expires_in or 3600) - 60)
    conn = get_connection()
    existing = conn.execute(
        "SELECT refresh_token, scopes, last_drive_backup_at FROM google_integrations WHERE user_id = ?",
        (int(db_user_id),),
    ).fetchone()

    merged_refresh = refresh_token.strip() or (existing["refresh_token"] if existing else "")
    merged_scopes_set = set((existing["scopes"] if existing else "").split())
    merged_scopes_set.update(s.strip() for s in (granted_scopes or "").split() if s.strip())
    merged_scopes = " ".join(sorted(merged_scopes_set))
    last_backup = existing["last_drive_backup_at"] if existing else ""

    conn.execute(
        """
        INSERT INTO google_integrations
            (user_id, access_token, refresh_token, expires_at, scopes, last_drive_backup_at, updated_at)
        VALUES (?, ?, ?, ?, ?, ?, ?)
        ON CONFLICT(user_id) DO UPDATE SET
            access_token = excluded.access_token,
            refresh_token = excluded.refresh_token,
            expires_at = excluded.expires_at,
            scopes = excluded.scopes,
            updated_at = excluded.updated_at
        """,
        (
            int(db_user_id),
            access_token.strip(),
            merged_refresh,
            expires_at,
            merged_scopes,
            last_backup,
            _now_iso(),
        ),
    )
    conn.commit()


def disconnect_google_integration(db_user_id: int) -> None:
    conn = get_connection()
    conn.execute("DELETE FROM google_integrations WHERE user_id = ?", (int(db_user_id),))
    conn.commit()


def get_valid_google_access_token(
    db_user_id: int, required_scope: str
) -> Tuple[Optional[str], str]:
    """Return (access_token, error_code) where error_code is '' or 'needs_connect'."""
    conn = get_connection()
    row = conn.execute(
        "SELECT access_token, refresh_token, expires_at, scopes FROM google_integrations WHERE user_id = ?",
        (int(db_user_id),),
    ).fetchone()
    if not row:
        return None, "needs_connect"

    scopes = set((row["scopes"] or "").split())
    if required_scope not in scopes:
        return None, "needs_connect"

    access_token = str(row["access_token"] or "").strip()
    refresh_token = str(row["refresh_token"] or "").strip()
    expires_at = float(row["expires_at"] or 0)

    if access_token and time.time() < expires_at:
        return access_token, ""

    if not refresh_token:
        return None, "needs_connect"

    client_id = (os.getenv("GOOGLE_CLIENT_ID") or "").strip()
    client_secret = (os.getenv("GOOGLE_CLIENT_SECRET") or "").strip()
    if not client_id or not client_secret:
        raise AppError("Google OAuth не настроен на сервере", 503)

    try:
        resp = requests.post(
            GOOGLE_TOKEN_URL,
            data={
                "client_id": client_id,
                "client_secret": client_secret,
                "refresh_token": refresh_token,
                "grant_type": "refresh_token",
            },
            timeout=10,
        )
    except requests.RequestException as exc:
        logger.warning("Google refresh token network error: %s", exc)
        raise AppError("Не удалось обновить токен Google", 502)

    if resp.status_code != 200:
        logger.warning("Google refresh token rejected (%s)", resp.status_code)
        return None, "needs_connect"

    data = resp.json() or {}
    new_token = str(data.get("access_token") or "").strip()
    if not new_token:
        return None, "needs_connect"

    save_google_integration_tokens(
        db_user_id,
        access_token=new_token,
        refresh_token=refresh_token,
        expires_in=int(data.get("expires_in") or 3600),
        granted_scopes=str(data.get("scope") or row["scopes"] or ""),
    )
    return new_token, ""


def _build_backup_payload(db_user_id: int) -> Dict[str, Any]:
    conn = get_connection()
    settings_rows = conn.execute(
        "SELECT key, value FROM user_settings WHERE user_id = ?",
        (int(db_user_id),),
    ).fetchall()
    settings_map = {r["key"]: r["value"] for r in settings_rows}
    cw_items: List[Any] = []
    if settings_map.get("continue_watching"):
        try:
            parsed_cw = json.loads(settings_map["continue_watching"])
            if isinstance(parsed_cw, list):
                cw_items = parsed_cw
        except Exception:
            cw_items = []
    rate_rows = conn.execute(
        """
        SELECT target_id, target_type, status, score, episodes, chapters, volumes, text, updated_at
        FROM local_user_rates WHERE user_id = ?
        """,
        (int(db_user_id),),
    ).fetchall()
    fav_rows = conn.execute(
        """
        SELECT target_id, target_type, name, russian, image, url, created_at
        FROM local_user_favourites WHERE user_id = ?
        """,
        (int(db_user_id),),
    ).fetchall()

    return {
        "schema_version": 1,
        "exported_at": _now_iso(),
        "settings": settings_map,
        "continue_watching": cw_items,
        "rates": [dict(r) for r in rate_rows],
        "favourites": [dict(r) for r in fav_rows],
    }


def _find_drive_backup_file_id(access_token: str) -> Optional[str]:
    resp = requests.get(
        DRIVE_FILES_URL,
        headers={"Authorization": f"Bearer {access_token}"},
        params={
            "spaces": "appDataFolder",
            "fields": "files(id, name, modifiedTime)",
            "q": f"name = '{BACKUP_FILENAME}' and trashed = false",
            "pageSize": 5,
        },
        timeout=12,
    )
    if resp.status_code != 200:
        logger.warning("Drive list failed (%s): %s", resp.status_code, resp.text[:200])
        raise AppError("Не удалось обратиться к Google Диску (проверьте, включён ли Google Drive API)", 502)
    files = (resp.json() or {}).get("files") or []
    return str(files[0]["id"]) if files else None


def backup_to_google_drive(db_user_id: int) -> Dict[str, Any]:
    token, err = get_valid_google_access_token(db_user_id, DRIVE_APPDATA_SCOPE)
    if err or not token:
        return {"needs_connect": True}

    payload = _build_backup_payload(db_user_id)
    content_bytes = json.dumps(payload, ensure_ascii=False, indent=2).encode("utf-8")
    existing_id = _find_drive_backup_file_id(token)

    if existing_id:
        resp = requests.patch(
            f"{DRIVE_UPLOAD_URL}/{existing_id}",
            headers={
                "Authorization": f"Bearer {token}",
                "Content-Type": "application/json; charset=UTF-8",
            },
            params={"uploadType": "media"},
            data=content_bytes,
            timeout=15,
        )
    else:
        boundary = "shikimx_drive_boundary_90210"
        metadata = json.dumps({"name": BACKUP_FILENAME, "parents": ["appDataFolder"]})
        multipart_body = (
            f"--{boundary}\r\n"
            f"Content-Type: application/json; charset=UTF-8\r\n\r\n"
            f"{metadata}\r\n"
            f"--{boundary}\r\n"
            f"Content-Type: application/json; charset=UTF-8\r\n\r\n"
        ).encode("utf-8") + content_bytes + f"\r\n--{boundary}--\r\n".encode("utf-8")
        resp = requests.post(
            DRIVE_UPLOAD_URL,
            headers={
                "Authorization": f"Bearer {token}",
                "Content-Type": f"multipart/related; boundary={boundary}",
            },
            params={"uploadType": "multipart"},
            data=multipart_body,
            timeout=15,
        )

    if resp.status_code not in (200, 201):
        logger.warning("Drive upload failed (%s): %s", resp.status_code, resp.text[:250])
        raise AppError("Не удалось сохранить бэкап в Google Диск", 502)

    now_iso = _now_iso()
    conn = get_connection()
    conn.execute(
        "UPDATE google_integrations SET last_drive_backup_at = ?, updated_at = ? WHERE user_id = ?",
        (now_iso, now_iso, int(db_user_id)),
    )
    conn.commit()

    return {
        "success": True,
        "last_drive_backup_at": now_iso,
        "counts": {
            "settings": len(payload["settings"]),
            "continue_watching": len(payload["continue_watching"]),
            "rates": len(payload["rates"]),
            "favourites": len(payload["favourites"]),
        },
    }


def restore_from_google_drive(db_user_id: int) -> Dict[str, Any]:
    token, err = get_valid_google_access_token(db_user_id, DRIVE_APPDATA_SCOPE)
    if err or not token:
        return {"needs_connect": True}

    file_id = _find_drive_backup_file_id(token)
    if not file_id:
        raise AppError("Бэкап в Google Диске ещё не найден — сначала нажмите «Сохранить в Диск»", 404)

    resp = requests.get(
        f"{DRIVE_FILES_URL}/{file_id}",
        headers={"Authorization": f"Bearer {token}"},
        params={"alt": "media"},
        timeout=15,
    )
    if resp.status_code != 200:
        raise AppError("Не удалось скачать бэкап из Google Диска", 502)

    try:
        payload = resp.json()
    except Exception:
        raise AppError("Повреждённый файл бэкапа в Google Диске", 422)

    if not isinstance(payload, dict):
        raise AppError("Некорректный формат бэкапа", 422)

    now_iso = _now_iso()
    conn = get_connection()
    counts = {"settings": 0, "continue_watching": 0, "rates": 0, "favourites": 0}

    settings_map = payload.get("settings")
    if isinstance(settings_map, dict):
        for k, v in settings_map.items():
            conn.execute(
                """
                INSERT INTO user_settings (user_id, key, value, updated_at)
                VALUES (?, ?, ?, ?)
                ON CONFLICT(user_id, key) DO UPDATE SET value = excluded.value, updated_at = excluded.updated_at
                """,
                (int(db_user_id), str(k), str(v), now_iso),
            )
            counts["settings"] += 1

    cw_list = payload.get("continue_watching")
    if isinstance(cw_list, list) and cw_list:
        conn.execute(
            """
            INSERT INTO user_settings (user_id, key, value, updated_at)
            VALUES (?, 'continue_watching', ?, ?)
            ON CONFLICT(user_id, key) DO UPDATE SET value = excluded.value, updated_at = excluded.updated_at
            """,
            (int(db_user_id), json.dumps(cw_list[:50], ensure_ascii=False), now_iso),
        )
        counts["continue_watching"] = len(cw_list[:50])

    rates_list = payload.get("rates")
    if isinstance(rates_list, list):
        for r in rates_list:
            if not isinstance(r, dict) or not r.get("target_id"):
                continue
            conn.execute(
                """
                INSERT INTO local_user_rates
                    (user_id, target_id, target_type, status, score, episodes, chapters, volumes, text, created_at, updated_at)
                VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)
                ON CONFLICT(user_id, target_id, target_type) DO UPDATE SET
                    status = excluded.status,
                    score = excluded.score,
                    episodes = excluded.episodes,
                    chapters = excluded.chapters,
                    volumes = excluded.volumes,
                    text = excluded.text,
                    updated_at = excluded.updated_at
                """,
                (
                    int(db_user_id),
                    int(r["target_id"]),
                    str(r.get("target_type") or "Anime"),
                    str(r.get("status") or "planned"),
                    int(r.get("score") or 0),
                    int(r.get("episodes") or 0),
                    int(r.get("chapters") or 0),
                    int(r.get("volumes") or 0),
                    str(r.get("text") or ""),
                    now_iso,
                    str(r.get("updated_at") or now_iso),
                ),
            )
            counts["rates"] += 1

    favs_list = payload.get("favourites")
    if isinstance(favs_list, list):
        for f in favs_list:
            if not isinstance(f, dict) or not f.get("target_id"):
                continue
            conn.execute(
                """
                INSERT OR IGNORE INTO local_user_favourites
                    (user_id, target_id, target_type, name, russian, image, url, created_at)
                VALUES (?, ?, ?, ?, ?, ?, ?, ?)
                """,
                (
                    int(db_user_id),
                    int(f["target_id"]),
                    str(f.get("target_type") or "animes"),
                    str(f.get("name") or ""),
                    str(f.get("russian") or ""),
                    str(f.get("image") or ""),
                    str(f.get("url") or ""),
                    str(f.get("created_at") or now_iso),
                ),
            )
            counts["favourites"] += 1

    conn.commit()
    return {
        "success": True,
        "exported_at": payload.get("exported_at") or "",
        "counts": counts,
    }


def add_episode_to_google_calendar(
    db_user_id: int,
    anime_id: int,
    title: str,
    next_episode_at: str = "",
    episode: Optional[int] = None,
    recurring_weekly: bool = False,
) -> Dict[str, Any]:
    token, err = get_valid_google_access_token(db_user_id, CALENDAR_EVENTS_SCOPE)
    if err or not token:
        return {"needs_connect": True}

    start_dt: Optional[datetime] = None
    if next_episode_at:
        try:
            normalized = next_episode_at.replace("Z", "+00:00")
            start_dt = datetime.fromisoformat(normalized)
            if start_dt.tzinfo is None:
                start_dt = start_dt.replace(tzinfo=timezone.utc)
        except Exception:
            start_dt = None

    if start_dt is None:
        start_dt = datetime.now(timezone.utc).replace(minute=0, second=0, microsecond=0) + timedelta(days=1)

    end_dt = start_dt + timedelta(minutes=30)
    ep_suffix = f" — {episode} серия" if episode else ""
    summary = f"🎬 {title}{ep_suffix}"
    event_body: Dict[str, Any] = {
        "summary": summary,
        "description": (
            f"Выход новой серии аниме «{title}».\n"
            f"Смотреть в Shiki MX: https://shikimxapp.online/animes/{anime_id}"
        ),
        "start": {"dateTime": start_dt.isoformat()},
        "end": {"dateTime": end_dt.isoformat()},
        "reminders": {
            "useDefault": False,
            "overrides": [{"method": "popup", "minutes": 15}],
        },
    }
    if recurring_weekly:
        event_body["recurrence"] = ["RRULE:FREQ=WEEKLY;COUNT=12"]

    resp = requests.post(
        CALENDAR_EVENTS_URL,
        headers={
            "Authorization": f"Bearer {token}",
            "Content-Type": "application/json",
        },
        json=event_body,
        timeout=12,
    )
    if resp.status_code not in (200, 201):
        logger.warning("Calendar event create failed (%s): %s", resp.status_code, resp.text[:250])
        raise AppError(
            "Не удалось создать событие в Google Календаре (проверьте, включён ли Google Calendar API)",
            502,
        )

    ev = resp.json() or {}
    return {
        "success": True,
        "event_id": ev.get("id") or "",
        "html_link": ev.get("htmlLink") or "",
        "summary": summary,
        "start": start_dt.isoformat(),
    }


_STATUS_RU = {
    "watching": "Смотрю",
    "completed": "Просмотрено",
    "planned": "В планах",
    "on_hold": "Отложено",
    "dropped": "Брошено",
    "rewatching": "Пересматриваю",
}


def export_lists_to_google_sheets(db_user_id: int) -> Dict[str, Any]:
    """Create a formatted Google Spreadsheet with the user's anime & manga lists."""
    token, err = get_valid_google_access_token(db_user_id, SHEETS_SCOPE)
    if err or not token:
        return {"needs_connect": True}

    conn = get_connection()
    rates = conn.execute(
        """
        SELECT r.target_id, r.target_type, r.status, r.score, r.episodes,
               r.chapters, r.volumes, r.text, r.updated_at,
               t.russian AS cached_ru, t.name AS cached_en
        FROM local_user_rates r
        LEFT JOIN anime_ru_titles t ON t.mal_id = r.target_id
        WHERE r.user_id = ?
        ORDER BY r.updated_at DESC
        """,
        (int(db_user_id),),
    ).fetchall()

    anime_rows: List[List[Any]] = [
        ["ID", "Название", "Статус", "Оценка", "Серии", "Заметка", "Ссылка"]
    ]
    manga_rows: List[List[Any]] = [
        ["ID", "Название", "Статус", "Оценка", "Главы", "Тома", "Заметка", "Ссылка"]
    ]

    for r in rates:
        tid = int(r["target_id"])
        ttype = str(r["target_type"] or "Anime")
        title = (r["cached_ru"] or r["cached_en"] or f"Тайтл #{tid}").strip()
        status_label = _STATUS_RU.get(str(r["status"] or ""), str(r["status"] or ""))
        score = int(r["score"] or 0) or ""
        note = str(r["text"] or "")
        if ttype.lower() == "manga":
            manga_rows.append([
                tid,
                title,
                status_label,
                score,
                int(r["chapters"] or 0),
                int(r["volumes"] or 0),
                note,
                f"https://shikimxapp.online/mangas/{tid}",
            ])
        else:
            anime_rows.append([
                tid,
                title,
                status_label,
                score,
                int(r["episodes"] or 0),
                note,
                f"https://shikimxapp.online/animes/{tid}",
            ])

    date_str = datetime.now(timezone.utc).strftime("%d.%m.%Y")
    create_body = {
        "properties": {"title": f"Shiki MX App — Мои списки ({date_str})"},
        "sheets": [
            {
                "properties": {
                    "title": "Аниме",
                    "gridProperties": {"frozenRowCount": 1},
                }
            },
            {
                "properties": {
                    "title": "Манга",
                    "gridProperties": {"frozenRowCount": 1},
                }
            },
        ],
    }

    headers = {
        "Authorization": f"Bearer {token}",
        "Content-Type": "application/json",
    }
    resp = requests.post(SHEETS_API_URL, headers=headers, json=create_body, timeout=15)
    if resp.status_code not in (200, 201):
        logger.warning("Sheets create failed (%s): %s", resp.status_code, resp.text[:250])
        raise AppError(
            "Не удалось создать Google Таблицу (проверьте, включён ли Google Sheets API)",
            502,
        )

    sheet_data = resp.json() or {}
    spreadsheet_id = str(sheet_data.get("spreadsheetId") or "")
    spreadsheet_url = str(sheet_data.get("spreadsheetUrl") or "")

    if spreadsheet_id:
        batch_body = {
            "valueInputOption": "USER_ENTERED",
            "data": [
                {"range": "'Аниме'!A1", "values": anime_rows},
                {"range": "'Манга'!A1", "values": manga_rows},
            ],
        }
        upd = requests.post(
            f"{SHEETS_API_URL}/{spreadsheet_id}/values:batchUpdate",
            headers=headers,
            json=batch_body,
            timeout=15,
        )
        if upd.status_code not in (200, 201):
            logger.warning("Sheets batchUpdate failed (%s): %s", upd.status_code, upd.text[:200])

    return {
        "success": True,
        "spreadsheet_id": spreadsheet_id,
        "spreadsheet_url": spreadsheet_url,
        "anime_count": len(anime_rows) - 1,
        "manga_count": len(manga_rows) - 1,
    }


def add_anime_to_google_tasks(
    db_user_id: int,
    anime_id: int,
    title: str,
    next_episode_at: str = "",
    episode: Optional[int] = None,
) -> Dict[str, Any]:
    """Add an anime watch reminder to the user's default Google Tasks list."""
    token, err = get_valid_google_access_token(db_user_id, TASKS_SCOPE)
    if err or not token:
        return {"needs_connect": True}

    ep_suffix = f" — {episode} серия" if episode else ""
    task_title = f"🎬 Посмотреть: {title}{ep_suffix}"
    task_body: Dict[str, Any] = {
        "title": task_title,
        "notes": f"Смотреть в Shiki MX: https://shikimxapp.online/animes/{anime_id}",
    }
    if next_episode_at:
        try:
            dt = datetime.fromisoformat(next_episode_at.replace("Z", "+00:00"))
            if dt.tzinfo is None:
                dt = dt.replace(tzinfo=timezone.utc)
            task_body["due"] = dt.astimezone(timezone.utc).strftime("%Y-%m-%dT00:00:00.000Z")
        except Exception:
            pass

    resp = requests.post(
        TASKS_API_URL,
        headers={
            "Authorization": f"Bearer {token}",
            "Content-Type": "application/json",
        },
        json=task_body,
        timeout=12,
    )
    if resp.status_code not in (200, 201):
        logger.warning("Google Tasks create failed (%s): %s", resp.status_code, resp.text[:250])
        raise AppError(
            "Не удалось добавить задачу в Google Задачи (проверьте, включён ли Google Tasks API)",
            502,
        )

    created = resp.json() or {}
    return {
        "success": True,
        "task_id": created.get("id") or "",
        "title": task_title,
    }
