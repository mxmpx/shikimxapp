import html as html_lib
import json
import logging
import os
import re
import threading
import time
import unicodedata
from contextlib import closing
from html.parser import HTMLParser

import requests

from database import get_connection
from services.cache_utils import BoundedDict

logger = logging.getLogger("shikimxapp.op_ed")

DATASET_URL = (
    "https://raw.githubusercontent.com/nonlooped/anime-op-ed-dataset/"
    "refs/heads/master/songs.json"
)
_CACHE_DIR = os.path.join(os.path.dirname(os.path.dirname(__file__)), "cache")
_DATASET_CACHE_PATH = os.path.join(_CACHE_DIR, "op_ed_songs.json")
_DATASET_TTL_SECONDS = 7 * 86400  # 7 days

_dataset_lock = threading.Lock()
_dataset_index: dict[str, list[dict]] | None = None
_dataset_loaded_at = 0.0

_themes_ram_cache = BoundedDict(maxsize=400)
_themes_ram_lock = threading.Lock()

_HTTP_HEADERS = {
    "User-Agent": (
        "Mozilla/5.0 (Windows NT 10.0; Win64; x64) "
        "AppleWebKit/537.36 (KHTML, like Gecko) Chrome/126.0.0.0 Safari/537.36"
    ),
    "Accept-Language": "en-US,en;q=0.9",
}


def _normalize_title(name: str) -> str:
    """Нормализовать название аниме в нижний регистр без лишней пунктуации (линейно O(n))."""
    if not name:
        return ""
    out: list[str] = []
    prev_space = True
    for ch in name.lower():
        if ch.isalnum():
            out.append(ch)
            prev_space = False
        elif not prev_space:
            out.append(" ")
            prev_space = True
    return "".join(out).strip()


def _parse_theme_text(raw_text: str) -> tuple[str, str, str]:
    """Разобрать строку вида '1: \"Yuusha (勇者)\" by YOASOBI (eps 1-16)' без полиномиальных regex."""
    text = (raw_text or "").strip()
    if not text:
        return "", "", ""

    # Strip leading index like "1:" or "#1:"
    colon_idx = text.find(":")
    if 0 < colon_idx <= 4 and text[:colon_idx].lstrip("#").strip().isdigit():
        text = text[colon_idx + 1 :].strip()

    # Extract trailing "(eps ...)" or "(ep ...)"
    episodes = ""
    if text.endswith(")"):
        ep_start = text.rfind("(ep")
        if ep_start != -1:
            episodes = text[ep_start + 1 : -1].strip()
            text = text[:ep_start].strip()

    # Split "Title" by Artist
    title = text
    artist = ""
    by_idx = text.rfind(" by ")
    if by_idx != -1:
        title = text[:by_idx].strip()
        artist = text[by_idx + 4 :].strip()

    if len(title) >= 2 and title[0] == '"' and title[-1] == '"':
        title = title[1:-1].strip()

    return title, artist, episodes


def _order_dataset_group(group: list[dict]) -> None:
    """Prefer source numbering, then episode chronology, over dataset order."""
    explicit = [entry.pop("_source_number") for entry in group]
    numbers = [entry["number"] for entry in group]
    if len(group) < 2 or sorted(numbers) != list(range(1, len(group) + 1)):
        return
    assigned = [n for n in explicit if n]
    if len(set(assigned)) != len(assigned) or not set(assigned).issubset(numbers):
        return
    remaining = sorted(set(numbers) - set(assigned))
    pending = []
    for entry, number in zip(group, explicit):
        if number:
            entry["number"] = number
        else:
            pending.append(entry)
    starts = [re.match(r"eps?\.?\s*(\d+)", e["episodes"], re.I) for e in pending]
    if all(starts) and len({int(m[1]) for m in starts}) == len(starts):
        pending = [e for _, e in sorted(zip(starts, pending), key=lambda pair: int(pair[0][1]))]
    else:
        pending.sort(key=lambda e: e["number"])
    for entry, number in zip(pending, remaining):
        entry["number"] = number


