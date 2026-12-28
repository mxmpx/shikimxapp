"""
Multi-source Russian anime title resolver (zero API keys required):
1. Persistent SQLite cache (`anime_ru_titles`) passively harvested from Shikimori + prior lookups (0 ms)
2. Offline AniDB Russian titles (`NOBLES5E/anidb-titles`) joined with `Fribb/anime-lists` (`anidb_id -> mal_id`) (0 ms)
3. Wikidata SPARQL batch lookup (`wdt:P4086` = MAL anime ID -> Russian label) (~250 ms for whole batch)
4. AniLiberty v1 keyless search (`aniliberty.top/api/v1/app/search/releases`) (~250 ms)
5. Franchise + season suffix localizer (e.g. "Attack on Titan Season 3 Part 2" -> "Атака титанов 3. Часть 2")
"""

from __future__ import annotations

import difflib
import json
import logging
import os
import re
import threading
import time
import uuid
from typing import Any, Dict, List, Optional, Sequence

import requests

from database import get_connection
from services.cache_utils import BoundedDict, background_executor

logger = logging.getLogger("shikimxapp.ru_titles")

_BASE_DIR = os.path.dirname(os.path.dirname(os.path.abspath(__file__)))
_ANIDB_RU_CACHE_FILE = os.path.join(_BASE_DIR, "cache", "anidb_ru_by_mal.json")
_ANIDB_RU_TTL_SEC = 7 * 24 * 3600

_ANIDB_TITLES_URL = "https://raw.githubusercontent.com/NOBLES5E/anidb-titles/main/animes-titles.json"
_FRIBB_MINI_URL = "https://raw.githubusercontent.com/Fribb/anime-lists/master/anime-list-mini.json"
_WIKIDATA_SPARQL_URL = "https://query.wikidata.org/sparql"
_ANILIBERTY_SEARCH_URL = "https://aniliberty.top/api/v1/app/search/releases"

_ru_mem_cache = BoundedDict(maxsize=12000)
_anidb_ru_map: Dict[int, str] = {}
_anidb_loaded = False
_anidb_loading = False
_anidb_lock = threading.Lock()

# Instant built-in Russian base titles for top franchises (0 ms fallback for sequel localization)
_POPULAR_RU_BY_EN: Dict[str, str] = {
    "attack on titan": "Атака титанов",
    "shingeki no kyojin": "Атака титанов",
    "naruto": "Наруто",
    "naruto shippuden": "Наруто: Ураганные хроники",
    "naruto shippuuden": "Наруто: Ураганные хроники",
    "one piece": "Ван-Пис",
    "bleach": "Блич",
    "death note": "Тетрадь смерти",
    "jujutsu kaisen": "Магическая битва",
    "demon slayer": "Клинок, рассекающий демонов",
    "demon slayer kimetsu no yaiba": "Клинок, рассекающий демонов",
    "kimetsu no yaiba": "Клинок, рассекающий демонов",
    "one punch man": "Ванпанчмен",
    "my hero academia": "Моя геройская академия",
    "boku no hero academia": "Моя геройская академия",
    "hunter x hunter": "Охотник х Охотник",
    "tokyo ghoul": "Токийский гуль",
    "tokyo revengers": "Токийские мстители",
    "chainsaw man": "Человек-бензопила",
    "solo leveling": "Поднятие уровня в одиночку",
    "frieren beyond journey s end": "Провожающая в последний путь Фрирен",
    "sousou no frieren": "Провожающая в последний путь Фрирен",
    "the apothecary diaries": "Монолог фармацевта",
    "kusuriya no hitorigoto": "Монолог фармацевта",
    "oshi no ko": "Звёздное дитя",
    "spy x family": "Семья шпиона",
    "blue lock": "Синяя тюрьма",
    "haikyu": "Волейбол!!",
    "haikyuu": "Волейбол!!",
    "overlord": "Повелитель",
    "mushoku tensei jobless reincarnation": "Реинкарнация безработного",
    "mushoku tensei": "Реинкарнация безработного",
    "that time i got reincarnated as a slime": "О моём перерождении в слизь",
    "the rising of the shield hero": "Восхождение героя щита",
    "classroom of the elite": "Класс превосходства",
    "dr stone": "Доктор Стоун",
    "vinland saga": "Сага о Винланде",
    "mob psycho 100": "Моб Психо 100",
    "black clover": "Чёрный клевер",
    "fairy tail": "Хвост Феи",
    "bungo stray dogs": "Проза бродячих псов",
    "bungou stray dogs": "Проза бродячих псов",
    "code geass": "Код Гиас",
    "steins gate": "Врата Штейна",
    "neon genesis evangelion": "Евангелион",
    "berserk": "Берсерк",
    "horimiya": "Хоримия",
    "kaguya sama love is war": "Госпожа Кагуя: в любви как на войне",
    "sword art online": "Мастера Меча Онлайн",
    "the seven deadly sins": "Семь смертных грехов",
    "dan da dan": "Дандадан",
    "dandadan": "Дандадан",
    "re zero starting life in another world": "Re:Zero. Жизнь с нуля в альтернативном мире",
    "re zero": "Re:Zero. Жизнь с нуля в альтернативном мире",
    "fullmetal alchemist brotherhood": "Стальной алхимик: Братство",
    "fullmetal alchemist": "Стальной алхимик",
    "konosuba god s blessing on this wonderful world": "Этот замечательный мир!",
    "konosuba": "Этот замечательный мир!",
    "samurai champloo": "Самурай Чамплу",
    "cowboy bebop": "Ковбой Бибоп",
    "gurren lagann": "Гуррен-Лаганн",
    "made in abyss": "Созданный в Бездне",
    "the promised neverland": "Обещанный Неверленд",
    "goblin slayer": "Убийца гоблинов",
    "akame ga kill": "Убийца Акамэ!",
}

