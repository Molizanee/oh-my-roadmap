"""MOL-77: rotas do plano sobre um banco migrado da 0001 (E9, E10, M8, M9, M10 e rotas novas).

Banco de partida: o mesmo do test_migration_0002 (períodos sintéticos, sessões em 11 e 12/12,
um item feito em 12/12). Relógio fixo, trocado por teste quando precisa.
"""
from datetime import date, datetime, timedelta

import pytest
from fastapi.testclient import TestClient

from app import main
from app.db import connect_direct
from conftest import drop_all_tables
from test_migration_0002 import legacy_db

BEFORE_START = datetime.fromisoformat("2026-12-12T15:00:00+00:00")  # 12/12, 12h em São Paulo
SATURDAY = datetime.fromisoformat("2026-12-19T15:00:00+00:00")  # sábado, férias da faculdade, sem período
WORK_ONLY = "ai-engineer-work-only"


@pytest.fixture
def client(monkeypatch):
    legacy_db()
    with connect_direct() as conn:
        before = {
            "total_studied_min": conn.execute("SELECT sum(minutes) AS m FROM sessions").fetchone()["m"],
            "items_done": conn.execute("SELECT count(*) AS n FROM progress WHERE status = 'done'").fetchone()["n"],
        }
    monkeypatch.setattr(main, "clock", lambda: BEFORE_START)
    with TestClient(main.app) as c:
        c.before = before
        yield c
    drop_all_tables()


def set_now(monkeypatch, when: datetime):
    monkeypatch.setattr(main, "clock", lambda: when)


def test_get_plan(client):
    plan = client.get("/api/plan").json()
    assert (plan["start_date"], plan["end_date"], plan["today"]) == ("2026-12-13", "2027-02-28", "2026-12-12")
    assert plan["timezone"] == "America/Sao_Paulo"
    assert plan["goal_options"] == [60, 120, 180, 240, 360, 480]
    types = {t["id"]: t for t in plan["day_types"]}
    assert types[WORK_ONLY]["goals"] == {"weekday": 180, "saturday": 360, "sunday": 180}
    assert types[WORK_ONLY]["goal_history"] == [
        {"valid_from": "2026-12-13", "weekday": 180, "saturday": 360, "sunday": 180}]
    assert types["ai-engineer-work-college"]["goal_min"] == 60  # E15 pela API
    assert (types["ai-engineer-off"]["goal_min"], types["ai-engineer-off"]["goals"]) == (None, None)
    assert len(plan["periods"]) == 5
    totals = plan["totals"]
    assert (totals["days"], totals["off_days"], totals["study_days"]) == (78, 10, 68)
    assert totals["total_min"] == sum(r["minutes"] for r in totals["by_day_type"])
    assert plan["pace"] in {"no_ritmo", "atrasado", "sem_previsao"}


def test_m8_m9_summary_keeps_totals_and_days_before_start_are_outside(client, monkeypatch):
    summary = client.get("/api/summary").json()
    assert summary["total_studied_min"] == client.before["total_studied_min"] == 210
    assert summary["items_done"] == client.before["items_done"] == 1
    assert (summary["today_kind"], summary["today_goal_min"]) == ("outside", 0)
    assert summary["plan_start"] == "2026-12-13"
    assert "settings" not in summary

    days = client.get("/api/days", params={"from": "2026-12-11", "to": "2026-12-13"}).json()
    assert [(d["date"], d["in_plan"], d["goal_min"], d["studied_min"]) for d in days] == [
        ("2026-12-11", False, None, 120),
        ("2026-12-12", False, None, 90),
        ("2026-12-13", True, 180, 0),  # domingo, Trabalho sem faculdade
    ]

    set_now(monkeypatch, SATURDAY)
    summary = client.get("/api/summary").json()
    assert (summary["today_kind"], summary["today_goal_min"]) == ("work_only", 360)


