"""MOL-92 (PR A): a migração 0005 só acrescenta (testes M1 a M7 do plano).

Banco de partida no formato do real, com dados fictícios: 1 roadmap, 5 progressos (1 de item que
saiu do seed), 1 sessão de 90 min, 9 metas e 6 períodos. Nenhuma data aqui é data real de viagem.
"""
from datetime import date, datetime, timezone

import psycopg
import pytest
from fastapi.testclient import TestClient
from psycopg.types.json import Jsonb

from app import db, main, seed
from app import migrate as mig
from app.db import connect_direct
from conftest import drop_all_tables

ROADMAP_TABLES = ("sections", "nodes", "items", "progress", "sessions")
NOW = datetime(2027, 1, 21, 15, 0, tzinfo=timezone.utc)  # quinta, 12h em São Paulo
SESSION_DAY = date(2027, 1, 20)
ORPHAN = "item-que-saiu-do-seed"
# Períodos sintéticos: com as férias da faculdade da 0002, viram 6 períodos do plano.
PERIODS = [
    ("p-a", date(2027, 1, 4), date(2027, 1, 8), "study", "Estudo A"),
    ("p-b", date(2027, 1, 9), date(2027, 1, 10), "off", "Off B"),
    ("p-c", date(2027, 1, 25), date(2027, 1, 29), "study", "Estudo C"),
    ("p-d", date(2027, 2, 1), date(2027, 2, 2), "off", "Off D"),
    ("p-e", date(2027, 2, 20), date(2027, 2, 21), "off", "Off E"),
]
# A mesma consulta do runbook (plano, seção 1.9): só contagens e hashes, nas colunas antigas.
FINGERPRINT = """
SELECT 'progress' AS t, count(*) AS n, md5(string_agg(concat_ws('|', item_id, status, updated_at, completed_at),
       ',' ORDER BY item_id)) AS h FROM progress
UNION ALL
SELECT 'sessions', count(*), md5(string_agg(concat_ws('|', id, day, minutes, node_id, item_id, note, started_at),
       ',' ORDER BY id)) FROM sessions
UNION ALL
SELECT 'goals', count(*), md5(string_agg(concat_ws('|', day_type_id, day_class, valid_from, minutes),
       ',' ORDER BY day_type_id, day_class, valid_from)) FROM day_type_goals
UNION ALL
SELECT 'periods', count(*), md5(string_agg(concat_ws('|', id, day_type_id, start_date, end_date, label),
       ',' ORDER BY id)) FROM plan_periods
"""
OLD_COLUMNS = {
    "sections": "id, title, subtitle, position",
    "nodes": "id, section_id, title, description, materials, position",
    "items": "id, node_id, title, hours, position",
    "progress": "item_id, status, updated_at, completed_at",
    "sessions": "id, day, minutes, node_id, note, created_at, item_id, started_at",
    "roadmaps": "id, title, objective, start_date, end_date, timezone, default_day_type_id, created_at",
    "day_types": "id, roadmap_id, kind, name, topics_per_day, schedule",
    "day_type_goals": "day_type_id, day_class, valid_from, minutes, created_at",
    "plan_periods": "id, roadmap_id, day_type_id, start_date, end_date, label",
    "periods": 'id, start, "end", kind, label',
    "settings": "key, value",
}


@pytest.fixture(autouse=True)
def leave_clean_database(monkeypatch):
    monkeypatch.setattr(main, "clock", lambda: NOW)
    yield
    drop_all_tables()


