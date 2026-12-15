"""#51 (PR 1): itens e horas na tela Conteúdo e ordem.

Mesmo banco de partida do test_multi_roadmap_api (plano ai-engineer do seed, hoje 21/01/2027). O
primeiro tópico do seed começa com 1 item feito, 1 pendente e 1 em andamento. Nomes, links e sessões
novos são fictícios.
"""
import json
from datetime import timedelta

import pytest

from app import main
from app.db import connect_direct
from test_multi_roadmap_api import NOW, add_other_roadmap, client, counts  # noqa: F401
from test_open_sessions import open_session, set_clock
from test_tracks_api import first_node, history, ok, sections, seed_sync, study_order

LINK = "https://exemplo.invalid/aula"


def queue(client) -> dict:
    return ok(client.get("/api/queue"))


def items_of(client, node_id: str) -> list[dict]:
    return next(n for n in queue(client)["nodes"] if n["id"] == node_id)["items"]


def item_row(item_id: str) -> dict | None:
    with connect_direct() as conn:
        return conn.execute(
            """SELECT i.title, i.hours, i.source_url, p.status, p.completed_at
               FROM items i LEFT JOIN progress p ON p.item_id = i.id WHERE i.id = %s""",
            (item_id,),
        ).fetchone()


def add_session(node_id: str, item_id: str, minutes: int, day: str = "2027-01-20") -> None:
    with connect_direct() as conn:
        conn.execute(
            """INSERT INTO sessions (day, minutes, node_id, item_id, note, roadmap_id)
               VALUES (%s, %s, %s, %s, 'sessão fictícia', 'ai-engineer')""",
            (day, minutes, node_id, item_id),
        )


def pending_item(client) -> tuple[str, dict]:
    """(tópico, item pendente) do primeiro tópico do seed."""
    node = first_node(client)["id"]
    return node, next(i for i in items_of(client, node) if i["status"] == "pending")


# ---------------------------------------------------------------- fila


def test_queue_lists_topics_in_study_order_with_items_and_totals(client):
    out = queue(client)
    assert [n["id"] for n in out["nodes"]] == study_order(client)
    assert {s["id"] for s in out["sections"]} == {s["id"] for s in sections(client)["sections"]}
    items = [i for n in out["nodes"] for i in n["items"]]
    assert out["totals"] == {"nodes": len(out["nodes"]), "items": len(items),
                             "hours": round(sum(i["hours"] for i in items), 1)}
    first = items_of(client, first_node(client)["id"])
    assert [i["status"] for i in first[:3]] == ["done", "pending", "in_progress"]
    assert all(i["locked"] is False and i["studied_min"] == 0 and i["sessions"] == 0 for i in first)


def test_studied_time_per_item_and_per_topic(client):
    node, item = pending_item(client)
    add_session(node, item["id"], 50)
    add_session(node, item["id"], 40, day="2027-01-19")
    row = next(i for i in items_of(client, node) if i["id"] == item["id"])
    assert (row["studied_min"], row["sessions"]) == (90, 2)
    assert first_node(client)["studied_min"] == 90


# ---------------------------------------------------------------- criar


def test_new_item_goes_to_the_end_with_1_hour_and_no_link(client):
    node = first_node(client)["id"]
    before = items_of(client, node)
    out = ok(client.post("/api/items", json={"node_id": node, "title": "  Item novo  "}), 201)
    after = next(n for n in out["nodes"] if n["id"] == node)["items"]
    assert [i["id"] for i in after[:-1]] == [i["id"] for i in before]
    assert {k: after[-1][k] for k in ("title", "hours", "url", "status")} == {
        "title": "Item novo", "hours": 1.0, "url": None, "status": "pending"}
    assert seed_sync() is False


def test_new_item_with_hours_and_link(client):
    node = first_node(client)["id"]
    out = ok(client.post("/api/items", json={"node_id": node, "title": "Aula", "hours": 2.5, "url": LINK}), 201)
    new = next(n for n in out["nodes"] if n["id"] == node)["items"][-1]
    assert (new["hours"], new["url"]) == (2.5, LINK)


def test_new_item_respects_the_item_limit(client, monkeypatch):
    with connect_direct() as conn:
        total = conn.execute("SELECT count(*) AS n FROM items WHERE roadmap_id = 'ai-engineer'").fetchone()["n"]
    monkeypatch.setattr(main, "MAX_ITEMS", total)
    before = counts()
    r = client.post("/api/items", json={"node_id": first_node(client)["id"], "title": "Item a mais"})
    assert r.status_code == 422
    assert r.json() == {"detail": main.ITEMS_LIMIT}
    assert counts() == before


# ---------------------------------------------------------------- editar nome e link