def test_m10_item_done_before_start_is_not_planned_again(client):
    nodes = client.get("/api/roadmap").json()["nodes"]
    items = [it for n in nodes for it in n["items"]]
    done = [it for it in items if it["status"] == "done"]
    assert len(done) == 1
    # Sem sessões com item: o que falta é a estimativa inteira dos itens não concluídos.
    expected = sum(it["hours"] for it in items if it["status"] in ("pending", "in_progress"))
    assert client.get("/api/summary").json()["hours_left"] == round(expected, 1)
    # Nenhum tópico cai antes do início do plano.
    assert all(n["projected_end"] is None or n["projected_end"] >= "2026-12-13" for n in nodes)


def test_e9_off_has_no_goal(client):
    r = client.put("/api/day-types/ai-engineer-off/goal", json={"weekday": 60, "saturday": 60, "sunday": 60})
    assert r.status_code == 422


@pytest.mark.parametrize("bad", [90, 300, 600, 0])
def test_e10_goal_must_be_one_of_the_options(client, bad):
    for cls in ("weekday", "saturday", "sunday"):
        body = {"weekday": 60, "saturday": 60, "sunday": 60, cls: bad}
        assert client.put(f"/api/day-types/{WORK_ONLY}/goal", json=body).status_code == 422


def test_e10_goal_needs_all_three_classes(client):
    r = client.put(f"/api/day-types/{WORK_ONLY}/goal", json={"weekday": 60, "saturday": 60})
    assert r.status_code == 422


def test_goal_of_unknown_day_type_is_404(client):
    r = client.put("/api/day-types/nao-existe/goal", json={"weekday": 60, "saturday": 60, "sunday": 60})
    assert r.status_code == 404


def test_goal_change_keeps_past_days(client, monkeypatch):
    # Antes do início: a troca vale desde o início (sobrescreve as metas iniciais).
    r = client.put(f"/api/day-types/{WORK_ONLY}/goal", json={"weekday": 240, "saturday": 480, "sunday": 240})
    assert r.status_code == 200
    assert r.json()["goal_history"] == [
        {"valid_from": "2026-12-13", "weekday": 240, "saturday": 480, "sunday": 240}]

    # Depois do início: vale a partir de hoje; ontem continua com a meta antiga.
    set_now(monkeypatch, SATURDAY)
    client.put(f"/api/day-types/{WORK_ONLY}/goal", json={"weekday": 120, "saturday": 120, "sunday": 120})
    r = client.put(f"/api/day-types/{WORK_ONLY}/goal", json={"weekday": 180, "saturday": 180, "sunday": 180})
    body = r.json()
    assert [h["valid_from"] for h in body["goal_history"]] == ["2026-12-13", "2026-12-19"]  # upsert no mesmo dia
    assert body["goals"] == {"weekday": 180, "saturday": 180, "sunday": 180}
    days = client.get("/api/days", params={"from": "2026-12-18", "to": "2026-12-19"}).json()
    assert [d["goal_min"] for d in days] == [240, 180]


def test_b1_goal_change_with_plan_started_before_first_goal(client):
    # B1: plano começa em 05/12, metas iniciais valem desde 13/12 e hoje é 12/12. Salvar a meta
    # não pode mudar os dias passados (05 a 09/12 são Trabalho e faculdade) e tem que valer para
    # os dias futuros desse tipo.
    college = "ai-engineer-work-college"
    assert client.put("/api/plan", json={"start_date": "2026-12-05"}).status_code == 200
    past = {"from": "2026-12-05", "to": "2026-12-11"}
    future = {"from": "2026-12-13", "to": "2027-02-28"}
    past_before = [(d["date"], d["day_type_id"], d["goal_min"]) for d in client.get("/api/days", params=past).json()]
    assert ("2026-12-05", college, 60) in past_before
    future_before = {d["date"]: d["goal_min"] for d in client.get("/api/days", params=future).json()}

    goals = {"weekday": 120, "saturday": 240, "sunday": 180}
    r = client.put(f"/api/day-types/{college}/goal", json=goals)
    assert r.status_code == 200
    assert r.json()["goals"] == goals

    past_after = [(d["date"], d["day_type_id"], d["goal_min"]) for d in client.get("/api/days", params=past).json()]
    assert past_after == past_before
    future_after = client.get("/api/days", params=future).json()
    ours = [d for d in future_after if d["day_type_id"] == college]
    assert ours, "o intervalo precisa ter dias de Trabalho e faculdade"
    for d in ours:
        cls = {6: "saturday", 7: "sunday"}.get(date.fromisoformat(d["date"]).isoweekday(), "weekday")
        assert d["goal_min"] == goals[cls], d["date"]
    assert all(d["goal_min"] == future_before[d["date"]] for d in future_after if d["day_type_id"] != college)