def _build_dataset_index(raw_items: list) -> dict[str, list[dict]]:
    index: dict[str, list[dict]] = {}
    for item in raw_items:
        if not isinstance(item, dict):
            continue
        anime_name = str(item.get("anime") or "").strip()
        key = _normalize_title(anime_name)
        if not key:
            continue

        theme_type = str(item.get("type") or "").strip().lower()
        if theme_type not in ("opening", "ending"):
            continue

        video_id = str(item.get("video_id") or "").strip()
        orig_text = str(item.get("original_theme_text") or "").strip()
        parsed_title, parsed_artist, episodes = _parse_theme_text(orig_text)
        song_title = parsed_title or str(item.get("title") or "").strip()
        artist = parsed_artist or str(item.get("channel") or "").strip()

        thumbs = item.get("thumbnails") if isinstance(item.get("thumbnails"), list) else []
        thumb_url = ""
        if thumbs and isinstance(thumbs[0], dict):
            thumb_url = str(thumbs[0].get("url") or "").strip()
        if not thumb_url and video_id:
            thumb_url = f"https://i.ytimg.com/vi/{video_id}/hqdefault.jpg"

        try:
            num = int(item.get("theme_number") or 1)
        except (TypeError, ValueError):
            num = 1

        try:
            duration = int(float(item.get("duration") or 0))
        except (TypeError, ValueError):
            duration = 0

        try:
            views = int(item.get("view_count") or 0)
        except (TypeError, ValueError):
            views = 0

        source_number = re.match(r"^#?(\d{1,3})\s*:", orig_text)
        entry = {
            "_source_number": int(source_number[1]) if source_number else None,
            "type": theme_type,
            "number": max(1, num),
            "title": song_title,
            "artist": artist,
            "episodes": episodes,
            "video_id": video_id,
            "youtube_url": (
                f"https://www.youtube.com/watch?v={video_id}"
                if video_id
                else str(item.get("url") or "").strip()
            ),
            "thumbnail": thumb_url,
            "duration": duration,
            "view_count": views,
            "channel": str(item.get("channel") or "").strip(),
        }
        index.setdefault(key, []).append(entry)

    for entries in index.values():
        for kind in ("opening", "ending"):
            _order_dataset_group([e for e in entries if e["type"] == kind])
        entries.sort(key=lambda e: (0 if e["type"] == "opening" else 1, e["number"]))
    return index


def _load_dataset_index() -> dict[str, list[dict]]:
    global _dataset_index, _dataset_loaded_at
    now = time.time()

    with _dataset_lock:
        if _dataset_index is not None and (now - _dataset_loaded_at) < _DATASET_TTL_SECONDS:
            return _dataset_index

        # 1. Try fresh local disk cache first
        raw_items = None
        try:
            if os.path.isfile(_DATASET_CACHE_PATH):
                mtime = os.path.getmtime(_DATASET_CACHE_PATH)
                if (now - mtime) < _DATASET_TTL_SECONDS:
                    with open(_DATASET_CACHE_PATH, "r", encoding="utf-8") as fh:
                        loaded = json.load(fh)
                        if isinstance(loaded, list):
                            raw_items = loaded
        except Exception as exc:
            logger.debug("Failed reading cached op_ed_songs.json: %s", exc)

        # 2. Download from GitHub raw if missing or expired
        if raw_items is None:
            try:
                resp = requests.get(DATASET_URL, headers=_HTTP_HEADERS, timeout=12)
                if resp.status_code == 200:
                    loaded = resp.json()
                    if isinstance(loaded, list):
                        raw_items = loaded
                        try:
                            os.makedirs(_CACHE_DIR, exist_ok=True)
                            tmp_path = f"{_DATASET_CACHE_PATH}.tmp"
                            with open(tmp_path, "w", encoding="utf-8") as fh:
                                json.dump(loaded, fh, ensure_ascii=False)
                            os.replace(tmp_path, _DATASET_CACHE_PATH)
                        except Exception as write_exc:
                            logger.debug("Could not persist op_ed_songs.json: %s", write_exc)
            except Exception as exc:
                logger.debug("Failed downloading op_ed_songs.json: %s", exc)

        # 3. Fallback to stale disk cache if download failed
        if raw_items is None and os.path.isfile(_DATASET_CACHE_PATH):
            try:
                with open(_DATASET_CACHE_PATH, "r", encoding="utf-8") as fh:
                    loaded = json.load(fh)
                    if isinstance(loaded, list):
                        raw_items = loaded
            except Exception as exc:
                logger.debug("Failed reading stale op_ed_songs.json: %s", exc)

        if raw_items is not None:
            _dataset_index = _build_dataset_index(raw_items)
            _dataset_loaded_at = now
            return _dataset_index

        return _dataset_index or {}


