"""MOL-85: rota /api/agenda sobre o banco do test_plan_api (conteúdo do seed, plano de 13/12/2026
a 28/02/2027, períodos sintéticos). llm-apps-01 foi feito em 12/12 (antes do plano),
llm-apps-03 está em andamento, sem minutos registrados nele.

Horas do seed em llm-apps: 02 = 3h, 03 = 4h, 04 = 3h, 05 = 4h, 06 = 3h.
Metas nesse banco: 13/12 (domingo, férias do trabalho) 3h; 14/12 (segunda, férias do trabalho)
6h; 15/12 (terça, trabalho sem faculdade) 3h; 11/01/2027 é Off.
"""
from datetime import datetime

from app import seed
from test_plan_api import client, set_now  # noqa: F401 (fixture)


def at(iso: str) -> datetime:
    return datetime.fromisoformat(iso + "+00:00")


def plan_of(day: dict) -> list[tuple[str, int]]:
    return [(it["id"], it["minutes"]) for it in day["items"]]


def test_today_before_the_plan_is_outside_and_the_rest_does_not_fit(client):
    # Plano curto (13 a 15/12, 12 h de meta): só llm-apps já passa disso, seja qual for o seed.
    assert client.put("/api/plan", json={"end_date": "2026-12-15"}).status_code == 200
    ag = client.get("/api/agenda").json()
    assert (ag["today"], ag["from"], ag["to"], ag["session_min"]) == ("2026-12-12", "2026-12-12", "2026-12-12", 45)
    assert (ag["topics_total"], ag["topics_done"]) == (len(seed.NODES), 0)
    (day,) = ag["days"]
    assert (day["when"], day["in_plan"], day["kind"], day["goal_min"], day["studied_min"]) == (
        "today", False, "outside", None, 90)
    # llm-apps-01 foi feito hoje (12/12), sem sessão no item: fica no histórico do dia, sem minutos.
    assert plan_of(day) == [("llm-apps-01", 0)]
    # O que sobra depois de 15/12 vai para unscheduled e não há data de fim.
    assert ag["finish_date"] is None
    assert ag["unscheduled_items"] > 0
    assert 0 < ag["unscheduled_min"] < ag["left_min"]


def test_first_days_fill_the_goal_with_item_hours_and_split_items(client):
    days = client.get("/api/agenda?from=2026-12-13&to=2026-12-15").json()["days"]
    assert [d["goal_min"] for d in days] == [180, 360, 180]
    assert plan_of(days[0]) == [("llm-apps-02", 180)]
    assert plan_of(days[1]) == [("llm-apps-03", 240), ("llm-apps-04", 120)]
    assert plan_of(days[2]) == [("llm-apps-04", 60), ("llm-apps-05", 120)]
    first = days[1]["items"][0]
    assert {k: first[k] for k in ("id", "status", "section_id", "estimate_min", "minutes", "studied_min",
                                  "left_min", "session_min", "continued", "finishes")} == {
        "id": "llm-apps-03", "status": "in_progress", "section_id": "ai", "estimate_min": 240,
        "minutes": 240, "studied_min": 0, "left_min": 240, "session_min": 45, "continued": False, "finishes": True}
    assert first["node_title"]
    split, again = days[1]["items"][1], days[2]["items"][0]
    assert (split["continued"], split["finishes"]) == (False, False)
    assert (again["continued"], again["finishes"]) == (True, True)
    (topic,) = days[1]["topics"]
    # Dias do tópico: 12/12 (01 concluído, histórico), 13/12 a 21/12 (agenda, 33 h).
    assert (topic["node_id"], topic["status"], topic["day_index"], topic["day_count"], topic["minutes"]) == (
        "llm-apps", "in_progress", 3, 10, 360)
    assert [(d["planned_min"], d["items_count"], d["items_finishing"], d["topics_count"]) for d in days] == [
        (180, 1, 1, 1), (360, 2, 1, 1), (180, 2, 1, 1)]


def test_off_day_and_day_after_the_plan_have_no_items(client):
    off = client.get("/api/agenda?date=2027-01-11").json()["days"][0]
    assert (off["kind"], off["goal_min"], off["items"], off["planned_min"], off["when"]) == (
        "off", None, [], 0, "future")
    after = client.get("/api/agenda?date=2027-03-01").json()["days"][0]
    assert (after["in_plan"], after["kind"], after["items"]) == (False, "outside", [])


