"""
Smart search service:
- Punctuation-insensitive normalization
- Keyboard layout fix (QWERTY -> ЙЦУКЕН) & RU<->LAT transliteration
- Common Russian/slang anime alias expansion
- Typo-tolerant fallback (stem/prefix relaxation + AniList fuzzy search -> Shikimori batch)
- Season-aware chronological ranking (Season 1 first, then Season 2, 3... when no season specified)
"""

from __future__ import annotations

import difflib
import logging
import re
from typing import Any, Dict, List, Optional, Sequence, Tuple

import requests

logger = logging.getLogger("shikimxapp.smart_search")

# Punctuation & decorative symbols stripped during normalization
_PUNCT_RE = re.compile(r"[^\w\s]+", re.UNICODE)
_MULTI_SPACE_RE = re.compile(r"\s+")

# Keyboard layout mapping (EN QWERTY -> RU ЙЦУКЕН) for accidental layout typos
_EN_TO_RU_LAYOUT = str.maketrans(
    "qwertyuiop[]asdfghjkl;'zxcvbnm,./`",
    "йцукенгшщзхъфывапролджэячсмитьбю.ё",
)

# Russian -> Latin phonetic transliteration
_RU_TO_LAT_MAP = {
    "а": "a", "б": "b", "в": "v", "г": "g", "д": "d", "е": "e", "ё": "e",
    "ж": "zh", "з": "z", "и": "i", "й": "y", "к": "k", "л": "l", "м": "m",
    "н": "n", "о": "o", "п": "p", "р": "r", "с": "s", "т": "t", "у": "u",
    "ф": "f", "х": "h", "ц": "ts", "ч": "ch", "ш": "sh", "щ": "sch",
    "ъ": "", "ы": "y", "ь": "", "э": "e", "ю": "yu", "я": "ya",
}

# Popular Russian/slang/abbreviated queries -> canonical search title
_COMMON_ALIASES: Dict[str, str] = {
    "ванпис": "One Piece",
    "ван пис": "One Piece",
    "нарута": "Naruto",
    "наруто": "Naruto",
    "блич": "Bleach",
    "аот": "Shingeki no Kyojin",
    "aot": "Shingeki no Kyojin",
    "атака титанов": "Shingeki no Kyojin",
    "атака на титанов": "Shingeki no Kyojin",
    "крд": "Kimetsu no Yaiba",
    "клинок рассекающий демонов": "Kimetsu no Yaiba",
    "жжк": "Jujutsu Kaisen",
    "jjk": "Jujutsu Kaisen",
    "магическая битва": "Jujutsu Kaisen",
    "соло левелинг": "Solo Leveling",
    "поднятие уровня в одиночку": "Solo Leveling",
    "ре зеро": "Re:Zero",
    "резеро": "Re:Zero",
    "re zero": "Re:Zero",
    "оверлорд": "Overlord",
    "повелитель": "Overlord",
    "тетрадь смерти": "Death Note",
    "стальной алхимик": "Fullmetal Alchemist",
    "человек бензопила": "Chainsaw Man",
    "бензопила": "Chainsaw Man",
    "мга": "Boku no Hero Academia",
    "моя геройская академия": "Boku no Hero Academia",
    "хантер х хантер": "Hunter x Hunter",
    "охотник х охотник": "Hunter x Hunter",
    "джоджо": "JoJo no Kimyou na Bouken",
    "жожо": "JoJo no Kimyou na Bouken",
    "сао": "Sword Art Online",
    "sao": "Sword Art Online",
    "токийский гуль": "Tokyo Ghoul",
    "токийские мстители": "Tokyo Revengers",
    "евангелион": "Neon Genesis Evangelion",
    "код гиас": "Code Geass",
    "код гиасс": "Code Geass",
    "врата штейна": "Steins;Gate",
    "фрирен": "Sousou no Frieren",
    "волейбол": "Haikyuu",
    "синяя тюрьма": "Blue Lock",
    "блю лок": "Blue Lock",
    "дандадан": "Dandadan",
    "дан да дан": "Dandadan",
    "звездное дитя": "Oshi no Ko",
    "оши но ко": "Oshi no Ko",
    "монолог фармацевта": "Kusuriya no Hitorigoto",
    "семья шпиона": "Spy x Family",
    "бродячие псы": "Bungou Stray Dogs",
    "черный клевер": "Black Clover",
    "хвост феи": "Fairy Tail",
    "драгон болл": "Dragon Ball",
    "драгонбол": "Dragon Ball",
    "ванпанчмен": "One Punch Man",
    "ван панч мен": "One Punch Man",
    "моб психо": "Mob Psycho 100",
    "доктор стоун": "Dr. Stone",
    "сага о винланде": "Vinland Saga",
    "герой щита": "Tate no Yuusha no Nariagari",
    "слизь": "Tensei shitara Slime Datta Ken",
    "реинкарнация безработного": "Mushoku Tensei",
    "безработный": "Mushoku Tensei",
    "коносуба": "Kono Subarashii Sekai ni Shukufuku wo",
    "класс превосходства": "Youkoso Jitsuryoku Shijou Shugi no Kyoushitsu e",
    "кагуя": "Kaguya-sama wa Kokurasetai",
    "хоримия": "Horimiya",
    "берсерк": "Berserk",
}

