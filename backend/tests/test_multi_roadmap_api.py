"""MOL-92 (PR A): vários roadmaps no backend, sem tela nova (R1 a R4 e as rotas novas).

Mesmo banco de partida do test_plan_api (plano ai-engineer de 13/12/2026 a 28/02/2027). O segundo
roadmap ("outro") é fictício e entra por SQL, pausado: ainda não há rota para criar roadmap.
Hoje é quinta, 21/01/2027: no ai-engineer é "Trabalho sem faculdade" (meta 180); no outro, 120.
"""
from datetime import date, datetime

import pytest
from fastapi.testclient import TestClient
from psycopg.types.json import Jsonb

from app import main
from app.db import connect_direct
from test_migration_0002 import legacy_db
from test_roadmap_edit import edit
from conftest import drop_all_tables

NOW = datetime.fromisoformat("2027-01-21T15:00:00+00:00")
TODAY = date(2027, 1, 21)
PATHS = ["/api/roadmap", "/api/summary", "/api/streak?days=60", "/api/agenda?from=2027-01-14&to=2027-02-28",
         "/api/plan", "/api/periods", "/api/sessions"]
OTHER_ITEMS = ["outro-i1", "outro-i2"]


def add_other_roadmap() -> None:
    """Segundo roadmap pausado, com tipo de dia, 3 metas, 1 trilha, 1 tópico e 2 itens."""
    with connect_direct() as conn:
        conn.execute(
            """INSERT INTO roadmaps (id, title, objective, start_date, end_date, default_day_type_id, active, created_at)
               VALUES ('outro', 'Outro', '', '2027-01-01', '2027-03-31', 'outro-wo', false, '2027-01-05T12:00Z')"""
        )
        conn.execute("INSERT INTO day_types (id, roadmap_id, kind, name) VALUES ('outro-wo', 'outro', 'work_only', 'Trabalho')")
        for c in ("weekday", "saturday", "sunday"):
            conn.execute(
                "INSERT INTO day_type_goals (day_type_id, day_class, valid_from, minutes) VALUES ('outro-wo', %s, '2027-01-01', 120)",
                (c,),
            )
        conn.execute(
            "INSERT INTO sections (id, title, subtitle, position, roadmap_id) VALUES ('outro-s', 'Trilha', '', 0, 'outro')"
        )
        conn.execute(
            """INSERT INTO nodes (id, section_id, title, description, materials, position, roadmap_id)
               VALUES ('outro-n', 'outro-s', 'Tópico', '', %s, 0, 'outro')""",
            (Jsonb([]),),
        )
        for pos, iid in enumerate(OTHER_ITEMS):
            conn.execute(
                "INSERT INTO items (id, node_id, title, hours, position, roadmap_id) VALUES (%s, 'outro-n', %s, 1, %s, 'outro')",
                (iid, iid, pos),
            )


@pytest.fixture
def client(monkeypatch):
    legacy_db()
    monkeypatch.setattr(main, "clock", lambda: NOW)
    with TestClient(main.app) as c:
        yield c
    drop_all_tables()


def answers(client) -> dict:
    return {p: client.get(p).json() for p in PATHS}


def activations() -> list[tuple]:
    with connect_direct() as conn:
        rows = conn.execute("SELECT active_from, roadmap_id FROM roadmap_activations ORDER BY active_from").fetchall()
    return [(r["active_from"], r["roadmap_id"]) for r in rows]


def counts() -> dict:
    with connect_direct() as conn:
        return {t: conn.execute(f"SELECT roadmap_id, count(*) AS n FROM {t} GROUP BY 1 ORDER BY 1").fetchall()  # noqa: S608
                for t in ("sections", "nodes", "items", "progress", "sessions")}


def switch(client, rid: str):
    r = client.put("/api/roadmaps/active", json={"roadmap_id": rid})
    assert r.status_code == 200, r.text
    return r.json()


