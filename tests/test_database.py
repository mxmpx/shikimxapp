import sqlite3
import pytest
import database


def test_migrations_applied():
    """Verify that schema_migrations table exists and migrations 1 & 2 are applied."""
    conn = database._create_raw_connection()
    try:
        cur = conn.execute("SELECT version, name FROM schema_migrations ORDER BY version")
        rows = cur.fetchall()
        versions = [r[0] for r in rows]
        assert 1 in versions
        assert 2 in versions
    finally:
        conn.close()


def test_user_creation_and_retrieval():
    """Test user creation and lookup by ID and provider."""
    user = database.get_or_create_user(
        shikimori_id=99999,
        email="tester@example.com",
        name="TestUser",
        avatar="https://example.com/avatar.jpg"
    )
    assert user is not None
    assert user["shikimori_id"] == 99999
    assert user["name"] == "TestUser"

    fetched = database.get_user_by_id(user["id"])
    assert fetched is not None
    assert fetched["name"] == "TestUser"
    assert fetched["email"] == "tester@example.com"

    # Update name only; email and avatar should be preserved via static parameterized UPDATE
    updated = database.get_or_create_user(shikimori_id=99999, name="RenamedUser")
    assert updated["id"] == user["id"]
    assert updated["name"] == "RenamedUser"
    assert updated["email"] == "tester@example.com"
    assert updated["avatar"] == "https://example.com/avatar.jpg"


def test_user_settings_crud():
    """Test setting, getting, and deleting user preferences."""
    user = database.get_or_create_user(shikimori_id=88888, name="SettingsUser")
    uid = user["id"]

    database.set_user_setting(uid, "theme", "dark")
    database.set_user_setting(uid, "player_volume", 0.75)

    assert database.get_user_setting(uid, "theme") == "dark"
    assert database.get_user_setting(uid, "player_volume") == 0.75
    assert database.get_user_setting(uid, "nonexistent", default="default_val") == "default_val"

    all_settings = database.get_user_settings(uid)
    assert all_settings.get("theme") == "dark"
    assert all_settings.get("player_volume") == 0.75

    database.delete_user_setting(uid, "theme")
    assert database.get_user_setting(uid, "theme") is None


def test_connection_proxy_reuse(app):
    """Test that multiple get_connection calls in the same request reuse the connection."""
    with app.test_request_context():
        conn1 = database.get_connection()
        conn2 = database.get_connection()
        # Proxy delegates to the same underlying connection in flask.g
        assert conn1._conn is conn2._conn

        # Closing conn1 is a safe no-op inside request context
        conn1.close()
        row = conn2.execute("SELECT 1").fetchone()
        assert row[0] == 1


@pytest.mark.parametrize("version", [7, 9])
def test_recover_incomplete_upgrade(monkeypatch, version):
    migrations = database.MIGRATIONS
    with sqlite3.connect(":memory:") as conn:
        monkeypatch.setattr(database, "MIGRATIONS", migrations[:version-1])
        database.run_migrations(conn)
        conn.execute("INSERT INTO users(name) VALUES ('Тест')")
        conn.commit()
        conn.execute(next(database._migration_statements(migrations[version-1][2])))
        monkeypatch.setattr(database, "MIGRATIONS", migrations)
        database.run_migrations(conn)
        database.run_migrations(conn)
        assert conn.execute("SELECT name FROM users").fetchone() == ("Тест",)
        assert conn.execute("SELECT COUNT(*) FROM schema_migrations").fetchone()[0] == len(migrations)
        assert {"refresh_token", "token_expires_at", "anilist_id", "mal_id"} <= {
            row[1] for row in conn.execute("PRAGMA table_info(users)")
        }
        for table, fields in [("users", "google_id"), ("users", "shikimori_id"),
                              ("api_tokens", "token_hash"), ("user_settings", "user_id, key")]:
            where = " AND ".join(f"{key.strip()} = 1" for key in fields.split(","))
            plan = conn.execute(f"EXPLAIN QUERY PLAN SELECT * FROM {table} WHERE {where}").fetchone()
            assert "SEARCH" in plan[3] and "INDEX" in plan[3]


def test_failed_migration_rolls_back_schema_and_version(monkeypatch):
    with sqlite3.connect(":memory:") as conn:
        database.run_migrations(conn)
        monkeypatch.setattr(database, "MIGRATIONS", [(100, "broken",
            "ALTER TABLE users ADD COLUMN transient TEXT;\nSELECT * FROM missing_table;")])
        with pytest.raises(sqlite3.OperationalError, match="missing_table"):
            database.run_migrations(conn)
        assert not conn.execute("SELECT 1 FROM schema_migrations WHERE version=100").fetchone()
        assert "transient" not in {row[1] for row in conn.execute("PRAGMA table_info(users)")}
