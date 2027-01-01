import sqlite3
import os
import json
import time
import logging
import threading
from typing import Optional, Dict, Any, Union
from datetime import datetime, timezone

try:
    from flask import has_request_context, g
except ImportError:
    has_request_context = lambda: False
    g = None

logger = logging.getLogger("shikimxapp.database")

DB_PATH = os.getenv("DB_PATH") or os.path.join(
    os.path.dirname(os.path.abspath(__file__)), "app.db"
)


class _ConnectionProxy:
    """
    Proxy around sqlite3.Connection to allow safe connection reuse across a single Flask request.
    Calling conn.close() is a no-op within a request context, leaving actual closing to teardown_appcontext.
    """
    __slots__ = ("_conn",)

    def __init__(self, conn: sqlite3.Connection):
        self._conn = conn

    def close(self):
        # No-op in request context; connection is closed by teardown handler
        pass

    def __getattr__(self, name: str):
        return getattr(self._conn, name)

    def __enter__(self):
        return self._conn.__enter__()

    def __exit__(self, exc_type, exc_val, exc_tb):
        return self._conn.__exit__(exc_type, exc_val, exc_tb)


# Optional remote Turso (libSQL) DB. Used only when both vars are set (e.g. on Vercel);
# otherwise the app keeps using the local SQLite file exactly as before.
TURSO_URL = os.getenv("TURSO_DATABASE_URL")
TURSO_TOKEN = os.getenv("TURSO_AUTH_TOKEN")
USE_TURSO = bool(TURSO_URL and TURSO_TOKEN)


class _LibsqlRow(tuple):
    """sqlite3.Row-like row: access by index or column name, keys(), dict(row)."""

    def __new__(cls, values, columns):
        obj = super().__new__(cls, values)
        obj._columns = columns
        return obj

    def keys(self):
        return list(self._columns)

    def __getitem__(self, key):
        if isinstance(key, str):
            try:
                return tuple.__getitem__(self, self._columns.index(key))
            except ValueError:
                raise IndexError("No item with that key")
        return tuple.__getitem__(self, key)


class _LibsqlCursor:
    def __init__(self, cur):
        self._cur = cur

    def _cols(self):
        desc = getattr(self._cur, "description", None) or []
        return [d[0] for d in desc]

    def _wrap(self, row):
        return None if row is None else _LibsqlRow(row, self._cols())

    def fetchone(self):
        return self._wrap(self._cur.fetchone())

    def fetchall(self):
        cols = self._cols()
        return [_LibsqlRow(r, cols) for r in self._cur.fetchall()]

    def fetchmany(self, size=None):
        cols = self._cols()
        rows = self._cur.fetchmany(size) if size else self._cur.fetchmany()
        return [_LibsqlRow(r, cols) for r in rows]

    def __iter__(self):
        return iter(self.fetchall())

    def __getattr__(self, name):
        return getattr(self._cur, name)


class _LibsqlConnection:
    """sqlite3.Connection-compatible wrapper around libsql with auto-reconnect.

    Turso closes idle Hrana streams (e.g. while we wait on slow external APIs),
    so a statement hitting a dead stream is retried once on a fresh connection.
    """

    def __init__(self):
        self._conn = self._open()

    @staticmethod
    def _open():
        import libsql  # installed only on Linux (see requirements.txt)

        conn = libsql.connect(TURSO_URL, auth_token=TURSO_TOKEN)
        try:
            conn.execute("PRAGMA foreign_keys = ON;")
        except Exception:
            pass
        return conn

    @staticmethod
    def _is_stream_error(exc: Exception) -> bool:
        msg = str(exc).lower()
        return "stream" in msg or "hrana" in msg

    def _call(self, name, *args):
        try:
            return getattr(self._conn, name)(*args)
        except Exception as exc:
            if getattr(self, "_migrating", False) or not self._is_stream_error(exc):
                raise
            logger.warning("Turso stream error (%s); reconnecting and retrying once", exc)
            try:
                self._conn.close()
            except Exception:
                pass
            self._conn = self._open()
            return getattr(self._conn, name)(*args)

    def execute(self, sql, params=()):
        return _LibsqlCursor(self._call("execute", sql, tuple(params)))

    def executemany(self, sql, seq):
        return _LibsqlCursor(self._call("executemany", sql, seq))

    def executescript(self, sql):
        if hasattr(self._conn, "executescript"):
            return self._call("executescript", sql)
        for stmt in (s.strip() for s in sql.split(";")):
            if stmt:
                self.execute(stmt)
        self.commit()

    def cursor(self):
        return _LibsqlCursor(self._conn.cursor())

    def commit(self):
        return self._conn.commit()

    def rollback(self):
        return self._conn.rollback()

    def close(self):
        try:
            self._conn.close()
        except Exception:
            pass

    def __enter__(self):
        return self

    def __exit__(self, exc_type, exc_val, exc_tb):
        if exc_type is None:
            self.commit()
        else:
            try:
                self.rollback()
            except Exception:
                pass
        return False

    def __getattr__(self, name):
        return getattr(self._conn, name)