_PUNCT_RE = re.compile(r"[^\w\s]+", re.UNICODE)
_SPACE_RE = re.compile(r"\s+")


def _has_cyrillic(text: str) -> bool:
    return bool(text) and any("а" <= ch <= "я" or "А" <= ch <= "Я" or ch in ("ё", "Ё") for ch in text)


def _norm_en(text: str) -> str:
    if not text:
        return ""
    s = _PUNCT_RE.sub(" ", text.lower())
    return _SPACE_RE.sub(" ", s).strip()


def save_ru_titles_batch(entries: Sequence[Dict[str, Any]], source: str = "shikimori") -> None:
    """Persist (mal_id, russian, name) into RAM cache and SQLite `anime_ru_titles`."""
    rows = []
    now = time.time()
    for it in entries:
        if not isinstance(it, dict):
            continue
        if it.get("content_type") and it.get("content_type") != "anime":
            continue
        raw_id = it.get("id") or it.get("mal_id")
        try:
            mal_id = int(raw_id)
        except (TypeError, ValueError):
            continue
        if mal_id <= 0:
            continue
        ru = str(it.get("russian") or "").strip()
        name = str(it.get("name") or "").strip()
        if not _has_cyrillic(ru):
            continue
        _ru_mem_cache[mal_id] = ru
        rows.append((mal_id, ru, name, source, now))

    if not rows:
        return
    try:
        with get_connection() as conn:
            conn.executemany(
                """INSERT INTO anime_ru_titles (mal_id, russian, name, source, updated_at)
                   VALUES (?, ?, ?, ?, ?)
                   ON CONFLICT(mal_id) DO UPDATE SET
                       russian = excluded.russian,
                       name = CASE WHEN excluded.name != '' THEN excluded.name ELSE anime_ru_titles.name END,
                       source = excluded.source,
                       updated_at = excluded.updated_at""",
                rows,
            )
            conn.commit()
    except Exception as exc:
        logger.debug("save_ru_titles_batch failed: %s", exc)


def _load_sqlite_ru_titles(mal_ids: Sequence[int]) -> Dict[int, str]:
    result: Dict[int, str] = {}
    missing: List[int] = []
    for mid in mal_ids:
        cached = _ru_mem_cache.get(mid)
        if cached:
            result[mid] = cached
        else:
            missing.append(mid)
    if not missing:
        return result
    try:
        placeholders = ",".join("?" for _ in missing)
        with get_connection() as conn:
            rows = conn.execute(
                f"SELECT mal_id, russian FROM anime_ru_titles WHERE mal_id IN ({placeholders})",
                tuple(missing),
            ).fetchall()
            for r in rows:
                mid = int(r["mal_id"])
                ru = str(r["russian"] or "").strip()
                if _has_cyrillic(ru):
                    _ru_mem_cache[mid] = ru
                    result[mid] = ru
    except Exception as exc:
        logger.debug("_load_sqlite_ru_titles failed: %s", exc)
    return result


