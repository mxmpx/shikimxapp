import os
import re
import time
import json
import difflib
import logging
import threading
from urllib.parse import urlparse
import requests
from concurrent.futures import ThreadPoolExecutor, as_completed
from importlib import import_module
from dotenv import load_dotenv

from services.stream_resolver import register_direct_sources

load_dotenv()
logger = logging.getLogger("shikimxapp.video")

# Muffle high-volume external HTTP/2 debug logs from anicli dependencies
logging.getLogger("hpack").setLevel(logging.WARNING)
logging.getLogger("httpx").setLevel(logging.WARNING)
logging.getLogger("httpcore").setLevel(logging.WARNING)
logging.getLogger("anicli_api").setLevel(logging.INFO)

STREAM_CACHE = {}
STREAM_CACHE_MAX_ENTRIES = 200
_STREAM_CACHE_CLEANUP_INTERVAL = 300
_last_stream_cache_cleanup = 0
_stream_cache_lock = threading.Lock()


def _cleanup_stream_cache(force=False):
    global _last_stream_cache_cleanup
    now = time.time()
    with _stream_cache_lock:
        if not force and now - _last_stream_cache_cleanup < _STREAM_CACHE_CLEANUP_INTERVAL:
            return
        _last_stream_cache_cleanup = now
        expired = [k for k, (_, exp) in STREAM_CACHE.items() if now >= exp]
        for k in expired:
            del STREAM_CACHE[k]
        if len(STREAM_CACHE) > STREAM_CACHE_MAX_ENTRIES:
            sorted_items = sorted(STREAM_CACHE.items(), key=lambda x: x[1][1])
            keep = dict(sorted_items[-STREAM_CACHE_MAX_ENTRIES:])
            STREAM_CACHE.clear()
            STREAM_CACHE.update(keep)

AVAILABLE_ANICLI_MODULES = [
    'animego',
    'yummy_anime',
    'anilibria',
    'dreamcast',
    'sameband',
    'animevost',
]

DIRECT_VIDEO_ANICLI_MODULES = {
    'dreamcast': ('Dream Cast', 'Dream Cast'),
    'sameband': ('SameBand', 'SameBand'),
    'animevost': ('AnimeVost', 'AnimeVost'),
}

_ROMAN_MAP = {'i': 1, 'v': 5, 'x': 10, 'l': 50}

_STOPWORDS = {
    'the', 'a', 'an', 'of', 'and', 'in', 'on', 'at', 'to', 'for', 'is', 'are',
    'wa', 'ni', 'de', 'wo', 'ga', 'no', 'kara', 'desu', 'san', 'kun', 'chan',
    'sama', 'senpai', 'sensei'
}

def roman_to_int(s: str) -> int:
    s = s.lower()
    total = 0
    prev = 0
    for ch in reversed(s):
        val = _ROMAN_MAP.get(ch, 0)
        if val < prev:
            total -= val
        else:
            total += val
        prev = val
    return total

def clean_title(title: str) -> str:
    """Нормализация названия для сравнения."""
    if not title:
        return ""
    t = title.lower()
    # Раскрываем римские цифры
    t = re.sub(r'\b(ii|iii|iv|v|vi|vii|viii|ix|x)\b', lambda m: str(roman_to_int(m.group(1))), t)
    # Нормализуем формы сезонов: "2nd Season", "2-й сезон" -> "сезон 2"
    t = re.sub(r'(\d+)(?:-й|-й|\s*nd|\s*rd|\s*th)\s*(?:season|сезон)?', r' сезон \1 ', t)
    # Заменяем ё на е для лучшего сопоставления
    t = t.replace('ё', 'е')
    # Убираем только спец-скобки метаданных типа (TV), [BD], [2023]
    t = re.sub(r'\[\s*(?:tv|bd|ova|ona|movie|фильм|сериал|\d{4})\s*\]|\(\s*(?:tv|bd|ova|ona|movie|фильм|сериал|\d{4})\s*\)', ' ', t)
    # Оставляем буквы всех языков, цифры и пробелы
    t = re.sub(r'[^\w\s]', ' ', t, flags=re.UNICODE)
    return ' '.join(t.split())

def clean_translation_name(trans: str) -> str:
    if not trans:
        return "Основной перевод"
    t = str(trans).strip()

    # Subtitles prefix: "Субтитры: ", "Субтитры ", "Русские субтитры " -> "Субтитры (Team)"
    sub_match = re.match(r'^(?:русские\s+)?субтитры\s*[:\-–—]?\s*(.*)$', t, flags=re.IGNORECASE)
    if sub_match:
        sub_name = sub_match.group(1).strip(' ()[]"\'')
        return f"Субтитры ({sub_name})" if sub_name else "Субтитры"

    # Remove prefixes like "Озвучка ", "Озвучка: ", "Озвучка - ", "Русская озвучка "
    t = re.sub(r'^(?:русская\s+)?озвучка\s*[:\-–—]?\s*', '', t, flags=re.IGNORECASE).strip()

    # Remove leading non-word symbols and extra wrapping quotes/brackets
    t = t.strip(' ()[]"\'')
    return t or str(trans).strip()