def _create_turso_connection():
    return _LibsqlConnection()


def _create_raw_connection() -> sqlite3.Connection:
    """Create a new raw database connection with row factory and high performance PRAGMAs."""
    if USE_TURSO:
        return _create_turso_connection()
    db_dir = os.path.dirname(os.path.abspath(DB_PATH))
    if db_dir:
        os.makedirs(db_dir, exist_ok=True)
    conn = sqlite3.connect(DB_PATH, timeout=20.0)
    conn.row_factory = sqlite3.Row
    conn.execute("PRAGMA synchronous = NORMAL;")
    conn.execute("PRAGMA cache_size = -64000;")  # 64 MB RAM cache
    conn.execute("PRAGMA temp_store = MEMORY;")
    conn.execute("PRAGMA foreign_keys = ON;")
    return conn


def get_connection():
    """
    Get a database connection.
    If inside a Flask request context, reuses the request-scoped connection stored in `g._db_conn`.
    Otherwise, returns a dedicated raw connection.
    """
    if has_request_context() and g is not None:
        if not hasattr(g, "_db_conn") or g._db_conn is None:
            g._db_conn = _create_raw_connection()
        return _ConnectionProxy(g._db_conn)
    return _create_raw_connection()


def close_request_db(exception: Optional[BaseException] = None):
    """Teardown handler to close request-scoped database connection."""
    if has_request_context() and g is not None:
        conn = getattr(g, "_db_conn", None)
        if conn is not None:
            try:
                conn.close()
            except Exception as exc:
                logger.debug("Error closing request DB connection: %s", exc)
            finally:
                g._db_conn = None


def cleanup_expired_cache() -> int:
    """Delete expired records from api_cache using the indexed expires_at field."""
    try:
        conn = _create_raw_connection()
        try:
            now = time.time()
            res = conn.execute("DELETE FROM api_cache WHERE expires_at < ?", (now,))
            conn.commit()
            count = res.rowcount
            if count > 0:
                logger.info("Cleaned up %d expired api_cache entries", count)
            return count
        finally:
            conn.close()
    except Exception as exc:
        logger.error("Error during expired api_cache cleanup: %s", exc)
        return 0


MAX_CACHE_ENTRIES = 5000


def prune_api_cache_if_needed(max_entries: int = MAX_CACHE_ENTRIES) -> int:
    """Ensure api_cache does not grow unbounded by pruning expired or oldest entries."""
    try:
        conn = _create_raw_connection()
        try:
            now = time.time()
            # 1. First remove expired entries
            res = conn.execute("DELETE FROM api_cache WHERE expires_at < ?", (now,))
            removed = res.rowcount

            # 2. If still exceeding max_entries, remove oldest by expires_at / FIFO
            cur = conn.execute("SELECT count(*) FROM api_cache")
            total = cur.fetchone()[0]
            if total > max_entries:
                overflow = total - max_entries
                res2 = conn.execute(
                    "DELETE FROM api_cache WHERE url IN (SELECT url FROM api_cache ORDER BY expires_at ASC LIMIT ?)",
                    (overflow,)
                )
                removed += res2.rowcount
            conn.commit()
            return removed
        finally:
            conn.close()
    except Exception as exc:
        logger.error("Error during api_cache pruning: %s", exc)
        return 0


_MAINTENANCE_INTERVAL_SEC = 6 * 3600  # 6 hours
_maintenance_lock = threading.Lock()
_last_maintenance_ts = time.time()


