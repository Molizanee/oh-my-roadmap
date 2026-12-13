"""MOL-82: cópia SQLite -> Postgres preserva progresso, sessões, minutos e streak."""
import json
import sqlite3
from datetime import date, datetime, timedelta, timezone

import pytest
from fastapi.testclient import TestClient

from app import main, seed
from app.db import connect_direct
from app.migrate import migrate
from app.migrate_sqlite import CopyError, read_sqlite, run, sqlite_readonly_uri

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
# Relógio fixo: sábado 20/02/2027, 12h em São Paulo. As sessões dos 5 dias anteriores (15 a 19/02)
# caem em "Trabalho e faculdade" (meta 60), dentro do plano.
NOW = datetime(2027, 2, 20, 15, 0, tzinfo=timezone.utc)
TODAY = date(2027, 2, 20)
# Períodos sintéticos no formato antigo (nenhuma data real de viagem).
OLD_PERIODS = [
    ("p-estudo-1", "2027-01-04", "2027-01-06", "study", "Férias do trabalho: estudo"),
    ("p-off-1", "2027-01-07", "2027-01-08", "off", "Off"),
    ("p-estudo-2", "2027-02-01", "2027-02-03", "study", "Férias do trabalho: estudo"),
    ("p-off-2", "2027-02-04", "2027-02-05", "off", "Off"),
]
OLD_SETTINGS = [("goal_study_min", "360"), ("goal_work_min", "120")]


@pytest.fixture(autouse=True)
def frozen_clock(monkeypatch):
    monkeypatch.setattr(main, "clock", lambda: NOW)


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
    conn.executemany("INSERT INTO periods VALUES (?,?,?,?,?)", OLD_PERIODS)
    conn.executemany("INSERT INTO settings VALUES (?,?)", OLD_SETTINGS)

    items = [it["id"] for n in seed.NODES for it in n["items"]]
    conn.execute("INSERT INTO progress VALUES (?, 'done', '2026-12-12 15:14:31', '2026-12-12T12:14:31-03:00')", (items[0],))
    conn.execute("INSERT INTO progress VALUES (?, 'in_progress', '2026-12-12 15:16:46', NULL)", (items[1],))
    conn.execute("INSERT INTO progress VALUES (?, 'pending', '2026-12-12 15:22:21', NULL)", (items[2],))

    t = TODAY
    for i in range(1, STREAK_DAYS + 1):
        conn.execute(
            "INSERT INTO sessions (day, minutes, node_id, note, created_at) VALUES (?, 600, ?, 'estudo', '2026-12-12 10:00:00')",
            ((t - timedelta(days=i)).isoformat(), seed.NODES[0]["id"]),
        )
    conn.commit()
    conn.close()
    return {"items": items[:3]}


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


@pytest.fixture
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
    n_items = sum(len(n["items"]) for n in seed.NODES)
    assert counts["nodes"] == (len(seed.NODES), len(seed.NODES))
    assert counts["items"] == (n_items, n_items)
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
        assert summary["streak_days"] == STREAK_DAYS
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
        conn.execute("INSERT INTO sessions (day, minutes, note, roadmap_id) "
                     "SELECT current_date, 15, 'depois da virada', id FROM roadmaps WHERE active")
    before = pg_snapshot()
    with pytest.raises(CopyError, match="sessions"):
        run(path)
    assert pg_snapshot() == before


# ---------------------------------------------------------------- rodar de novo depois da virada


