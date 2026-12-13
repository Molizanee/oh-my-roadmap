"""Troca do seed para o roadmap v2 (db.init_db) num banco com progresso em itens que saem.

Banco de partida: o do test_migration_0002 (períodos sintéticos), com o seed de antes do v2
reconstruído só com ids (títulos fictícios). Relógio: segunda 14/12/2026. Dados fictícios.
"""
import copy
from datetime import datetime

import pytest
from fastapi.testclient import TestClient

from app import main, seed
from app.db import connect_direct, init_db
from conftest import drop_all_tables
from test_migration_0002 import legacy_db
from test_seed import MOVED, RETIRED_V2

NOW = datetime.fromisoformat("2026-12-14T15:00:00+00:00")  # 14/12, 12h em São Paulo
TODAY = "2026-12-14"
OLD_SECTION = {"py-beginner": "swe", "py-intermediate": "swe", "py-backend": "swe", "applied-ml": "ai"}


def seed_before_v2() -> list[dict]:
    """O seed v2 com os 41 itens aposentados de volta (1 h cada) e applied-ml-01 no tópico antigo."""
    nodes = copy.deepcopy(seed.NODES)
    by_id = {n["id"]: n for n in nodes}

    def topic_of(item_id: str) -> dict:
        topic = item_id.rsplit("-", 1)[0]
        if topic not in by_id:
            by_id[topic] = {"id": topic, "section": OLD_SECTION[topic], "title": f"Tópico antigo {topic}",
                            "description": "", "materials": [], "items": []}
            nodes.append(by_id[topic])
        return by_id[topic]

    for item_id, node_id in MOVED.items():
        moved = next(it for it in by_id[node_id]["items"] if it["id"] == item_id)
        by_id[node_id]["items"].remove(moved)
        topic_of(item_id)["items"].append(moved)
    for item_id in sorted(RETIRED_V2):
        topic_of(item_id)["items"].append({"id": item_id, "title": f"Item antigo {item_id}", "hours": 1})
    return nodes


def user_rows() -> dict:
    with connect_direct() as conn:
        return {
            "progress": conn.execute("SELECT * FROM progress ORDER BY item_id").fetchall(),
            "sessions": conn.execute("SELECT * FROM sessions ORDER BY id").fetchall(),
        }


def item_count(ids) -> int:
    with connect_direct() as conn:
        return conn.execute("SELECT count(*) AS n FROM items WHERE id = ANY(%s)", (list(ids),)).fetchone()["n"]


@pytest.fixture
def before_v2(monkeypatch):
    """Banco no seed de antes do v2, com progresso e sessões em itens que saem e no que muda de tópico."""
    monkeypatch.setattr(main, "clock", lambda: NOW)
    v2 = seed.NODES
    monkeypatch.setattr(seed, "NODES", seed_before_v2())
    legacy_db()
    with TestClient(main.app) as c:
        assert item_count(RETIRED_V2) == 41
        assert c.put("/api/items/py-beginner-03/status", json={"status": "done"}).status_code == 200
        assert c.put("/api/items/applied-ml-05/status", json={"status": "in_progress"}).status_code == 200
        assert c.put("/api/items/applied-ml-01/status", json={"status": "done"}).status_code == 200
        assert c.post("/api/sessions", json={"minutes": 90, "node_id": "py-advanced"}).status_code == 201
        assert c.post("/api/sessions", json={"minutes": 45, "item_id": "py-beginner-03"}).status_code == 201
        assert c.post("/api/sessions", json={"minutes": 30, "item_id": "applied-ml-01"}).status_code == 201
        summary = c.get("/api/summary").json()
        streak = c.get("/api/streak").json()
    monkeypatch.setattr(seed, "NODES", v2)
    yield {"summary": summary, "streak": streak, "rows": user_rows()}
    drop_all_tables()


def test_init_db_keeps_progress_and_sessions_of_items_that_leave(before_v2):
    b = before_v2["summary"]
    assert (b["items_total"], b["hours_total"]) == (95 + 41, 199.5 + 41)

    init_db()  # o mesmo sync do start

    assert user_rows() == before_v2["rows"]  # nenhuma linha de progress ou sessions apagada ou alterada
    assert item_count(RETIRED_V2) == 0
    with TestClient(main.app) as c:
        s = c.get("/api/summary").json()
        assert (s["items_total"], s["hours_total"]) == (95, 199.5)
        assert (s["projected_finish"], s["pace"]) == ("2027-02-13", "no_ritmo")  # plano fictício até 28/02/2027
        # Feitos: o legado (primeiro item do seed) e applied-ml-01, que mudou de tópico com o mesmo id.
        assert s["items_done"] == b["items_done"] - 1 == 2
        assert (s["total_studied_min"], s["today_studied_min"]) == (b["total_studied_min"], b["today_studied_min"])
        assert (s["streak_days"], s["shields"]) == (b["streak_days"], b["shields"])
        assert c.get("/api/streak").json() == before_v2["streak"]
        nodes = {n["id"]: n for n in c.get("/api/roadmap").json()["nodes"]}
        moved = next(it for it in nodes["py-data"]["items"] if it["id"] == "applied-ml-01")
        assert moved["status"] == "done"
        assert nodes["py-advanced"]["title"] == "Python assíncrono"
        listed = c.get("/api/sessions", params={"day": TODAY}).json()
        assert sorted(r["minutes"] for r in listed) == [30, 45, 90]


def test_fresh_database_starts_with_nothing_done(monkeypatch):
    monkeypatch.setattr(main, "clock", lambda: NOW)
    drop_all_tables()
    with TestClient(main.app) as c:
        s = c.get("/api/summary").json()
        assert (s["items_total"], s["items_done"], s["hours_total"]) == (95, 0, 199.5)
    with connect_direct() as conn:
        assert conn.execute("SELECT count(*) AS n FROM progress").fetchone()["n"] == 0
    drop_all_tables()