def run_periodic_db_maintenance() -> Dict[str, int]:
    """Prune expired/overflow api_cache rows and expired Bearer api_tokens."""
    cache_removed = prune_api_cache_if_needed()
    tokens_removed = 0
    try:
        conn = _create_raw_connection()
        try:
            res = conn.execute("DELETE FROM api_tokens WHERE expires_at < ?", (time.time(),))
            conn.commit()
            tokens_removed = res.rowcount or 0
        finally:
            conn.close()
    except Exception as exc:
        logger.debug("Periodic api_tokens cleanup skipped: %s", exc)
    if cache_removed or tokens_removed:
        logger.info(
            "Periodic DB maintenance finished: cache_removed=%d tokens_removed=%d",
            cache_removed,
            tokens_removed,
        )
    return {"cache_removed": cache_removed, "tokens_removed": tokens_removed}


def maybe_schedule_db_maintenance() -> None:
    """Non-blocking background DB cleanup triggered at most once every 6 hours."""
    global _last_maintenance_ts
    now = time.time()
    if now - _last_maintenance_ts < _MAINTENANCE_INTERVAL_SEC:
        return
    if not _maintenance_lock.acquire(blocking=False):
        return
    try:
        if now - _last_maintenance_ts < _MAINTENANCE_INTERVAL_SEC:
            return
        _last_maintenance_ts = now
        threading.Thread(
            target=run_periodic_db_maintenance,
            name="db-maintenance",
            daemon=True,
        ).start()
    finally:
        _maintenance_lock.release()