# Season / part detection patterns
_EXPLICIT_SEASON_NUM_PATTERNS = [
    re.compile(r"(?:сезон|season)\s*(\d{1,2})\b", re.IGNORECASE),
    re.compile(r"\b(\d{1,2})(?:st|nd|rd|th)?\s*(?:сезон|season)\b", re.IGNORECASE),
    re.compile(r"(?:часть|part|cour)\s*(\d{1,2})\b", re.IGNORECASE),
    re.compile(r"\b(\d{1,2})\s*(?:часть|part|cour)\b", re.IGNORECASE),
    re.compile(r"(?:^|\s)s(\d{1,2})\b", re.IGNORECASE),
]

_ROMAN_SEASON_RE = re.compile(r"(?:^|\s)(ii|iii|iv|v|vi|vii|viii)\b(?:\s|$)", re.IGNORECASE)
_ROMAN_TO_INT = {"ii": 2, "iii": 3, "iv": 4, "v": 5, "vi": 6, "vii": 7, "viii": 8}

_TRAILING_SEASON_DIGIT_RE = re.compile(r"\s([2-9]|1[0-2])$")
_FINAL_KEYWORDS_RE = re.compile(r"\b(финал|final|the final|последний|заключительный)\b", re.IGNORECASE)
_SPECIAL_QUERY_KEYWORDS_RE = re.compile(
    r"\b(фильм|movie|ova|ona|спецвыпуск|special|спэшл|ова|рекап|recap|клип|music|pv|cm|ураганные|shippuuden|shippuden)\b",
    re.IGNORECASE,
)

# Strip trailing season/part markers to get the "base" title for matching
_STRIP_SEASON_SUFFIX_RE = re.compile(
    r"(?:\s*[:\-–—]?\s*(?:(?:\d{1,2}(?:st|nd|rd|th)?\s*)?(?:сезон|season|часть|part|cour)(?:\s*\d{1,2})?|(?:ii|iii|iv|v|vi)|финал(?:ьный сезон)?|final(?:\s+season)?|the\s+final|продолжение|ova|ona|movie|фильм|спецвыпуск|special))+\s*$",
    re.IGNORECASE,
)

# Kind priority when user didn't ask for movie/ova/special
_KIND_PRIORITY = {
    "tv": 0,
    "ona": 1,
    "movie": 2,
    "ova": 3,
    "special": 4,
    "tv_special": 4,
    "pv": 5,
    "cm": 5,
    "music": 5,
    # Manga kinds
    "manga": 0,
    "manhwa": 1,
    "manhua": 1,
    "light_novel": 2,
    "novel": 2,
    "one_shot": 3,
    "doujin": 4,
}


def normalize_search_text(text: str) -> str:
    """Lowercase, replace ё->е, strip all punctuation/symbols, collapse whitespace."""
    if not text:
        return ""
    s = str(text).lower().replace("ё", "е")
    s = _PUNCT_RE.sub(" ", s)
    return _MULTI_SPACE_RE.sub(" ", s).strip()


def has_cyrillic(text: str) -> bool:
    return any("а" <= ch <= "я" or ch == "ё" for ch in text.lower())


def has_latin(text: str) -> bool:
    return any("a" <= ch <= "z" for ch in text.lower())


