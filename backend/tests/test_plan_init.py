"""MOL-77: plano de exemplo de um clone novo e start do app sem apagar o plano (M3, M7, E15)."""
from datetime import date, datetime, timedelta
from zoneinfo import ZoneInfo

from fastapi.testclient import TestClient

from app import main
from app.db import connect_direct
from conftest import drop_all_tables


def _goals(conn):
    rows = conn.execute("SELECT day_type_id, day_class, valid_from, minutes FROM day_type_goals").fetchall()
    return {(r["day_type_id"], r["day_class"]): (r["valid_from"], r["minutes"]) for r in rows}


def test_m3_e15_fresh_clone_gets_example_plan_without_periods():
    drop_all_tables()
    with TestClient(main.app):
        pass
    with connect_direct() as conn:
        (roadmap,) = conn.execute("SELECT * FROM roadmaps").fetchall()
        start = roadmap["start_date"]
        assert start in {datetime.now(ZoneInfo("America/Sao_Paulo")).date() - timedelta(days=i) for i in (0, 1)}
        assert roadmap["end_date"] == start + timedelta(weeks=12, days=-1)
        assert conn.execute("SELECT count(*) AS n FROM plan_periods").fetchone()["n"] == 0
        assert conn.execute("SELECT count(*) AS n FROM periods").fetchone()["n"] == 0
        assert conn.execute("SELECT count(*) AS n FROM settings").fetchone()["n"] == 0
        goals = _goals(conn)
    assert len(goals) == 9
    assert {v for v, _ in goals.values()} == {start}
    # E15: "Trabalho e faculdade" começa com 60 em todas as classes.
    assert [goals[("ai-engineer-work-college", c)][1] for c in ("weekday", "saturday", "sunday")] == [60, 60, 60]


def test_m7_restart_keeps_periods_and_goals():
    drop_all_tables()
    with TestClient(main.app):
        pass
    with connect_direct() as conn:
        conn.execute(
            """INSERT INTO plan_periods (id, roadmap_id, day_type_id, start_date, end_date, label)
               VALUES ('p-teste', 'ai-engineer', 'ai-engineer-off', '2031-03-03', '2031-03-05', 'Off')"""
        )
        conn.execute(
            """INSERT INTO day_type_goals (day_type_id, day_class, valid_from, minutes)
               VALUES ('ai-engineer-work-college', 'weekday', '2031-03-03', 240)"""
        )
        conn.execute("INSERT INTO periods VALUES ('antigo', '2031-01-01', '2031-01-02', 'off', 'Off')")
        conn.execute("INSERT INTO settings VALUES ('goal_work_min', '120')")
        before = {
            t: conn.execute(f"SELECT * FROM {t} ORDER BY 1, 2").fetchall()
            for t in ("roadmaps", "day_types", "day_type_goals", "plan_periods", "periods", "settings")
        }
    with TestClient(main.app):
        pass
    with connect_direct() as conn:
        after = {t: conn.execute(f"SELECT * FROM {t} ORDER BY 1, 2").fetchall() for t in before}
    assert after == before


def test_today_follows_the_roadmap_timezone(monkeypatch):
    # 02:30 UTC de 13/12 ainda é 12/12 em São Paulo (UTC-3).
    monkeypatch.setattr(main, "clock", lambda: datetime.fromisoformat("2026-12-13T02:30:00+00:00"))
    assert main.today("America/Sao_Paulo") == date(2026, 12, 12)
    assert main.today("UTC") == date(2026, 12, 13)