def test_rename_and_link_keep_progress_and_sessions(client):
    node = first_node(client)["id"]
    done = items_of(client, node)[0]
    add_session(node, done["id"], 30)
    before = history()
    ok(client.put(f"/api/items/{done['id']}", json={"title": "Nome novo", "url": LINK}))
    row = item_row(done["id"])
    assert (row["title"], row["source_url"], row["status"]) == ("Nome novo", LINK, "done")
    assert history() == before

    ok(client.put(f"/api/items/{done['id']}", json={"url": None}))
    assert item_row(done["id"])["source_url"] is None
    ok(client.put(f"/api/items/{done['id']}", json={"title": "Só o nome"}))
    assert item_row(done["id"])["source_url"] is None  # sem `url` no corpo, o link não muda


def test_edit_needs_a_field(client):
    _node, item = pending_item(client)
    r = client.put(f"/api/items/{item['id']}", json={})
    assert r.status_code == 422
    assert r.json() == {"detail": main.NOTHING_TO_CHANGE}


@pytest.mark.parametrize("title", ["", "   ", "x" * 121])
def test_invalid_names_are_422_without_echo(client, title):
    node, item = pending_item(client)
    before = counts()
    for r in (client.post("/api/items", json={"node_id": node, "title": title}),
              client.put(f"/api/items/{item['id']}", json={"title": title})):
        assert r.status_code == 422, r.text
        assert r.json()["detail"][0]["msg"] == "Dê um nome de 1 a 120 caracteres."
        if title.strip():
            assert title not in r.text
    assert counts() == before
    assert item_row(item["id"])["title"] == item["title"]


@pytest.mark.parametrize("url", ["http://exemplo.invalid/aula", "javascript:alert(1)", "https://", "https://[abc",
                                 "https://[abc]/aula"])
def test_invalid_links_are_422(client, url):
    node_id, item = pending_item(client)
    for r in (client.put(f"/api/items/{item['id']}", json={"url": url}),
              client.post("/api/items", json={"node_id": node_id, "title": "Item novo", "url": url})):
        assert r.status_code == 422
        # A regra cita "https://", então a checagem de eco olha o campo input e a mensagem inteira.
        errors = r.json()["detail"]
        assert all("input" not in e for e in errors)
        assert [e["msg"] for e in errors] == [main.LINK_RULE]


def long_link(size: int) -> str:
    return "https://exemplo.invalid/".ljust(size, "a")


def test_links_over_2000_characters_are_422_in_portuguese_without_echo(client):
    node, item = pending_item(client)
    sid = sections(client)["sections"][0]["id"]
    before, row = counts(), item_row(item["id"])
    link = long_link(2001)
    material = {"kind": "course", "title": "Curso de exemplo", "url": link}
    apply = {"roadmap_id": "ai-engineer", "sections": [
        {"title": "Seção A", "target": {"type": "new_section"}, "items": [{"title": "Item", "url": link}]}]}
    for method, path, body in (
        ("POST", "/api/items", {"node_id": node, "title": "Item", "url": link}),
        ("PUT", f"/api/items/{item['id']}", {"url": link}),
        ("PUT", f"/api/sections/{sid}/materials", {"materials": [material], "expected": []}),
        ("POST", "/api/import/apply", apply),
    ):
        r = client.request(method, path, json=body)
        assert r.status_code == 422, (path, r.text)
        [error] = r.json()["detail"]
        assert set(error) == {"type", "loc", "msg"}
        assert error["loc"][-1] == "url"
        assert error["msg"] == "O link pode ter até 2.000 caracteres."
        assert "exemplo.invalid" not in r.text
    assert (counts(), item_row(item["id"])) == (before, row)

    ok(client.put(f"/api/items/{item['id']}", json={"url": long_link(2000)}))
    assert item_row(item["id"])["source_url"] == long_link(2000)


@pytest.mark.parametrize("field, value", [
    ("url", r"https://exemplo.invalid/\ud800"),
    ("url", r"https://exemplo\udfff.invalid/aula"),
    ("url", r"\ud800"),
    ("title", r"Item \ud800"),
    ("title", r"\udfff"),
])
def test_lone_surrogate_in_name_or_link_is_422_and_saves_nothing(client, field, value):
    """Surrogate sozinho não vira UTF-8: 422 em português, sem repetir o valor, nunca 500."""
    node, item = pending_item(client)
    before, row = counts(), item_row(item["id"])
    new = {"node_id": node, "title": "Item de exemplo", "url": LINK}
    for method, path, body in (("POST", "/api/items", new), ("PUT", f"/api/items/{item['id']}", {})):
        # O JSON leva o escape \\udXXX como texto: o surrogate só aparece quando o servidor lê o corpo.
        raw = json.dumps({**body, field: "VALOR"}).replace("VALOR", value)
        r = client.request(method, path, content=raw, headers={"content-type": "application/json"})
        assert r.status_code == 422, (method, r.status_code, r.text)
        assert r.json() == {"detail": "Dado inválido: texto com caractere não permitido"}, method
    assert (counts(), item_row(item["id"])) == (before, row)


