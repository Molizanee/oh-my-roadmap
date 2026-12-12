import json
import os
import sqlite3
from contextlib import contextmanager

from . import seed

DB_PATH = os.environ.get("DB_PATH", "roadmap.db")

SCHEMA = """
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


def connect() -> sqlite3.Connection:
    conn = sqlite3.connect(DB_PATH)
    conn.row_factory = sqlite3.Row
    conn.execute("PRAGMA foreign_keys = ON")
    conn.execute("PRAGMA journal_mode = WAL")
    return conn


@contextmanager
def get_conn():
    conn = connect()
    try:
        yield conn
        conn.commit()
    finally:
        conn.close()


def init_db() -> None:
    """Cria o schema e sincroniza o conteúdo do seed sem perder progresso."""
    with get_conn() as conn:
        conn.executescript(SCHEMA)

        conn.execute("DELETE FROM sections")
        for pos, s in enumerate(seed.SECTIONS):
            conn.execute(
                "INSERT INTO sections (id, title, subtitle, position) VALUES (?,?,?,?)",
                (s["id"], s["title"], s["subtitle"], pos),
            )

        node_ids, item_ids = [], []
        for npos, n in enumerate(seed.NODES):
            node_ids.append(n["id"])
            conn.execute(
                """INSERT INTO nodes (id, section_id, title, description, materials, position)
                   VALUES (?,?,?,?,?,?)
                   ON CONFLICT(id) DO UPDATE SET section_id=excluded.section_id, title=excluded.title,
                   description=excluded.description, materials=excluded.materials, position=excluded.position""",
                (n["id"], n["section"], n["title"], n["description"], json.dumps(n["materials"], ensure_ascii=False), npos),
            )
            for ipos, it in enumerate(n["items"]):
                item_ids.append(it["id"])
                conn.execute(
                    """INSERT INTO items (id, node_id, title, hours, position) VALUES (?,?,?,?,?)
                       ON CONFLICT(id) DO UPDATE SET node_id=excluded.node_id, title=excluded.title,
                       hours=excluded.hours, position=excluded.position""",
                    (it["id"], n["id"], it["title"], it["hours"], ipos),
                )

        # Remove do mapa o que saiu do seed (o progresso antigo fica guardado em `progress`).
        conn.execute(f"DELETE FROM items WHERE id NOT IN ({','.join('?' * len(item_ids))})", item_ids)
        conn.execute(f"DELETE FROM nodes WHERE id NOT IN ({','.join('?' * len(node_ids))})", node_ids)

        conn.execute("DELETE FROM periods")
        for p in seed.PERIODS:
            conn.execute(
                "INSERT INTO periods (id, start, end, kind, label) VALUES (?,?,?,?,?)",
                (p["id"], p["start"], p["end"], p["kind"], p["label"]),
            )

        for k, v in seed.DEFAULT_SETTINGS.items():
            conn.execute("INSERT OR IGNORE INTO settings (key, value) VALUES (?,?)", (k, v))
