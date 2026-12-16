"""MOL-92 (PR B): "Novo roadmap" (POST /api/roadmaps e a prévia) e o R4 com um roadmap criado pela rota.

Mesmo banco de partida do test_multi_roadmap_api (plano ai-engineer, hoje 21/01/2027). Todos os
dados do roadmap novo são fictícios.
"""
import pytest

from app import main
from app.db import connect_direct
from test_multi_roadmap_api import NOW, activations, answers, client, counts, switch  # noqa: F401

GOALS = {
    "work_college": {"weekday": 60, "saturday": 120, "sunday": 180},
    "work_only": {"weekday": 120, "saturday": 240, "sunday": 120},
    "work_vacation": {"weekday": 360, "saturday": 360, "sunday": 180},
}
# Segunda 01/03/2027 a domingo 14/03/2027; a segunda semana é de férias, com o sábado Off.
PERIODS = [
    {"kind": "work_vacation", "start_date": "2027-03-08", "end_date": "2027-03-14", "label": "Férias"},
    {"kind": "off", "start_date": "2027-03-13", "end_date": "2027-03-13", "label": "Folga"},
]


def body(**over) -> dict:
    return {"title": " Rust ", "objective": "Aprender o básico", "start_date": "2027-03-01",
            "end_date": "2027-03-14", "goals": GOALS, "schedules": {"work_only": " 06:00 a 08:00 "},
            "periods": PERIODS, **over}


def create(client, **over) -> dict:
    r = client.post("/api/roadmaps", json=body(**over))
    assert r.status_code == 201, r.text
    return r.json()


def roadmap_ids() -> list[str]:
    with connect_direct() as conn:
        return [r["id"] for r in conn.execute("SELECT id FROM roadmaps ORDER BY id")]


def test_create_is_paused_and_changes_nothing_else(client):
    before, acts, data = answers(client), activations(), counts()
    out = create(client)
    rid = out["id"]
    assert rid.startswith("r-")
    assert len(rid) == 14
    assert out == {
        "id": rid, "title": "Rust", "status": "paused", "start_date": "2027-03-01", "end_date": "2027-03-14",
        "items_total": 0, "items_done": 0, "hours_left": 0, "projected_finish": None, "pace": "sem_previsao",
    }
    assert [(r["id"], r["status"]) for r in client.get("/api/roadmaps").json()] == [
        ("ai-engineer", "active"), (rid, "paused")]
    assert (answers(client), activations(), counts()) == (before, acts, data)
    with connect_direct() as conn:
        row = conn.execute("SELECT * FROM roadmaps WHERE id = %s", (rid,)).fetchone()
        types = conn.execute("SELECT id, kind, name, schedule FROM day_types WHERE roadmap_id = %s ORDER BY id",
                             (rid,)).fetchall()
        goals = conn.execute(
            """SELECT t.kind, g.day_class, g.valid_from::text AS vf, g.minutes FROM day_type_goals g
               JOIN day_types t ON t.id = g.day_type_id WHERE t.roadmap_id = %s ORDER BY 1, 2""", (rid,)).fetchall()
        periods = conn.execute(
            """SELECT id, day_type_id, start_date::text AS s, end_date::text AS e, label FROM plan_periods
               WHERE roadmap_id = %s ORDER BY start_date""", (rid,)).fetchall()
    assert (row["active"], row["seed_sync"], row["objective"]) == (False, False, "Aprender o básico")
    assert row["timezone"] == "America/Sao_Paulo"  # o fuso do ativo
    assert row["default_day_type_id"] == f"{rid}-work-college"
    assert [(t["id"], t["kind"], t["name"], t["schedule"]) for t in types] == [
        (f"{rid}-off", "off", "Off", ""),
        (f"{rid}-work-college", "work_college", "Trabalho e faculdade", ""),
        (f"{rid}-work-only", "work_only", "Trabalho sem faculdade", "06:00 a 08:00"),
        (f"{rid}-work-vacation", "work_vacation", "Férias do trabalho", ""),
    ]
    assert len(goals) == 9
    assert {g["vf"] for g in goals} == {"2027-03-01"}
    assert {(g["kind"], g["day_class"]): g["minutes"] for g in goals} == {
        (k, c): m for k, g in GOALS.items() for c, m in g.items()}
    assert [(p["day_type_id"], p["s"], p["e"], p["label"]) for p in periods] == [
        (f"{rid}-work-vacation", "2027-03-08", "2027-03-14", "Férias"),
        (f"{rid}-off", "2027-03-13", "2027-03-13", "Folga"),
    ]
    assert all(p["id"].startswith("p-") for p in periods)