# ---------------------------------------------------------------- horas


@pytest.mark.parametrize("hours, msg", [
    (0, "O mínimo é 0,5 h."),
    (0.25, "O mínimo é 0,5 h."),
    (-1, "O mínimo é 0,5 h."),
    (99.5, "O máximo é 99 h."),
    (1000, "O máximo é 99 h."),
    (10**400, "O máximo é 99 h."),
    (-(10**400), "O mínimo é 0,5 h."),
    (1.25, "Use horas de meia em meia: 1 ou 1,5."),
    (2.7, "Use horas de meia em meia: 1 ou 1,5."),
    ("2", main.HOURS_RULE),
    ("abc", main.HOURS_RULE),
    (True, main.HOURS_RULE),
    ([1], main.HOURS_RULE),
])
def test_invalid_hours_are_422_in_portuguese(client, hours, msg):
    node, item = pending_item(client)
    before = counts()
    for r in (client.post("/api/items", json={"node_id": node, "title": "Item", "hours": hours}),
              client.put(f"/api/items/{item['id']}", json={"hours": hours})):
        assert r.status_code == 422, r.text
        errs = r.json()["detail"]
        assert [e["msg"] for e in errs] == [msg]
        assert all(set(e) == {"type", "loc", "msg"} for e in errs)
        assert "abc" not in r.text
    assert counts() == before
    assert item_row(item["id"])["hours"] == item["hours"]


@pytest.mark.parametrize("value", ["NaN", "Infinity", "1e309"])
def test_hours_not_finite_is_422(client, value):
    _node, item = pending_item(client)
    r = client.put(f"/api/items/{item['id']}", content='{"hours": %s}' % value,
                   headers={"content-type": "application/json"})
    assert r.status_code == 422
    assert r.json()["detail"][0]["msg"] == main.HOURS_RULE


@pytest.mark.parametrize("hours", [0.5, 1.5, 99])
def test_valid_hours_are_saved(client, hours):
    _node, item = pending_item(client)
    ok(client.put(f"/api/items/{item['id']}", json={"hours": hours}))
    assert item_row(item["id"])["hours"] == hours


def test_hours_at_or_below_studied_finish_the_item_and_raising_reopens_it(client):
    node, item = pending_item(client)
    ok(client.put(f"/api/items/{item['id']}", json={"hours": 3}))
    add_session(node, item["id"], 90)
    sessions = history()["sessions"]

    ok(client.put(f"/api/items/{item['id']}", json={"hours": 2}))  # acima do estudado: nada muda
    assert item_row(item["id"])["status"] == "pending"

    out = ok(client.put(f"/api/items/{item['id']}", json={"hours": 1}))
    row = item_row(item["id"])
    assert (row["status"], row["completed_at"]) == ("done", NOW)
    assert next(i for n in out["nodes"] for i in n["items"] if i["id"] == item["id"])["studied_min"] == 90

    ok(client.put(f"/api/items/{item['id']}", json={"hours": 1.5}))  # igual ao estudado: continua concluído
    assert item_row(item["id"])["status"] == "done"

    ok(client.put(f"/api/items/{item['id']}", json={"hours": 2}))
    row = item_row(item["id"])
    assert (row["status"], row["completed_at"]) == ("in_progress", None)
    assert history()["sessions"] == sessions  # os minutos estudados ficam


def test_hours_change_without_study_keeps_the_status(client):
    node = first_node(client)["id"]
    done = items_of(client, node)[0]
    ok(client.put(f"/api/items/{done['id']}", json={"hours": 5}))
    assert item_row(done["id"])["status"] == "done"


# ---------------------------------------------------------------- remover


def test_remove_item_without_study_needs_no_confirmation(client):
    node, item = pending_item(client)
    out = ok(client.delete(f"/api/items/{item['id']}"))
    assert item["id"] not in [i["id"] for n in out["nodes"] for i in n["items"]]
    assert item_row(item["id"]) is None
    assert seed_sync() is False


