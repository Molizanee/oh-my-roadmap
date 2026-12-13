"""MOL-77: a migração 0002 só acrescenta (testes M1, M2, M4, M5, M9 do plano).

Datas sintéticas: nenhum período aqui é data real de viagem.
"""
from datetime import date, datetime, timezone

import psycopg
import pytest
from psycopg.types.json import Jsonb

from app import migrate as mig
from app import seed
from app.db import connect_direct
from conftest import drop_all_tables

PLAN_START, PLAN_END = date(2026, 12, 13), date(2027, 2, 28)
R10 = {
    ("ai-engineer-work-only", "weekday"): 180,
    ("ai-engineer-work-only", "saturday"): 360,
    ("ai-engineer-work-only", "sunday"): 180,
    ("ai-engineer-work-college", "weekday"): 60,
    ("ai-engineer-work-college", "saturday"): 60,
    ("ai-engineer-work-college", "sunday"): 60,
    ("ai-engineer-work-vacation", "weekday"): 360,
    ("ai-engineer-work-vacation", "saturday"): 360,
    ("ai-engineer-work-vacation", "sunday"): 180,
}
LEGACY_PERIODS = [
    ("p-antes", date(2026, 12, 10), date(2026, 12, 14), "study", "Estudo (começa antes do plano)"),
    ("p-estudo", date(2027, 1, 4), date(2027, 1, 10), "study", "Férias do trabalho: estudo"),
    ("p-off", date(2027, 1, 11), date(2027, 1, 17), "off", "Off"),
    ("p-off-2", date(2027, 2, 1), date(2027, 2, 3), "off", "Off"),
]
SP = timezone.utc  # timestamptz: o fuso da gravação não importa para a comparação


@pytest.fixture(autouse=True)
def leave_clean_database():
    """Estes testes deixam o banco na 0001 ou com dados de propósito inválidos (M4): o próximo
    arquivo de testes começa de um banco vazio."""
    yield
    drop_all_tables()


def legacy_db(settings=(("goal_study_min", "360"), ("goal_work_min", "120")), periods=LEGACY_PERIODS):
    """Banco na 0001 com conteúdo e dados do usuário, inclusive registros de antes de 13/12."""
    drop_all_tables()
    with connect_direct() as conn:
        mig.migrate(conn, target=1)
        for pos, s in enumerate(seed.SECTIONS):
            conn.execute("INSERT INTO sections VALUES (%s,%s,%s,%s)", (s["id"], s["title"], s["subtitle"], pos))
        n = seed.NODES[0]
        conn.execute(
            "INSERT INTO nodes VALUES (%s,%s,%s,%s,%s,%s)",
            (n["id"], n["section"], n["title"], n["description"], Jsonb(n["materials"]), 0),
        )
        for ipos, it in enumerate(n["items"]):
            conn.execute("INSERT INTO items VALUES (%s,%s,%s,%s,%s)", (it["id"], n["id"], it["title"], it["hours"], ipos))
        for p in periods:
            conn.execute('INSERT INTO periods (id, start, "end", kind, label) VALUES (%s,%s,%s,%s,%s)', p)
        for k, v in settings:
            conn.execute("INSERT INTO settings VALUES (%s,%s)", (k, v))
        items = [it["id"] for it in n["items"]]
        conn.execute(
            "INSERT INTO progress VALUES (%s, 'done', %s, %s)",
            (items[0], datetime(2026, 12, 12, 15, 0, tzinfo=SP), datetime(2026, 12, 12, 15, 0, tzinfo=SP)),
        )
        conn.execute("INSERT INTO progress VALUES (%s, 'pending', %s, NULL)", (items[1], datetime(2026, 12, 10, 9, 0, tzinfo=SP)))
        conn.execute("INSERT INTO progress VALUES (%s, 'in_progress', %s, NULL)", (items[2], datetime(2026, 12, 11, 9, 0, tzinfo=SP)))
        conn.execute("INSERT INTO sessions (day, minutes, node_id, note) VALUES ('2026-12-11', 120, %s, 'antes')", (n["id"],))
        conn.execute("INSERT INTO sessions (day, minutes, node_id, note) VALUES ('2026-12-12', 90, NULL, '')")


def user_snapshot(conn):
    return {
        t: conn.execute(f"SELECT * FROM {t} ORDER BY 1").fetchall()
        for t in ("progress", "sessions", "settings", "periods", "sections", "nodes", "items")
    }


def strip_item_id(rows):
    return [{k: v for k, v in r.items() if k != "item_id"} for r in rows]


