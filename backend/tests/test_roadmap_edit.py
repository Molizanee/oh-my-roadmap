"""MOL-91: tela "Editar roadmap" (básico, metas, horário, períodos e prévia "Como vai ficar").

Mesmo banco de partida do test_plan_api (plano de 13/12/2026 a 28/02/2027, metas desde 13/12).
"""
from datetime import date, datetime

import psycopg
import pytest

from app import engine
from app.db import connect_direct
from test_plan_api import client, set_now  # noqa: F401 (fixture)

ON_START = datetime.fromisoformat("2026-12-13T15:00:00+00:00")  # 13/12, dia em que as metas começam
LATER = datetime.fromisoformat("2026-12-20T15:00:00+00:00")
WORK_ONLY = "ai-engineer-work-only"
OFF = "ai-engineer-off"
VACATION = "ai-engineer-work-vacation"
D = date.fromisoformat


def snapshot():
    with connect_direct() as conn:
        return {t: conn.execute(f"SELECT * FROM {t} ORDER BY 1").fetchall()  # noqa: S608 (nomes fixos)
                for t in ("roadmaps", "day_types", "day_type_goals", "plan_periods", "sessions", "progress")}


def draft(client, **over):
    """Rascunho igual ao que está salvo (a tela abre assim)."""
    plan = client.get("/api/plan").json()
    body = {
        "start_date": plan["start_date"],
        "end_date": plan["end_date"],
        "goals": {},
        "periods": [{k: p[k] for k in ("id", "day_type_id", "start_date", "end_date", "label")} for p in plan["periods"]],
    }
    return {**body, **over}


# ---------------------------------------------------------------- motor (funções puras)

def test_apply_goal_keeps_past_and_drops_future_rows():
    rows = [(D("2026-12-13"), 180), (D("2027-01-10"), 240)]
    assert engine.apply_goal(rows, D("2026-12-13"), D("2026-12-20"), 60) == [
        (D("2026-12-13"), 180), (D("2026-12-20"), 60)]
    # plano antes das metas e troca no dia em que elas começam (M1): o passado fica com a meta antiga
    assert engine.apply_goal([(D("2026-12-13"), 180)], D("2026-12-05"), D("2026-12-13"), 60) == [
        (D("2026-12-05"), 180), (D("2026-12-13"), 60)]
    # metas que começam depois de hoje
    assert engine.apply_goal([(D("2026-12-20"), 180)], D("2026-12-05"), D("2026-12-13"), 60) == [
        (D("2026-12-05"), 180), (D("2026-12-13"), 60)]
    # plano ainda não começou: vale desde o início, sem linha extra
    assert engine.apply_goal([(D("2027-01-01"), 180)], D("2027-01-01"), D("2027-01-01"), 60) == [(D("2027-01-01"), 60)]
    assert engine.apply_goal([], D("2027-01-01"), D("2027-01-05"), 60) == [(D("2027-01-05"), 60)]


def test_overlapping_period_only_same_type():
    periods = [
        {"id": "a", "day_type_id": OFF, "start_date": D("2027-01-10"), "end_date": D("2027-01-15"), "label": "Viagem"},
        {"id": "b", "day_type_id": VACATION, "start_date": D("2027-01-01"), "end_date": D("2027-01-31"), "label": ""},
    ]
    assert engine.overlapping_period(periods, OFF, D("2027-01-15"), D("2027-01-20"))["id"] == "a"
    assert engine.overlapping_period(periods, OFF, D("2027-01-16"), D("2027-01-20")) is None
    assert engine.overlapping_period(periods, OFF, D("2027-01-10"), D("2027-01-12"), exclude_id="a") is None
    assert engine.overlapping_period(periods, WORK_ONLY, D("2027-01-10"), D("2027-01-12")) is None


def test_segments_group_days_with_same_type_and_label():
    plan = engine.Plan(
        start=D("2030-03-04"), end=D("2030-03-13"), default_day_type_id="w",
        day_types={"w": {"id": "w", "kind": "work_only", "name": "Trabalho"},
                   "o": {"id": "o", "kind": "off", "name": "Off"}},
        periods=[{"id": "p", "day_type_id": "o", "start_date": D("2030-03-06"), "end_date": D("2030-03-07"), "label": "Folga"}],
    )
    assert [(s["start_date"], s["end_date"], s["days"], s["kind"]) for s in engine.segments(plan)] == [
        ("2030-03-04", "2030-03-05", 2, "work_only"),
        ("2030-03-06", "2030-03-07", 2, "off"),
        ("2030-03-08", "2030-03-13", 6, "work_only"),
    ]


