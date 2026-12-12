"""MOL-82: cópia SQLite -> Postgres preserva progresso, sessões, minutos e streak."""
import json
import sqlite3
from datetime import date, datetime, timedelta, timezone

import pytest
from fastapi.testclient import TestClient

from app import main, seed
from app.db import connect_direct
from app.migrate_sqlite import CopyError, run

# Schema da versão SQLite (MOL-76, backend/app/db.py), congelado para o teste.
OLD_SCHEMA = """
CREATE TABLE IF NOT EXISTS sections (
    id TEXT PRIMARY KEY, title TEXT NOT NULL, subtitle TEXT NOT NULL, position INTEGER NOT NULL
);
CREATE TABLE IF NOT EXISTS nodes (
    id TEXT PRIMARY KEY, section_id TEXT NOT NULL, title TEXT NOT NULL,
    description TEXT NOT NULL, materials TEXT NOT NULL, position INTEGER NOT NULL
);
CREATE TABLE IF NOT EXISTS items (
    id TEXT PRIMARY KEY, node_id TEXT NOT NULL, title TEXT NOT NULL,
    hours REAL NOT NULL, position INTEGER NOT NULL
);
CREATE TABLE IF NOT EXISTS progress (
    item_id TEXT PRIMARY KEY,
    status TEXT NOT NULL CHECK (status IN ('pending','in_progress','done','skipped')),
    updated_at TEXT NOT NULL DEFAULT (datetime('now')),
    completed_at TEXT
);
CREATE TABLE IF NOT EXISTS sessions (
    id INTEGER PRIMARY KEY AUTOINCREMENT,
    day TEXT NOT NULL, minutes INTEGER NOT NULL CHECK (minutes > 0),
    node_id TEXT, note TEXT NOT NULL DEFAULT '',
    created_at TEXT NOT NULL DEFAULT (datetime('now'))
);
CREATE INDEX IF NOT EXISTS sessions_day ON sessions(day);
CREATE TABLE IF NOT EXISTS periods (
    id TEXT PRIMARY KEY, start TEXT NOT NULL, end TEXT NOT NULL, kind TEXT NOT NULL, label TEXT NOT NULL
);
CREATE TABLE IF NOT EXISTS settings (key TEXT PRIMARY KEY, value TEXT NOT NULL);
"""

STREAK_DAYS = 5


def build_old_db(path) -> dict:
    """Banco no formato antigo, com o seed, 3 progressos e sessões nos últimos dias."""
    conn = sqlite3.connect(path)
    conn.executescript(OLD_SCHEMA)
    for pos, s in enumerate(seed.SECTIONS):
        conn.execute("INSERT INTO sections VALUES (?,?,?,?)", (s["id"], s["title"], s["subtitle"], pos))
    for npos, n in enumerate(seed.NODES):
        conn.execute(
            "INSERT INTO nodes VALUES (?,?,?,?,?,?)",
            (n["id"], n["section"], n["title"], n["description"], json.dumps(n["materials"], ensure_ascii=False), npos),
        )
        for ipos, it in enumerate(n["items"]):
            conn.execute("INSERT INTO items VALUES (?,?,?,?,?)", (it["id"], n["id"], it["title"], it["hours"], ipos))
    for p in seed.PERIODS:
        conn.execute("INSERT INTO periods VALUES (?,?,?,?,?)", (p["id"], p["start"], p["end"], p["kind"], p["label"]))
    for k, v in seed.DEFAULT_SETTINGS.items():
        conn.execute("INSERT INTO settings VALUES (?,?)", (k, v))

    items = [it["id"] for n in seed.NODES for it in n["items"]]
    conn.execute("INSERT INTO progress VALUES (?, 'done', '2026-12-12 15:14:31', '2026-12-12T12:14:31-03:00')", (items[0],))
    conn.execute("INSERT INTO progress VALUES (?, 'in_progress', '2026-12-12 15:16:46', NULL)", (items[1],))
    conn.execute("INSERT INTO progress VALUES (?, 'pending', '2026-12-12 15:22:21', NULL)", (items[2],))

    t = main.today()
    for i in range(1, STREAK_DAYS + 1):
        conn.execute(
            "INSERT INTO sessions (day, minutes, node_id, note, created_at) VALUES (?, 600, ?, 'estudo', '2026-12-12 10:00:00')",
            ((t - timedelta(days=i)).isoformat(), seed.NODES[0]["id"]),
        )
    conn.commit()
    conn.close()
    return {"items": items[:3]}