COLLEGE = "ai-engineer-work-college"


def past_state(client, start: str, today: str) -> dict:
    """Tudo que os dias de `start` até ontem mostram: meta, status do streak, minutos e totais."""
    yesterday = (date.fromisoformat(today) - timedelta(days=1)).isoformat()
    days = client.get("/api/days", params={"from": start, "to": yesterday}).json()
    n = (date.fromisoformat(today) - date.fromisoformat(start)).days + 1
    st = client.get("/api/streak", params={"days": n}).json()
    summary = client.get("/api/summary").json()
    return {
        "days": [(d["date"], d["day_type_id"], d["goal_min"], d["studied_min"]) for d in days],
        "goal_total": sum(d["goal_min"] or 0 for d in days),
        "streak_days": [(d["date"], d["status"], d["goal_min"]) for d in st["days"] if d["date"] < today],
        "streak": (st["current"], st["shields"], st["met_total"]),
        "summary": (summary["streak_days"], summary["shields"], summary["total_studied_min"]),
    }


@pytest.mark.parametrize(
    ("now", "goals_from", "first_goal", "new_goals"),
    [
        # M1: plano começa em 05/12, metas em 13/12 e a meta é salva em 13/12.
        ("2026-12-13T15:00:00+00:00", None, None, {"weekday": 120, "saturday": 240, "sunday": 180}),
        # Item 7 do QA da c431da6: metas de 1h desde 12/12, troca para 2h em 12/12.
        ("2026-12-12T15:00:00+00:00", "2026-12-12", 60, {"weekday": 120, "saturday": 120, "sunday": 120}),
    ],
    ids=["metas-comecam-hoje", "qa-item-7"],
)
def test_m1_goal_saved_on_first_goal_day_keeps_past(client, monkeypatch, now, goals_from, first_goal, new_goals):
    # M1: com o plano começando antes das metas, salvar a meta no mesmo dia em que a primeira meta
    # começa não pode mudar os dias passados (meta, status, streak, shields e totais).
    assert client.put("/api/plan", json={"start_date": "2026-12-05"}).status_code == 200
    with connect_direct() as conn:
        if goals_from:
            conn.execute(
                "UPDATE day_type_goals SET valid_from = %s, minutes = %s WHERE day_type_id = %s",
                (goals_from, first_goal, COLLEGE),
            )
        # 05 a 07/12 batidos (1 shield), 08 sem estudo (o shield protege) e 09 a 11/12 batidos
        # (Trabalho e faculdade com 1h, depois Férias do trabalho com 6h; 11/12 já tinha 2h).
        extra = {"2026-12-05": 60, "2026-12-06": 60, "2026-12-07": 60, "2026-12-09": 60,
                 "2026-12-10": 360, "2026-12-11": 240}
        if now[:10] > "2026-12-12":
            extra["2026-12-12"] = 270  # sábado de férias, 6h (já tinha 1h30)
        for day, minutes in extra.items():
            conn.execute("INSERT INTO sessions (day, minutes, note, roadmap_id) SELECT %s, %s, '', id FROM roadmaps WHERE active",
                         (day, minutes))
    set_now(monkeypatch, datetime.fromisoformat(now))
    today = client.get("/api/plan").json()["today"]
    before = past_state(client, "2026-12-05", today)
    statuses = [s for _, s, _ in before["streak_days"]]
    assert statuses[:5] == ["met", "met", "met", "protected", "met"]
    assert all(s == "met" for s in statuses[5:])
    current, shields, _ = before["streak"]
    assert current == len(statuses) - 1  # o dia protegido não soma
    assert shields == 1

    r = client.put(f"/api/day-types/{COLLEGE}/goal", json=new_goals)
    assert r.status_code == 200
    assert r.json()["goals"] == new_goals

    assert past_state(client, "2026-12-05", today) == before
    future = client.get("/api/days", params={"from": today, "to": "2027-02-28"}).json()
    ours = [d for d in future if d["day_type_id"] == COLLEGE]
    assert ours, "o intervalo precisa ter dias de Trabalho e faculdade"
    for d in ours:
        cls = {6: "saturday", 7: "sunday"}.get(date.fromisoformat(d["date"]).isoweekday(), "weekday")
        assert d["goal_min"] == new_goals[cls], d["date"]


