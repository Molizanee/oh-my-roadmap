"""Sync do seed quando itens e tópicos saem (db.init_db).

O sync apaga de `items` e `nodes` o que saiu do seed. `progress` e `sessions` não têm FK para
items, então as linhas dos itens removidos ficam. Aqui: as sessões deles continuam contando
minutos no dia (calendário, streak e metas); o progresso deles não entra em feitos, total,
horas, previsão nem agenda; nada quebra com as linhas órfãs; e o item volta com o mesmo id.

Banco de partida: o do test_migration_0002. Relógio: segunda 14/12/2026, meta de 6h.
"""
from datetime import datetime

import pytest
from fastapi.testclient import TestClient

from app import main, seed
from app.db import connect_direct, init_db
from conftest import drop_all_tables
from test_migration_0002 import legacy_db

NOW = datetime.fromisoformat("2026-12-14T15:00:00+00:00")  # 14/12, 12h em São Paulo
TODAY = "2026-12-14"
REMOVED_ITEM = "py-beginner-99"  # item que sai de um tópico que fica
REMOVED_NODE = "old-topic"  # tópico que sai inteiro
REMOVED = {REMOVED_ITEM, "old-topic-01", "old-topic-02"}
VIEWS = {
    "summary": "/api/summary",
    "roadmap": "/api/roadmap",
    "plan": "/api/plan",
    "calendar": "/api/calendar",
    "streak": "/api/streak",
    "agenda": "/api/agenda?from=2026-12-12&to=2027-02-28",
}


def with_removed_content() -> list[dict]:
    """O seed de hoje mais um item no começo de py-beginner e um tópico no começo do mapa, para
    que a agenda os pegue primeiro enquanto eles existem."""
    nodes = [dict(n) for n in seed.NODES]
    first = nodes[0]
    first["items"] = [{"id": REMOVED_ITEM, "title": "Item removido", "hours": 2}, *first["items"]]
    old = {
        "id": REMOVED_NODE, "section": "de", "title": "Tópico removido", "description": "", "materials": [],
        "items": [
            {"id": "old-topic-01", "title": "Removido 1", "hours": 1},
            {"id": "old-topic-02", "title": "Removido 2", "hours": 1.5},
        ],
    }
    return [old, *nodes]


def views(c: TestClient) -> dict:
    out = {}
    for name, url in VIEWS.items():
        r = c.get(url)
        assert r.status_code == 200, (name, r.text)
        out[name] = r.json()
    return out


def roadmap_ids(rm: dict) -> set[str]:
    return {it["id"] for n in rm["nodes"] for it in n["items"]} | {n["id"] for n in rm["nodes"]}


def agenda_ids(ag: dict) -> set[str]:
    return {it["id"] for d in ag["days"] for it in d["items"]}


def orphan_counts() -> dict:
    with connect_direct() as conn:
        def q(sql: str) -> int:
            return conn.execute(sql, (list(REMOVED),)).fetchone()["n"]

        return {
            "items": q("SELECT count(*) AS n FROM items WHERE id = ANY(%s)"),
            "nodes": conn.execute("SELECT count(*) AS n FROM nodes WHERE id = %s", (REMOVED_NODE,)).fetchone()["n"],
            "progress": q("SELECT count(*) AS n FROM progress WHERE item_id = ANY(%s)"),
            "sessions": q("SELECT count(*) AS n FROM sessions WHERE item_id = ANY(%s)"),
            "session_min": q("SELECT COALESCE(sum(minutes), 0) AS n FROM sessions WHERE item_id = ANY(%s)"),
        }


@pytest.fixture
def synced(monkeypatch):
    """Banco que tinha os itens removidos, com progresso e 400 min de sessões neles hoje; depois
    o seed volta ao de hoje e o app sobe de novo (sync)."""
    legacy_db()
    monkeypatch.setattr(main, "clock", lambda: NOW)
    current = seed.NODES
    monkeypatch.setattr(seed, "NODES", with_removed_content())
    with TestClient(main.app) as c:
        assert c.put(f"/api/items/{REMOVED_ITEM}/status", json={"status": "done"}).status_code == 200
        assert c.put("/api/items/old-topic-01/status", json={"status": "in_progress"}).status_code == 200
        assert c.post("/api/sessions", json={"minutes": 300, "item_id": "old-topic-01"}).status_code == 201
        assert c.post("/api/sessions", json={"minutes": 100, "item_id": REMOVED_ITEM}).status_code == 201
        before = views(c)
    monkeypatch.setattr(seed, "NODES", current)
    with TestClient(main.app) as c:
        c.before = before
        yield c
    drop_all_tables()