# ---------------------------------------------------------------- básico

def test_put_plan_saves_title_and_objective(client):
    r = client.put("/api/plan", json={"title": "  Roadmap de exemplo ", "objective": " Aprender o básico "})
    assert r.status_code == 200
    plan = r.json()
    assert (plan["title"], plan["objective"]) == ("Roadmap de exemplo", "Aprender o básico")
    assert client.get("/api/summary").json()["objective"] == "Aprender o básico"
    # campos ausentes não mudam
    plan = client.put("/api/plan", json={"end_date": "2027-03-31"}).json()
    assert (plan["title"], plan["end_date"]) == ("Roadmap de exemplo", "2027-03-31")
    assert client.put("/api/plan", json={"title": "   "}).status_code == 422
    assert client.put("/api/plan", json={"title": "x" * 121}).status_code == 422
    assert client.put("/api/plan", json={"start_date": "2027-04-01"}).status_code == 422  # depois do fim


def test_end_auto_uses_the_projection_once(client):
    summary = client.get("/api/summary").json()
    preview = client.post("/api/plan/preview", json=draft(client, end_date=None)).json()
    assert preview["end_auto"] is True
    assert preview["pace"] is None
    assert preview["days_late"] is None
    plan = client.put("/api/plan", json={"end_auto": True}).json()
    assert plan["end_date"] == preview["end_date"] == preview["projected_finish"] == summary["projected_finish"]
    # o fim não é recalculado depois: mudar uma meta não mexe no fim salvo
    client.put(f"/api/day-types/{WORK_ONLY}/goal", json={"weekday": 60, "saturday": 60, "sunday": 60})
    assert client.get("/api/plan").json()["end_date"] == plan["end_date"]


# ---------------------------------------------------------------- horário

def test_day_type_schedule_is_plain_text(client):
    r = client.put(f"/api/day-types/{WORK_ONLY}", json={"schedule": " 06:00 a 09:00, antes do trabalho "})
    assert r.status_code == 200
    assert r.json()["schedule"] == "06:00 a 09:00, antes do trabalho"
    types = {t["id"]: t for t in client.get("/api/plan").json()["day_types"]}
    assert types[WORK_ONLY]["schedule"] == "06:00 a 09:00, antes do trabalho"
    assert types[VACATION]["schedule"] == ""
    assert client.put(f"/api/day-types/{WORK_ONLY}", json={"schedule": "x" * 61}).status_code == 422
    assert client.put("/api/day-types/nao-existe", json={"schedule": "x"}).status_code == 404


def test_migration_0003_adds_empty_schedule_with_limit(client):
    with connect_direct() as conn:
        assert {r["schedule"] for r in conn.execute("SELECT schedule FROM day_types")} == {""}
        with pytest.raises(psycopg.errors.CheckViolation):
            conn.execute("UPDATE day_types SET schedule = %s WHERE id = %s", ("x" * 61, WORK_ONLY))


# ---------------------------------------------------------------- períodos

def test_periods_of_same_type_cannot_overlap(client):
    body = {"day_type_id": OFF, "start_date": "2027-01-15", "end_date": "2027-01-20", "label": "Folga"}
    r = client.post("/api/periods", json=body)
    assert r.status_code == 422
    assert "Off" in r.json()["detail"]
    assert "11/01/2027 a 17/01/2027" in r.json()["detail"]
    # tipo diferente pode se cruzar: vale o mais específico
    r = client.post("/api/periods", json={**body, "day_type_id": VACATION})
    assert r.status_code == 201
    vac = r.json()["id"]
    days = {d["date"]: d["kind"] for d in client.get("/api/days", params={"from": "2027-01-15", "to": "2027-01-18"}).json()}
    assert days == {"2027-01-15": "off", "2027-01-16": "off", "2027-01-17": "off", "2027-01-18": "work_vacation"}
    # editar o próprio período não conflita com ele mesmo
    assert client.put(f"/api/periods/{vac}", json={**body, "day_type_id": VACATION, "end_date": "2027-01-22"}).status_code == 200
    # mas não pode ir para cima de outro do mesmo tipo
    r = client.put(f"/api/periods/{vac}", json={**body, "day_type_id": VACATION, "start_date": "2027-01-08"})
    assert r.status_code == 422
    assert "04/01/2027 a 10/01/2027" in r.json()["detail"]
    # encostar (um termina, o outro começa no dia seguinte) pode
    assert client.post("/api/periods", json={**body, "start_date": "2027-01-18", "end_date": "2027-01-19"}).status_code == 201


# ---------------------------------------------------------------- prévia

