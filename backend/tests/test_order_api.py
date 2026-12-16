"""#51 (PR 2): ordem da fila de estudo. Mover tópico na fila, mudar a ordem dos itens e levar um item
para outro tópico.

Mesmo banco de partida do test_items_api (plano ai-engineer do seed, hoje 21/01/2027). Nomes e
sessões novos são fictícios.
"""
import threading
import time
from concurrent.futures import ThreadPoolExecutor
from datetime import timedelta

import pytest

from app import main
from app.db import connect_direct
from test_items_api import add_session, item_row, items_of, pending_item, queue
from test_multi_roadmap_api import NOW, add_other_roadmap, client, counts  # noqa: F401
from test_open_sessions import open_session, set_clock
from test_tracks_api import first_node, history, ok, seed_sync, study_order


def order(client) -> list[str]:
    return [n["id"] for n in queue(client)["nodes"]]


def ids(items: list[dict]) -> list[str]:
    return [i["id"] for i in items]


def positions(table: str, where: str, value: str) -> list[int]:
    query = {
        ("nodes", "roadmap_id"): "SELECT position FROM nodes WHERE roadmap_id = %s ORDER BY position",
        ("items", "node_id"): "SELECT position FROM items WHERE node_id = %s ORDER BY position",
    }[(table, where)]
    with connect_direct() as conn:
        return [r["position"] for r in conn.execute(query, (value,))]


def sessions_of(item_id: str) -> list[dict]:
    with connect_direct() as conn:
        return conn.execute(
            "SELECT id, day, minutes, node_id, item_id FROM sessions WHERE item_id = %s ORDER BY id", (item_id,)
        ).fetchall()


def move_node(client, node_id: str, index):
    return client.put(f"/api/nodes/{node_id}/position", json={"index": index})


def move_item(client, item_id: str, node_id: str, index=None):
    body = {"node_id": node_id} if index is None else {"node_id": node_id, "index": index}
    return client.put(f"/api/items/{item_id}/position", json=body)


def topic_with_one_item(client) -> dict:
    sec = queue(client)["sections"][0]["id"]
    ok(client.post("/api/nodes", json={"section_id": sec, "title": "Tópico de um item"}), 201)
    return queue(client)["nodes"][-1]


def multi_item_topics(client) -> list[dict]:
    return [n for n in queue(client)["nodes"] if len(n["items"]) >= 3]


# ---------------------------------------------------------------- tópicos na fila


def test_topic_goes_to_the_front_and_the_order_is_saved(client):
    before = order(client)
    last = before[-1]
    out = ok(move_node(client, last, 0))
    assert [n["id"] for n in out["nodes"]] == [last, *before[:-1]]
    assert order(client) == [last, *before[:-1]]
    assert study_order(client) == [last, *before[:-1]]  # a mesma ordem que a agenda lê
    assert positions("nodes", "roadmap_id", "ai-engineer") == list(range(len(before)))
    assert seed_sync() is False


def test_topic_goes_to_the_end_and_to_the_middle(client):
    before = order(client)
    first = before[0]
    ok(move_node(client, first, len(before) - 1))
    assert order(client) == [*before[1:], first]
    ok(move_node(client, first, 2))
    assert order(client) == [*before[1:3], first, *before[3:]]


def test_moving_a_topic_keeps_progress_and_sessions(client):
    node, item = pending_item(client)
    add_session(node, item["id"], 30)
    before = history()
    ok(move_node(client, node, len(order(client)) - 1))
    assert history() == before


def test_topic_index_past_the_end_is_422_and_changes_nothing(client):
    before, rows = order(client), counts()
    r = move_node(client, before[0], len(before))
    assert r.status_code == 422
    assert r.json() == {"detail": main.POSITION_RULE}
    assert order(client) == before
    assert counts() == rows
    assert seed_sync() is True