def test_before_the_cut_the_removed_items_were_counted(synced):
    b = synced.before
    assert REMOVED <= roadmap_ids(b["roadmap"])
    assert {"old-topic-01", "old-topic-02"} <= agenda_ids(b["agenda"])
    assert b["summary"]["today_studied_min"] == 400


def test_sync_removes_items_and_nodes_but_keeps_progress_and_sessions(synced):
    assert orphan_counts() == {"items": 0, "nodes": 0, "progress": 2, "sessions": 2, "session_min": 400}
    after = views(synced)
    assert not REMOVED & roadmap_ids(after["roadmap"])
    assert REMOVED_NODE not in roadmap_ids(after["roadmap"])
    assert not REMOVED & agenda_ids(after["agenda"])


def test_sessions_of_removed_items_still_count_in_the_day(synced):
    b, a = synced.before, views(synced)
    s = a["summary"]
    assert s["today_studied_min"] == b["summary"]["today_studied_min"]
    assert s["total_studied_min"] == b["summary"]["total_studied_min"]
    assert s["today_studied_min"] >= s["today_goal_min"] == 360  # a meta de hoje só bate com essas sessões
    assert (s["streak_days"], s["shields"]) == (b["summary"]["streak_days"], b["summary"]["shields"])
    assert a["streak"] == b["streak"]
    assert a["calendar"] == b["calendar"]
    today = next(d for d in a["agenda"]["days"] if d["date"] == TODAY)
    assert today["studied_min"] == 400
    listed = synced.get("/api/sessions", params={"day": TODAY}).json()
    assert {r["item_id"] for r in listed} == {"old-topic-01", REMOVED_ITEM}


def test_progress_of_removed_items_leaves_the_counts(synced):
    b, a = synced.before["summary"], views(synced)["summary"]
    assert a["items_total"] == b["items_total"] - 3
    assert a["items_done"] == b["items_done"] - 1
    assert a["hours_total"] == round(b["hours_total"] - 4.5, 1)
    assert a["hours_left"] < b["hours_left"]
    nodes = synced.get("/api/roadmap").json()["nodes"]
    items = [it for n in nodes for it in n["items"] if it["status"] != "skipped"]
    assert a["items_total"] == len(items) == sum(len(n["items"]) for n in seed.NODES)
    assert a["items_done"] == sum(1 for it in items if it["status"] == "done")
    assert a["hours_total"] == round(sum(it["hours"] for it in items), 1)


def test_orphan_progress_changes_nothing(synced):
    """Mesmas respostas com e sem as linhas de progresso órfãs: elas não entram em nenhuma conta."""
    with_orphans = views(synced)
    with connect_direct() as conn:
        conn.execute("DELETE FROM progress WHERE item_id NOT IN (SELECT id FROM items)")
    assert views(synced) == with_orphans


def test_removed_items_take_no_new_progress_or_sessions(synced):
    assert synced.put(f"/api/items/{REMOVED_ITEM}/status", json={"status": "pending"}).status_code == 404
    assert synced.post("/api/sessions", json={"minutes": 10, "item_id": REMOVED_ITEM}).status_code == 404
    assert synced.post("/api/sessions", json={"minutes": 10, "node_id": REMOVED_NODE}).status_code == 404
    assert orphan_counts()["progress"] == 2


def test_putting_the_lines_back_restores_status_and_minutes(synced, monkeypatch):
    monkeypatch.setattr(seed, "NODES", with_removed_content())
    init_db()  # o mesmo sync do start
    after = views(synced)
    status = {it["id"]: it["status"] for n in after["roadmap"]["nodes"] for it in n["items"]}
    assert [status[i] for i in (REMOVED_ITEM, "old-topic-01", "old-topic-02")] == ["done", "in_progress", "pending"]
    assert after == synced.before