@pytest.mark.parametrize("over", [
    {"title": "   "},
    {"title": "x" * 121},
    {"objective": "x" * 501},
    {"end_date": "2027-02-28"},  # antes do início
    {"end_date": "2030-03-02"},  # mais de 3 anos
    {"end_date": None},  # obrigatório na criação
    {"start_date": "1999-12-31"},
    {"goals": {k: v for k, v in GOALS.items() if k != "work_only"}},
    {"goals": {**GOALS, "off": {"weekday": 60, "saturday": 60, "sunday": 60}}},
    {"goals": {**GOALS, "work_only": {"weekday": 90, "saturday": 60, "sunday": 60}}},
    {"schedules": {"work_only": "x" * 61}},
    {"schedules": {"outro": "06:00"}},
    {"periods": [{**PERIODS[0], "kind": "ferias"}]},
    {"periods": [{**PERIODS[0], "end_date": "2027-03-07"}]},  # fim antes do início
    {"periods": [PERIODS[0], {**PERIODS[0], "start_date": "2027-03-14", "end_date": "2027-03-20"}]},  # cruzam
    {"periods": [{**PERIODS[0], "label": "x" * 201}]},
])
def test_create_invalid_is_422_and_saves_nothing(client, over):
    before = roadmap_ids()
    r = client.post("/api/roadmaps", json=body(**over))
    assert r.status_code == 422, r.text
    assert roadmap_ids() == before


def test_create_overlap_message_names_the_period(client):
    periods = [PERIODS[0], {**PERIODS[0], "start_date": "2027-03-14", "end_date": "2027-03-20", "label": "Outra"}]
    r = client.post("/api/roadmaps", json=body(periods=periods))
    assert "Férias" in r.json()["detail"]


def session_of(rid: str) -> int:
    with connect_direct() as conn:
        return conn.execute("SELECT session_min FROM roadmaps WHERE id = %s", (rid,)).fetchone()["session_min"]


def test_create_session_length_defaults_to_45_and_keeps_the_choice(client):
    """#50: "Novo roadmap" começa com 45 min e grava a duração escolhida."""
    assert session_of(create(client)["id"]) == 45
    assert session_of(create(client, session_min=90)["id"]) == 90


@pytest.mark.parametrize("bad", [4, 181, 45.5, "45", None, True])
def test_create_invalid_session_length_is_422_in_portuguese(client, bad):
    before = roadmap_ids()
    r = client.post("/api/roadmaps", json=body(session_min=bad))
    assert r.status_code == 422, bad
    [error] = r.json()["detail"]
    assert (set(error), error["loc"], error["msg"]) == ({"type", "loc", "msg"}, ["body", "session_min"], main.SESSION_RULE)
    assert roadmap_ids() == before


def test_create_has_a_cap(client, monkeypatch):
    monkeypatch.setattr(main, "MAX_ROADMAPS", 2)
    create(client)
    r = client.post("/api/roadmaps", json=body(title="Go"))
    assert r.status_code == 422
    assert len(roadmap_ids()) == 2


def test_preview_new_roadmap_saves_nothing(client):
    before = roadmap_ids()
    draft = {k: v for k, v in body().items() if k not in ("title", "objective")}
    r = client.post("/api/roadmaps/preview", json=draft)
    assert r.status_code == 200, r.text
    out = r.json()
    assert roadmap_ids() == before
    assert (out["start_date"], out["end_date"], out["end_auto"], out["today"]) == (
        "2027-03-01", "2027-03-14", False, "2027-01-21")
    assert (out["projected_finish"], out["pace"], out["days_late"]) == (None, None, None)
    # Semana 1: 5 x 60 + 120 + 180. Semana 2: 5 x 360, sábado Off e domingo 180.
    assert (out["totals"]["days"], out["totals"]["off_days"], out["totals"]["total_min"]) == (14, 1, 2580)
    assert [(s["kind"], s["days"], s["label"]) for s in out["segments"]] == [
        ("work_college", 7, "Trabalho e faculdade"), ("work_vacation", 5, "Férias"), ("off", 1, "Folga"),
        ("work_vacation", 1, "Férias")]
    bad = {**draft, "periods": [PERIODS[0], {**PERIODS[0], "start_date": "2027-03-14", "end_date": "2027-03-20"}]}
    assert client.post("/api/roadmaps/preview", json=bad).status_code == 422


def test_r4_create_switch_and_back_keeps_both(client):
    """R4: troca para o roadmap criado e volta. Progresso, sessões, metas e períodos dos dois
    ficam iguais aos de antes."""
    client.put("/api/items/" + client.get("/api/roadmap").json()["nodes"][0]["items"][0]["id"] + "/status",
               json={"status": "done"})
    client.post("/api/sessions", json={"minutes": 45})
    before, data = answers(client), counts()
    rid = create(client)["id"]

    rows = switch(client, rid)
    assert [(r["id"], r["status"]) for r in rows] == [(rid, "active"), ("ai-engineer", "paused")]
    new_before = answers(client)
    plan = new_before["/api/plan"]
    assert (plan["id"], plan["title"], plan["start_date"], plan["end_date"]) == (rid, "Rust", "2027-03-01", "2027-03-14")
    assert {t["kind"]: t["goals"] for t in plan["day_types"] if t["kind"] != "off"} == GOALS
    assert [(p["label"], p["start_date"]) for p in plan["periods"]] == [("Férias", "2027-03-08"),
                                                                     ("Folga", "2027-03-13")]
    assert new_before["/api/roadmap"]["nodes"] == []
    assert new_before["/api/sessions"] == []

    switch(client, "ai-engineer")
    assert answers(client) == before
    assert counts() == data
    switch(client, rid)
    assert answers(client) == new_before