def real_like_db() -> dict:
    """Banco na 0004 como o app anterior deixa: conteúdo do seed (2 tópicos), plano da 0002 e os
    dados do usuário gravados com o SQL das rotas antigas."""
    drop_all_tables()
    n0, n1 = seed.NODES[0], seed.NODES[1]
    with connect_direct() as conn:
        mig.migrate(conn, target=1)
        for pos, s in enumerate(seed.SECTIONS):
            conn.execute("INSERT INTO sections VALUES (%s,%s,%s,%s)", (s["id"], s["title"], s["subtitle"], pos))
        for npos, n in enumerate((n0, n1)):
            conn.execute(
                "INSERT INTO nodes VALUES (%s,%s,%s,%s,%s,%s)",
                (n["id"], n["section"], n["title"], n["description"], Jsonb(n["materials"]), npos),
            )
            for ipos, it in enumerate(n["items"]):
                conn.execute("INSERT INTO items VALUES (%s,%s,%s,%s,%s)", (it["id"], n["id"], it["title"], it["hours"], ipos))
        for p in PERIODS:
            conn.execute('INSERT INTO periods (id, start, "end", kind, label) VALUES (%s,%s,%s,%s,%s)', p)
        conn.execute("INSERT INTO settings VALUES ('goal_study_min', '360')")
        conn.commit()
        assert mig.migrate(conn, target=4) == [2, 3, 4]

        done_at = datetime(2027, 1, 20, 14, 0, tzinfo=timezone.utc)
        progress = [
            (n0["items"][0]["id"], "done", done_at),
            (n0["items"][1]["id"], "done", done_at),
            (n0["items"][2]["id"], "in_progress", None),
            (n1["items"][0]["id"], "skipped", None),
            (ORPHAN, "done", done_at),
        ]
        for item_id, status, completed in progress:
            conn.execute(
                """INSERT INTO progress (item_id, status, updated_at, completed_at) VALUES (%s, %s, %s, %s)
                   ON CONFLICT(item_id) DO UPDATE SET status = excluded.status""",
                (item_id, status, done_at, completed),
            )
        conn.execute(
            """INSERT INTO sessions (day, minutes, node_id, item_id, note, started_at)
               VALUES (%s, 90, %s, %s, 'timer', %s)""",
            (SESSION_DAY, n0["id"], n0["items"][0]["id"], datetime(2027, 1, 20, 11, 0, tzinfo=timezone.utc)),
        )
    return {"items": [p[0] for p in progress]}


def fingerprint(conn) -> list[dict]:
    return conn.execute(FINGERPRINT).fetchall()


def old_rows(conn) -> dict:
    return {t: conn.execute(f"SELECT {cols} FROM {t} ORDER BY 1, 2").fetchall() for t, cols in OLD_COLUMNS.items()}


def columns(conn, table: str) -> set[str]:
    rows = conn.execute(
        "SELECT column_name FROM information_schema.columns WHERE table_schema = current_schema() AND table_name = %s",
        (table,),
    ).fetchall()
    return {r["column_name"] for r in rows}


def test_m1_real_like_database_keeps_every_row_and_gets_roadmap_id():
    real_like_db()
    with connect_direct() as conn:
        fp_before, rows_before = fingerprint(conn), old_rows(conn)
        assert [(r["t"], r["n"]) for r in fp_before] == [("progress", 5), ("sessions", 1), ("goals", 9), ("periods", 6)]
        start = conn.execute("SELECT start_date FROM roadmaps").fetchone()["start_date"]

        assert mig.migrate(conn, target=5) == [5]  # a 0006 tem o próprio teste

        assert fingerprint(conn) == fp_before  # contagens e hashes iguais
        assert old_rows(conn) == rows_before  # linha a linha, nas colunas que já existiam
        for t in ROADMAP_TABLES:
            ids = conn.execute(f"SELECT DISTINCT roadmap_id FROM {t}").fetchall()
            assert [r["roadmap_id"] for r in ids] == ["ai-engineer"], t  # órfão incluído
        r = conn.execute("SELECT active, seed_sync FROM roadmaps").fetchone()
        assert (r["active"], r["seed_sync"]) == (True, True)
        acts = conn.execute("SELECT active_from, roadmap_id FROM roadmap_activations").fetchall()
        assert [(a["active_from"], a["roadmap_id"]) for a in acts] == [(min(start, SESSION_DAY), "ai-engineer")]
        assert conn.execute("SELECT sum(minutes) AS m FROM sessions").fetchone()["m"] == 90


def test_m1_api_after_migration_shows_the_same_data():
    meta = real_like_db()
    with connect_direct() as conn:
        mig.migrate(conn)
    with TestClient(main.app) as client:
        summary = client.get("/api/summary").json()
        assert (summary["total_studied_min"], summary["today_studied_min"]) == (90, 0)
        assert summary["items_done"] == 2  # o órfão não conta; o pulado sai do total
        statuses = {it["id"]: it["status"] for n in client.get("/api/roadmap").json()["nodes"] for it in n["items"]}
        assert [statuses.get(i) for i in meta["items"]] == ["done", "done", "in_progress", "skipped", None]
        assert all("roadmap_id" not in n for n in client.get("/api/roadmap").json()["nodes"])
        day = next(d for d in client.get("/api/streak", params={"days": 2}).json()["days"]
                   if d["date"] == SESSION_DAY.isoformat())
        assert (day["studied_min"], day["goal_min"]) == (90, 180)  # Trabalho sem faculdade, quarta
        assert client.get("/api/plan").json()["id"] == "ai-engineer"
        sessions = client.get("/api/sessions").json()
        assert [set(s) for s in sessions] == [
            {"id", "day", "minutes", "node_id", "note", "created_at", "item_id", "started_at"}]