@pytest.mark.parametrize("index", [-1, "1", 1.5, True, None, 10**6, [0]])
def test_invalid_index_is_422_in_portuguese_without_echo(client, index):
    node, item = pending_item(client)
    before = order(client)
    for r in (move_node(client, node, index),
              client.put(f"/api/items/{item['id']}/position", json={"node_id": node, "index": index})):
        if index is None and "items" in str(r.request.url):
            continue  # sem índice, o item vai para o fim do tópico: é válido
        assert r.status_code == 422, r.text
        (err,) = r.json()["detail"]
        assert err["msg"] == main.POSITION_RULE
        assert "input" not in err
    assert order(client) == before


@pytest.mark.parametrize("node_id", ["", "x" * 101, 7, None])
def test_invalid_target_topic_is_422_in_portuguese(client, node_id):
    _node, item = pending_item(client)
    r = client.put(f"/api/items/{item['id']}/position", json={"node_id": node_id})
    assert r.status_code == 422
    (err,) = r.json()["detail"]
    assert (err["msg"], "input" in err) == (main.NO_NODE, False)


def test_topic_with_an_open_session_still_moves_in_the_queue(client):
    node, item = pending_item(client)
    assert open_session(client, item["id"]).status_code == 204
    ok(move_node(client, node, 3))
    assert order(client)[3] == node
    assert item["id"] in ids(items_of(client, node))


# ---------------------------------------------------------------- itens no tópico


def test_item_order_inside_the_topic(client):
    node = multi_item_topics(client)[0]
    a, b, c = ids(node["items"])[:3]
    rest = ids(node["items"])[3:]
    before = history()
    out = ok(move_item(client, c, node["id"], 0))
    assert ids(next(n for n in out["nodes"] if n["id"] == node["id"])["items"]) == [c, a, b, *rest]
    assert ids(items_of(client, node["id"])) == [c, a, b, *rest]
    ok(move_item(client, c, node["id"], 2))
    assert ids(items_of(client, node["id"])) == [a, b, c, *rest]
    assert positions("items", "node_id", node["id"]) == list(range(len(node["items"])))
    assert history() == before


def test_item_index_past_the_end_is_422(client):
    node = multi_item_topics(client)[0]
    before = ids(node["items"])
    r = move_item(client, before[0], node["id"], len(before))
    assert r.status_code == 422
    assert r.json() == {"detail": main.POSITION_RULE}
    assert ids(items_of(client, node["id"])) == before


# ---------------------------------------------------------------- item para outro tópico


def test_item_to_another_topic_keeps_progress_and_sessions(client):
    node, item = pending_item(client)
    add_session(node, item["id"], 50)
    add_session(node, item["id"], 40, day="2027-01-19")
    target = next(n for n in queue(client)["nodes"] if n["id"] != node)
    status_before = item_row(item["id"])["status"]
    source_before = [i for i in ids(items_of(client, node)) if i != item["id"]]

    out = ok(move_item(client, item["id"], target["id"]))
    moved = next(n for n in out["nodes"] if n["id"] == target["id"])["items"]
    assert ids(moved) == [*ids(target["items"]), item["id"]]  # sem índice, entra no fim
    assert (moved[-1]["studied_min"], moved[-1]["sessions"]) == (90, 2)
    assert item_row(item["id"])["status"] == status_before
    assert ids(items_of(client, node)) == source_before
    assert positions("items", "node_id", node) == list(range(len(source_before)))
    # As sessões vão junto: mesmas linhas, minutos e dias, agora no tópico novo.
    rows = sessions_of(item["id"])
    assert [(r["minutes"], str(r["day"]), r["node_id"]) for r in rows] == [
        (50, "2027-01-20", target["id"]), (40, "2027-01-19", target["id"])]


def test_item_to_another_topic_at_a_position(client):
    node, item = pending_item(client)
    target = next(n for n in multi_item_topics(client) if n["id"] != node)
    ok(move_item(client, item["id"], target["id"], 1))
    after = ids(items_of(client, target["id"]))
    assert after == [ids(target["items"])[0], item["id"], *ids(target["items"])[1:]]