def ru_to_lat(text: str) -> str:
    return "".join(_RU_TO_LAT_MAP.get(ch, ch) for ch in text.lower())


def fix_keyboard_layout(text: str) -> Optional[str]:
    """If text is Latin-only and looks like Russian typed in EN layout, convert to RU."""
    raw = text.strip().lower()
    if not raw or has_cyrillic(raw) or not has_latin(raw):
        return None
    converted = raw.translate(_EN_TO_RU_LAYOUT)
    if converted == raw or not has_cyrillic(converted):
        return None
    return normalize_search_text(converted)


def detect_query_season_intent(query: str) -> Tuple[Optional[int], bool]:
    """
    Return (explicit_season_number_or_None, wants_special_or_movie_or_final).
    If both are (None, False), user searched a generic franchise title -> Season 1 should be first!
    """
    norm = normalize_search_text(query)
    if not norm:
        return None, False

    for pat in _EXPLICIT_SEASON_NUM_PATTERNS:
        m = pat.search(norm)
        if m:
            try:
                return int(m.group(1)), False
            except ValueError:
                pass

    m_rom = _ROMAN_SEASON_RE.search(norm)
    if m_rom:
        return _ROMAN_TO_INT.get(m_rom.group(1).lower()), False

    # Trailing standalone single digit (e.g. "атака титанов 3", "re zero 2"),
    # but NOT short numeric titles like "86" or "mob psycho 100"
    tokens = norm.split()
    if len(tokens) >= 2:
        m_trail = _TRAILING_SEASON_DIGIT_RE.search(norm)
        if m_trail:
            return int(m_trail.group(1)), False

    if _FINAL_KEYWORDS_RE.search(norm) or _SPECIAL_QUERY_KEYWORDS_RE.search(norm):
        return None, True

    return None, False


def extract_item_season_number(russian: str, name: str) -> int:
    """
    Extract season number from title. Returns 1 for Season 1 / unspecified main title,
    2, 3, 4... for sequels, 90 for Final season without number.
    """
    season_only_patterns = _EXPLICIT_SEASON_NUM_PATTERNS[:2] + [_EXPLICIT_SEASON_NUM_PATTERNS[4]]
    part_patterns = _EXPLICIT_SEASON_NUM_PATTERNS[2:4]

    for title in (russian or "", name or ""):
        norm = normalize_search_text(title)
        if not norm:
            continue
        for pat in season_only_patterns:
            m = pat.search(norm)
            if m:
                try:
                    num = int(m.group(1))
                    if 1 <= num <= 20:
                        return num
                except ValueError:
                    pass
        m_rom = _ROMAN_SEASON_RE.search(norm)
        if m_rom:
            val = _ROMAN_TO_INT.get(m_rom.group(1).lower())
            if val:
                return val

    # Check trailing digit before Part/Cour suffix (e.g. "Атака титанов 3. Часть 2" -> season 3)
    for title in (russian or "", name or ""):
        norm = normalize_search_text(title)
        norm_no_part = re.sub(r"\b(?:часть|part|cour)\s*\d{1,2}\b", "", norm, flags=re.IGNORECASE).strip()
        tokens = norm_no_part.split()
        if len(tokens) >= 2:
            m_trail = _TRAILING_SEASON_DIGIT_RE.search(norm_no_part)
            if m_trail:
                return int(m_trail.group(1))

    combined = f"{russian or ''} {name or ''}"
    if _FINAL_KEYWORDS_RE.search(combined):
        return 90

    for title in (russian or "", name or ""):
        norm = normalize_search_text(title)
        for pat in part_patterns:
            m = pat.search(norm)
            if m:
                try:
                    num = int(m.group(1))
                    if 1 <= num <= 20:
                        return num
                except ValueError:
                    pass

    return 1


def strip_season_suffix(text: str) -> str:
    norm = normalize_search_text(text)
    if not norm:
        return ""
    base = _STRIP_SEASON_SUFFIX_RE.sub("", norm).strip()
    base = _TRAILING_SEASON_DIGIT_RE.sub("", base).strip()
    return base or norm