# Database Schema Migrations
MIGRATIONS = [
    (1, "initial_schema", """
        CREATE TABLE IF NOT EXISTS users (
            id INTEGER PRIMARY KEY AUTOINCREMENT,
            shikimori_id INTEGER UNIQUE,
            google_id TEXT UNIQUE,
            email TEXT,
            name TEXT,
            avatar TEXT,
            access_token TEXT,
            created_at TIMESTAMP DEFAULT CURRENT_TIMESTAMP,
            updated_at TIMESTAMP DEFAULT CURRENT_TIMESTAMP
        );

        CREATE TABLE IF NOT EXISTS user_settings (
            id INTEGER PRIMARY KEY AUTOINCREMENT,
            user_id INTEGER NOT NULL,
            key TEXT NOT NULL,
            value TEXT NOT NULL,
            updated_at TIMESTAMP DEFAULT CURRENT_TIMESTAMP,
            FOREIGN KEY (user_id) REFERENCES users(id) ON DELETE CASCADE,
            UNIQUE(user_id, key)
        );

        CREATE INDEX IF NOT EXISTS idx_user_settings_user_id ON user_settings(user_id);
        CREATE INDEX IF NOT EXISTS idx_user_settings_user_id_key ON user_settings(user_id, key);
        CREATE INDEX IF NOT EXISTS idx_users_shikimori_id ON users(shikimori_id);
        CREATE INDEX IF NOT EXISTS idx_users_google_id ON users(google_id);

        CREATE TABLE IF NOT EXISTS api_cache (
            url TEXT PRIMARY KEY,
            data TEXT NOT NULL,
            expires_at REAL NOT NULL
        );
        CREATE INDEX IF NOT EXISTS idx_api_cache_expires ON api_cache(expires_at);
    """),
    (2, "add_schema_indexes", """
        CREATE INDEX IF NOT EXISTS idx_users_email ON users(email);
    """),
    (3, "add_local_google_account_tables", """
        CREATE TABLE IF NOT EXISTS local_user_rates (
            id INTEGER PRIMARY KEY AUTOINCREMENT,
            user_id INTEGER NOT NULL,
            target_id INTEGER NOT NULL,
            target_type TEXT NOT NULL,
            status TEXT NOT NULL DEFAULT 'planned',
            score INTEGER NOT NULL DEFAULT 0,
            episodes INTEGER NOT NULL DEFAULT 0,
            chapters INTEGER NOT NULL DEFAULT 0,
            volumes INTEGER NOT NULL DEFAULT 0,
            rewatches INTEGER NOT NULL DEFAULT 0,
            text TEXT NOT NULL DEFAULT '',
            created_at TEXT NOT NULL,
            updated_at TEXT NOT NULL,
            FOREIGN KEY (user_id) REFERENCES users(id) ON DELETE CASCADE,
            UNIQUE(user_id, target_id, target_type)
        );
        CREATE INDEX IF NOT EXISTS idx_local_rates_user ON local_user_rates(user_id, target_type);

        CREATE TABLE IF NOT EXISTS local_user_favourites (
            id INTEGER PRIMARY KEY AUTOINCREMENT,
            user_id INTEGER NOT NULL,
            target_id INTEGER NOT NULL,
            target_type TEXT NOT NULL,
            name TEXT NOT NULL DEFAULT '',
            russian TEXT NOT NULL DEFAULT '',
            image TEXT NOT NULL DEFAULT '',
            url TEXT NOT NULL DEFAULT '',
            created_at TEXT NOT NULL,
            FOREIGN KEY (user_id) REFERENCES users(id) ON DELETE CASCADE,
            UNIQUE(user_id, target_id, target_type)
        );
        CREATE INDEX IF NOT EXISTS idx_local_favs_user ON local_user_favourites(user_id, target_type);

        CREATE TABLE IF NOT EXISTS local_user_history (
            id INTEGER PRIMARY KEY AUTOINCREMENT,
            user_id INTEGER NOT NULL,
            target_id INTEGER NOT NULL,
            target_type TEXT NOT NULL,
            description TEXT NOT NULL,
            created_at TEXT NOT NULL,
            FOREIGN KEY (user_id) REFERENCES users(id) ON DELETE CASCADE
        );
        CREATE INDEX IF NOT EXISTS idx_local_history_user ON local_user_history(user_id, created_at DESC);
    """),
    (4, "fcm_web_push_tables", """
        CREATE TABLE IF NOT EXISTS fcm_tokens (
            id INTEGER PRIMARY KEY AUTOINCREMENT,
            user_id INTEGER NOT NULL,
            token TEXT NOT NULL UNIQUE,
            user_agent TEXT NOT NULL DEFAULT '',
            created_at TEXT NOT NULL,
            updated_at TEXT NOT NULL,
            FOREIGN KEY (user_id) REFERENCES users(id) ON DELETE CASCADE
        );
        CREATE INDEX IF NOT EXISTS idx_fcm_tokens_user ON fcm_tokens(user_id);

        CREATE TABLE IF NOT EXISTS push_notified_episodes (
            user_id INTEGER NOT NULL,
            anime_id INTEGER NOT NULL,
            episode INTEGER NOT NULL,
            notified_at TEXT NOT NULL,
            PRIMARY KEY (user_id, anime_id, episode),
            FOREIGN KEY (user_id) REFERENCES users(id) ON DELETE CASCADE
        );
    """),
    (5, "google_workspace_integrations", """
        CREATE TABLE IF NOT EXISTS google_integrations (
            user_id INTEGER PRIMARY KEY,
            access_token TEXT NOT NULL DEFAULT '',
            refresh_token TEXT NOT NULL DEFAULT '',
            expires_at REAL NOT NULL DEFAULT 0,
            scopes TEXT NOT NULL DEFAULT '',
            last_drive_backup_at TEXT NOT NULL DEFAULT '',
            updated_at TEXT NOT NULL,
            FOREIGN KEY (user_id) REFERENCES users(id) ON DELETE CASCADE
        );
    """),
    (6, "mobile_desktop_api_tokens", """
        CREATE TABLE IF NOT EXISTS api_tokens (
            id INTEGER PRIMARY KEY AUTOINCREMENT,
            user_id INTEGER NOT NULL,
            token_hash TEXT NOT NULL UNIQUE,
            auth_provider TEXT NOT NULL DEFAULT 'google',
            device_name TEXT NOT NULL DEFAULT '',
            created_at TEXT NOT NULL,
            last_used_at TEXT NOT NULL,
            expires_at REAL NOT NULL,
            FOREIGN KEY (user_id) REFERENCES users(id) ON DELETE CASCADE
        );
        CREATE INDEX IF NOT EXISTS idx_api_tokens_user ON api_tokens(user_id);
        CREATE INDEX IF NOT EXISTS idx_api_tokens_hash ON api_tokens(token_hash);
    """),
    (7, "shikimori_persistent_tokens", """
        ALTER TABLE users ADD COLUMN refresh_token TEXT;
        ALTER TABLE users ADD COLUMN token_expires_at REAL;
    """),
    (8, "anime_ru_titles_cache", """
        CREATE TABLE IF NOT EXISTS anime_ru_titles (
            mal_id INTEGER PRIMARY KEY,
            russian TEXT NOT NULL,
            name TEXT NOT NULL DEFAULT '',
            source TEXT NOT NULL DEFAULT 'shikimori',
            updated_at REAL NOT NULL
        );
    """),
    (9, "external_provider_accounts", """
        ALTER TABLE users ADD COLUMN anilist_id INTEGER;
        ALTER TABLE users ADD COLUMN mal_id INTEGER;
        CREATE UNIQUE INDEX IF NOT EXISTS idx_users_anilist_id ON users(anilist_id) WHERE anilist_id IS NOT NULL;
        CREATE UNIQUE INDEX IF NOT EXISTS idx_users_mal_id ON users(mal_id) WHERE mal_id IS NOT NULL;
    """),
    (10, "remove_duplicate_unique_indexes", """
        DROP INDEX IF EXISTS idx_users_shikimori_id;
        DROP INDEX IF EXISTS idx_users_google_id;
        DROP INDEX IF EXISTS idx_user_settings_user_id_key;
        DROP INDEX IF EXISTS idx_api_tokens_hash;
    """),
]