def test_only_item_of_a_topic_does_not_leave(client):
    lone = topic_with_one_item(client)
    target = first_node(client)["id"]
    before, rows = queue(client), counts()
    r = move_item(client, lone["items"][0]["id"], target)
    assert r.status_code == 422
    assert r.json() == {"detail": main.ONLY_ITEM}
    assert queue(client) == before
    assert counts() == rows


def test_only_item_can_still_change_place_inside_its_topic(client):
    lone = topic_with_one_item(client)
    ok(move_item(client, lone["items"][0]["id"], lone["id"], 0))


# ---------------------------------------------------------------- sessão aberta (#57)


@pytest.mark.parametrize("paused", [False, True])
def test_item_with_open_session_does_not_move(client, paused):
    node, item = pending_item(client)
    assert open_session(client, item["id"], paused=paused).status_code == 204
    target = next(n for n in queue(client)["nodes"] if n["id"] != node)["id"]
    before, rows, hist = queue(client), counts(), history()

    for r in (move_item(client, item["id"], target), move_item(client, item["id"], node, 0)):
        assert r.status_code == 409
        assert r.json()["detail"] == {"message": main.ITEM_LOCKED_MOVE, "reason": "open_session"}
        assert item["id"] not in r.text
    assert queue(client) == before
    assert (counts(), history()) == (rows, hist)
    assert seed_sync() is True


def test_neighbours_pass_the_locked_item(client):
    node = multi_item_topics(client)[0]
    a, b, c = ids(node["items"])[:3]
    assert open_session(client, b).status_code == 204
    ok(move_item(client, c, node["id"], 0))
    assert ids(items_of(client, node["id"]))[:3] == [c, a, b]


def test_stale_open_session_does_not_lock_the_order(client, monkeypatch):
    node, item = pending_item(client)
    assert open_session(client, item["id"]).status_code == 204
    set_clock(monkeypatch, NOW + main.OPEN_SESSION_TTL + timedelta(minutes=1))
    ok(move_item(client, item["id"], node, 0))
    assert ids(items_of(client, node))[0] == item["id"]


# ---------------------------------------------------------------- agenda e previsão


def next_planned(client) -> list[dict]:
    """Itens do primeiro dia com estudo planejado, de hoje em diante."""
    days = client.get("/api/agenda?from=2027-01-21&to=2027-02-19").json()["days"]
    return next(d["items"] for d in days if d["items_count"])


def test_agenda_follows_the_new_order_and_past_days_stay(client):
    node, item = pending_item(client)
    add_session(node, item["id"], 45, day="2027-01-20")
    past = client.get("/api/agenda?date=2027-01-20").json()["days"][0]
    pending = [n["id"] for n in queue(client)["nodes"] if any(i["status"] == "pending" for i in n["items"])]
    last = pending[-1]
    assert next_planned(client)[0]["node_id"] != last

    ok(move_node(client, last, 0))
    assert next_planned(client)[0]["node_id"] == last
    assert client.get("/api/agenda?date=2027-01-20").json()["days"][0] == past


def test_item_order_changes_the_agenda(client):
    first = next_planned(client)[0]["node_id"]
    pending = [i["id"] for i in items_of(client, first) if i["status"] == "pending"]
    later = pending[-1]
    assert next_planned(client)[0]["id"] != later
    ok(move_item(client, later, first, 0))
    assert next_planned(client)[0]["id"] == later


# ---------------------------------------------------------------- outro roadmap


def test_order_of_another_roadmap_is_404_or_422_and_changes_nothing(client):
    add_other_roadmap()
    node, item = pending_item(client)
    before, rows = queue(client), counts()
    calls = [
        (move_node(client, "outro-n", 0), 404),
        (move_node(client, "nao-existe", 0), 404),
        (move_item(client, "outro-i1", "outro-n", 0), 404),
        (move_item(client, "outro-i1", node, 0), 404),
        (move_item(client, item["id"], "outro-n"), 422),
    ]
    for r, status in calls:
        assert r.status_code == status, r.text
    assert queue(client) == before
    assert counts() == rows
    with connect_direct() as conn:
        assert conn.execute("SELECT node_id FROM items WHERE id = 'outro-i1'").fetchone()["node_id"] == "outro-n"