def test_periods_crud(client):
    body = {"day_type_id": "ai-engineer-off", "start_date": "2027-02-20", "end_date": "2027-02-21", "label": " Folga "}
    r = client.post("/api/periods", json=body)
    assert r.status_code == 201
    created = r.json()
    assert created["label"] == "Folga"
    assert created["id"].startswith("p-")
    days = client.get("/api/days", params={"from": "2027-02-20", "to": "2027-02-21"}).json()
    assert [(d["kind"], d["goal_min"], d["label"]) for d in days] == [("off", None, "Folga")] * 2

    pid = created["id"]
    r = client.put(f"/api/periods/{pid}", json={**body, "day_type_id": "ai-engineer-work-vacation"})
    assert r.status_code == 200
    assert r.json()["day_type_id"] == "ai-engineer-work-vacation"
    assert pid in {p["id"] for p in client.get("/api/periods").json()}

    assert client.delete(f"/api/periods/{pid}").status_code == 204
    assert client.delete(f"/api/periods/{pid}").status_code == 404
    assert client.put(f"/api/periods/{pid}", json=body).status_code == 404
    assert len(client.get("/api/periods").json()) == 5


def test_periods_are_capped_per_roadmap(client):
    def count():
        with connect_direct() as conn:
            return conn.execute("SELECT count(*) AS n FROM plan_periods").fetchone()["n"]

    with connect_direct() as conn:
        conn.execute(
            """INSERT INTO plan_periods (id, roadmap_id, day_type_id, start_date, end_date, label)
               SELECT 'cap-' || g, r.id, r.id || '-off', DATE '2027-01-01', DATE '2027-01-01', ''
               FROM roadmaps r, generate_series(1, %s - (SELECT count(*) FROM plan_periods)) g""",
            (main.MAX_PERIODS - 1,),
        )
    assert count() == main.MAX_PERIODS - 1
    # Datas livres a cada pedido: períodos do mesmo tipo não podem se cruzar (MOL-91).
    def body(start, end):
        return {"day_type_id": "ai-engineer-off", "start_date": start, "end_date": end, "label": ""}

    assert client.post("/api/periods", json=body("2027-02-20", "2027-02-21")).status_code == 201  # o 500º ainda entra
    r = client.post("/api/periods", json=body("2027-02-22", "2027-02-23"))
    assert r.status_code == 422
    assert r.json()["detail"] == "O roadmap pode ter no máximo 500 períodos"
    assert count() == main.MAX_PERIODS
    edit = client.put("/api/periods/cap-1", json=body("2027-02-24", "2027-02-25"))
    assert edit.status_code == 200  # editar continua liberado


@pytest.mark.parametrize(
    "change",
    [{"end_date": "2027-02-19"}, {"day_type_id": "nao-existe"}, {"start_date": "2027-13-01"}],
)
def test_period_validation(client, change):
    body = {"day_type_id": "ai-engineer-off", "start_date": "2027-02-20", "end_date": "2027-02-21", **change}
    assert client.post("/api/periods", json=body).status_code == 422