def test_remove_item_with_study_asks_and_then_keeps_the_sessions(client):
    node, item = pending_item(client)
    add_session(node, item["id"], 50, day="2027-01-19")
    add_session(node, item["id"], 40)
    ok(client.put(f"/api/items/{item['id']}/status", json={"status": "in_progress"}))
    before, rows = history(), counts()
    streak = client.get("/api/streak?days=60").json()
    summary = client.get("/api/summary").json()

    r = client.delete(f"/api/items/{item['id']}")
    assert r.status_code == 409
    assert r.json()["detail"] == {"message": main.ITEM_CONFIRM, "reason": "confirm", "studied_min": 90}
    assert history() == before
    assert counts() == rows

    ok(client.delete(f"/api/items/{item['id']}?confirm=true"))
    assert item_row(item["id"]) is None
    after = history()
    assert item["id"] not in [p["item_id"] for p in after["progress"]]
    assert after["sessions"] == before["sessions"]
    assert client.get("/api/streak?days=60").json() == streak
    now = client.get("/api/summary").json()
    assert (now["total_studied_min"], now["today_studied_min"], now["streak_days"]) == (
        summary["total_studied_min"], summary["today_studied_min"], summary["streak_days"])


@pytest.mark.parametrize("confirm", ["talvez", "", "2"])
def test_invalid_confirm_is_422_in_portuguese_without_echo(client, confirm):
    node, item = pending_item(client)
    add_session(node, item["id"], 30)
    r = client.delete(f"/api/items/{item['id']}", params={"confirm": confirm})
    assert r.status_code == 422
    assert r.json() == {"detail": [
        {"type": "invalid_confirm", "loc": ["query", "confirm"], "msg": "O confirm aceita só true ou false."}]}
    assert item_row(item["id"]) is not None
    assert client.delete(f"/api/items/{item['id']}?confirm=false").status_code == 409


def test_last_item_of_a_topic_stays(client):
    node = first_node(client)["id"]
    items = items_of(client, node)
    for it in items[1:]:
        ok(client.delete(f"/api/items/{it['id']}?confirm=true"))
    r = client.delete(f"/api/items/{items[0]['id']}")
    assert r.status_code == 422
    assert r.json() == {"detail": main.LAST_ITEM}
    assert item_row(items[0]["id"]) is not None


# ---------------------------------------------------------------- sessão aberta (#57)


@pytest.mark.parametrize("paused", [False, True])
def test_open_session_locks_hours_and_removal_but_not_name_and_link(client, paused):
    node, item = pending_item(client)
    assert open_session(client, item["id"], paused=paused).status_code == 204
    assert next(i for i in items_of(client, node) if i["id"] == item["id"])["locked"] is True
    before, rows = history(), counts()

    for r in (client.put(f"/api/items/{item['id']}", json={"hours": 4, "title": "Outro nome"}),
              client.delete(f"/api/items/{item['id']}?confirm=true")):
        assert r.status_code == 409
        assert r.json()["detail"] == {"message": main.ITEM_LOCKED, "reason": "open_session"}
        assert item["id"] not in r.text
    row = item_row(item["id"])
    assert (row["title"], row["hours"]) == (item["title"], item["hours"])
    assert history() == before
    assert counts() == rows
    assert seed_sync() is True  # a edição voltou inteira

    ok(client.put(f"/api/items/{item['id']}", json={"title": "Nome novo", "url": LINK}))
    assert item_row(item["id"])["title"] == "Nome novo"

    other = next(i for i in items_of(client, node) if i["id"] != item["id"])
    ok(client.put(f"/api/items/{other['id']}", json={"hours": 4}))  # outro item do tópico continua livre


def test_stale_open_session_does_not_lock(client, monkeypatch):
    node, item = pending_item(client)
    assert open_session(client, item["id"]).status_code == 204
    set_clock(monkeypatch, NOW + main.OPEN_SESSION_TTL + timedelta(minutes=1))
    assert next(i for i in items_of(client, node) if i["id"] == item["id"])["locked"] is False
    ok(client.put(f"/api/items/{item['id']}", json={"hours": 4}))
    ok(client.delete(f"/api/items/{item['id']}"))


# ---------------------------------------------------------------- outro roadmap


def test_items_of_another_roadmap_are_404_or_422_and_change_nothing(client):
    add_other_roadmap()
    before = counts()
    calls = [
        ("PUT", "/api/items/outro-i1", {"title": "x"}, 404),
        ("PUT", "/api/items/outro-i1", {"hours": 2}, 404),
        ("DELETE", "/api/items/outro-i1?confirm=true", None, 404),
        ("DELETE", "/api/items/nao-existe", None, 404),
        ("POST", "/api/items", {"node_id": "outro-n", "title": "x"}, 422),
    ]
    for method, path, payload, status in calls:
        kw = {"json": payload} if payload is not None else {}
        r = client.request(method, path, **kw)
        assert r.status_code == status, (path, r.text)
    assert counts() == before
    assert seed_sync()