def _migration_statements(sql):
    # executescript commits pending work before running the script.
    statement = ""
    for line in sql.splitlines(keepends=True):
        statement += line
        if sqlite3.complete_statement(statement):
            yield statement.strip()
            statement = ""
    if statement.strip():
        raise ValueError("Незавершённая команда миграции")


def run_migrations(conn: sqlite3.Connection):
    """Run incremental database migrations."""
    conn.execute("""
        CREATE TABLE IF NOT EXISTS schema_migrations (
            version INTEGER PRIMARY KEY,
            name TEXT NOT NULL,
            applied_at TIMESTAMP DEFAULT CURRENT_TIMESTAMP
        );
    """)
    conn.commit()

    applied = {row[0] for row in conn.execute("SELECT version FROM schema_migrations").fetchall()}
    for version, name, sql in MIGRATIONS:
        if version in applied:
            continue
        # A reconnect inside a transaction would lose the lock and atomicity.
        remote = isinstance(conn, _LibsqlConnection)
        if remote:
            conn._migrating = True
        try:
            conn.execute("BEGIN IMMEDIATE")
            try:
                # Another worker may have finished while we waited for the write lock.
                if not conn.execute("SELECT 1 FROM schema_migrations WHERE version = ?", (version,)).fetchone():
                    logger.info("Applying database migration %d: %s", version, name)
                    for stmt in _migration_statements(sql):
                        if version in (7, 9) and stmt.startswith("ALTER TABLE users ADD COLUMN "):
                            # Recover partial upgrades made by the old executescript runner.
                            columns = {row[1] for row in conn.execute("PRAGMA table_info(users)").fetchall()}
                            if stmt.split()[5] in columns:
                                continue
                        conn.execute(stmt)
                    conn.execute(
                        "INSERT INTO schema_migrations (version, name, applied_at) VALUES (?, ?, ?)",
                        (version, name, datetime.now(timezone.utc).isoformat())
                    )
                conn.commit()
            except Exception:
                conn.rollback()
                raise
        finally:
            if remote:
                conn._migrating = False


def init_db():
    """Initialize database tables and run migrations."""
    conn = _create_raw_connection()
    try:
        if not USE_TURSO:
            conn.execute("PRAGMA journal_mode=WAL;")
        run_migrations(conn)
        logger.info("Database initialized successfully at %s", DB_PATH)
    except Exception as exc:
        logger.error("Database initialization failed: %s", exc)
        raise
    finally:
        conn.close()

    # Perform startup cleanup of expired cache entries
    cleanup_expired_cache()


