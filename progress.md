# Прогресс исправлений по аудиту (05.12.2026)

Источник: отчёт аудита (P1/P2/P3). Каждая часть = отдельный коммит в `dev`.
Откат к любой части: `git log --oneline` → `git reset --hard <hash>` (или `git revert <hash>`).

Базовая точка (до правок): `95368e7` — `chore: базовая точка перед исправлениями аудита (WIP)`

## Как продолжить, если работа прервалась
1. `git log --oneline -15` — посмотреть, какие части уже закоммичены.
2. Найти первую часть ниже со статусом не `✅`, продолжить с неё.
3. Проверка после каждой части: `npm --prefix frontend run typecheck` (+ `run build` в конце).
4. Серверы: `.\.venv\Scripts\python.exe run.py` (:5000) и `npm --prefix frontend run dev` (:5173).

## План

| # | Часть | Пункты аудита | Статус | Коммит |
|---|---|---|:-:|---|
| 1 | P1: вход и ссылки на Shikimori | `/login` → `/api/auth/login`; двойной домен в `shikimori_url` (manga.py, anime.py) | ✅ | см. git log «fix(P1)» |
| 2 | Роутинг: страница 404 | `/qwerty` и `/#qwerty` молча показывают главную | ✅ | см. git log «feat(routing)» |
| 3 | Локализация и микрокопия | сырые enum (`ONE_SHOT`, `ongoing`…), «1 ответов», «Онгоинг ongoing», «Топ 100» vs «Топ-100 лучших», `&nbsp;` в рецензиях | ✅ | см. git log «fix(i18n)» |
| 4 | Поиск | пустое состояние «Ничего не найдено», две кнопки «×» | ✅ | см. git log «fix(search)» |
| 5 | Вёрстка | модалка аниме @1024px, бейдж «Shikimo», календарь: наложение бейджей и `★ 0.0` | ✅ | см. git log «fix(layout)» |
| 6 | Картинки | `src=""` на #clubs, пустые постеры → заглушки | ✅ | см. git log «fix(images)» |
| 7 | Доступность | heading-order на главной, логотип `<a>`, шрифт 11px → 12px, тач-таргеты, счётчики `0` у гостя | ✅ | см. git log «fix(a11y)» |
| 8 | Прочее | «Настройки» на десктопе, двойной запрос форума, устаревший шаг темы в targets.json | ✅ | см. git log «fix(ui)» |
| 9 | Проверка | typecheck + build + повторный аудит | ✅ | см. git log «chore(audit)» |

Светлая тема — отложена (решение пользователя).

## Журнал
- 19:51 — базовый коммит `95368e7`, создан план.
- Часть 1: ссылки входа → `/api/auth/login`, прокси Vite для `/login|/logout|/auth/callback`, хелпер `shiki_url()` в `services/formatters.py` (используется в routes/anime.py, routes/manga.py).
- Заметка: `tests/test_audit_fixes.py::test_rate_delete_and_manga_payload_without_episodes` падал ещё ДО правок (на базовом коммите) — не регрессия.
- Часть 2: добавлен `NotFoundView.tsx`, проверка неизвестного пути и hash в `App.tsx`, SPA 404 со статусом 404 в `errors.py`. Typecheck + pytest ok.
- Часть 3: добавлен `utils/formatters.ts` (`pluralize`, `formatKind`, `formatStatus`, `decodeHtmlEntities`), применено в `AnimeCard`, `NewsAndTopicsRow`, `CritiquesView`, `CalendarView`, `Top100View`, `MangaView`, `SearchBar`, `MangaModal`, `AnimeInfoDetails`. Typecheck ok.
- Часть 4: добавлено пустое состояние «Ничего не найдено» в десктопном `SearchBar.tsx`, обрезка длинных строк в сообщении, скрыта нативная кнопка `×` у `input[type="search"]` в `index.css`. Typecheck ok.
- Часть 5: брейкпоинт модалки сдвинут с 1024px на 900px (компактный сайдбар 270px на 901..1120px), бейдж рейтинга на постере не обрезается; в календаре бейдж времени перенесён в нижний левый угол постера `AnimeCard`, скрыт рейтинг `0.0` (`Number(score) > 0`). Typecheck ok.
- Часть 6: создан `SafeImage.tsx` (защита от `src=""` и аккуратный fallback с иконкой при ошибке загрузки), внедрён в `AnimeCard`, `MangaView`, `RanobeView`, `SearchBar`; `ClubsView` дополнительно триммит `club.logo`. Typecheck ok.
- Часть 7: исправлена иерархия заголовков (`h3` → `h2` в `CatalogFilterBar`, `ContinueWatchingBanner`, `OngoingSection`), логотип `Shiki MX` стал `<a href="/">`, скрыты нулевые счётчики у гостя в `RatesView`, поднят шрифт 11px → 12px и увеличены тач-таргеты до ≥44px («Войти», кнопки баннера, «Загрузить ещё», `.modal-close-floating`). Typecheck ok.
- Часть 8: добавлена кнопка «Настройки» на десктопе для гостя в `UserMenu.tsx`, убран `net::ERR_ABORTED` на форуме в `ForumView.tsx`, удалён устаревший шаг `theme-light` из `.agents/skills/site-audit/targets.json`. Typecheck ok.
- Часть 9: production-сборка `vite build` успешна; повторный аудит 34/34 состояний выявил P1 `label-content-name-mismatch` в `SettingsModal.tsx` (исправлено удалением конфликтующего `aria-label`) + добиты 10–11px в `OngoingSection.tsx` и `minHeight: 44` у логотипа. Контрольный прогон: **P1 = 0, P2 = 0**.
- Доп. фича: реальные внешние оценки MAL, Кинопоиск и World-Art (`services/external_scores.py`, `GET /api/anime/<id>/external_scores`, кэш 24ч в RAM + SQLite, асинхронный вывод в бейджах `AnimeModal.tsx`). Проверено вживую на `/api/anime/16498/external_scores`: 1-й запрос 1.50s (`mal: 8.58, kp: 8.73`), из кэша 5.1ms.