class _MalThemesHTMLParser(HTMLParser):
    """Линейный O(n) парсер блоков OP/ED со страницы MyAnimeList."""

    def __init__(self):
        super().__init__()
        self.openings: list[dict] = []
        self.endings: list[dict] = []
        self._section: str | None = None
        self._section_depth = 0
        self._in_cell = False
        self._cell_depth = 0
        self._span_role: str | None = None
        self._idx_buf: list[str] = []
        self._title_buf: list[str] = []
        self._artist_buf: list[str] = []
        self._ep_buf: list[str] = []

    def handle_starttag(self, tag: str, attrs: list[tuple[str, str | None]]) -> None:
        tag_l = tag.lower()
        attr_map = {k.lower(): (v or "") for k, v in attrs}
        classes = set(attr_map.get("class", "").split())

        if tag_l == "div" and "js-theme-songs" in classes:
            if "opnening" in classes or "opening" in classes:
                self._section = "opening"
                self._section_depth = 1
                return
            if "ending" in classes:
                self._section = "ending"
                self._section_depth = 1
                return

        if not self._section:
            return

        if tag_l == "div":
            self._section_depth += 1
            return

        if tag_l == "td" and attr_map.get("width") == "84%":
            self._in_cell = True
            self._cell_depth = 1
            self._span_role = None
            self._idx_buf = []
            self._title_buf = []
            self._artist_buf = []
            self._ep_buf = []
            return

        if not self._in_cell:
            return

        if tag_l == "td":
            self._cell_depth += 1
        elif tag_l == "span":
            if "theme-song-index" in classes:
                self._span_role = "index"
            elif "theme-song-artist" in classes:
                self._span_role = "artist"
            elif "theme-song-episode" in classes:
                self._span_role = "episode"
            elif "theme-song-title" in classes:
                self._span_role = "title"

    def handle_data(self, data: str) -> None:
        if not self._in_cell:
            return
        if self._span_role == "index":
            self._idx_buf.append(data)
        elif self._span_role == "artist":
            self._artist_buf.append(data)
        elif self._span_role == "episode":
            self._ep_buf.append(data)
        else:
            self._title_buf.append(data)

    def handle_endtag(self, tag: str) -> None:
        if not self._section:
            return
        tag_l = tag.lower()

        if self._in_cell:
            if tag_l == "span" and self._span_role is not None:
                self._span_role = None
            elif tag_l == "td":
                self._cell_depth -= 1
                if self._cell_depth <= 0:
                    self._flush_row()
                    self._in_cell = False
            return

        if tag_l == "div":
            self._section_depth -= 1
            if self._section_depth <= 0:
                self._section = None

    def _flush_row(self) -> None:
        raw_title = html_lib.unescape("".join(self._title_buf)).replace("\u00a0", " ").strip()
        raw_artist = html_lib.unescape("".join(self._artist_buf)).replace("\u00a0", " ").strip()
        raw_ep = html_lib.unescape("".join(self._ep_buf)).replace("\u00a0", " ").strip()
        raw_idx = html_lib.unescape("".join(self._idx_buf)).strip().rstrip(":")

        if len(raw_title) >= 2 and raw_title[0] == '"' and raw_title[-1] == '"':
            raw_title = raw_title[1:-1].strip()
        if raw_artist.lower().startswith("by "):
            raw_artist = raw_artist[3:].strip()
        if raw_ep.startswith("(") and raw_ep.endswith(")"):
            raw_ep = raw_ep[1:-1].strip()

        if not raw_title or "no opening themes" in raw_title.lower() or "no ending themes" in raw_title.lower():
            return

        target = self.openings if self._section == "opening" else self.endings
        num = int(raw_idx) if raw_idx.isdigit() else len(target) + 1
        target.append({
            "type": self._section,
            "number": num,
            "title": raw_title,
            "artist": raw_artist,
            "episodes": raw_ep,
            "video_id": "",
            "youtube_url": "",
            "thumbnail": "",
            "duration": 0,
            "view_count": 0,
            "channel": "",
        })