def test_m2_empty_database_then_init_db_creates_active_example():
    drop_all_tables()
    with TestClient(main.app):
        pass
    with connect_direct() as conn:
        r = conn.execute("SELECT id, active, seed_sync, start_date FROM roadmaps").fetchall()
        assert [(x["active"], x["seed_sync"]) for x in r] == [(True, True)]
        acts = conn.execute("SELECT active_from, roadmap_id FROM roadmap_activations").fetchall()
        assert [(a["active_from"], a["roadmap_id"]) for a in acts] == [(r[0]["start_date"], r[0]["id"])]
        n_items = sum(len(n["items"]) for n in seed.NODES)
        for t, expected in (("sections", len(seed.SECTIONS)), ("nodes", len(seed.NODES)), ("items", n_items)):
            got = conn.execute(f"SELECT count(*) AS n, count(DISTINCT roadmap_id) AS r FROM {t}").fetchone()
            assert (got["n"], got["r"]) == (expected, 1), t


def test_m3_two_roadmaps_fail_the_whole_migration():
    real_like_db()
    with connect_direct() as conn:
        conn.execute(
            "INSERT INTO roadmaps (id, title, start_date, end_date) VALUES ('outro', 'Outro', '2027-01-01', '2027-02-01')"
        )
        conn.commit()
        before = old_rows(conn)
        with pytest.raises(psycopg.errors.RaiseException, match="no máximo um roadmap"):
            mig.migrate(conn)
        assert 5 not in mig.applied(conn)
        assert "roadmap_id" not in columns(conn, "sessions")
        assert "active" not in columns(conn, "roadmaps")
        assert conn.execute("SELECT to_regclass('roadmap_activations') AS r").fetchone()["r"] is None
        assert old_rows(conn) == before


def test_m3_content_without_roadmap_fails():
    real_like_db()
    with connect_direct() as conn:
        conn.execute("DELETE FROM roadmaps")
        conn.commit()
        with pytest.raises(psycopg.errors.RaiseException, match="sem nenhum roadmap"):
            mig.migrate(conn)
        assert 5 not in mig.applied(conn)


def test_m4_migrate_twice_changes_nothing():
    real_like_db()
    with connect_direct() as conn:
        mig.migrate(conn)
        rows = old_rows(conn)
        acts = conn.execute("SELECT * FROM roadmap_activations").fetchall()
        assert mig.migrate(conn) == []
        assert old_rows(conn) == rows
        assert conn.execute("SELECT * FROM roadmap_activations").fetchall() == acts


def old_app_start_and_writes(conn) -> None:
    """O SQL literal do init_db, do PUT de status e do POST de sessão da versão anterior (9bac76b),
    que não conhece roadmap_id."""
    conn.execute("DELETE FROM sections")
    for pos, s in enumerate(seed.SECTIONS):
        conn.execute("INSERT INTO sections (id, title, subtitle, position) VALUES (%s,%s,%s,%s)",
                     (s["id"], s["title"], s["subtitle"], pos))
    node_ids, item_ids = [], []
    for npos, n in enumerate(seed.NODES):
        node_ids.append(n["id"])
        conn.execute(
            """INSERT INTO nodes (id, section_id, title, description, materials, position)
               VALUES (%s,%s,%s,%s,%s,%s)
               ON CONFLICT (id) DO UPDATE SET section_id=excluded.section_id, title=excluded.title,
               description=excluded.description, materials=excluded.materials, position=excluded.position""",
            (n["id"], n["section"], n["title"], n["description"], Jsonb(n["materials"]), npos),
        )
        for ipos, it in enumerate(n["items"]):
            item_ids.append(it["id"])
            conn.execute(
                """INSERT INTO items (id, node_id, title, hours, position) VALUES (%s,%s,%s,%s,%s)
                   ON CONFLICT (id) DO UPDATE SET node_id=excluded.node_id, title=excluded.title,
                   hours=excluded.hours, position=excluded.position""",
                (it["id"], n["id"], it["title"], it["hours"], ipos),
            )
    conn.execute("DELETE FROM items WHERE id <> ALL(%s)", (item_ids,))
    conn.execute("DELETE FROM nodes WHERE id <> ALL(%s)", (node_ids,))
    item = seed.NODES[2]["items"][0]["id"]
    conn.execute(
        """INSERT INTO progress (item_id, status, updated_at, completed_at) VALUES (%s, %s, now(), %s)
           ON CONFLICT(item_id) DO UPDATE SET status = excluded.status, updated_at = excluded.updated_at,
           completed_at = excluded.completed_at""",
        (item, "in_progress", None),
    )
    conn.execute(
        "INSERT INTO sessions (day, minutes, node_id, item_id, note, started_at) VALUES (%s,%s,%s,%s,%s,%s) "
        "ON CONFLICT (started_at) DO NOTHING RETURNING *",
        (SESSION_DAY, 30, None, item, "", None),
    )
    conn.execute("INSERT INTO sessions (day, minutes, node_id, note) VALUES (%s, 15, NULL, '')", (SESSION_DAY,))