def expected_streak() -> int:
    """Calculado direto das regras: dias com meta > 0, de ontem para trás, até o início do plano."""
    periods = [dict(p) for p in seed.PERIODS]
    settings = dict(seed.DEFAULT_SETTINGS)
    t, start = main.today(), date.fromisoformat(seed.PLAN_START)
    n = 0
    for i in range(1, STREAK_DAYS + 1):
        d = t - timedelta(days=i)
        if d >= start and main.day_info(d, periods, settings)["goal_min"] > 0:
            n += 1
    return n


def pg_snapshot():
    with connect_direct() as conn:
        out = {}
        for table, key in [("progress", "item_id"), ("sessions", "id"), ("periods", "id"), ("settings", "key")]:
            out[table] = conn.execute(f'SELECT * FROM {table} ORDER BY "{key}"').fetchall()
        out["counts"] = {
            t: conn.execute(f"SELECT count(*) AS n FROM {t}").fetchone()["n"]
            for t in ("sections", "nodes", "items")
        }
    return out


@pytest.fixture()
def old_db(tmp_path):
    path = tmp_path / "roadmap.db"
    meta = build_old_db(path)
    with connect_direct() as conn:  # destino vazio de dados do usuário
        for t in ("progress", "sessions"):
            if conn.execute("SELECT to_regclass(%s) AS r", (t,)).fetchone()["r"]:
                conn.execute(f"DELETE FROM {t}")
    return path, meta


def test_copy_keeps_progress_sessions_and_streak(old_db):
    path, meta = old_db
    counts = run(path)
    assert counts["sections"] == (3, 3)
    assert counts["nodes"] == (19, 19)
    assert counts["items"] == (134, 134)
    assert counts["progress"] == (3, 3)
    assert counts["sessions"] == (STREAK_DAYS, STREAK_DAYS)
    assert counts["periods"] == (4, 4)
    assert counts["settings"] == (2, 2)

    snap = pg_snapshot()
    done = snap["progress"][[r["item_id"] for r in snap["progress"]].index(meta["items"][0])]
    assert done["completed_at"] == datetime(2026, 12, 12, 15, 14, 31, tzinfo=timezone.utc)
    assert done["updated_at"] == datetime(2026, 12, 12, 15, 14, 31, tzinfo=timezone.utc)

    with TestClient(main.app) as client:
        summary = client.get("/api/summary").json()
        assert summary["total_studied_min"] == 600 * STREAK_DAYS
        assert summary["streak_days"] == expected_streak()
        statuses = {it["id"]: it["status"] for n in client.get("/api/roadmap").json()["nodes"] for it in n["items"]}
        assert [statuses[i] for i in meta["items"]] == ["done", "in_progress", "pending"]
        # Sequência ajustada: a próxima sessão ganha o id seguinte, sem colidir.
        new = client.post("/api/sessions", json={"day": summary["today"], "minutes": 10}).json()
        assert new["id"] == STREAK_DAYS + 1
        client.delete(f"/api/sessions/{new['id']}")


def test_copy_twice_changes_nothing(old_db):
    path, _ = old_db
    run(path)
    first = pg_snapshot()
    run(path)
    assert pg_snapshot() == first


def test_copy_refuses_to_drop_newer_user_data(old_db):
    path, _ = old_db
    run(path)
    with connect_direct() as conn:
        conn.execute("INSERT INTO sessions (day, minutes, note) VALUES (current_date, 15, 'depois da virada')")
    before = pg_snapshot()
    with pytest.raises(CopyError, match="sessions"):
        run(path)
    assert pg_snapshot() == before