def test_m1_m9_copies_plan_and_keeps_every_old_row():
    legacy_db()
    with connect_direct() as conn:
        before = user_snapshot(conn)
        assert mig.migrate(conn, target=2) == [2]  # este teste é da 0002; as seguintes têm o próprio teste
        after = user_snapshot(conn)

        roadmap = conn.execute("SELECT * FROM roadmaps").fetchall()
        assert len(roadmap) == 1
        assert roadmap[0]["id"] == "ai-engineer"
        assert (roadmap[0]["start_date"], roadmap[0]["end_date"]) == (PLAN_START, PLAN_END)
        assert roadmap[0]["timezone"] == "America/Sao_Paulo"
        assert roadmap[0]["objective"] == seed.OBJECTIVE
        assert roadmap[0]["default_day_type_id"] == "ai-engineer-work-college"

        kinds = {r["id"]: r["kind"] for r in conn.execute("SELECT id, kind FROM day_types")}
        assert sorted(kinds.values()) == ["off", "work_college", "work_only", "work_vacation"]

        goals = conn.execute("SELECT day_type_id, day_class, valid_from, minutes FROM day_type_goals").fetchall()
        assert {(g["day_type_id"], g["day_class"]): g["minutes"] for g in goals} == R10
        assert {g["valid_from"] for g in goals} == {PLAN_START}

        periods = {r["id"]: r for r in conn.execute("SELECT * FROM plan_periods")}
        assert len(periods) == len(LEGACY_PERIODS) + 1
        college = periods["ferias-faculdade"]
        assert (college["day_type_id"], college["start_date"], college["end_date"]) == (
            "ai-engineer-work-only", PLAN_START, date(2027, 2, 14))
        for pid, start, end, kind, label in LEGACY_PERIODS:
            p = periods[pid]
            assert (p["start_date"], p["end_date"], p["label"]) == (start, end, label)  # copiado inteiro (M9)
            assert kinds[p["day_type_id"]] == {"study": "work_vacation", "off": "off"}[kind]

    # Nada antigo mudou: mesmas linhas, mesmas datas. Em sessions só entrou a coluna nova, nula.
    for table in ("progress", "settings", "periods", "sections", "nodes", "items"):
        assert after[table] == before[table], table
    assert strip_item_id(after["sessions"]) == before["sessions"]
    assert all(r["item_id"] is None for r in after["sessions"])


def test_m2_goals_do_not_come_from_settings():
    legacy_db(settings=(("goal_study_min", "0"), ("goal_work_min", "600")))
    with connect_direct() as conn:
        mig.migrate(conn)
        goals = conn.execute("SELECT day_type_id, day_class, minutes FROM day_type_goals").fetchall()
        assert {(g["day_type_id"], g["day_class"]): g["minutes"] for g in goals} == R10
        settings = {r["key"]: r["value"] for r in conn.execute("SELECT * FROM settings")}
        assert settings == {"goal_study_min": "0", "goal_work_min": "600"}


def test_m4_unknown_period_kind_rolls_back_the_whole_migration():
    legacy_db(periods=[*LEGACY_PERIODS, ("p-estranho", date(2027, 2, 5), date(2027, 2, 6), "feriado", "?")])
    with connect_direct() as conn:
        before = user_snapshot(conn)
        with pytest.raises(psycopg.errors.NotNullViolation):
            mig.migrate(conn)
        conn.rollback()
        assert not conn.execute("SELECT 1 FROM schema_migrations WHERE version = 2").fetchone()
        assert conn.execute("SELECT to_regclass('roadmaps') AS t").fetchone()["t"] is None
        assert conn.execute(
            "SELECT 1 FROM information_schema.columns WHERE table_schema = current_schema() "
            "AND table_name = 'sessions' AND column_name = 'item_id'"
        ).fetchone() is None
        assert user_snapshot(conn) == before


def test_m5_running_migrate_again_changes_nothing():
    legacy_db()
    with connect_direct() as conn:
        mig.migrate(conn)
        plan = {t: conn.execute(f"SELECT * FROM {t} ORDER BY 1").fetchall()
                for t in ("roadmaps", "day_types", "day_type_goals", "plan_periods")}
        assert mig.migrate(conn) == []
        assert plan == {t: conn.execute(f"SELECT * FROM {t} ORDER BY 1").fetchall() for t in plan}


def test_empty_database_gets_schema_but_no_plan():
    drop_all_tables()
    with connect_direct() as conn:
        mig.migrate(conn)
        for t in ("roadmaps", "day_types", "day_type_goals", "plan_periods"):
            assert conn.execute(f"SELECT count(*) AS n FROM {t}").fetchone()["n"] == 0, t


def test_new_tables_have_rls_and_function_is_not_public():
    drop_all_tables()
    with connect_direct() as conn:
        mig.migrate(conn)
        rls = {
            r["relname"]: r["relrowsecurity"]
            for r in conn.execute(
                "SELECT relname, relrowsecurity FROM pg_class WHERE relnamespace = current_schema()::regnamespace"
                " AND relkind = 'r'"
            )
        }
        assert all(rls[t] for t in ("roadmaps", "day_types", "day_type_goals", "plan_periods"))
        public_exec = conn.execute(
            "SELECT has_function_privilege('public', 'create_plan(date, date, date, text)', 'EXECUTE') AS e"
        ).fetchone()["e"]
        assert public_exec is False