def _canonical_player_key(url_str: str) -> str:
    """Return a normalized deduplication key so identical Kodik mirrors on different domains merge cleanly."""
    u = (url_str or "").strip().lower()
    m = re.search(r"/(seria|video)/(\d+)/([a-z0-9]+)", u)
    if m and any(h in u for h in ("kodik", "aniqit")):
        return f"kodik:{m.group(1)}:{m.group(2)}:{m.group(3)}"
    return u


def is_valid_embed_player_url(url_str: str) -> bool:
    if not url_str or url_str.strip() in ("_", ""):
        return False
    u_lower = url_str.lower()
    
    # Блокируем домены с анти-ботом (Anubis/Cloudflare iframe block) и сырые API-ссылки
    blocked_patterns = [
        "aniboom",
        "hdrezka",
        "api.animevost",
        "sameband.studio",
        "dreamcast"
    ]
    if any(p in u_lower for p in blocked_patterns):
        return False

    # Разрешаем проверенные iframe-плееры
    valid_patterns = [
        "kodik",
        "sibnet",
        "aksor",
        "cdn-iframe",
        "yummyani.me/iframe",
        "player",
        "embed",
        "/video/"
    ]
    if any(p in u_lower for p in valid_patterns):
        return True

    # Проверяем, что это не просто главная страница сайта без пути
    path_part = re.sub(r'^https?://[^/]+', '', url_str).strip('/')
    if not path_part:
        return False

    return True

def extract_season_num(text: str) -> int:
    """Извлечение номера сезона из названия. Возвращает 1, если сезон не указан."""
    if not text:
        return 1
    t = ' ' + text.lower() + ' '

    # Явные маркеры сезона / части
    m = re.search(r'(?:season|сезон|tv series|тв сериал)[\s:—–-]*(\d+)', t)
    if m:
        return int(m.group(1))

    m = re.search(r'(?:part|часть)[\s:—–-]*(\d+)', t)
    if m:
        return int(m.group(1))

    # Порядковые числительные с сезоном
    m = re.search(r'(\d+)(?:-й|-й|\s*nd|\s*rd|\s*th)\s*(?:season|сезон)', t)
    if m:
        return int(m.group(1))

    # Римские цифры как отдельные слова
    m = re.search(r'\b(ii|iii|iv|v|vi|vii|viii|ix|x)\b', t)
    if m:
        return roman_to_int(m.group(1))

    # Цифра 2-9 в конце многословного названия (часто номер сезона/сиквела)
    words = t.split()
    if len(words) >= 3:
        m = re.search(r'\b([2-9])\s*$', t)
        if m:
            return int(m.group(1))

    return 1