def test_m5_previous_app_sql_runs_on_0005_and_trigger_fills_roadmap_id():
    real_like_db()
    with connect_direct() as conn:
        mig.migrate(conn, target=5)  # a 0006 tira o trigger
        conn.commit()
        old_app_start_and_writes(conn)
        conn.commit()
        for t in ROADMAP_TABLES:
            got = conn.execute(f"SELECT count(*) FILTER (WHERE roadmap_id IS DISTINCT FROM 'ai-engineer') AS n FROM {t}")
            assert got.fetchone()["n"] == 0, t
        assert conn.execute("SELECT count(*) AS n FROM sessions").fetchone()["n"] == 3


def at_0005_with_link_column(conn) -> None:
    """Banco na 0005, mais as colunas da 0007 (#47) e da 0009 (#50) que o código de agora lê: só
    para medir as respostas da versão nova antes do rollback. Elas saem antes de a imagem de antes
    gravar."""
    mig.migrate(conn, target=5)
    conn.execute("ALTER TABLE items ADD COLUMN source_url text")
    conn.execute("ALTER TABLE roadmaps ADD COLUMN session_min integer NOT NULL DEFAULT 45")


def test_m5_restart_with_previous_app_sql_keeps_api_answers(monkeypatch):
    """Rollback só de imagem: a versão anterior regrava o seed e grava sem roadmap_id; a versão nova
    continua respondendo igual sobre o mesmo banco, e no start aplica a 0006 por cima."""
    real_like_db()
    with connect_direct() as conn:
        mig.migrate(conn, target=5)
    paths = ["/api/summary", "/api/streak?days=30", "/api/agenda?to=2027-02-28", "/api/plan", "/api/roadmap"]
    with monkeypatch.context() as m:
        m.setattr(db, "migrate", at_0005_with_link_column)  # o banco fica na 0005
        with TestClient(main.app) as client:
            before = {p: client.get(p).json() for p in paths}
    with connect_direct() as conn:
        conn.execute("ALTER TABLE items DROP COLUMN source_url")  # a imagem de antes roda na 0005 pura
        conn.execute("ALTER TABLE roadmaps DROP COLUMN session_min")
        old_app_start_and_writes(conn)
        conn.execute("DELETE FROM sessions WHERE minutes IN (15, 30)")
        conn.execute("DELETE FROM progress WHERE item_id = %s", (seed.NODES[2]["items"][0]["id"],))
    with TestClient(main.app) as client:
        assert {p: client.get(p).json() for p in paths} == before


def test_m6_sqlite_copy_on_0005_fills_roadmap_id(tmp_path):
    from test_migrate_sqlite import build_old_db

    from app.migrate_sqlite import run

    drop_all_tables()
    with TestClient(main.app):  # o app subiu antes da cópia: roadmap de exemplo e seed
        pass
    path = tmp_path / "roadmap.db"
    build_old_db(path)
    counts = run(path)
    assert all(src == dst for src, dst in counts.values())
    with connect_direct() as conn:
        for t in ROADMAP_TABLES:
            ids = conn.execute(f"SELECT DISTINCT roadmap_id FROM {t}").fetchall()
            assert [r["roadmap_id"] for r in ids] == ["ai-engineer"], t
        r = conn.execute("SELECT id, active, seed_sync FROM roadmaps").fetchall()
        assert [(x["id"], x["active"], x["seed_sync"]) for x in r] == [("ai-engineer", True, True)]
        acts = conn.execute("SELECT active_from, roadmap_id FROM roadmap_activations").fetchall()
        assert [(a["active_from"], a["roadmap_id"]) for a in acts] == [(date(2026, 12, 13), "ai-engineer")]
    assert run(path) == counts  # de novo: nada muda


def test_m7_second_active_roadmap_is_refused():
    real_like_db()
    with connect_direct() as conn:
        mig.migrate(conn)
        conn.execute(
            """INSERT INTO roadmaps (id, title, start_date, end_date) VALUES ('outro', 'Outro', '2027-01-01', '2027-02-01')"""
        )
        conn.commit()
        with pytest.raises(psycopg.errors.UniqueViolation):
            conn.execute("UPDATE roadmaps SET active = true WHERE id = 'outro'")
        conn.rollback()
        with pytest.raises(psycopg.errors.UniqueViolation):
            conn.execute("UPDATE roadmaps SET seed_sync = true")
