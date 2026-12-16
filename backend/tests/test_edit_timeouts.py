"""#63: tempo máximo de espera nas gravações do Editar roadmap e da sessão (lock_timeout e statement_timeout).

Uma segunda conexão segura a trava, como uma gravação presa. A rota desiste sozinha, responde 503
com texto claro (nunca 500) e a transação volta inteira. Mesmo banco de partida do
test_tracks_api; nomes fictícios.
"""
import time

import pytest

from app import main
from app.db import connect_direct
from test_multi_roadmap_api import client  # noqa: F401
from test_open_sessions import STARTED, blocked_topic, open_rows, open_session
from test_tracks_api import ok, sections, seed_sync

NEW = {"title": "Trilha fictícia"}


def titles(client) -> list[str]:
    return [s["title"] for s in sections(client)["sections"]]


def timed_post(client, path: str, body: dict):
    t0 = time.monotonic()
    r = client.post(path, json=body)
    return r, time.monotonic() - t0


def test_stuck_lock_ends_in_a_few_seconds_with_503(client):
    """Uma gravação presa segura o roadmap: a próxima espera LOCK_TIMEOUT (5 s) e desiste com 503."""
    before = titles(client)
    blocker = connect_direct()
    try:
        blocker.execute("UPDATE roadmaps SET title = title WHERE active")
        r, elapsed = timed_post(client, "/api/sections", NEW)
    finally:
        blocker.rollback()
        blocker.close()
    assert r.status_code == 503, r.text
    assert r.json() == {"detail": main.DB_BUSY}
    assert "Traceback" not in r.text
    assert 4.5 <= elapsed < 9, elapsed
    # Nada pela metade: nem a trilha nem o seed_sync = false da primeira gravação.
    assert titles(client) == before
    assert seed_sync()
    # Solta a trava: a mesma gravação passa normal.
    out = ok(client.post("/api/sections", json=NEW), 201)
    assert [s["title"] for s in out["sections"]] == [*before, NEW["title"]]
    assert not seed_sync()


def test_stuck_statement_is_cut_and_nothing_is_half_written(client, monkeypatch):
    """O comando preso depois da primeira gravação (UPDATE roadmaps) é cortado pelo statement_timeout:
    503 e a transação volta, sem o seed_sync = false nem o tópico."""
    monkeypatch.setattr(main, "STATEMENT_TIMEOUT", "500ms")
    sid = sections(client)["sections"][0]["id"]
    before = sections(client)
    blocker = connect_direct()
    try:
        # Deixa ler os tópicos, mas não inserir: o INSERT do tópico fica preso.
        blocker.execute("LOCK TABLE nodes IN EXCLUSIVE MODE")
        r, elapsed = timed_post(client, "/api/nodes", {"section_id": sid, "title": "Tópico fictício"})
    finally:
        blocker.rollback()
        blocker.close()
    assert r.status_code == 503, r.text
    assert r.json() == {"detail": main.DB_BUSY}
    assert elapsed < 4, elapsed
    assert sections(client) == before
    assert seed_sync()


def test_timeouts_only_inside_the_edit_transaction(client):
    """SET LOCAL: os limites valem só na transação do edit_roadmap e somem no fim dela."""
    with connect_direct() as conn:
        main.edit_roadmap(conn)
        assert conn.execute("SHOW lock_timeout").fetchone()["lock_timeout"] == main.LOCK_TIMEOUT
        assert conn.execute("SHOW statement_timeout").fetchone()["statement_timeout"] == main.STATEMENT_TIMEOUT
        conn.rollback()
        assert conn.execute("SHOW lock_timeout").fetchone()["lock_timeout"] == "0"
        assert conn.execute("SHOW statement_timeout").fetchone()["statement_timeout"] == "0"
    assert seed_sync()


def test_normal_edits_keep_working(client):
    """As gravações normais não mudam: criar, renomear e remover respondem como antes."""
    out = ok(client.post("/api/sections", json=NEW), 201)
    sid = next(s["id"] for s in out["sections"] if s["title"] == NEW["title"])
    ok(client.put(f"/api/sections/{sid}", json={"title": "Trilha fictícia 2"}))
    out = ok(client.delete(f"/api/sections/{sid}"))
    assert all(s["id"] != sid for s in out["sections"])


# ---------------------------------------------------------------- gravar a sessão de estudo

HOLD_ITEM = "UPDATE items SET title = title WHERE id = %(item)s"
HOLD_SESSION = """INSERT INTO sessions (day, minutes, started_at, roadmap_id)
                  VALUES ('2027-06-16', 5, %(started_at)s, 'ai-engineer')"""


def saved_sessions() -> list[dict]:
    with connect_direct() as conn:
        return conn.execute("SELECT item_id, minutes FROM sessions WHERE started_at = %s", (STARTED,)).fetchall()


@pytest.mark.parametrize(("limit", "hold"), [
    ("LOCK_TIMEOUT", HOLD_ITEM),
    ("LOCK_TIMEOUT", HOLD_SESSION),
    ("STATEMENT_TIMEOUT", HOLD_ITEM),
], ids=["trava do item", "mesma sessão em outra transação", "comando preso"])
def test_session_gives_up_waiting_and_the_resend_saves_once(client, monkeypatch, limit, hold):
    """A espera passa do limite: 503, nada gravado e a sessão continua aberta. O timer reenvia o mesmo
    pedido (mesmo `started_at`): grava uma vez, e mais um reenvio devolve a que já existe."""
    monkeypatch.setattr(main, limit, "500ms")
    item = blocked_topic(client)[2]
    assert open_session(client, item).status_code == 204
    opened = open_rows()
    body = {"minutes": 25, "item_id": item, "started_at": STARTED}
    blocker = connect_direct()
    try:
        blocker.execute(hold, {"item": item, "started_at": STARTED})
        r, elapsed = timed_post(client, "/api/sessions", body)
    finally:
        blocker.rollback()
        blocker.close()
    assert r.status_code == 503, r.text
    assert r.json() == {"detail": main.DB_BUSY}
    assert elapsed < 4, elapsed
    assert saved_sessions() == []
    assert open_rows() == opened

    first = ok(client.post("/api/sessions", json=body), 201)
    again = ok(client.post("/api/sessions", json=body), 200)
    assert again["id"] == first["id"]
    assert saved_sessions() == [{"item_id": item, "minutes": 25}]
    assert open_rows() == []