def _best_token_fuzzy_score(q_tokens: List[str], t_tokens: List[str]) -> float:
    """Average best fuzzy match of each query token against target tokens (typo-tolerant)."""
    if not q_tokens or not t_tokens:
        return 0.0
    total = 0.0
    for qt in q_tokens:
        best = 0.0
        for tt in t_tokens:
            if tt == qt:
                best = 1.0
                break
            if tt.startswith(qt) or qt.startswith(tt):
                ratio = min(len(qt), len(tt)) / max(len(qt), len(tt))
                best = max(best, 0.85 + 0.12 * ratio)
            else:
                r = difflib.SequenceMatcher(None, qt, tt).ratio()
                if r > best:
                    best = r
        total += best
    return total / len(q_tokens)


def compute_text_relevance(query_variants: Sequence[str], item: Dict[str, Any]) -> float:
    """Compute [0.0 .. 1.0] relevance of an item against normalized query variants."""
    candidates: List[str] = []
    for raw in (item.get("russian"), item.get("name")):
        if raw:
            n = normalize_search_text(raw)
            if n:
                candidates.append(n)
                b = strip_season_suffix(n)
                if b and b != n:
                    candidates.append(b)
    for syn in (item.get("synonyms") or [])[:6]:
        n = normalize_search_text(syn)
        if n:
            candidates.append(n)
    franchise = normalize_search_text(item.get("franchise") or "")
    if franchise:
        candidates.append(franchise)

    if not candidates:
        return 0.0

    best = 0.0
    for q in query_variants:
        if not q:
            continue
        q_tokens = q.split()
        for cand in candidates:
            if cand == q:
                return 1.0
            if cand.startswith(q + " ") or cand.startswith(q):
                # Prefer closer-length prefix matches (e.g. "Наруто" > "Наруто: Ураганные хроники")
                len_bonus = min(len(q), len(cand)) / max(len(q), len(cand))
                score = 0.86 + 0.12 * len_bonus
                if score > best:
                    best = score
                continue
            if q in cand:
                len_bonus = len(q) / max(len(cand), 1)
                score = 0.78 + 0.12 * len_bonus
                if score > best:
                    best = score
                continue

            # Token-level fuzzy match (catches grammatical typos like "нарута", "титаноф", "смрети")
            c_tokens = cand.split()
            tok_score = _best_token_fuzzy_score(q_tokens, c_tokens)
            seq_score = difflib.SequenceMatcher(None, q, cand).ratio()
            combined = max(tok_score * 0.92, seq_score * 0.95)
            if combined > best:
                best = combined

    return min(1.0, best)