def _fetch_mal_themes_fallback(anime_id: int) -> tuple[list[dict], list[dict]]:
    try:
        resp = requests.get(
            f"https://myanimelist.net/anime/{anime_id}",
            headers=_HTTP_HEADERS,
            timeout=6,
        )
        if resp.status_code != 200 or not resp.text:
            return [], []
        parser = _MalThemesHTMLParser()
        parser.feed(resp.text)
        return parser.openings, parser.endings
    except Exception as exc:
        logger.debug("MAL themes fallback failed for %s: %s", anime_id, exc)
        return [], []


_ANISONGDB_CDN = "https://eudist.animemusicquiz.com/"
_artist_search_cache = BoundedDict(maxsize=200)
_artist_search_lock = threading.Lock()


def _fetch_animethemes_media(mal_id: int) -> dict[tuple[str, int], dict]:
    """Прямые .webm (1080p creditless) и .ogg ссылки из AnimeThemes.moe API (graceful fallback при 503)."""
    out: dict[tuple[str, int], dict] = {}
    try:
        resp = requests.get(
            "https://api.animethemes.moe/anime",
            params={
                "filter[has]": "resources",
                "filter[site]": "MyAnimeList",
                "filter[external_id]": str(mal_id),
                "include": "animethemes.animethemeentries.videos.audio,animethemes.song.artists",
            },
            headers=_HTTP_HEADERS,
            timeout=4,
        )
        if resp.status_code != 200:
            return out
        animes = (resp.json() or {}).get("anime") or []
        if not animes or not isinstance(animes[0], dict):
            return out
        for theme in animes[0].get("animethemes") or []:
            if not isinstance(theme, dict):
                continue
            raw_type = str(theme.get("type") or "").upper()
            ttype = "opening" if raw_type == "OP" else ("ending" if raw_type == "ED" else "")
            if not ttype:
                continue
            seq = int(theme.get("sequence") or 1)
            entries = theme.get("animethemeentries") or []
            video_url = ""
            audio_url = ""
            for ent in entries:
                if not isinstance(ent, dict):
                    continue
                for vid in ent.get("videos") or []:
                    if not isinstance(vid, dict):
                        continue
                    link = str(vid.get("link") or "").strip()
                    if link.startswith("https://"):
                        video_url = link
                        audio_url = ""
                        aud = vid.get("audio")
                        if isinstance(aud, dict) and str(aud.get("link") or "").startswith("https://"):
                            audio_url = str(aud["link"])
                        if vid.get("nc"):
                            break
                if video_url:
                    break
            if video_url or audio_url:
                out[(ttype, seq)] = {
                    "title": str((theme.get("song") or {}).get("title") or ""),
                    "direct_video_url": video_url,
                    "direct_audio_url": audio_url,
                }
    except Exception as exc:
        logger.debug("AnimeThemes fetch skipped/failed for %s: %s", mal_id, exc)
    return out


def _fetch_anisongdb_for_anime(mal_id: int, anime_name: str) -> list[dict]:
    """Получить OP/ED/Insert-песни, композиторов и прямые .webm/.mp3 из AniSongDB."""
    query = (anime_name or "").strip()
    if not query:
        return []
    try:
        resp = requests.post(
            "https://anisongdb.com/api/search_request",
            json={
                "anime_search_filter": {"search": query, "partial_match": True},
                "ignore_duplicate": True,
                "opening_filter": True,
                "ending_filter": True,
                "insert_filter": True,
            },
            headers={**_HTTP_HEADERS, "Accept": "application/json"},
            timeout=5,
        )
        if resp.status_code != 200:
            return []
        rows = resp.json()
        if not isinstance(rows, list):
            return []
        matched: list[dict] = []
        for row in rows:
            if not isinstance(row, dict):
                continue
            linked = row.get("linked_ids") if isinstance(row.get("linked_ids"), dict) else {}
            if linked.get("myanimelist") != int(mal_id):
                continue
            raw_st = str(row.get("songType") or "").strip()
            low_st = raw_st.lower()
            if low_st.startswith("opening"):
                ttype = "opening"
            elif low_st.startswith("ending"):
                ttype = "ending"
            elif low_st.startswith("insert"):
                ttype = "insert"
            else:
                continue
            parts = raw_st.split()
            num = int(parts[-1]) if parts and parts[-1].isdigit() else 1
            hq = str(row.get("HQ") or row.get("MQ") or "").strip()
            aud = str(row.get("audio") or "").strip()
            video_url = (
                hq if hq.startswith("https://") else (f"{_ANISONGDB_CDN}{hq}" if hq else "")
            )
            audio_url = (
                aud if aud.startswith("https://") else (f"{_ANISONGDB_CDN}{aud}" if aud else "")
            )
            matched.append({
                "type": ttype,
                "number": num,
                "title": str(row.get("songName") or "").strip(),
                "artist": str(row.get("songArtist") or "").strip(),
                "composer": str(row.get("songComposer") or "").strip(),
                "episodes": "",
                "video_id": "",
                "youtube_url": "",
                "thumbnail": "",
                "duration": int(float(row.get("songLength") or 0)),
                "view_count": 0,
                "channel": "",
                "direct_video_url": video_url,
                "direct_audio_url": audio_url,
            })
        return matched
    except Exception as exc:
        logger.debug("AniSongDB fetch failed for %s: %s", mal_id, exc)
        return []