def match_score(target_title: str, candidate_title: str) -> float:
    """
    Расчёт схожести названий на основе токенов и символов.
    Учитывает сезон, штрафует за различие в сезонах.
    """
    c_target = clean_title(target_title)
    c_cand = clean_title(candidate_title)
    if not c_target or not c_cand:
        return 0.0

    target_season = extract_season_num(target_title)
    cand_season = extract_season_num(candidate_title)
    season_penalty = 0.45 if target_season != cand_season else 0.0

    # Token-based Jaccard similarity
    t_tokens = set(c_target.split()) - _STOPWORDS
    c_tokens = set(c_cand.split()) - _STOPWORDS
    if not t_tokens or not c_tokens:
        return 0.0

    intersection = t_tokens & c_tokens
    union = t_tokens | c_tokens
    jaccard = len(intersection) / len(union) if union else 0.0

    # Coverage of target tokens in candidate and candidate in target
    target_coverage = len(intersection) / len(t_tokens) if t_tokens else 0.0
    cand_coverage = len(intersection) / len(c_tokens) if c_tokens else 0.0

    # Character-level similarity
    char_sim = difflib.SequenceMatcher(None, c_target, c_cand).ratio()

    # Weighted score: target coverage (how much of requested anime is present) and Jaccard are key
    score = 0.35 * jaccard + 0.40 * target_coverage + 0.25 * char_sim

    # Subtitle penalty: if target has a distinctive subtitle/movie title (e.g. "Письмо от поклонника")
    # but candidate is just the franchise parent (e.g. "Ван-Пис"), heavily penalize!
    if target_coverage < 0.75 and len(t_tokens) >= 3 and len(c_tokens) < len(t_tokens):
        score *= 0.45

    # Boost for abbreviations / short forms ONLY when candidate genuinely covers the target
    if cand_coverage >= 0.999 and target_coverage >= 0.80:
        score = max(score, 0.60 + 0.40 * jaccard)

    # Prefix + suffix anchor match with enough shared tokens
    # (same series with translated middle part, e.g. Kaguya-sama ... Ultra Romantic)
    def first_word(words):
        for w in words:
            if w not in _STOPWORDS:
                return w
        return words[0] if words else ''
    def last_word(words):
        for w in reversed(words):
            if w not in _STOPWORDS:
                return w
        return words[-1] if words else ''

    t_words = c_target.split()
    c_words = c_cand.split()
    if len(t_words) > 1 and len(c_words) > 1:
        prefix_match = first_word(t_words) == first_word(c_words)
        suffix_match = last_word(t_words) == last_word(c_words)
        if prefix_match and suffix_match and len(intersection) >= 3:
            score = max(score, 0.70 + 0.15 * jaccard)

    # Penalty for extra tokens in candidate (often indicates sequel/spinoff)
    if len(c_tokens) > len(t_tokens):
        surplus = len(c_tokens) - len(t_tokens)
        score *= max(0.55, 1.0 - 0.18 * surplus)

    # Length penalty: mild, less strict for valid abbreviations
    max_len = max(len(c_target), len(c_cand))
    len_ratio = min(len(c_target), len(c_cand)) / max_len if max_len else 0
    if target_coverage >= 0.85 and cand_coverage >= 0.85:
        score *= (0.90 + 0.10 * len_ratio)
    elif target_coverage >= 0.5:
        score *= (0.80 + 0.20 * len_ratio)
    else:
        score *= (0.60 + 0.40 * len_ratio)

    return max(0.0, score - season_penalty)

def get_best_match_score(target_titles: list, candidate_title: str) -> float:
    scores = [match_score(t, candidate_title) for t in target_titles if t]
    return max(scores) if scores else 0.0