def _build_anidb_ru_cache_sync() -> None:
    """Download Fribb anime-list-mini + AniDB Russian titles mirror and save `{mal_id: ru_title}` on disk."""
    global _anidb_ru_map, _anidb_loaded, _anidb_loading
    try:
        headers = {"User-Agent": "ShikiMXApp/1.0"}
        r_fribb = requests.get(_FRIBB_MINI_URL, headers=headers, timeout=15)
        r_anidb = requests.get(_ANIDB_TITLES_URL, headers=headers, timeout=20)
        if r_fribb.status_code != 200 or r_anidb.status_code != 200:
            return

        anidb_to_mal: Dict[int, int] = {}
        for row in r_fribb.json() or []:
            if not isinstance(row, dict):
                continue
            aid = row.get("anidb_id")
            mid = row.get("mal_id")
            if isinstance(aid, int) and isinstance(mid, int) and aid > 0 and mid > 0:
                anidb_to_mal[aid] = mid

        type_prio = {"official": 0, "main": 1, "syn": 2, "short": 3}
        built: Dict[str, str] = {}
        for entry in r_anidb.json() or []:
            if not isinstance(entry, dict):
                continue
            try:
                aid = int(entry.get("aid"))
            except (TypeError, ValueError):
                continue
            mid = anidb_to_mal.get(aid)
            if not mid:
                continue
            ru_candidates = []
            for t in entry.get("titles") or []:
                if not isinstance(t, dict) or t.get("lang") != "ru":
                    continue
                txt = str(t.get("text") or t.get("title") or "").strip()
                if _has_cyrillic(txt):
                    ru_candidates.append((type_prio.get(str(t.get("type") or ""), 4), len(txt), txt))
            if ru_candidates:
                ru_candidates.sort(key=lambda x: (x[0], x[1]))
                built[str(mid)] = ru_candidates[0][2]

        if built:
            os.makedirs(os.path.dirname(_ANIDB_RU_CACHE_FILE), exist_ok=True)
            tmp_path = f"{_ANIDB_RU_CACHE_FILE}.{uuid.uuid4().hex}.tmp"
            try:
                with open(tmp_path, "w", encoding="utf-8") as f:
                    json.dump(built, f, ensure_ascii=False)
                os.replace(tmp_path, _ANIDB_RU_CACHE_FILE)
            finally:
                if os.path.exists(tmp_path):
                    try:
                        os.remove(tmp_path)
                    except OSError:
                        pass
            with _anidb_lock:
                _anidb_ru_map = {int(k): v for k, v in built.items()}
                _anidb_loaded = True
            logger.info("AniDB+Fribb Russian titles index built: %d anime", len(built))
    except Exception as exc:
        logger.debug("AniDB+Fribb Russian titles build failed: %s", exc)
    finally:
        with _anidb_lock:
            _anidb_loading = False


def ensure_anidb_ru_index() -> Dict[int, str]:
    """Load cached AniDB+Fribb Russian title map from disk instantly; trigger background refresh if missing/stale."""
    global _anidb_ru_map, _anidb_loaded, _anidb_loading
    if _anidb_loaded:
        return _anidb_ru_map

    with _anidb_lock:
        if _anidb_loaded:
            return _anidb_ru_map
        needs_refresh = True
        if os.path.exists(_ANIDB_RU_CACHE_FILE):
            try:
                age = time.time() - os.path.getmtime(_ANIDB_RU_CACHE_FILE)
                with open(_ANIDB_RU_CACHE_FILE, "r", encoding="utf-8") as f:
                    raw = json.load(f)
                if isinstance(raw, dict) and raw:
                    _anidb_ru_map = {int(k): str(v) for k, v in raw.items() if str(k).isdigit()}
                    _anidb_loaded = True
                    needs_refresh = age > _ANIDB_RU_TTL_SEC
            except Exception as exc:
                logger.debug("Failed loading cached AniDB RU index: %s", exc)
        if needs_refresh and not _anidb_loading:
            _anidb_loading = True
            background_executor.submit(_build_anidb_ru_cache_sync)
    return _anidb_ru_map