def search_songs_by_artist(artist_query: str) -> dict:
    """Поиск всех OP/ED/Insert-треков по исполнителю или композитору через AniSongDB."""
    q = (artist_query or "").strip()
    if len(q) < 2:
        return {"query": q, "songs": []}

    now = time.time()
    q_key = q.lower()
    with _artist_search_lock:
        cached = _artist_search_cache.get(q_key)
        if cached and cached["exp"] > now:
            return cached["data"]

    songs: list[dict] = []
    try:
        resp = requests.post(
            "https://anisongdb.com/api/search_request",
            json={
                "artist_search_filter": {"search": q, "partial_match": True},
                "ignore_duplicate": True,
                "opening_filter": True,
                "ending_filter": True,
                "insert_filter": True,
            },
            headers={**_HTTP_HEADERS, "Accept": "application/json"},
            timeout=6,
        )
        if resp.status_code == 200 and isinstance(resp.json(), list):
            seen: set[tuple[str, str, int]] = set()
            for row in resp.json():
                if not isinstance(row, dict):
                    continue
                linked = row.get("linked_ids") if isinstance(row.get("linked_ids"), dict) else {}
                mal_id = int(linked.get("myanimelist") or 0)
                song_name = str(row.get("songName") or "").strip()
                song_artist = str(row.get("songArtist") or "").strip()
                if not song_name:
                    continue
                sig = (song_name.lower(), song_artist.lower(), mal_id)
                if sig in seen:
                    continue
                seen.add(sig)
                hq = str(row.get("HQ") or row.get("MQ") or "").strip()
                aud = str(row.get("audio") or "").strip()
                songs.append({
                    "anime_id": mal_id,
                    "anime_name": str(row.get("animeENName") or row.get("animeJPName") or "").strip(),
                    "song_type": str(row.get("songType") or "").strip(),
                    "title": song_name,
                    "artist": song_artist,
                    "composer": str(row.get("songComposer") or "").strip(),
                    "vintage": str(row.get("animeVintage") or "").strip(),
                    "direct_video_url": (
                        hq if hq.startswith("https://") else (f"{_ANISONGDB_CDN}{hq}" if hq else "")
                    ),
                    "direct_audio_url": (
                        aud if aud.startswith("https://") else (f"{_ANISONGDB_CDN}{aud}" if aud else "")
                    ),
                })
                if len(songs) >= 40:
                    break
    except Exception as exc:
        logger.debug("AniSongDB artist search failed for %s: %s", q, exc)

    result = {"query": q, "songs": songs}
    with _artist_search_lock:
        _artist_search_cache[q_key] = {"data": result, "exp": now + 3600}
    return result


def _song_key(title: str) -> str:
    text = html_lib.unescape(title).casefold().replace("ō", "ou").replace("ū", "uu")
    text = unicodedata.normalize("NFKD", text)
    return "".join(ch for ch in text if ch.isalnum())


def _match_song(entry: dict, candidates: dict) -> dict | None:
    kind, number = entry["type"], entry["number"]
    by_number = candidates.get((kind, number))
    title = _song_key(entry.get("title") or "")
    if not title:
        return by_number
    matches = [
        item for (candidate_kind, _), item in candidates.items()
        if candidate_kind == kind and _song_key(item.get("title") or "") == title
    ]
    if len(matches) == 1:
        return matches[0]
    if by_number and (not by_number.get("title") or by_number in matches):
        return by_number
    return None