def test_partly_studied_item_enters_with_what_is_left(client, monkeypatch):
    set_now(monkeypatch, at("2026-12-13T15:00:00"))
    for minutes in (45, 45):
        assert client.post("/api/sessions", json={"minutes": minutes, "item_id": "llm-apps-03"}).status_code == 201
    ag = client.get("/api/agenda?from=2026-12-13&to=2026-12-14").json()
    today, tomorrow = ag["days"]
    # Hoje: 90 min já feitos no 03, faltam 90 da meta de 3h. O 02 (3h) cabe só em parte.
    assert plan_of(today) == [("llm-apps-02", 90), ("llm-apps-03", 90)]
    done = today["items"][1]
    assert (done["studied_min"], done["left_min"], done["continued"]) == (90, 150, False)
    assert (today["studied_min"], today["planned_min"]) == (90, 180)
    assert plan_of(tomorrow)[:2] == [("llm-apps-02", 90), ("llm-apps-03", 150)]
    assert (tomorrow["items"][1]["continued"], tomorrow["items"][1]["finishes"]) == (True, True)


def test_day_closes_at_midnight_in_sao_paulo(client, monkeypatch):
    set_now(monkeypatch, at("2026-12-14T02:30:00"))  # 13/12, 23:30 em São Paulo
    assert client.post("/api/sessions", json={"minutes": 60, "item_id": "llm-apps-02"}).status_code == 201
    assert client.put("/api/items/pythonic-01/status", json={"status": "done"}).status_code == 200
    days = client.get("/api/agenda?from=2026-12-13&to=2026-12-14").json()["days"]
    assert days[0]["when"] == "today"
    assert plan_of(days[0]) == [("llm-apps-02", 180), ("pythonic-01", 0)]
    assert plan_of(days[1])[:1] == [("llm-apps-03", 240)]

    set_now(monkeypatch, at("2026-12-14T03:00:00"))  # 14/12, 00:00 em São Paulo: 13/12 fechou
    days = client.get("/api/agenda?from=2026-12-13&to=2026-12-14").json()["days"]
    # 13/12 guarda só o que aconteceu; o que faltou passa para hoje.
    assert (days[0]["when"], plan_of(days[0])) == ("past", [("llm-apps-02", 60), ("pythonic-01", 0)])
    assert days[1]["when"] == "today"
    assert plan_of(days[1]) == [("llm-apps-02", 120), ("llm-apps-03", 240)]
    assert days[1]["items"][0]["continued"] is True


def test_agenda_matches_the_projected_finish(client, monkeypatch):
    set_now(monkeypatch, at("2026-12-13T15:00:00"))
    client.post("/api/sessions", json={"minutes": 50, "item_id": "llm-apps-03"})
    summary = client.get("/api/summary").json()
    ag = client.get("/api/agenda").json()
    assert round(ag["left_min"] / 60, 1) == summary["hours_left"]
    # Plano fictício deste banco (até 28/02/2027): as 199,5 h do seed cabem, com folga.
    assert (ag["finish_date"], summary["projected_finish"], summary["pace"]) == ("2027-02-13", "2027-02-13", "no_ritmo")
    # Com um plano longo o bastante, o último minuto da agenda cai na data da previsão.
    assert client.put("/api/plan", json={"end_date": "2028-12-31"}).status_code == 200
    ag = client.get("/api/agenda").json()
    assert ag["unscheduled_items"] == 0
    assert ag["finish_date"] == client.get("/api/summary").json()["projected_finish"]
    last = client.get(f"/api/agenda?date={ag['finish_date']}").json()["days"][0]
    assert last["items"][-1]["finishes"] is True


def test_query_limits(client):
    assert client.get("/api/agenda?date=2026-12-13&from=2026-12-13").status_code == 422
    assert client.get("/api/agenda?from=2026-12-15&to=2026-12-13").status_code == 422
    assert client.get("/api/agenda?from=2026-12-13&to=2028-01-17").status_code == 422  # 401 dias
    assert client.get("/api/agenda?date=abc").status_code == 422
    ok = client.get("/api/agenda?from=2026-12-13&to=2028-01-16").json()  # 400 dias
    assert len(ok["days"]) == 400
    end = client.get("/api/agenda?from=9999-12-01&to=9999-12-31")
    assert end.status_code == 200
    assert len(end.json()["days"]) == 31
    only_to = client.get("/api/agenda?to=2026-12-14").json()
    assert (only_to["from"], len(only_to["days"])) == ("2026-12-12", 3)