def _fetch_wikidata_ru_labels(mal_ids: Sequence[int], timeout: float = 2.0) -> Dict[int, str]:
    """Batch query Wikidata SPARQL for Russian anime labels using MAL Anime ID (P4086)."""
    clean_ids = [int(mid) for mid in mal_ids if isinstance(mid, int) and mid > 0][:15]
    if not clean_ids:
        return {}
    values = " ".join(f'"{mid}"' for mid in clean_ids)
    sparql = (
        f'SELECT ?mal ?ruLabel WHERE {{ VALUES ?mal {{ {values} }} '
        f'?item wdt:P4086 ?mal . ?item rdfs:label ?ruLabel . FILTER(LANG(?ruLabel) = "ru") }}'
    )
    try:
        resp = requests.get(
            _WIKIDATA_SPARQL_URL,
            params={"query": sparql, "format": "json"},
            headers={"User-Agent": "ShikiMXApp/1.0", "Accept": "application/sparql-results+json"},
            timeout=timeout,
        )
        if resp.status_code != 200:
            return {}
        bindings = (resp.json() or {}).get("results", {}).get("bindings") or []
        grouped: Dict[int, List[str]] = {}
        for b in bindings:
            try:
                mid = int(b["mal"]["value"])
                lbl = str(b["ruLabel"]["value"]).strip()
            except (KeyError, ValueError, TypeError):
                continue
            if _has_cyrillic(lbl):
                grouped.setdefault(mid, []).append(lbl)
        # Prefer shortest clean label when Wikidata has multiple items with same MAL ID
        return {mid: min(lbls, key=len) for mid, lbls in grouped.items()}
    except Exception as exc:
        logger.debug("Wikidata P4086 RU lookup failed: %s", exc)
        return {}


def _fetch_aniliberty_ru_titles(search_term: str, timeout: float = 1.8) -> List[tuple[str, str]]:
    """Query AniLiberty keyless v1 search and return [(ru_title, en_title), ...]."""
    if not search_term or len(search_term) < 2:
        return []
    try:
        resp = requests.get(
            _ANILIBERTY_SEARCH_URL,
            params={"query": search_term},
            headers={"User-Agent": "ShikiMXApp/1.0", "Accept": "application/json"},
            timeout=timeout,
        )
        if resp.status_code != 200:
            return []
        payload = resp.json()
        if not isinstance(payload, list):
            return []
        out: List[tuple[str, str]] = []
        for rel in payload[:15]:
            if not isinstance(rel, dict):
                continue
            name_obj = rel.get("name") or {}
            ru = str(name_obj.get("main") or "").strip()
            en = str(name_obj.get("english") or name_obj.get("alternative") or "").strip()
            if _has_cyrillic(ru) and en:
                out.append((ru, en))
        return out
    except Exception as exc:
        logger.debug("AniLiberty RU lookup failed for %r: %s", search_term, exc)
        return []


def _localize_sequel_suffix(en_title: str, ru_base: str) -> str:
    """Apply Russian season/part/final/movie suffix to a Russian base title when matching an English sequel."""
    norm = _norm_en(en_title)
    parts: List[str] = [ru_base]

    if re.search(r"\bfinal\s+season\b|\bthe\s+final\b", norm):
        parts.append("Финал")
    else:
        m_season = re.search(r"\bseason\s*(\d{1,2})\b|\b(\d{1,2})(?:st|nd|rd|th)\s+season\b", norm)
        if m_season:
            snum = m_season.group(1) or m_season.group(2)
            if snum and snum != "1":
                parts.append(snum)

    m_part = re.search(r"\b(?:part|cour)\s*(\d{1,2})\b", norm)
    if m_part:
        pnum = m_part.group(1)
        if pnum:
            parts.append(f"Часть {pnum}")

    if re.search(r"\bova\b", norm):
        parts.append("OVA")
    elif re.search(r"\bmovie\b|\bfilm\b", norm):
        parts.append("Фильм")
    elif re.search(r"\bspecial\b", norm):
        parts.append("Спецвыпуск")

    if len(parts) == 1:
        return ru_base
    if parts[1].isdigit():
        head = f"{parts[0]} {parts[1]}"
        rest = parts[2:]
        return f"{head}. {' '.join(rest)}" if rest else head
    return f"{parts[0]}: {' '.join(parts[1:])}"


def _match_popular_ru_base(title: str) -> Optional[str]:
    norm = _norm_en(title)
    if not norm:
        return None
    if norm in _POPULAR_RU_BY_EN:
        return _POPULAR_RU_BY_EN[norm]
    # Longest prefix match (e.g. "attack on titan season 3 part 2" starts with "attack on titan")
    best_match = None
    best_len = 0
    for en_key, ru_val in _POPULAR_RU_BY_EN.items():
        if norm.startswith(en_key + " ") or norm == en_key:
            if len(en_key) > best_len:
                best_len = len(en_key)
                best_match = ru_val
    return best_match