def get_or_create_user(
    shikimori_id=None,
    google_id=None,
    anilist_id=None,
    mal_id=None,
    email=None,
    name=None,
    avatar=None,
    access_token=None,
    refresh_token=None,
    token_expires_at=None,
) -> Dict[str, Any]:
    """
    Get existing user or create a new one.
    Returns user dict with id and other fields.
    """
    if not shikimori_id and not google_id and not anilist_id and not mal_id:
        raise ValueError("One of shikimori_id, google_id, anilist_id, or mal_id must be provided")

    conn = get_connection()
    try:
        user = None

        # Try to find by shikimori_id
        if shikimori_id:
            cur = conn.execute("SELECT * FROM users WHERE shikimori_id = ?", (shikimori_id,))
            user = cur.fetchone()

        # Try to find by google_id
        if not user and google_id:
            cur = conn.execute("SELECT * FROM users WHERE google_id = ?", (google_id,))
            user = cur.fetchone()

        # Try to find by anilist_id
        if not user and anilist_id:
            cur = conn.execute("SELECT * FROM users WHERE anilist_id = ?", (int(anilist_id),))
            user = cur.fetchone()

        # Try to find by mal_id
        if not user and mal_id:
            cur = conn.execute("SELECT * FROM users WHERE mal_id = ?", (int(mal_id),))
            user = cur.fetchone()

        now = datetime.now(timezone.utc).isoformat()

        if user:
            # Update existing user with static parameterized SQL (no dynamic column interpolation)
            user_dict = dict(user)
            new_email = email if email else user_dict.get("email")
            new_name = name if name else user_dict.get("name")
            new_avatar = avatar if avatar else user_dict.get("avatar")
            new_access_token = access_token if access_token else user_dict.get("access_token")
            new_refresh_token = refresh_token if refresh_token else user_dict.get("refresh_token")
            new_token_expires_at = (
                float(token_expires_at)
                if token_expires_at is not None
                else user_dict.get("token_expires_at")
            )
            conn.execute(
                """UPDATE users
                   SET email = ?, name = ?, avatar = ?, access_token = ?,
                       refresh_token = ?, token_expires_at = ?, updated_at = ?
                   WHERE id = ?""",
                (
                    new_email,
                    new_name,
                    new_avatar,
                    new_access_token,
                    new_refresh_token,
                    new_token_expires_at,
                    now,
                    user_dict["id"],
                ),
            )
            conn.commit()
            user_dict.update({
                "email": new_email,
                "name": new_name,
                "avatar": new_avatar,
                "access_token": new_access_token,
                "refresh_token": new_refresh_token,
                "token_expires_at": new_token_expires_at,
                "updated_at": now,
            })
            user = user_dict
        else:
            # Create new user
            exp_val = float(token_expires_at) if token_expires_at is not None else None
            al_val = int(anilist_id) if anilist_id else None
            mal_val = int(mal_id) if mal_id else None
            cur = conn.execute(
                """INSERT INTO users (
                       shikimori_id, google_id, anilist_id, mal_id,
                       email, name, avatar, access_token, refresh_token, token_expires_at, updated_at
                   )
                   VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)""",
                (shikimori_id, google_id, al_val, mal_val, email, name, avatar, access_token, refresh_token, exp_val, now)
            )
            conn.commit()
            user_id = cur.lastrowid
            user = {
                "id": user_id,
                "shikimori_id": shikimori_id,
                "google_id": google_id,
                "anilist_id": al_val,
                "mal_id": mal_val,
                "email": email,
                "name": name,
                "avatar": avatar,
                "access_token": access_token,
                "refresh_token": refresh_token,
                "token_expires_at": exp_val,
                "created_at": now,
                "updated_at": now,
            }

        return user
    finally:
        conn.close()


def update_user_tokens_by_id(
    db_user_id: int,
    access_token: str,
    refresh_token: Optional[str] = None,
    token_expires_at: Optional[float] = None,
) -> None:
    """Persist refreshed OAuth tokens in SQLite by internal users.id."""
    if not db_user_id or not access_token:
        return
    conn = get_connection()
    try:
        now = datetime.now(timezone.utc).isoformat()
        if refresh_token:
            conn.execute(
                """UPDATE users
                   SET access_token = ?, refresh_token = ?, token_expires_at = ?, updated_at = ?
                   WHERE id = ?""",
                (access_token, refresh_token, token_expires_at, now, int(db_user_id)),
            )
        else:
            conn.execute(
                """UPDATE users
                   SET access_token = ?, token_expires_at = ?, updated_at = ?
                   WHERE id = ?""",
                (access_token, token_expires_at, now, int(db_user_id)),
            )
        conn.commit()
    except Exception as exc:
        logger.warning("Failed to persist refreshed tokens for db_user_id=%s: %s", db_user_id, exc)
    finally:
        conn.close()