def test_rerun_after_cutover_never_overwrites_nor_resurrects(old_db):
    """Cenário do Change Reviewer: depois da virada o usuário desmarca um item, apaga uma sessão
    e troca uma meta. Rodar a cópia de novo com o mesmo arquivo para sem gravar nada."""
    path, meta = old_db
    run(path)
    with TestClient(main.app) as client:
        assert client.put(f"/api/items/{meta['items'][0]}/status", json={"status": "pending"}).status_code == 200
        assert client.delete("/api/sessions/1").status_code == 204
    with connect_direct() as conn:  # a tabela antiga settings não tem mais rota; muda por SQL
        conn.execute("UPDATE settings SET value = '300' WHERE key = 'goal_study_min'")
        conn.execute("UPDATE settings SET value = '90' WHERE key = 'goal_work_min'")
    before = pg_snapshot()
    with pytest.raises(CopyError) as exc:
        run(path)
    msg = str(exc.value)
    assert "progress: 1 linha(s) com valor diferente" in msg
    assert "sessions: 1 linha(s) do arquivo que não existem mais" in msg
    assert "settings: 2 linha(s) com valor diferente" in msg
    assert pg_snapshot() == before


@pytest.mark.parametrize(
    ("change", "expected"),
    [
        ("UPDATE progress SET status = 'pending', completed_at = NULL WHERE status = 'done'", "progress: 1 linha(s) com valor diferente"),
        ("DELETE FROM progress WHERE status = 'in_progress'", "progress: 1 linha(s) do arquivo que não existem mais"),
        ("UPDATE sessions SET minutes = 30 WHERE id = 2", "sessions: 1 linha(s) com valor diferente"),
        ("DELETE FROM sessions WHERE id = 3", "sessions: 1 linha(s) do arquivo que não existem mais"),
        ("UPDATE settings SET value = '45' WHERE key = 'goal_work_min'", "settings: 1 linha(s) com valor diferente"),
        ("DELETE FROM settings WHERE key = 'goal_work_min'", "settings: 1 linha(s) do arquivo que não existem mais"),
    ],
)
def test_rerun_stops_on_each_kind_of_conflict(old_db, change, expected):
    path, _ = old_db
    run(path)
    with connect_direct() as conn:
        conn.execute(change)
    before = pg_snapshot()
    with pytest.raises(CopyError, match=expected.replace("(", r"\(").replace(")", r"\)")):
        run(path)
    assert pg_snapshot() == before


def test_first_copy_replaces_default_goals(old_db):
    """Primeira cópia (Postgres sem progress nem sessions): as settings do arquivo valem, mesmo
    que o Postgres já tenha outra (ex.: de um teste manual antes da cópia)."""
    path, _ = old_db
    with sqlite3.connect(path) as src:
        src.execute("UPDATE settings SET value = '90' WHERE key = 'goal_work_min'")
    with connect_direct() as conn:
        migrate(conn)
        conn.execute(
            "INSERT INTO settings VALUES ('goal_work_min', '120') ON CONFLICT (key) DO UPDATE SET value = '120'"
        )
    run(path)
    with connect_direct() as conn:
        assert conn.execute("SELECT value FROM settings WHERE key = 'goal_work_min'").fetchone()["value"] == "90"


def _plan():
    with connect_direct() as conn:
        return {
            t: conn.execute(f"SELECT * FROM {t} ORDER BY 1, 2").fetchall()
            for t in ("roadmaps", "day_types", "day_type_goals", "plan_periods")
        }


def test_first_copy_rebuilds_plan_from_file_periods(old_db):
    """M6: o start do app já criou um plano (ex.: o de exemplo). Na primeira cópia o plano é
    refeito com as datas do plano e os períodos do arquivo; numa cópia seguinte nada muda."""
    path, _ = old_db
    with connect_direct() as conn:
        migrate(conn)
        conn.execute("UPDATE day_type_goals SET minutes = 480")
    run(path)
    plan = _plan()
    (roadmap,) = plan["roadmaps"]
    assert (roadmap["start_date"], roadmap["end_date"]) == (date(2026, 12, 13), date(2027, 2, 28))
    assert {g["minutes"] for g in plan["day_type_goals"]} == {60, 180, 360}
    with sqlite3.connect(path) as src:
        file_periods = {r[0] for r in src.execute("SELECT id FROM periods")}
    assert {p["id"] for p in plan["plan_periods"]} == file_periods | {"ferias-faculdade"}

    run(path)
    assert _plan() == plan


# ---------------------------------------------------------------- trava de start (deploy sem cópia)