def get_anime_themes(anime_id: int, anime_name: str = "") -> dict:
    """Получить OP/ED/Insert аниме: YouTube-датасет + AnimeThemes.moe (.webm/.ogg) + AniSongDB + MAL фоллбэк."""
    now = time.time()
    norm_name = _normalize_title(anime_name)
    ram_key = (int(anime_id), norm_name)
    cache_key = f"anime:themes:v5:{anime_id}:{norm_name}"

    with _themes_ram_lock:
        cached = _themes_ram_cache.get(ram_key)
        if cached and cached["exp"] > now:
            return cached["data"]

    try:
        with closing(get_connection()) as conn:
            row = conn.execute(
                "SELECT data, expires_at FROM api_cache WHERE url = ?",
                (cache_key,),
            ).fetchone()
            if row and row["expires_at"] and float(row["expires_at"]) > now:
                parsed = json.loads(row["data"])
                if isinstance(parsed, dict) and "openings" in parsed:
                    with _themes_ram_lock:
                        _themes_ram_cache[ram_key] = {
                            "data": parsed,
                            "exp": float(row["expires_at"]),
                        }
                    return parsed
    except Exception as exc:
        logger.debug("themes sqlite read failed for %s: %s", anime_id, exc)

    openings: list[dict] = []
    endings: list[dict] = []
    inserts: list[dict] = []
    source = "none"

    if norm_name:
        index = _load_dataset_index()
        matched = index.get(norm_name)
        if matched:
            openings = [dict(e) for e in matched if e["type"] == "opening"]
            endings = [dict(e) for e in matched if e["type"] == "ending"]
            source = "dataset"

    if not openings and not endings:
        mal_ops, mal_eds = _fetch_mal_themes_fallback(anime_id)
        if mal_ops or mal_eds:
            openings = mal_ops
            endings = mal_eds
            source = "mal"

    # Enrich with direct .webm/.ogg/.mp3 streams & Insert Songs from AnimeThemes.moe + AniSongDB
    at_media = _fetch_animethemes_media(anime_id)
    asdb_songs = _fetch_anisongdb_for_anime(anime_id, anime_name) if anime_name else []

    asdb_by_key: dict[tuple[str, int], dict] = {}
    for s in asdb_songs:
        if s["type"] == "insert":
            s_copy = dict(s)
            s_copy["number"] = len(inserts) + 1
            inserts.append(s_copy)
        else:
            asdb_by_key.setdefault((s["type"], s["number"]), s)

    if not openings and not endings and asdb_songs:
        openings = [s for s in asdb_songs if s["type"] == "opening"]
        endings = [s for s in asdb_songs if s["type"] == "ending"]
        source = "anisongdb"
    else:
        for bucket in (openings, endings):
            for entry in bucket:
                at_item = _match_song(entry, at_media)
                asdb_item = _match_song(entry, asdb_by_key)
                if at_item:
                    entry["direct_video_url"] = at_item.get("direct_video_url") or ""
                    entry["direct_audio_url"] = at_item.get("direct_audio_url") or ""
                if asdb_item:
                    if not entry.get("direct_video_url"):
                        entry["direct_video_url"] = asdb_item.get("direct_video_url") or ""
                    if not entry.get("direct_audio_url"):
                        entry["direct_audio_url"] = asdb_item.get("direct_audio_url") or ""
                    if not entry.get("composer") and asdb_item.get("composer"):
                        entry["composer"] = asdb_item["composer"]

    result = {
        "anime_id": int(anime_id),
        "openings": openings,
        "endings": endings,
        "inserts": inserts,
        "source": source,
    }
    ttl = 86400 if (openings or endings) else 1800
    exp = now + ttl

    with _themes_ram_lock:
        _themes_ram_cache[ram_key] = {"data": result, "exp": exp}

    try:
        with closing(get_connection()) as conn:
            conn.execute(
                "INSERT OR REPLACE INTO api_cache (url, data, expires_at) VALUES (?, ?, ?)",
                (cache_key, json.dumps(result, ensure_ascii=False), exp),
            )
            conn.commit()
    except Exception as exc:
        logger.debug("themes sqlite write failed for %s: %s", anime_id, exc)

    return result