def update_user_tokens(
    shikimori_id,
    access_token: str,
    refresh_token: Optional[str] = None,
    token_expires_at: Optional[float] = None,
) -> None:
    """Persist refreshed Shikimori OAuth tokens in SQLite so concurrent requests never lose them."""
    if not shikimori_id or not access_token:
        return
    conn = get_connection()
    try:
        now = datetime.now(timezone.utc).isoformat()
        if refresh_token:
            conn.execute(
                """UPDATE users
                   SET access_token = ?, refresh_token = ?, token_expires_at = ?, updated_at = ?
                   WHERE shikimori_id = ?""",
                (access_token, refresh_token, token_expires_at, now, shikimori_id),
            )
        else:
            conn.execute(
                """UPDATE users
                   SET access_token = ?, token_expires_at = ?, updated_at = ?
                   WHERE shikimori_id = ?""",
                (access_token, token_expires_at, now, shikimori_id),
            )
        conn.commit()
    except Exception as exc:
        logger.warning("Failed to persist refreshed tokens for shikimori_id=%s: %s", shikimori_id, exc)
    finally:
        conn.close()


def get_user_by_shikimori_id(shikimori_id) -> Optional[Dict[str, Any]]:
    """Read-only lookup by Shikimori id (never creates a user)."""
    if not shikimori_id:
        return None
    conn = get_connection()
    try:
        cur = conn.execute(
            "SELECT * FROM users WHERE shikimori_id = ?", (shikimori_id,)
        )
        user = cur.fetchone()
        return dict(user) if user else None
    finally:
        conn.close()


def get_user_by_id(user_id: int) -> Optional[Dict[str, Any]]:
    """Get user by internal database ID."""
    conn = get_connection()
    try:
        cur = conn.execute("SELECT * FROM users WHERE id = ?", (user_id,))
        user = cur.fetchone()
        return dict(user) if user else None
    finally:
        conn.close()


def get_user_settings(user_id: int) -> Dict[str, Any]:
    """Get all settings for a user as a dict."""
    conn = get_connection()
    try:
        cur = conn.execute("SELECT key, value FROM user_settings WHERE user_id = ?", (user_id,))
        rows = cur.fetchall()
        settings = {}
        for row in rows:
            try:
                settings[row["key"]] = json.loads(row["value"])
            except (ValueError, TypeError, json.JSONDecodeError):
                settings[row["key"]] = row["value"]
        return settings
    finally:
        conn.close()


def get_user_setting(user_id: int, key: str, default: Any = None) -> Any:
    """Get a single setting for a user."""
    conn = get_connection()
    try:
        cur = conn.execute(
            "SELECT value FROM user_settings WHERE user_id = ? AND key = ?",
            (user_id, key)
        )
        row = cur.fetchone()
        if row:
            try:
                return json.loads(row["value"])
            except (ValueError, TypeError, json.JSONDecodeError):
                return row["value"]
        return default
    finally:
        conn.close()


def set_user_setting(user_id: int, key: str, value: Any) -> None:
    """Set a single setting for a user (upsert)."""
    conn = get_connection()
    try:
        value_str = json.dumps(value)
        now = datetime.now(timezone.utc).isoformat()
        conn.execute(
            """INSERT INTO user_settings (user_id, key, value, updated_at)
               VALUES (?, ?, ?, ?)
               ON CONFLICT(user_id, key) DO UPDATE SET
                   value = excluded.value,
                   updated_at = excluded.updated_at""",
            (user_id, key, value_str, now)
        )
        conn.commit()
    finally:
        conn.close()


def set_user_settings(user_id: int, settings_dict: Dict[str, Any]) -> None:
    """Set multiple settings for a user at once in a single transaction."""
    if not settings_dict:
        return
    conn = get_connection()
    try:
        now = datetime.now(timezone.utc).isoformat()
        rows = []
        for key, value in settings_dict.items():
            value_str = json.dumps(value)
            rows.append((user_id, key, value_str, now))
        conn.executemany(
            """INSERT INTO user_settings (user_id, key, value, updated_at)
               VALUES (?, ?, ?, ?)
               ON CONFLICT(user_id, key) DO UPDATE SET
                   value = excluded.value,
                   updated_at = excluded.updated_at""",
            rows
        )
        conn.commit()
    finally:
        conn.close()


def delete_user_setting(user_id: int, key: str) -> None:
    """Delete a setting for a user."""
    conn = get_connection()
    try:
        conn.execute("DELETE FROM user_settings WHERE user_id = ? AND key = ?", (user_id, key))
        conn.commit()
    finally:
        conn.close()


def delete_user(user_id: int) -> None:
    """Delete a user and all their settings."""
    conn = get_connection()
    try:
        conn.execute("DELETE FROM user_settings WHERE user_id = ?", (user_id,))
        conn.execute("DELETE FROM users WHERE id = ?", (user_id,))
        conn.commit()
    finally:
        conn.close()