def localize_anime_items_ru(items: List[Dict[str, Any]], time_budget: float = 2.0) -> List[Dict[str, Any]]:
    """
    Ensure anime items (especially from AniList fallback) get Russian titles via:
    SQLite cache -> AniDB+Fribb -> Wikidata P4086 -> AniLiberty v1 -> Franchise/Season localizer.
    """
    if not items:
        return items

    t0 = time.monotonic()
    need_ru = [
        it for it in items
        if it.get("content_type", "anime") == "anime"
        and not _has_cyrillic(str(it.get("russian") or ""))
        and str(it.get("id", "")).isdigit()
    ]
    if not need_ru:
        return items

    newly_found: List[Dict[str, Any]] = []

    def _apply(it: Dict[str, Any], ru: str, persist: bool = True) -> None:
        it["russian"] = ru
        if persist:
            newly_found.append({"id": it["id"], "russian": ru, "name": it.get("name", ""), "content_type": "anime"})

    # Layer 1: RAM + SQLite `anime_ru_titles` (0 ms)
    ids = [int(it["id"]) for it in need_ru]
    sqlite_hits = _load_sqlite_ru_titles(ids)
    remaining = []
    for it in need_ru:
        mid = int(it["id"])
        if mid in sqlite_hits:
            it["russian"] = sqlite_hits[mid]
        else:
            remaining.append(it)

    # Layer 2: Offline AniDB + Fribb index (0 ms once built)
    if remaining:
        anidb_map = ensure_anidb_ru_index()
        still_rem = []
        for it in remaining:
            mid = int(it["id"])
            if mid in anidb_map:
                _apply(it, anidb_map[mid], persist=True)
            else:
                still_rem.append(it)
        remaining = still_rem

    # Layer 3: Wikidata SPARQL batch by MAL ID (P4086)
    if remaining and (time.monotonic() - t0) < time_budget * 0.65:
        wd_hits = _fetch_wikidata_ru_labels([int(it["id"]) for it in remaining], timeout=1.6)
        if wd_hits:
            still_rem = []
            for it in remaining:
                mid = int(it["id"])
                if mid in wd_hits:
                    _apply(it, wd_hits[mid], persist=True)
                else:
                    still_rem.append(it)
            remaining = still_rem

    # Layer 4: AniLiberty keyless search for the top missing title's franchise
    if remaining and (time.monotonic() - t0) < time_budget:
        seed_title = str(remaining[0].get("name") or remaining[0].get("russian") or "").strip()
        # Use base English/Romaji name (strip Season N / Part N) to catch all seasons in 1 request
        seed_base = re.sub(r"\b(?:season\s*\d+|\d+(?:st|nd|rd|th)\s+season|part\s*\d+|final\s+season|ova|movie)\b", "", seed_title, flags=re.IGNORECASE).strip(" :-–—")
        al_pairs = _fetch_aniliberty_ru_titles(seed_base or seed_title, timeout=1.5)
        if al_pairs:
            still_rem = []
            for it in remaining:
                cand_names = [_norm_en(it.get("russian", "")), _norm_en(it.get("name", ""))]
                best_ru = None
                best_ratio = 0.0
                for al_ru, al_en in al_pairs:
                    al_en_n = _norm_en(al_en)
                    for cn in cand_names:
                        if not cn:
                            continue
                        r = difflib.SequenceMatcher(None, cn, al_en_n).ratio()
                        if r > best_ratio:
                            best_ratio = r
                            best_ru = al_ru
                if best_ru and best_ratio >= 0.88:
                    _apply(it, best_ru, persist=True)
                else:
                    still_rem.append(it)
            remaining = still_rem

    # Layer 5: Built-in franchise + season suffix localizer (0 ms, guarantees clean Russian for sequels!)
    if remaining:
        for it in remaining:
            en_title = str(it.get("russian") or it.get("name") or "").strip()
            ru_base = _match_popular_ru_base(en_title) or _match_popular_ru_base(str(it.get("name") or ""))
            if ru_base:
                localized = _localize_sequel_suffix(en_title, ru_base)
                _apply(it, localized, persist=False)

    if newly_found:
        save_ru_titles_batch(newly_found, source="fallback")

    return items
