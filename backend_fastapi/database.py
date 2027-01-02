import asyncio
import time
from collections import OrderedDict
from contextlib import asynccontextmanager

import aiosqlite
import orjson


@asynccontextmanager
async def connect(path):
    async with aiosqlite.connect(path, timeout=20, isolation_level=None) as db:
        for pragma in (
            "journal_mode=WAL",
            "synchronous=NORMAL",
            "temp_store=MEMORY",
            "mmap_size=268435456",
            "cache_size=-64000",
            "foreign_keys=ON",
        ):
            await db.execute("PRAGMA " + pragma)
        yield db


class SharedCache:
    """Отдельный файл для эфемерных значений и блокировок воркеров."""

    def __init__(self, db):
        self.db = db
        self.local = OrderedDict()

    async def init(self):
        await self.db.executescript("""
            CREATE TABLE IF NOT EXISTS entries (
                key TEXT PRIMARY KEY, body BLOB, expires REAL NOT NULL
            );
            CREATE INDEX IF NOT EXISTS expiry ON entries(expires);
        """)
        await self.db.execute("DELETE FROM entries WHERE expires <= ?", (time.time(),))

    async def load(self, key, fetch, ttl=1200, lease=30):
        while True:
            now = time.time()
            cached = self.local.get(key)
            if cached and cached[0] > now:
                return orjson.loads(cached[1])
            async with self.db.execute(
                "SELECT body,expires FROM entries WHERE key=?", (key,)
            ) as cur:
                row = await cur.fetchone()
            if row and row[1] > now:
                if row[0] is not None:
                    self.local[key] = (row[1], row[0])
                    if len(self.local) > 256:
                        self.local.popitem(last=False)
                    return orjson.loads(row[0])
                await asyncio.sleep(0.05)
                continue
            until = now + lease
            cur = await self.db.execute(
                """
                INSERT INTO entries VALUES (?, NULL, ?)
                ON CONFLICT(key) DO UPDATE SET body=NULL, expires=excluded.expires
                WHERE entries.expires<=?
            """,
                (key, until, now),
            )
            if cur.rowcount:
                break
        try:
            value = await fetch()
            lifetime = ttl(value) if callable(ttl) else ttl
            await self.db.execute(
                "UPDATE entries SET body=?,expires=? WHERE key=? AND expires=?",
                (
                    orjson.dumps(value, option=orjson.OPT_NON_STR_KEYS),
                    time.time() + lifetime,
                    key,
                    until,
                ),
            )
            return value
        finally:
            await self.db.execute(
                "DELETE FROM entries WHERE key=? AND body IS NULL AND expires=?",
                (key, until),
            )