def test_days_range_and_limit(client):
    days = client.get("/api/days").json()
    assert len(days) == 78
    assert (days[0]["date"], days[-1]["date"]) == ("2026-12-13", "2027-02-28")
    assert days[0]["weekday"] == 7
    ok = client.get("/api/days", params={"from": "2027-01-01", "to": "2028-02-04"})  # 400 dias
    assert ok.status_code == 200
    assert len(ok.json()) == 400
    assert client.get("/api/days", params={"from": "2027-01-01", "to": "2028-02-05"}).status_code == 422
    assert client.get("/api/days", params={"from": "2027-01-02", "to": "2027-01-01"}).status_code == 422


def test_calendar_covers_today_and_marks_outside_days(client):
    cal = client.get("/api/calendar").json()
    assert (cal["start"], cal["end"], cal["today"]) == ("2026-12-13", "2027-02-28", "2026-12-12")
    first = cal["days"][0]
    assert (first["day"], first["kind"], first["goal_min"], first["studied_min"]) == ("2026-12-12", "outside", 0, 90)
    assert cal["days"][-1]["day"] == "2027-02-28"
    assert {d["kind"] for d in cal["days"]} >= {"outside", "work_only", "off", "work_vacation", "work_college"}


def test_sessions_default_to_today_and_refuse_future_days(client):
    r = client.post("/api/sessions", json={"minutes": 15})
    assert r.status_code == 201
    assert r.json()["day"] == "2026-12-12"
    assert client.post("/api/sessions", json={"day": "2026-12-13", "minutes": 15}).status_code == 422
    assert client.post("/api/sessions", json={"day": "2026-12-01", "minutes": 15}).status_code == 201


def test_sessions_with_item_fill_the_topic(client):
    node = client.get("/api/roadmap").json()["nodes"][0]
    item = node["items"][0]["id"]
    r = client.post("/api/sessions", json={"minutes": 25, "item_id": item})
    assert r.status_code == 201
    assert (r.json()["item_id"], r.json()["node_id"]) == (item, node["id"])
    assert client.post("/api/sessions", json={"minutes": 25, "item_id": "nao-existe"}).status_code == 404


def test_put_plan(client):
    assert client.put("/api/plan", json={"end_date": "2026-12-01"}).status_code == 422
    assert client.put("/api/plan", json={"timezone": "Marte/Base"}).status_code == 422
    r = client.put("/api/plan", json={"end_date": "2027-03-07", "timezone": "UTC"})
    assert r.status_code == 200
    assert (r.json()["end_date"], r.json()["timezone"], r.json()["totals"]["days"]) == ("2027-03-07", "UTC", 85)
    with connect_direct() as conn:
        assert conn.execute("SELECT count(*) AS n FROM sessions").fetchone()["n"] == 2


def test_put_plan_limits_length(client):
    # Teto de 3 anos (engine.PROJECTION_DAYS): um fim absurdo faria o motor percorrer milhões de dias.
    start = date(2026, 12, 13)
    longest = (start + timedelta(days=3 * 365)).isoformat()
    too_long = (start + timedelta(days=3 * 365 + 1)).isoformat()
    r = client.put("/api/plan", json={"end_date": too_long})
    assert r.status_code == 422
    assert r.json()["detail"] == "O plano pode ter no máximo 3 anos"
    assert client.get("/api/plan").json()["end_date"] == "2027-02-28"
    r = client.put("/api/plan", json={"end_date": longest})
    assert r.status_code == 200
    assert r.json()["totals"]["days"] == 3 * 365 + 1


def test_old_settings_route_is_gone(client):
    assert client.put("/api/settings", json={"goal_study_min": 1, "goal_work_min": 1}).status_code in {404, 405}


def test_today_uses_roadmap_timezone_for_sessions(client, monkeypatch):
    # 02:30 UTC de 13/12 ainda é 12/12 em São Paulo: 13/12 é amanhã e a sessão é recusada.
    set_now(monkeypatch, datetime.fromisoformat("2026-12-13T02:30:00+00:00"))
    assert client.get("/api/plan").json()["today"] == "2026-12-12"
    assert client.post("/api/sessions", json={"day": "2026-12-13", "minutes": 5}).status_code == 422
    assert date.fromisoformat(client.post("/api/sessions", json={"minutes": 5}).json()["day"]) == date(2026, 12, 12)
