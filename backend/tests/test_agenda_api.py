"""MOL-85: rota /api/agenda sobre o banco do test_plan_api (conteúdo do seed, plano de 13/12/2026
a 28/02/2027, períodos sintéticos). py-beginner-01 foi feito em 12/12 (antes do plano),
py-beginner-03 está em andamento.

Metas nesse banco: 13/12 (domingo, férias do trabalho) 3h = 4 itens; 14/12 (segunda, férias do
trabalho) 6h = 8 itens; 15/12 (terça, trabalho sem faculdade) 3h = 4 itens; 11/01/2027 é Off.
"""
from datetime import datetime

from app import seed
from test_plan_api import client, set_now  # noqa: F401 (fixture)


def at(iso: str) -> datetime:
    return datetime.fromisoformat(iso + "+00:00")


def item_ids(day: dict) -> list[str]:
    return [it["id"] for it in day["items"]]


def test_today_before_the_plan_is_outside(client):
    ag = client.get("/api/agenda").json()
    assert (ag["today"], ag["from"], ag["to"], ag["item_min"]) == ("2026-12-12", "2026-12-12", "2026-12-12", 45)
    assert (ag["topics_total"], ag["topics_done"], ag["unscheduled_items"]) == (len(seed.NODES), 0, 0)
    (day,) = ag["days"]
    assert (day["when"], day["in_plan"], day["kind"], day["goal_min"], day["items"]) == (
        "today", False, "outside", None, [])
    assert day["studied_min"] == 90


def test_first_days_follow_the_goal_and_roadmap_order(client):
    days = client.get("/api/agenda?from=2026-12-13&to=2026-12-15").json()["days"]
    assert [d["slots"] for d in days] == [4, 8, 4]
    assert item_ids(days[0]) == [f"py-beginner-0{i}" for i in range(2, 6)]
    assert item_ids(days[1]) == ["py-beginner-06", "py-beginner-07", "py-beginner-08"] + [
        f"py-intermediate-0{i}" for i in range(1, 6)]
    assert item_ids(days[2]) == ["py-intermediate-06", "py-intermediate-07", "py-intermediate-08", "algorithms-01"]
    first = days[0]["items"][1]
    assert (first["id"], first["status"], first["minutes"], first["section_id"]) == (
        "py-beginner-03", "in_progress", 45, "swe")
    assert first["node_title"]
    topics = {t["node_id"]: t for t in days[1]["topics"]}
    assert (topics["py-beginner"]["day_index"], topics["py-beginner"]["day_count"]) == (2, 2)
    assert (topics["py-intermediate"]["day_index"], topics["py-intermediate"]["day_count"]) == (1, 2)
    assert topics["py-beginner"]["status"] == "in_progress"
    assert (days[1]["topics_count"], days[1]["planned_min"]) == (2, 360)


def test_off_day_and_day_after_the_plan_have_no_items(client):
    off = client.get("/api/agenda?date=2027-01-11").json()["days"][0]
    assert (off["kind"], off["goal_min"], off["slots"], off["items"], off["when"]) == ("off", None, 0, [], "future")
    after = client.get("/api/agenda?date=2027-03-01").json()["days"][0]
    assert (after["in_plan"], after["kind"], after["items"]) == (False, "outside", [])


def test_item_done_early_takes_todays_slot_and_day_closes_at_midnight(client, monkeypatch):
    set_now(monkeypatch, at("2026-12-14T02:30:00"))  # 13/12, 23:30 em São Paulo
    assert client.put("/api/items/py-intermediate-01/status", json={"status": "done"}).status_code == 200
    days = client.get("/api/agenda?from=2026-12-13&to=2026-12-14").json()["days"]
    assert days[0]["when"] == "today"
    assert item_ids(days[0]) == ["py-beginner-02", "py-beginner-03", "py-beginner-04", "py-intermediate-01"]
    assert (days[0]["items_done"], days[0]["done_min"]) == (1, 45)
    assert item_ids(days[1])[:2] == ["py-beginner-05", "py-beginner-06"]
    assert "py-intermediate-01" not in item_ids(days[1])

    set_now(monkeypatch, at("2026-12-14T03:00:00"))  # 14/12, 00:00 em São Paulo: 13/12 fechou
    days = client.get("/api/agenda?from=2026-12-13&to=2026-12-14").json()["days"]
    assert (days[0]["when"], item_ids(days[0])) == ("past", ["py-intermediate-01"])
    # O que não foi feito em 13/12 passa para o dia seguinte.
    assert days[1]["when"] == "today"
    assert item_ids(days[1])[:3] == ["py-beginner-02", "py-beginner-03", "py-beginner-04"]


def test_studied_minutes_come_from_sessions(client, monkeypatch):
    set_now(monkeypatch, at("2026-12-13T15:00:00"))
    assert client.post("/api/sessions", json={"minutes": 45, "item_id": "py-beginner-02"}).status_code == 201
    day = client.get("/api/agenda").json()["days"][0]
    assert (day["date"], day["studied_min"]) == ("2026-12-13", 45)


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