def test_r1_paused_roadmap_changes_no_answer(client):
    before = answers(client)
    add_other_roadmap()
    assert answers(client) == before
    node_ids = {n["id"] for n in client.get("/api/roadmap").json()["nodes"]}
    assert "outro-n" not in node_ids


def test_r2_status_of_paused_roadmap_item_is_404(client):
    add_other_roadmap()
    r = client.put("/api/items/outro-i1/status", json={"status": "done"})
    assert r.status_code == 404
    with connect_direct() as conn:
        assert conn.execute("SELECT 1 FROM progress WHERE item_id = ANY(%s)", (OTHER_ITEMS,)).fetchone() is None


def test_r3_session_with_other_roadmap_item_or_node_is_404(client):
    add_other_roadmap()
    before = counts()
    assert client.post("/api/sessions", json={"minutes": 30, "item_id": "outro-i1"}).status_code == 404
    assert client.post("/api/sessions", json={"minutes": 30, "node_id": "outro-n"}).status_code == 404
    assert counts() == before


def test_list_roadmaps_active_first_with_progress(client):
    assert [r["id"] for r in client.get("/api/roadmaps").json()] == ["ai-engineer"]
    add_other_roadmap()
    rows = client.get("/api/roadmaps").json()
    assert [(r["id"], r["status"]) for r in rows] == [("ai-engineer", "active"), ("outro", "paused")]
    other = rows[1]
    assert other == {
        "id": "outro", "title": "Outro", "status": "paused", "start_date": "2027-01-01", "end_date": "2027-03-31",
        "items_total": 2, "items_done": 0, "hours_left": 2.0,
        "projected_finish": other["projected_finish"], "pace": other["pace"],
    }
    summary = client.get("/api/summary").json()
    assert (rows[0]["items_total"], rows[0]["items_done"]) == (summary["items_total"], summary["items_done"])


def test_set_active_unknown_is_404_and_current_is_noop(client):
    add_other_roadmap()
    before, acts = answers(client), activations()
    assert client.put("/api/roadmaps/active", json={"roadmap_id": "nao-existe"}).status_code == 404
    assert client.put("/api/roadmaps/active", json={"roadmap_id": "x" * 101}).status_code == 422
    assert switch(client, "ai-engineer")[0]["id"] == "ai-engineer"
    assert (answers(client), activations()) == (before, acts)


def test_r4_switch_and_back_keeps_everything(client):
    add_other_roadmap()
    client.post("/api/sessions", json={"minutes": 45})
    before, data = answers(client), counts()

    rows = switch(client, "outro")
    assert [(r["id"], r["status"]) for r in rows] == [("outro", "active"), ("ai-engineer", "paused")]
    assert [n["id"] for n in client.get("/api/roadmap").json()["nodes"]] == ["outro-n"]
    assert client.get("/api/plan").json()["id"] == "outro"
    assert client.get("/api/sessions").json() == []
    assert len(client.get("/api/sessions", params={"all": 1}).json()) == len(before["/api/sessions"])
    summary = client.get("/api/summary").json()
    assert (summary["total_studied_min"], summary["today_studied_min"]) == (0, 45)  # minutos de hoje são da pessoa
    assert counts() == data  # nada apagado

    switch(client, "ai-engineer")
    assert answers(client) == before
    assert counts() == data


def test_switch_keeps_past_days_and_moves_today_goal(client):
    add_other_roadmap()
    client.post("/api/sessions", json={"minutes": 60})
    days_before = client.get("/api/streak", params={"days": 60}).json()["days"]
    assert days_before[-1]["goal_min"] == 180

    switch(client, "outro")
    after = client.get("/api/streak", params={"days": 60}).json()
    assert after["days"][:-1] == days_before[:-1]  # status, meta e minutos dos dias passados
    assert (after["days"][-1]["goal_min"], after["today_goal_min"]) == (120, 120)
    assert activations() == [(date(2026, 12, 11), "ai-engineer"), (TODAY, "outro")]

    # Duas trocas no mesmo dia: vale a última, sem linha nova.
    switch(client, "ai-engineer")
    switch(client, "outro")
    assert activations() == [(date(2026, 12, 11), "ai-engineer"), (TODAY, "outro")]


