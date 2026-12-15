"""#50: duração padrão da sessão do timer, por roadmap (roadmaps.session_min, migration 0009).

Mesmo banco de partida do test_plan_api. llm-apps-03 tem 4 h e nenhum minuto registrado; em 14/12
ele é o primeiro item do dia.
"""
import psycopg
import pytest

from app import main
from app.db import connect_direct
from test_plan_api import client, set_now  # noqa: F401 (fixture)
from test_roadmap_edit import edit, snapshot


def first_item(client, day="2026-12-14"):
    return client.get(f"/api/agenda?date={day}").json()["days"][0]["items"][0]


def test_migration_0009_keeps_45_min_for_existing_roadmaps_and_checks_the_range(client):
    with connect_direct() as conn:
        assert {r["session_min"] for r in conn.execute("SELECT session_min FROM roadmaps")} == {45}
        for bad in (4, 181):
            with pytest.raises(psycopg.errors.CheckViolation), conn.transaction():
                conn.execute("UPDATE roadmaps SET session_min = %s", (bad,))
        with pytest.raises(psycopg.errors.NotNullViolation), conn.transaction():
            conn.execute("UPDATE roadmaps SET session_min = NULL")


def test_default_is_45_in_plan_and_agenda(client):
    assert client.get("/api/plan").json()["session_min"] == 45
    assert client.get("/api/agenda").json()["session_min"] == 45
    item = first_item(client)
    assert (item["id"], item["left_min"], item["session_min"]) == ("llm-apps-03", 240, 45)


@pytest.mark.parametrize("minutes", [5, 25, 90, 180])
def test_edit_saves_the_default_and_the_next_sessions_use_it(client, minutes):
    r = client.put("/api/plan/edit", json=edit(client, session_min=minutes))
    assert r.status_code == 200, r.text
    assert r.json()["session_min"] == minutes
    assert client.get("/api/plan").json()["session_min"] == minutes
    assert client.get("/api/agenda").json()["session_min"] == minutes
    assert first_item(client)["session_min"] == minutes  # 4 h no item: cabe a duração inteira


def test_session_never_passes_what_is_left_in_the_item(client):
    assert client.put("/api/plan/edit", json=edit(client, session_min=180)).status_code == 200
    r = client.post("/api/sessions", json={"day": "2026-12-12", "minutes": 220, "item_id": "llm-apps-03"})
    assert r.status_code == 201, r.text
    item = first_item(client)
    assert (item["id"], item["left_min"], item["session_min"]) == ("llm-apps-03", 20, 20)


def test_edit_without_the_field_keeps_the_default(client):
    assert client.put("/api/plan/edit", json=edit(client, session_min=60)).status_code == 200
    for body in (edit(client), edit(client, session_min=None)):
        assert client.put("/api/plan/edit", json=body).status_code == 200
        assert client.get("/api/plan").json()["session_min"] == 60


@pytest.mark.parametrize("bad", [4, 181, 0, -5, 45.5, 30.0, "45", "", True, [45], {"m": 45}])
def test_invalid_default_is_422_in_portuguese_without_echo_and_saves_nothing(client, bad):
    before = snapshot()
    r = client.put("/api/plan/edit", json=edit(client, session_min=bad, title="Outro nome"))
    assert r.status_code == 422, bad
    [error] = r.json()["detail"]
    assert set(error) == {"type", "loc", "msg"}  # sem "input": a resposta não ecoa o valor
    assert error["loc"] == ["body", "session_min"]
    assert error["msg"] == main.SESSION_RULE == "Use um valor de 5 a 180 min."
    assert snapshot() == before  # nem o nome, que era válido, foi gravado