class VideoAggregator:
    def __init__(self):
        self.kodik_token = os.getenv("KODIK_TOKEN")
        self.extractors = {}
        self._init_extractors()

    def _init_extractors(self):
        for mod_name in AVAILABLE_ANICLI_MODULES:
            try:
                mod = import_module(f"anicli_api.source.{mod_name}")
                extractor_cls = getattr(mod, "Extractor", None)
                if extractor_cls:
                    self.extractors[mod_name] = extractor_cls
            except Exception as e:
                logger.warning("Could not load anicli source %s: %s", mod_name, e)

    def fetch_kodik_direct(self, shikimori_id: int, target_titles: list) -> dict:
        token = self.kodik_token or os.getenv("KODIK_API_KEY")
        if not token:
            logger.debug("Kodik token not configured — skipping direct API")
            return {}

        hosts = ["https://kodik-api.com/search", "https://kodikapi.com/search"]
        data = None

        for host in hosts:
            try:
                # 1. Поиск по shikimori_id
                r = requests.get(host, params={
                    "token": token,
                    "shikimori_id": str(shikimori_id),
                    "with_episodes": "true",
                    "with_material_data": "true"
                }, timeout=4)
                if r.status_code == 200:
                    resp_json = r.json()
                    if resp_json.get("results"):
                        data = resp_json
                        break
            except Exception:
                continue

        if not data and target_titles:
            logger.debug("Kodik shikimori_id lookup failed for %s, fallback to title search: %s", shikimori_id, target_titles[0])
            for host in hosts:
                try:
                    r = requests.get(host, params={
                        "token": token,
                        "title": target_titles[0],
                        "with_episodes": "true"
                    }, timeout=4)
                    if r.status_code == 200:
                        resp_json = r.json()
                        if resp_json.get("results"):
                            data = resp_json
                            break
                except Exception:
                    continue

        if not data or not data.get("results"):
            return {}

        episodes_map = {}
        total_eps = 0

        for res in data.get("results", []):
            translation_info = res.get("translation") or {}
            trans_title = clean_translation_name(translation_info.get("title") or "Оригинал")
            
            seasons = res.get("seasons", {})
            if seasons:
                # Сериалы
                for s_num, s_data in seasons.items():
                    eps = s_data.get("episodes", {})
                    for ep_num, ep_link in eps.items():
                        ep_key = str(ep_num)
                        if ep_key not in episodes_map:
                            episodes_map[ep_key] = {}
                        if trans_title not in episodes_map[ep_key]:
                            episodes_map[ep_key][trans_title] = []
                        
                        mat_data = res.get("material_data") or {}
                        quality_str = res.get("quality") or mat_data.get("anime_quality")
                        full_url = ep_link if ep_link.startswith("http") else f"https:{ep_link}"
                        episodes_map[ep_key][trans_title].append({
                            "player": "Kodik",
                            "url": full_url,
                            "source": "kodik_api",
                            "quality": quality_str
                        })
                        total_eps = max(total_eps, int(ep_num) if str(ep_num).isdigit() else 1)
            else:
                # Полнометражный фильм / OVA
                link = res.get("link")
                if link:
                    ep_key = "1"
                    if ep_key not in episodes_map:
                        episodes_map[ep_key] = {}
                    if trans_title not in episodes_map[ep_key]:
                        episodes_map[ep_key][trans_title] = []
                    
                    mat_data = res.get("material_data") or {}
                    quality_str = res.get("quality") or mat_data.get("anime_quality")
                    full_url = link if link.startswith("http") else f"https:{link}"
                    episodes_map[ep_key][trans_title].append({
                        "player": "Kodik",
                        "url": full_url,
                        "source": "kodik_api",
                        "quality": quality_str
                    })
                    total_eps = max(total_eps, 1)

        return {
            "source_name": "Kodik API",
            "episodes": episodes_map,
            "total_episodes": total_eps
        }

    def _process_yummy_videos_direct(self, anime) -> dict | None:
        """Fast path for yummy_anime: fetch ALL episodes in a single API call.

        Avoids anicli_api's `int(num)` crash on fractional recap episodes like '1168.5'
        and skips per-episode thread pool overhead (returns 1000+ episodes in ~1s).
        """
        anime_data = getattr(anime, "data", None)
        http_client = getattr(anime, "http", None)
        if not isinstance(anime_data, dict) or not anime_data.get("anime_id") or http_client is None:
            return None

        try:
            from anicli_api.source.yummy_anime import YummyAnimeApi
        except Exception:
            return None

        res = YummyAnimeApi.anime_videos(http_client, id=anime_data["anime_id"])
        if not getattr(res, "is_ok", False):
            return None

        raw_videos = (res.value or {}).get("response") or []
        if not isinstance(raw_videos, list) or not raw_videos:
            return None

        episodes_map: dict = {}
        max_ep_num = 0
        for video in raw_videos:
            if not isinstance(video, dict):
                continue
            raw_url = str(video.get("iframe_url") or "").strip()
            if not raw_url or "alloha" in raw_url.lower():
                continue
            url_str = f"https:{raw_url}" if raw_url.startswith("//") else raw_url
            if not is_valid_embed_player_url(url_str):
                continue

            ep_num_raw = str(video.get("number") or "").strip()
            if not ep_num_raw.isdigit():
                # Skip fractional recap episodes like "1168.5" that break integer episode lists
                continue
            ep_int = int(ep_num_raw)
            if ep_int <= 0:
                continue
            ep_key = str(ep_int)
            if ep_int > max_ep_num:
                max_ep_num = ep_int

            v_data = video.get("data") or {}
            raw_trans = v_data.get("dubbing") or "Озвучка (yummy_anime)"
            trans_title = clean_translation_name(str(raw_trans))

            u_lower = url_str.lower()
            if "kodik" in u_lower:
                player_name = "Kodik"
            elif "sibnet" in u_lower:
                player_name = "Sibnet"
            elif "aksor" in u_lower:
                player_name = "Aksor TV"
            elif "yummyani" in u_lower:
                player_name = "Yummy Player"
            else:
                player_name = "Yummy_anime"

            quality_match = re.search(r"/(360|480|720|1080|2160)p", u_lower)
            quality_str = f"{quality_match.group(1)}p" if quality_match else None

            if ep_key not in episodes_map:
                episodes_map[ep_key] = {}
            if trans_title not in episodes_map[ep_key]:
                episodes_map[ep_key][trans_title] = []
            if not any(item["url"] == url_str for item in episodes_map[ep_key][trans_title]):
                episodes_map[ep_key][trans_title].append({
                    "player": player_name,
                    "url": url_str,
                    "source": "yummy_anime",
                    "quality": quality_str,
                })

        if not episodes_map:
            return None

        return {
            "source_name": "yummy_anime",
            "episodes": episodes_map,
            "total_episodes": max(max_ep_num, len(episodes_map)),
        }

    def _process_episodes(self, mod_name: str, anime) -> dict:
        if mod_name == "yummy_anime":
            direct = self._process_yummy_videos_direct(anime)
            if direct is not None:
                return direct

        episodes = anime.get_episodes()
        if not episodes:
            return {}

        total_eps_count = len(episodes)
        indexed_episodes = list(enumerate(episodes, start=1))
        # Per-episode HTTP providers (e.g. animego) would flood sockets and time out on 100+ eps.
        # Fetch first 24 + last 12 episodes so both start and latest ongoing episodes load fast.
        if len(indexed_episodes) > 36:
            indexed_episodes = indexed_episodes[:24] + indexed_episodes[-12:]

        is_direct_mod = mod_name in DIRECT_VIDEO_ANICLI_MODULES

        def fetch_ep_sources(item):
            ep_idx, ep = item
            num_val = getattr(ep, 'num', None)
            ep_num = str(num_val).strip() if num_val else str(ep_idx)
            for attempt in range(2):
                try:
                    srcs = ep.get_sources()
                    if is_direct_mod:
                        enriched = []
                        for s in srcs:
                            try:
                                vids = s.get_videos() or []
                            except Exception:
                                vids = []
                            enriched.append((s, vids))
                        return ep_num, enriched
                    return ep_num, srcs
                except Exception:
                    if attempt == 0:
                        time.sleep(0.2)
            return ep_num, []

        # Параллельный сбор источников для выбранных серий тайтла.
        # The executor is shut down without waiting so a single hung provider
        # cannot block the whole request until Gunicorn's timeout.
        ep_executor = ThreadPoolExecutor(max_workers=8)
        raw_ep_results = []
        try:
            futures = [
                ep_executor.submit(fetch_ep_sources, item)
                for item in indexed_episodes
            ]
            for future in as_completed(futures, timeout=12):
                try:
                    raw_ep_results.append(future.result())
                except Exception:
                    continue
        except Exception as exc:
            logger.debug("Episode source collection timed out for %s: %s", mod_name, exc)
        finally:
            ep_executor.shutdown(wait=False, cancel_futures=True)

        episodes_map = {}
        for ep_key, sources in raw_ep_results:
            if is_direct_mod:
                default_dub, default_player = DIRECT_VIDEO_ANICLI_MODULES[mod_name]
                for src, vids in sources:
                    # Pick best HLS/MP4 stream (skip DASH .mpd)
                    playable = [
                        v for v in vids
                        if getattr(v, 'url', None)
                        and str(getattr(v, 'type', '') or '').lower() != 'mpd'
                        and not re.search(r'\.mpd(\?|$)', str(getattr(v, 'url', '')), re.IGNORECASE)
                    ]
                    if not playable:
                        continue
                    playable.sort(key=lambda v: int(getattr(v, 'quality', 0) or 0), reverse=True)
                    best_vid = playable[0]
                    best_url = str(best_vid.url).strip()
                    if best_url.startswith("//"):
                        best_url = f"https:{best_url}"
                    best_q = int(getattr(best_vid, 'quality', 0) or 0)
                    quality_str = f"{best_q}p" if best_q > 0 else "HD"

                    # Pre-register all qualities for ShikiPlayer quality switcher
                    register_direct_sources(best_url, playable)

                    trans_title = default_dub
                    if ep_key not in episodes_map:
                        episodes_map[ep_key] = {}
                    if trans_title not in episodes_map[ep_key]:
                        episodes_map[ep_key][trans_title] = []
                    if not any(item["url"] == best_url for item in episodes_map[ep_key][trans_title]):
                        episodes_map[ep_key][trans_title].append({
                            "player": default_player,
                            "url": best_url,
                            "source": mod_name,
                            "quality": quality_str,
                        })
                continue

            for src in sources:
                url = getattr(src, 'url', None) or getattr(src, 'player', None)
                url_str = str(url).strip() if url else ""

                if not is_valid_embed_player_url(url_str):
                    continue

                raw_trans = (
                    getattr(src, 'title', None) or
                    getattr(src, 'translation', None) or
                    getattr(src, 'name', None) or
                    f"Озвучка ({mod_name})"
                )
                trans_title = clean_translation_name(str(raw_trans))

                # Определение типа плеера
                u_lower = url_str.lower()
                if "kodik" in u_lower:
                    player_name = "Kodik"
                elif "sibnet" in u_lower:
                    player_name = "Sibnet"
                elif "aksor" in u_lower:
                    player_name = "Aksor TV"
                elif "cdn-iframe" in u_lower:
                    player_name = "AnimeGo CDN"
                    # AnimeGo использует в ссылке AnilibriaTV, но в плеере cdnvideohub озвучка называется AniLibria
                    url_str = re.sub(r'(/cdn-iframe/\d+/)AnilibriaTV(/|\?|$)', r'\1AniLibria\2', url_str, flags=re.IGNORECASE)
                    url_str = re.sub(r'([?&]dubbing=)AnilibriaTV', r'\1AniLibria', url_str, flags=re.IGNORECASE)
                elif "anilib" in u_lower or mod_name == "anilibria":
                    player_name = "AniLibria"
                elif "yummyani" in u_lower:
                    player_name = "Yummy Player"
                elif "animelib" in u_lower or mod_name == "anilibme":
                    player_name = "AnimeLib"
                else:
                    player_name = mod_name.capitalize()

                quality_match = re.search(r'/(360|480|720|1080|2160)p', u_lower)
                if quality_match:
                    quality_str = f"{quality_match.group(1)}p"
                elif "4k" in u_lower or "2160" in u_lower or player_name == "AniLibria":
                    quality_str = "4K"
                else:
                    quality_str = getattr(src, 'quality', None)

                if ep_key not in episodes_map:
                    episodes_map[ep_key] = {}
                if trans_title not in episodes_map[ep_key]:
                    episodes_map[ep_key][trans_title] = []

                # Избегаем дублей URL
                if not any(item["url"] == url_str for item in episodes_map[ep_key][trans_title]):
                    episodes_map[ep_key][trans_title].append({
                        "player": player_name,
                        "url": url_str,
                        "source": mod_name,
                        "quality": quality_str
                    })

        return {
            "source_name": mod_name,
            "episodes": episodes_map,
            "total_episodes": total_eps_count
        }

    def fetch_single_anicli_source(self, mod_name: str, titles: list, expected_episodes: int = None, anime_id: int = None) -> dict:
        extractor_cls = self.extractors.get(mod_name)
        if not extractor_cls:
            return {}

        try:
            extractor = extractor_cls()
            search_results = []
            seen_titles = set()

            # Поиск только по ключевым названиям (максимум 3 запроса), ранний выход при хорошем совпадении
            search_queries = [t for t in titles if t and len(t.strip()) > 1][:3]
            for query in search_queries:
                try:
                    res = extractor.search(query.strip())
                    if not res:
                        continue
                    for cand in res:
                        cand_title = getattr(cand, "title", None) or getattr(cand, "name", None) or str(cand)
                        if cand_title and cand_title not in seen_titles:
                            seen_titles.add(cand_title)
                            search_results.append(cand)

                    # Если уже нашли кандидата с совпадением >= 0.88, не делаем лишние сетевые запросы
                    if any(get_best_match_score(titles, getattr(c, "title", None) or getattr(c, "name", None) or str(c)) >= 0.88 for c in search_results):
                        break
                except Exception:
                    continue

            if not search_results:
                return {}

            # Поиск лучшего совпадения через Fuzzy Matcher + Remote IDs
            scored_candidates = []
            target_season = extract_season_num(titles[0]) if titles else 1

            for idx, cand in enumerate(search_results):
                cand_title = getattr(cand, "title", None) or getattr(cand, "name", None) or str(cand)
                score = get_best_match_score(titles, cand_title)

                cand_data = getattr(cand, "data", {}) or {}
                if isinstance(cand_data, dict):
                    remote_ids = cand_data.get("remote_ids", {}) or {}
                    shiki_remote = remote_ids.get("shikimori_id") or remote_ids.get("myanimelist_id")
                    if shiki_remote and anime_id and str(shiki_remote) == str(anime_id):
                        score = max(score, 1.0)

                cand_season = extract_season_num(cand_title)
                if cand_season == target_season and idx < 3 and score >= 0.45:
                    score = min(0.95, score + 0.08)

                if score >= 0.48:
                    scored_candidates.append((score, cand, cand_title))

            if not scored_candidates:
                logger.debug("No good fuzzy match for %s in titles %s", mod_name, titles[:3])
                return {}

            scored_candidates.sort(key=lambda x: x[0], reverse=True)

            # Пробуем до 5 лучших кандидатов
            for best_score, best_cand, best_title in scored_candidates[:5]:
                try:
                    anime = best_cand.get_anime()
                    raw_json = getattr(anime, "raw_json", None)

                    if isinstance(raw_json, dict):
                        for field in ("alternateName", "name"):
                            alt_name = raw_json.get(field)
                            if alt_name:
                                alt_score = get_best_match_score(titles, alt_name)
                                if alt_score > best_score:
                                    best_score = alt_score

                    if expected_episodes and isinstance(raw_json, dict):
                        candidate_eps = raw_json.get("numberOfEpisodes")
                        if candidate_eps is not None:
                            try:
                                cand_eps = int(candidate_eps)
                                exp_eps = int(expected_episodes)
                                if exp_eps > 0 and abs(cand_eps - exp_eps) > max(2, int(exp_eps * 0.2)):
                                    continue
                            except (ValueError, TypeError):
                                pass

                    if best_score < 0.55:
                        continue

                    result = self._process_episodes(mod_name, anime)
                    if not result or not result.get("episodes"):
                        continue

                    # Проверка на соответствие количества эпизодов
                    cand_total_eps = result.get("total_episodes", len(result["episodes"]))
                    try:
                        exp_eps = int(expected_episodes) if expected_episodes is not None else 0
                    except (TypeError, ValueError):
                        exp_eps = 0
                    if exp_eps > 0:
                        # Если ожидается 1 серия (спешл или фильм), а у кандидата больше 3 серий - это явно не тот тайтл!
                        if exp_eps == 1 and cand_total_eps > 3:
                            logger.warning(
                                "Rejecting '%s' for %s: expected 1 episode (special/movie), but candidate has %d episodes",
                                best_title, mod_name, cand_total_eps
                            )
                            continue
                        if cand_total_eps > 0 and abs(cand_total_eps - exp_eps) > max(3, int(exp_eps * 0.35)):
                            logger.warning(
                                "Rejecting '%s' for %s: episode count mismatch (expected %d, got %d)",
                                best_title, mod_name, exp_eps, cand_total_eps
                            )
                            continue

                    logger.info("Best fuzzy match for %s: '%s' score=%.3f (eps=%d)", mod_name, best_title, best_score, cand_total_eps)
                    return result
                except Exception as e:
                    logger.debug("Error validating candidate '%s' for %s: %s", best_title, mod_name, e)
                    continue

            return {}
        except Exception as e:
            logger.warning("Error in anicli extractor %s: %s", mod_name, e)
            return {}

    def get_aggregated_streams(self, anime_id: int, titles: list, expected_episodes: int = None) -> dict:
        now = time.time()
        cache_key = f"stream_v3:{anime_id}"
        _cleanup_stream_cache()

        # 1. Быстрая проверка в RAM кэше
        with _stream_cache_lock:
            if cache_key in STREAM_CACHE:
                cached_data, expire = STREAM_CACHE[cache_key]
                if now < expire:
                    logger.debug("Stream RAM cache hit for anime_id=%s", anime_id)
                    return cached_data

        # 2. Быстрая проверка в постоянном SQLite кэше
        conn = None
        try:
            from database import get_connection
            conn = get_connection()
            row = conn.execute("SELECT data, expires_at FROM api_cache WHERE url = ?", (cache_key,)).fetchone()
            if row:
                if now < row['expires_at']:
                    data = json.loads(row['data'])
                    with _stream_cache_lock:
                        STREAM_CACHE[cache_key] = (data, now + 14400)
                    logger.info("Stream SQLite cache hit for anime_id=%s (instant load)", anime_id)
                    return data
                conn.execute("DELETE FROM api_cache WHERE url = ?", (cache_key,))
                conn.commit()
        except Exception as exc:
            logger.debug("Stream cache SQLite check failed: %s", exc)
        finally:
            if conn is not None:
                conn.close()

        merged_episodes = {}
        sources_found = set()
        max_episodes = 0

        # Пул параллельных задач с адаптивным fast-path отсечением.
        # Shut down without waiting so a hung extractor cannot hold the request
        # open after the fast-path cutoff already produced a usable payload.
        executor = ThreadPoolExecutor(max_workers=7)
        tasks = []
        try:
            if self.kodik_token or os.getenv("KODIK_API_KEY"):
                tasks.append(executor.submit(self.fetch_kodik_direct, anime_id, titles))

            for mod_name in self.extractors.keys():
                tasks.append(executor.submit(self.fetch_single_anicli_source, mod_name, titles, expected_episodes, anime_id))

            start_time = time.monotonic()
            first_success_time = None

            try:
                for future in as_completed(tasks, timeout=10):
                    try:
                        res = future.result(timeout=0.5)
                        if not res or not res.get("episodes"):
                            continue

                        source_label = res.get("source_name", "Unknown")
                        sources_found.add(source_label)
                        max_episodes = max(max_episodes, res.get("total_episodes", 0))

                        for ep_num, translations in res["episodes"].items():
                            if ep_num not in merged_episodes:
                                merged_episodes[ep_num] = {}

                            for trans_name, player_list in translations.items():
                                clean_trans = clean_translation_name(trans_name)
                                if clean_trans not in merged_episodes[ep_num]:
                                    merged_episodes[ep_num][clean_trans] = []

                                for p in player_list:
                                    p_key = _canonical_player_key(p["url"])
                                    existing_idx = next(
                                        (
                                            idx
                                            for idx, existing in enumerate(merged_episodes[ep_num][clean_trans])
                                            if _canonical_player_key(existing["url"]) == p_key
                                        ),
                                        None,
                                    )
                                    if existing_idx is None:
                                        merged_episodes[ep_num][clean_trans].append(p)
                                    else:
                                        # Prefer kodik.info / kodik.cc / aniqit over kodikplayer.com
                                        old_host = (urlparse(merged_episodes[ep_num][clean_trans][existing_idx]["url"]).hostname or "").lower()
                                        new_host = (urlparse(p["url"]).hostname or "").lower()
                                        old_is_kp = old_host == "kodikplayer.com" or old_host.endswith(".kodikplayer.com")
                                        new_is_kp = new_host == "kodikplayer.com" or new_host.endswith(".kodikplayer.com")
                                        if old_is_kp and not new_is_kp:
                                            merged_episodes[ep_num][clean_trans][existing_idx] = p

                        if first_success_time is None and merged_episodes:
                            first_success_time = time.monotonic()

                        # Адаптивный Fast-Path отсекатель:
                        # 1. Если Kodik вернул все ожидаемые серии (или для фильма/спешла >= 1 серии)
                        exp_eps = int(expected_episodes) if (expected_episodes and str(expected_episodes).isdigit() and int(expected_episodes) > 0) else None
                        has_all_expected = exp_eps is not None and len(merged_episodes) >= exp_eps
                        is_movie_or_special = exp_eps == 1 and len(merged_episodes) >= 1

                        kodik_complete = "Kodik API" in sources_found and (has_all_expected or is_movie_or_special)

                        # 2. Если уже ответили >= 4 провайдера и есть все ожидаемые серии
                        multi_source_complete = len(sources_found) >= 4 and (has_all_expected or is_movie_or_special)

                        # 3. Grace-period: если после первого успешного ответа прошло более 3.0 секунд, не ждём зависшие парсеры
                        grace_period_expired = (
                            first_success_time is not None
                            and (time.monotonic() - first_success_time >= 3.0)
                            and len(merged_episodes) > 0
                        )

                        if kodik_complete or multi_source_complete or grace_period_expired:
                            elapsed = time.monotonic() - start_time
                            logger.info(
                                "Video aggregator fast-path cutoff: sources=%s, episodes=%d, elapsed=%.2fs",
                                list(sources_found), len(merged_episodes), elapsed
                            )
                            break

                    except Exception as e:
                        logger.warning("Video aggregation task failed: %s", e)
            except Exception as e:
                logger.warning("Video aggregation timeout or error: %s", e)
        finally:
            executor.shutdown(wait=False, cancel_futures=True)

        # Сортировка зеркал: Kodik, Aksor TV, AnimeGo CDN, Sibnet, AniLibria всегда первыми
        priority_order = {"Kodik": 1, "Aksor TV": 2, "AnimeGo CDN": 3, "Sibnet": 4, "AniLibria": 5}
        
        sorted_episodes = {}
        for ep_key in sorted(merged_episodes.keys(), key=lambda x: int(x) if str(x).isdigit() else 9999):
            sorted_episodes[ep_key] = {}
            for trans_name, players in merged_episodes[ep_key].items():
                sorted_players = sorted(players, key=lambda p: priority_order.get(p.get("player"), 10))
                
                player_counts = {}
                for p in sorted_players:
                    p_name = p.get("player", "Player")
                    player_counts[p_name] = player_counts.get(p_name, 0) + 1

                player_indices = {}
                final_players = []
                for p in sorted_players:
                    p_copy = dict(p)
                    base_name = p.get("player", "Player")
                    if player_counts[base_name] > 1:
                        idx = player_indices.get(base_name, 0) + 1
                        player_indices[base_name] = idx
                        p_copy["player"] = f"{base_name} #{idx}"
                    final_players.append(p_copy)

                sorted_episodes[ep_key][trans_name] = final_players

        payload = {
            "episodes": sorted_episodes,
            "total_episodes": max_episodes or len(sorted_episodes),
            "sources_found": list(sources_found)
        }

        if sorted_episodes:
            # Для неполных результатов используем короткий TTL кэша (5 минут), чтобы не блокировать дозагрузку
            try:
                exp_eps_val = int(expected_episodes) if expected_episodes is not None else 0
            except (TypeError, ValueError):
                exp_eps_val = 0
            is_partial = exp_eps_val > 2 and len(sorted_episodes) <= 1
            cache_ttl = 300 if is_partial else 14400
            db_ttl = 300 if is_partial else 86400

            with _stream_cache_lock:
                STREAM_CACHE[cache_key] = (payload, now + cache_ttl)
            # Сохранение в постоянный SQLite кэш
            conn = None
            try:
                from database import get_connection
                conn = get_connection()
                conn.execute(
                    "INSERT OR REPLACE INTO api_cache (url, data, expires_at) VALUES (?, ?, ?)",
                    (cache_key, json.dumps(payload), int(now + db_ttl))
                )
                conn.commit()
            except Exception as exc:
                logger.error("Error writing stream SQLite cache: %s", exc)
            finally:
                if conn is not None:
                    conn.close()

        return payload


video_aggregator = VideoAggregator()