def test_switch_when_first_activation_is_in_the_future(client):
    """Banco migrado antes do início do plano: a ativação ficou no futuro. A troca fixa o roadmap
    anterior em ontem e tira a ativação futura; os dias passados não mudam."""
    add_other_roadmap()
    with connect_direct() as conn:
        conn.execute("UPDATE roadmap_activations SET active_from = '2027-02-01'")
    days_before = client.get("/api/streak", params={"days": 60}).json()["days"]
    switch(client, "outro")
    assert activations() == [(date(2027, 1, 20), "ai-engineer"), (TODAY, "outro")]
    assert client.get("/api/streak", params={"days": 60}).json()["days"][:-1] == days_before[:-1]


def test_delete_session_of_paused_roadmap_keeps_it(client):
    add_other_roadmap()
    sid = client.post("/api/sessions", json={"minutes": 30}).json()["id"]
    switch(client, "outro")
    assert client.delete(f"/api/sessions/{sid}").status_code == 204
    assert sid in [s["id"] for s in client.get("/api/sessions", params={"all": 1}).json()]
    switch(client, "ai-engineer")
    assert client.delete(f"/api/sessions/{sid}").status_code == 204
    assert sid not in [s["id"] for s in client.get("/api/sessions", params={"all": 1}).json()]


def test_duplicate_session_from_other_roadmap_is_409(client):
    """Timer gravado numa aba e reenviado em outra depois da troca do ativo: a sessão fica onde entrou."""
    add_other_roadmap()
    started = "2027-01-21T12:00:00+00:00"
    first = client.post("/api/sessions", json={"minutes": 30, "started_at": started})
    assert first.status_code == 201
    switch(client, "outro")
    before = counts()
    r = client.post("/api/sessions", json={"minutes": 30, "started_at": started})
    assert r.status_code == 409
    assert counts() == before
    switch(client, "ai-engineer")
    again = client.post("/api/sessions", json={"minutes": 30, "started_at": started})
    assert (again.status_code, again.json()) == (200, first.json())


def test_session_and_status_go_to_the_active_roadmap(client):
    add_other_roadmap()
    switch(client, "outro")
    assert client.put("/api/items/outro-i1/status", json={"status": "done"}).status_code == 200
    sid = client.post("/api/sessions", json={"minutes": 30, "item_id": "outro-i1"}).json()["id"]
    with connect_direct() as conn:
        assert conn.execute("SELECT roadmap_id FROM progress WHERE item_id = 'outro-i1'").fetchone()["roadmap_id"] == "outro"
        assert conn.execute("SELECT roadmap_id FROM sessions WHERE id = %s", (sid,)).fetchone()["roadmap_id"] == "outro"
    assert client.get("/api/summary").json()["items_done"] == 1


def test_plan_edit_after_switch_in_other_tab_is_409(client, monkeypatch):
    add_other_roadmap()
    body = edit(client)
    with connect_direct() as conn:
        stale = conn.execute(f"SELECT {main.ROADMAP_COLS} FROM roadmaps WHERE id = 'ai-engineer'").fetchone()  # noqa: S608
    switch(client, "outro")
    before = answers(client)
    monkeypatch.setattr(main, "load_roadmap", lambda conn: stale)  # a outra aba trocou depois da leitura
    assert client.put("/api/plan/edit", json=body).status_code == 409
    monkeypatch.undo()
    monkeypatch.setattr(main, "clock", lambda: NOW)
    assert answers(client) == before


def test_seed_sync_touches_only_the_seed_roadmap(client):
    add_other_roadmap()
    data = counts()
    with TestClient(main.app):  # novo start: init_db roda o seed de novo
        pass
    assert counts() == data
    with connect_direct() as conn:
        assert conn.execute("SELECT id FROM roadmaps WHERE seed_sync").fetchall() == [{"id": "ai-engineer"}]