def test_preview_writes_nothing_and_matches_the_card(client, monkeypatch):
    set_now(monkeypatch, LATER)
    before = snapshot()
    plan = client.get("/api/plan").json()
    summary = client.get("/api/summary").json()
    r = client.post("/api/plan/preview", json=draft(client))
    assert r.status_code == 200
    p = r.json()
    assert p["totals"] == plan["totals"]
    assert (p["projected_finish"], p["pace"]) == (summary["projected_finish"], summary["pace"])
    assert p["end_auto"] is False
    assert sum(s["days"] for s in p["segments"]) == plan["totals"]["days"]
    # mudar metas, períodos e datas no rascunho
    changed = draft(client, end_date="2027-03-31", goals={WORK_ONLY: {"weekday": 60, "saturday": 60, "sunday": 60}},
                    periods=[{"day_type_id": OFF, "start_date": "2027-03-01", "end_date": "2027-03-31", "label": "Pausa"}])
    p2 = client.post("/api/plan/preview", json=changed).json()
    assert p2["totals"]["days"] == plan["totals"]["days"] + 31
    assert p2["segments"][-1]["label"] == "Pausa"
    assert snapshot() == before


def test_preview_days_late(client, monkeypatch):
    set_now(monkeypatch, LATER)
    p = client.post("/api/plan/preview", json=draft(client, end_date="2026-12-31")).json()
    finish = D(p["projected_finish"])
    assert p["pace"] == "atrasado"
    assert p["days_late"] == (finish - D("2026-12-31")).days > 0


@pytest.mark.parametrize("change", [
    {"end_date": "2026-12-01"},
    {"end_date": "2030-12-31"},  # mais de 3 anos
    {"goals": {OFF: {"weekday": 60, "saturday": 60, "sunday": 60}}},
    {"goals": {WORK_ONLY: {"weekday": 90, "saturday": 60, "sunday": 60}}},  # fora das opções
    {"periods": [{"day_type_id": OFF, "start_date": "2027-01-05", "end_date": "2027-01-01", "label": ""}]},
    {"periods": [{"day_type_id": "nao-existe", "start_date": "2027-01-01", "end_date": "2027-01-02", "label": ""}]},
    {"periods": [{"day_type_id": OFF, "start_date": "2027-01-01", "end_date": "2027-01-05", "label": "A"},
                 {"day_type_id": OFF, "start_date": "2027-01-05", "end_date": "2027-01-09", "label": "B"}]},
])
def test_preview_validation(client, change):
    r = client.post("/api/plan/preview", json=draft(client, **change))
    assert r.status_code == 422


def test_preview_overlap_message_names_the_period(client):
    periods = [{"day_type_id": OFF, "start_date": "2027-01-01", "end_date": "2027-01-05", "label": "Viagem"},
               {"day_type_id": OFF, "start_date": "2027-01-04", "end_date": "2027-01-09", "label": "Outra"}]
    r = client.post("/api/plan/preview", json=draft(client, periods=periods))
    assert r.status_code == 422
    assert "Viagem" in r.json()["detail"]
    assert "01/01/2027 a 05/01/2027" in r.json()["detail"]


# ---------------------------------------------------------------- metas: plano antes das metas

def test_goal_change_with_plan_before_goals_keeps_past_days(client, monkeypatch):
    """Plano começa em 05/12, metas em 13/12 e a troca é salva em 13/12 (M1): nenhum dia antes
    de hoje muda, e a prévia bate com o que fica salvo."""
    client.put("/api/plan", json={"start_date": "2026-12-05"})
    set_now(monkeypatch, ON_START)
    past = client.get("/api/days", params={"from": "2026-12-05", "to": "2026-12-12"}).json()
    streak = client.get("/api/streak").json()
    goals = {"weekday": 60, "saturday": 60, "sunday": 60}

    preview = client.post("/api/plan/preview", json=draft(client, goals={WORK_ONLY: goals})).json()
    assert client.put(f"/api/day-types/{WORK_ONLY}/goal", json=goals).status_code == 200
    plan = client.get("/api/plan").json()

    assert client.get("/api/days", params={"from": "2026-12-05", "to": "2026-12-12"}).json() == past
    after = client.get("/api/streak").json()
    assert (after["current"], after["shields"]) == (streak["current"], streak["shields"])
    assert preview["totals"] == plan["totals"]
    assert preview["projected_finish"] == plan["projected_finish"]
    future = client.get("/api/days", params={"from": "2026-12-13", "to": "2026-12-31"}).json()
    assert all(d["goal_min"] == 60 for d in future if d["day_type_id"] == WORK_ONLY)