def _looks_like_wrong_ru_layout(text: str) -> bool:
    """Detect Latin text that is almost certainly Russian typed on an EN keyboard (e.g. 'fnfrf nbnfyjd', 'yfhenj')."""
    tokens = [t for t in normalize_search_text(text).split() if len(t) >= 3]
    if not tokens:
        return False
    vowels = set("aeiouy")
    suspicious = 0
    for tok in tokens:
        v_count = sum(1 for ch in tok if ch in vowels)
        # Normal English/Romaji words have >= 25% vowels; EN-layout Russian often has 0-1 vowels (f,n,r,k,b,j,d,h...)
        if v_count == 0 or (len(tok) >= 5 and v_count / len(tok) < 0.18):
            suspicious += 1
    return suspicious >= max(1, (len(tokens) + 1) // 2)


def _match_alias(text: str) -> Optional[str]:
    if not text:
        return None
    if text in _COMMON_ALIASES:
        return _COMMON_ALIASES[text]
    best_alias_key = None
    best_alias_ratio = 0.0
    for ak in _COMMON_ALIASES:
        if abs(len(ak) - len(text)) > 4:
            continue
        r = difflib.SequenceMatcher(None, text, ak).ratio()
        if r > best_alias_ratio:
            best_alias_ratio = r
            best_alias_key = ak
    if best_alias_key and best_alias_ratio >= 0.78:
        return _COMMON_ALIASES[best_alias_key]
    return None


def build_query_variants(raw_query: str) -> List[str]:
    """
    Build ordered list of normalized query variants to try against Shikimori / scoring:
    1. If query looks like Russian typed in EN layout (e.g. 'fnfrf nbnfyjd'), put RU layout + alias FIRST
    2. Cleaned punctuation-free query
    3. Curated alias (exact or fuzzy match against _COMMON_ALIASES)
    4. Stemmed/relaxed query (trimmed word endings for Russian typos)
    5. Transliterated RU -> LAT variant
    """
    norm = normalize_search_text(raw_query)
    if not norm:
        return []

    variants: List[str] = []

    def _add(v: Optional[str]) -> None:
        if v:
            vn = normalize_search_text(v)
            if vn and vn not in variants:
                variants.append(vn)

    layout_fixed = fix_keyboard_layout(raw_query)
    wrong_layout = bool(layout_fixed and _looks_like_wrong_ru_layout(raw_query))

    if wrong_layout and layout_fixed:
        layout_alias = _match_alias(layout_fixed)
        if layout_alias:
            _add(layout_alias)
        _add(layout_fixed)

    # Exact or fuzzy alias hit on normalized query
    norm_alias = _match_alias(norm)
    if norm_alias and wrong_layout:
        _add(norm_alias)

    _add(norm)

    if norm_alias:
        _add(norm_alias)

    if layout_fixed and not wrong_layout:
        layout_alias = _match_alias(layout_fixed)
        if layout_alias:
            _add(layout_alias)
        _add(layout_fixed)

    # Stemmed/prefix-relaxed tokens (helps Shikimori find "нарута" -> "нарут", "атака титаноф" -> "атак титан")
    base_for_stem = layout_fixed if (wrong_layout and layout_fixed) else norm
    tokens = base_for_stem.split()
    stemmed = [t[:-1] if len(t) >= 5 else t for t in tokens]
    stemmed_str = " ".join(stemmed)
    if stemmed_str != base_for_stem and len(stemmed_str) >= 3:
        _add(stemmed_str)

    if len(tokens) >= 2:
        long_tokens = sorted(tokens, key=len, reverse=True)
        if len(long_tokens[0]) >= 5:
            _add(long_tokens[0][:-1])

    # RU -> LAT transliteration
    if has_cyrillic(norm):
        lat = ru_to_lat(norm)
        if lat and lat != norm:
            _add(lat)

    return variants


def fetch_anilist_search_items(search_term: str, media_type: str = "ANIME", limit: int = 10) -> List[Dict[str, Any]]:
    """
    Query AniList GraphQL fuzzy search and return ready-to-render items (with MAL/Shikimori IDs).
    Works both for typo recovery and as a fast fallback when Shikimori API is slow or unavailable.
    """
    if not search_term or len(search_term) < 2:
        return []
    query = """
    query ($search: String, $type: MediaType, $perPage: Int) {
      Page(page: 1, perPage: $perPage) {
        media(search: $search, type: $type, sort: [SEARCH_MATCH, POPULARITY_DESC]) {
          idMal
          format
          status
          averageScore
          seasonYear
          startDate { year month day }
          title { romaji english }
          synonyms
          genres
          coverImage { large medium }
        }
      }
    }
    """
    try:
        resp = requests.post(
            "https://graphql.anilist.co",
            json={"query": query, "variables": {"search": search_term, "type": media_type, "perPage": limit}},
            headers={"User-Agent": "ShikiMXApp/1.0", "Accept": "application/json"},
            timeout=2.2,
        )
        if resp.status_code != 200:
            return []
        media = (((resp.json() or {}).get("data") or {}).get("Page") or {}).get("media") or []
        ctype = "manga" if media_type == "MANGA" else "anime"
        items: List[Dict[str, Any]] = []
        seen: set[int] = set()
        for m in media:
            mid = m.get("idMal")
            if not isinstance(mid, int) or mid <= 0 or mid in seen:
                continue
            seen.add(mid)
            t = m.get("title") or {}
            romaji = t.get("romaji") or t.get("english") or ""
            english = t.get("english") or romaji
            sd = m.get("startDate") or {}
            year_val = sd.get("year") or m.get("seasonYear")
            aired_tuple = (
                int(year_val) if year_val else 9999,
                int(sd.get("month")) if sd.get("month") else 12,
                int(sd.get("day")) if sd.get("day") else 31,
            )
            score_raw = m.get("averageScore")
            score_val = round(float(score_raw) / 10.0, 2) if isinstance(score_raw, (int, float)) and score_raw > 0 else None
            cover = (m.get("coverImage") or {}).get("large") or (m.get("coverImage") or {}).get("medium") or ""
            items.append({
                "id": mid,
                "content_type": ctype,
                "name": romaji,
                "russian": english or romaji,
                "kind": str(m.get("format") or "").upper(),
                "score": score_val,
                "year": str(year_val or ""),
                "status": str(m.get("status") or "").lower(),
                "genres": list(m.get("genres") or []),
                "image": cover,
                "url": f"https://shikimori.io/{ctype}s/{mid}",
                "synonyms": list(m.get("synonyms") or []),
                "franchise": "",
                "_aired_tuple": aired_tuple,
            })
        return items
    except Exception as exc:
        logger.debug("AniList fuzzy search failed for %r: %s", search_term, exc)
        return []


def fetch_anilist_mal_ids(search_term: str, media_type: str = "ANIME", limit: int = 8) -> List[int]:
    """Query AniList GraphQL fuzzy search to recover MAL/Shikimori IDs."""
    return [int(it["id"]) for it in fetch_anilist_search_items(search_term, media_type=media_type, limit=limit)]


def _aired_sort_key(item: Dict[str, Any]) -> Tuple[int, int, int]:
    """Return (year, month, day) tuple for chronological ordering; unknown dates sort last."""
    aired = item.get("_aired_tuple")
    if isinstance(aired, tuple) and len(aired) == 3:
        return aired
    try:
        y = int(str(item.get("year") or "9999")[:4])
    except ValueError:
        y = 9999
    return (y, 12, 31)


def _float_score(item: Dict[str, Any]) -> float:
    try:
        return float(item.get("score") or 0.0)
    except (TypeError, ValueError):
        return 0.0


def rank_search_results(
    items: List[Dict[str, Any]],
    raw_query: str,
    query_variants: Optional[Sequence[str]] = None,
) -> List[Dict[str, Any]]:
    """
    Sort search results so that:
    - Best text matches (punctuation-free, typo-tolerant) come first.
    - When user did NOT specify a season/movie/OVA:
      * Main TV Season 1 comes FIRST, followed by Season 2, Season 3... in chronological order,
      * Movies / OVAs / Specials / PV / CM / Music sort below main seasons.
    - When user DID specify a season (e.g. "атака титанов 3"):
      * Exact matching season comes first.
    """
    if not items:
        return []

    variants = list(query_variants) if query_variants else build_query_variants(raw_query)
    explicit_season, wants_special = detect_query_season_intent(raw_query)

    scored: List[Tuple[Tuple[Any, ...], Dict[str, Any]]] = []

    for item in items:
        rel = compute_text_relevance(variants, item)
        kind = str(item.get("kind") or "").lower()
        kind_prio = _KIND_PRIORITY.get(kind, 4)
        season_num = extract_item_season_number(item.get("russian", ""), item.get("name", ""))
        aired = _aired_sort_key(item)
        score = _float_score(item)

        # Relevance bucket: group strong matches together so Season 1 beats Season 2/Final
        # even if Season 2 has slightly higher Shikimori score or longer title
        if rel >= 0.84:
            rel_bucket = 0
        elif rel >= 0.68:
            rel_bucket = 1
        elif rel >= 0.50:
            rel_bucket = 2
        else:
            rel_bucket = 3

        if explicit_season is not None:
            # User explicitly asked for a specific season (e.g. "наруто 2", "атака титанов 3")
            season_match_penalty = 0 if season_num == explicit_season else 1
            sort_key = (
                season_match_penalty,
                rel_bucket,
                -round(rel, 3),
                kind_prio,
                aired,
                -score,
            )
        elif wants_special:
            # User asked for movie / OVA / final / specific arc
            sort_key = (
                rel_bucket,
                -round(rel, 3),
                aired,
                -score,
            )
        else:
            # Generic franchise query -> 1st season TV first, then 2nd, 3rd... by order & air date!
            is_low_noise = 1 if kind in ("pv", "cm", "music", "special", "tv_special") else 0
            # Separate main series (tv/ona/manga) from movies/ovas/specials
            main_series_tier = 0 if kind in ("tv", "manga", "manhwa", "manhua") else (
                1 if kind in ("ona", "light_novel", "novel") else (
                    2 if kind == "movie" else (3 if kind == "ova" else 4)
                )
            )
            sort_key = (
                is_low_noise,
                rel_bucket,
                main_series_tier,
                season_num,
                aired,
                -round(rel, 2),
                -score,
            )

        scored.append((sort_key, item))

    scored.sort(key=lambda pair: pair[0])
    return [pair[1] for pair in scored]