# ---------------------------------------------------------------- sessão gravada durante a mudança

STARTED = "2027-01-21T12:00:00Z"


def wait_for_lock(text: str) -> None:
    """Espera até um comando com `text` ficar parado numa trava do banco."""
    deadline = time.monotonic() + 20
    with connect_direct() as conn:
        conn.autocommit = True
        while time.monotonic() < deadline:
            if conn.execute(
                "SELECT 1 FROM pg_stat_activity WHERE wait_event_type = 'Lock' AND strpos(query, %s) > 0", (text,)
            ).fetchone():
                return
            time.sleep(0.05)
    raise AssertionError(f"nenhum comando esperou a trava: {text}")


@pytest.mark.parametrize("old_node", [None, "do item", "removido"])
def test_session_uses_the_current_topic_of_the_item(client, old_node):
    """A tela aberta antes da mudança manda o tópico antigo (ou um que não existe mais): vale o do item."""
    source, target = multi_item_topics(client)[:2]
    item = next(i for i in source["items"] if i["status"] == "pending")
    ok(move_item(client, item["id"], target["id"]))
    sent = {"do item": source["id"], "removido": "topico-que-saiu"}.get(old_node)
    r = client.post("/api/sessions", json={"minutes": 25, "item_id": item["id"], "node_id": sent})
    assert r.status_code == 201, r.text
    assert (r.json()["item_id"], r.json()["node_id"]) == (item["id"], target["id"])


def test_session_sent_during_a_move_waits_and_gets_the_new_topic(client, monkeypatch):
    source, target = multi_item_topics(client)[:2]
    item = next(i for i in source["items"] if i["status"] == "pending")
    moved, release = threading.Event(), threading.Event()
    renumber = main.renumber

    def paused_renumber(*args):
        moved.set()  # o item já trocou de tópico, e a transação ainda está aberta
        assert release.wait(20)
        renumber(*args)

    monkeypatch.setattr(main, "renumber", paused_renumber)
    with ThreadPoolExecutor(max_workers=2) as pool:
        try:
            move = pool.submit(move_item, client, item["id"], target["id"])
            assert moved.wait(20)
            post = pool.submit(client.post, "/api/sessions", json={
                "minutes": 25, "item_id": item["id"], "node_id": source["id"], "started_at": STARTED})
            wait_for_lock("SELECT node_id FROM items")
        finally:
            release.set()
        assert move.result(20).status_code == 200
        r = post.result(20)
    assert r.status_code == 201, r.text
    assert r.json()["node_id"] == target["id"]
    assert [s["node_id"] for s in sessions_of(item["id"])] == [target["id"]]


def test_move_sent_during_a_session_waits_and_takes_the_session_along(client):
    """A ordem inversa: a gravação segura o item, a mudança espera e as duas terminam, sem deadlock."""
    source, target = multi_item_topics(client)[:2]
    item = next(i for i in source["items"] if i["status"] == "pending")
    blocker = connect_direct()
    with ThreadPoolExecutor(max_workers=2) as pool:
        try:
            # A mesma sessão numa transação aberta: o INSERT da rota para aqui, já com o item travado.
            blocker.execute("INSERT INTO sessions (day, minutes, started_at, roadmap_id) "
                            "VALUES ('2027-01-21', 5, %s, 'ai-engineer')", (STARTED,))
            post = pool.submit(client.post, "/api/sessions", json={
                "minutes": 25, "item_id": item["id"], "started_at": STARTED})
            wait_for_lock("INSERT INTO sessions")
            move = pool.submit(move_item, client, item["id"], target["id"])
            wait_for_lock("UPDATE items")
        finally:
            blocker.rollback()
            blocker.close()
        r = post.result(20)
        assert move.result(20).status_code == 200
    assert (r.status_code, r.json()["node_id"]) == (201, source["id"])
    assert [s["node_id"] for s in sessions_of(item["id"])] == [target["id"]]