def _empty_user_tables():
    with connect_direct() as conn:
        conn.execute("DELETE FROM progress")
        conn.execute("DELETE FROM sessions")


def _file_bytes(path):
    return path.read_bytes()


def test_app_refuses_to_start_with_legacy_data_and_empty_postgres(old_db, monkeypatch):
    path, _ = old_db
    monkeypatch.setenv("LEGACY_SQLITE_PATH", str(path))
    _empty_user_tables()
    original = _file_bytes(path)
    with pytest.raises(RuntimeError) as exc, TestClient(main.app):
        pass
    msg = str(exc.value)
    assert f"python -m app.migrate_sqlite {path}" in msg
    assert "8 linha(s) de progresso/sessões" in msg  # 3 progressos + 5 sessões
    assert _file_bytes(path) == original  # só leitura
    with connect_direct() as conn:
        assert conn.execute("SELECT count(*) AS n FROM progress").fetchone()["n"] == 0


def test_app_starts_after_copy(old_db, monkeypatch):
    path, _ = old_db
    monkeypatch.setenv("LEGACY_SQLITE_PATH", str(path))
    run(path)
    with TestClient(main.app) as client:
        assert client.get("/api/summary").json()["total_studied_min"] == 600 * STREAK_DAYS


def test_app_starts_when_legacy_file_has_no_user_data(old_db, monkeypatch):
    path, _ = old_db
    with sqlite3.connect(path) as src:
        src.execute("DELETE FROM progress")
        src.execute("DELETE FROM sessions")
    monkeypatch.setenv("LEGACY_SQLITE_PATH", str(path))
    _empty_user_tables()
    with TestClient(main.app) as client:
        assert client.get("/api/health").status_code == 200


def test_app_starts_when_told_to_ignore_legacy_file(old_db, monkeypatch):
    path, _ = old_db
    monkeypatch.setenv("LEGACY_SQLITE_PATH", str(path))
    monkeypatch.setenv("OMR_IGNORE_LEGACY_SQLITE", "1")
    _empty_user_tables()
    with TestClient(main.app) as client:
        assert client.get("/api/health").status_code == 200


def test_app_refuses_to_start_when_legacy_file_is_unreadable(tmp_path, monkeypatch):
    bad = tmp_path / "roadmap.db"
    bad.write_bytes(b"isto nao e um sqlite")
    monkeypatch.setenv("LEGACY_SQLITE_PATH", str(bad))
    with connect_direct() as conn:
        if conn.execute("SELECT to_regclass('progress') AS r").fetchone()["r"]:
            conn.execute("DELETE FROM progress")
            conn.execute("DELETE FROM sessions")
    with pytest.raises(RuntimeError, match="não consegui ler"), TestClient(main.app):
        pass


def test_sqlite_path_with_uri_characters_is_encoded_and_read_only(tmp_path):
    # `?`, `#`, `%` e `&` no nome não podem virar parâmetros da URI (ex.: trocar mode=ro por rw).
    path = tmp_path / "back up?mode=rw&cache=shared#x%41.db"
    build_old_db(path)
    uri = sqlite_readonly_uri(path)
    assert uri.startswith("file:/")
    assert uri.endswith("?mode=ro")
    assert uri.count("?") == 1
    assert "#" not in uri
    assert "&" not in uri
    data = read_sqlite(path)
    assert len(data["items"]) == sum(len(n["items"]) for n in seed.NODES)
    conn = sqlite3.connect(uri, uri=True)
    try:
        with pytest.raises(sqlite3.OperationalError, match="readonly"):
            conn.execute("DELETE FROM items")
    finally:
        conn.close()


def test_sqlite_path_must_be_an_existing_file(tmp_path):
    with pytest.raises(CopyError, match="não encontrado"):
        sqlite_readonly_uri(tmp_path / "nao-existe.db")
    with pytest.raises(CopyError, match="Não é um arquivo"):
        sqlite_readonly_uri(tmp_path)
    with pytest.raises(CopyError, match="não encontrado"):
        run(tmp_path / "nao-existe.db")
